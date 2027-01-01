#!/usr/bin/env python3
"""
Persistent subprocess worker for CTranslate2 translation (NLLB-200 or Sugoi V4).

Communicates via stdin/stdout JSON-lines protocol.
Commands:
    {"cmd": "load", "model_dir": "/path/to/model", "model_type": "nllb"|"sugoi"}
    {"cmd": "translate", "texts": ["Hello", "World"], "src_langs": ["eng_Latn", "eng_Latn"], "tgt_lang": "fra_Latn"}
        (src_lang is also accepted as a single default for all items)
        (with "progress": true a line {"ready": 0, "translation": "...", "fallback": false} comes for each finished text first)
    {"cmd": "lid", "texts": ["..."], "candidates": [["de", "en"]]}
    {"cmd": "unload"}
    {"cmd": "shutdown"}

Responses:
    {"ok": true, "translations": ["..."], "fallbacks": [false, ...]}
    {"ok": false, "error": "message"}

Self-terminates after 10 minutes of inactivity.
"""

import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import language_detection

IDLE_TIMEOUT = 600  # 10 minutes

# Skip the idle timeout when parent sets CT2_PERSISTENT=1
PERSISTENT = os.environ.get("CT2_PERSISTENT") == "1"

_DASH_PREFIXES = ("-", "–", "—", "‐", "−", "‑")
# Come out as a dash too. Japanese narration often starts with ――
_DASH_LIKE_PREFIXES = _DASH_PREFIXES + ("―", "─", "・", "•", "●")

_SUGOI_JUNK_RE = re.compile(r"[�⁇❛{]")
_SUGOI_LEADING_PUNCT_RE = re.compile(r"^[:,]\s*")


def _scrub_sugoi_artifacts(src, out):
    out = _SUGOI_JUNK_RE.sub("", out)
    if out.endswith("カ"):
        out = out[:-1]
    if out.endswith("987") and "987" not in src:
        out = out[:-3]
    out = _SUGOI_LEADING_PUNCT_RE.sub("", out)
    return out.strip()

_LID_MIN_PROB = 0.9

_lid_identifier = None
_lid_unavailable = False


def _get_lid():
    global _lid_identifier, _lid_unavailable
    if _lid_identifier is not None or _lid_unavailable:
        return _lid_identifier
    try:
        from py3langid.langid import LanguageIdentifier, MODEL_FILE
        _lid_identifier = LanguageIdentifier.from_pickled_model(
            MODEL_FILE, norm_probs=True
        )
    except Exception:
        _lid_unavailable = True
    return _lid_identifier


def lid_texts(texts, candidates):
    """Classify each text within its candidate lid codes; None when unsure."""
    identifier = _get_lid()
    if identifier is None:
        return {"ok": True, "langs": [None] * len(texts), "available": False}
    langs = []
    for text, cands in zip(texts, candidates):
        code = None
        try:
            identifier.set_languages(sorted(set(cands)))
            lang, prob = identifier.classify(text)
            if prob >= _LID_MIN_PROB:
                code = lang
        except Exception:
            code = None
        langs.append(code)
    return {"ok": True, "langs": langs, "available": True}


def _has_oscillatory_repetition(tokens):
    if len(tokens) < 9:
        return False
    # Mask digits so "X: 4 ... X: 21 ..." patterns still count as repeats
    masked = ["0" if any(c.isdigit() for c in t) else t for t in tokens]
    trigrams = [tuple(masked[i:i + 3]) for i in range(len(masked) - 2)]
    return len(set(trigrams)) / len(trigrams) < 0.5


def _tidy_spaces(s):
    """The model sometimes writes "I 'm leaving ." """
    s = re.sub(r"(?<=\w) (?='(?:m|s|re|ve|ll|d|t)\b(?!'))", "", s)
    s = re.sub(r"(?<=\S)[ ]+(?=[.,](?:\s|$))", "", s)
    return re.sub(r"(?<=[.!?])[ ]+[.!?]$", "", s)  # Who are you? !


def _norm_for_copy(s):
    return " ".join(s.split()).casefold()


def _is_dash_hallucination(src, out):
    return out.lstrip().startswith(_DASH_PREFIXES) and not src.lstrip().startswith(_DASH_LIKE_PREFIXES)


_REPLY_RE = re.compile(r"(?<=[.!?…。！？])\s+[" + "".join(_DASH_PREFIXES) + r"]")
_NEXT_SENTENCE_RE = re.compile(r"(?<=[.!?…。！？])\s+(?=[^\W\d_]|[¿¡])")
_TITLE_RE = re.compile(
    r"\b(?:\d+|[^\W\d_]{1,2}|Mrs|Mme|Mlle|Dra|Sra|Srta|Prof|Capt|Kapt|Sgt|Gen|Col|Lord|проф|кап)\.$", re.I)
_PAUSE_RE = re.compile(r"[,;:、，；：،]|[.!?…。！？]\s*\w")


def _drop_invented_reply(src, out, is_short):
    """The model has read many film subtitles: "How are you?" becomes
    "- Come stai? - Bene.", with a dash and a made-up reply."""
    if not any(dash in src for dash in _DASH_LIKE_PREFIXES):
        out = _REPLY_RE.split(out)[0]
    # "Wait, who are you?" may well become two sentences
    if is_short and not _PAUSE_RE.search(src):
        for m in _NEXT_SENTENCE_RE.finditer(out):
            if not _TITLE_RE.search(out[:m.start()]):
                return out[:m.start()]
    return out


def _is_source_copy_with_tail(src, out):
    if sum(1 for c in src if c.isalpha()) < 5:
        return False
    ns = _norm_for_copy(src)
    no = _norm_for_copy(out)
    return len(no) >= len(ns) + 3 and no.startswith(ns)


def _output_script_mismatch(src, out, tgt_lang):
    expected = language_detection.flores_families(tgt_lang)
    if not expected:
        return False
    out_letters = sum(1 for c in out if c.isalpha())
    if out_letters < 4:
        return False
    fams = language_detection.letter_families(out)
    in_target = sum(n for f, n in fams.items() if f in expected)
    if in_target / out_letters >= 0.5:
        return False
    src_letters = sum(1 for c in src if c.isalpha())
    if src_letters:
        src_fams = language_detection.letter_families(src)
        if sum(n for f, n in src_fams.items() if f in expected) / src_letters >= 0.5:
            return False
    return True

# Redirect stderr to avoid blocking on pipe buffer
try:
    devnull = open(os.devnull, 'w')
    sys.stderr = devnull
except Exception:
    pass


def main():
    translator = None
    tokenizer = None
    src_tokenizer = None
    tgt_tokenizer = None
    model_type = "nllb"
    last_activity = time.monotonic()
    loaded_model_dir = None

    # Import heavy libraries
    try:
        import ctranslate2
        import sentencepiece as spm
    except ImportError as e:
        resp = {"ok": False, "error": f"Import failed: {e}"}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()
        sys.exit(1)

    def send(obj):
        sys.stdout.write(json.dumps(obj) + "\n")
        sys.stdout.flush()

    def load_model(model_dir, mtype):
        nonlocal translator, tokenizer, src_tokenizer, tgt_tokenizer, model_type, loaded_model_dir

        unload_model()

        model_bin = os.path.join(model_dir, "model.bin")
        if not os.path.exists(model_bin):
            return {"ok": False, "error": f"model.bin not found in {model_dir}"}

        if mtype == "sugoi":
            sp_src = os.path.join(model_dir, "spm.ja.nopretok.model")
            sp_tgt = os.path.join(model_dir, "spm.en.nopretok.model")
            for p in (sp_src, sp_tgt):
                if not os.path.exists(p):
                    return {"ok": False, "error": f"{os.path.basename(p)} not found in {model_dir}"}
        else:
            sp_model = os.path.join(model_dir, "sentencepiece.bpe.model")
            if not os.path.exists(sp_model):
                return {"ok": False, "error": f"sentencepiece.bpe.model not found in {model_dir}"}

        try:
            translator = ctranslate2.Translator(
                model_dir,
                device="cpu",
                inter_threads=1,
                intra_threads=4,
                compute_type="int8",
            )
            if mtype == "sugoi":
                src_tokenizer = spm.SentencePieceProcessor(sp_src)
                tgt_tokenizer = spm.SentencePieceProcessor(sp_tgt)
            else:
                tokenizer = spm.SentencePieceProcessor(sp_model)
            model_type = mtype
            loaded_model_dir = model_dir

            # Warmup
            try:
                if mtype == "sugoi":
                    translator.translate_batch(
                        [src_tokenizer.encode("こんにちは", out_type=str)],
                        beam_size=1,
                        max_decoding_length=8,
                    )
                else:
                    translator.translate_batch(
                        [
                            ["eng_Latn", "▁hello", "</s>"],
                            ["eng_Latn", "▁this", "▁is", "▁a", "▁warmup", "▁batch", "</s>"],
                        ],
                        target_prefix=[["eng_Latn"]] * 2,
                        beam_size=1,
                        max_decoding_length=12,
                    )
            except Exception:
                pass

            return {"ok": True}
        except Exception as e:
            unload_model()
            return {"ok": False, "error": f"Failed to load model: {e}"}

    def unload_model():
        nonlocal translator, tokenizer, src_tokenizer, tgt_tokenizer, model_type, loaded_model_dir
        translator = None
        tokenizer = None
        src_tokenizer = None
        tgt_tokenizer = None
        model_type = "nllb"
        loaded_model_dir = None

    def translate_texts(texts, src_langs, tgt_lang, progress=False):
        ready = translator is not None and (
            (src_tokenizer is not None and tgt_tokenizer is not None)
            if model_type == "sugoi" else tokenizer is not None
        )
        if not ready:
            return {"ok": False, "error": "No model loaded"}

        try:
            if model_type == "sugoi":
                tokenized = [src_tokenizer.encode(t, out_type=str) for t in texts]
                overhead = 0
            else:
                # NLLB tokenization: [src_lang] + sp_tokens + [</s>], source tag per item
                tokenized = []
                for t, src in zip(texts, src_langs):
                    sp_tokens = tokenizer.encode(t, out_type=str)
                    tokenized.append([src] + sp_tokens + ["</s>"])
                overhead = 2

            max_input_tokens = max(len(t) - overhead for t in tokenized)

            if model_type == "sugoi":
                beam = 5
                no_repeat = 3
            else:
                # The same settings whatever else is on the screen, so that a word is
                # judged the same way next to a sentence as on its own.
                beam = 1  # 1.3B distilled is stable without beam search
                no_repeat = 4
            # 32+3n leaves room for high-expansion pairs (ja->en etc.); the guards
            # below own the runaway cases.
            max_output = 32 + 3 * max_input_tokens

            max_output = min(max_output, 256)

            def finish(i, tokens, score):
                """What becomes of one text: its translation, how many tokens it took, how sure the model is, whether it was rejected."""
                src_text = texts[i]
                input_token_count = len(tokenized[i]) - overhead
                if model_type != "sugoi" and tokens and tokens[0] == tgt_lang:
                    tokens = tokens[1:]
                # Only the target-lang prefix came out - nothing to translate.
                # Return source instead of an empty string.
                if not tokens:
                    return src_text, 0, round(score, 3), True
                # Hallucination guard
                fallback = False
                if model_type == "sugoi":
                    # Its limits below were set for this number
                    per_token = score / len(tokens)
                    text = _scrub_sugoi_artifacts(src_text, tgt_tokenizer.decode(tokens))
                    if _is_dash_hallucination(src_text, text):
                        text = text.lstrip().lstrip("".join(_DASH_PREFIXES)).lstrip()
                    if not text or _is_source_copy_with_tail(src_text, text):
                        fallback = True
                    elif input_token_count <= 4:
                        fallback = per_token < -1.2 or len(tokens) > input_token_count * 3 + 4
                    else:
                        fallback = per_token < -1.0 and len(tokens) > input_token_count * 2
                else:
                    per_token = score  # already the average per token, with length_penalty=1
                    text = _tidy_spaces(tokenizer.decode(tokens))
                    if _is_dash_hallucination(src_text, text):
                        text = text.lstrip().lstrip("".join(_DASH_PREFIXES)).lstrip()
                    full = text
                    text = _drop_invented_reply(src_text, text, input_token_count <= 8)
                    if not text:
                        fallback = True
                    elif text != full:
                        tokens = tokenizer.encode(text, out_type=str)
                    if not fallback and _is_source_copy_with_tail(src_text, text):
                        fallback = True
                    elif input_token_count <= 4:
                        # The score is an average: a right answer of one word (Wald,
                        # "Forest") scores as low as a wrong one of many
                        lowest = -1.1 if len(tokens) <= 4 else -1.0
                        if len(tokens) <= 2:
                            lowest = -1.8
                        elif text != full:
                            lowest = -1.3  # the reply counted in the average
                        if per_token < lowest or len(tokens) > input_token_count * 2 + 2:
                            fallback = True
                    else:
                        # Below -1.5 it is made up: "Gained 3 potions" in Chinese became "The
                        # first time I saw the water, I was very happy."
                        if per_token < -1.5 or (
                                per_token < -1.0 and len(tokens) > input_token_count * 2):
                            fallback = True
                if not fallback and _has_oscillatory_repetition(tokens):
                    fallback = True
                if not fallback and _output_script_mismatch(src_text, text, tgt_lang):
                    fallback = True
                return src_text if fallback else text, len(tokens), round(per_token, 3), fallback

            written = {}

            def on_token(token):
                tokens, log_probs = written.setdefault(token.batch_id, ([], []))
                tokens.append(token.token)
                log_probs.append(token.log_prob)
                if token.is_last:
                    # The model's own score counts the closing token too.
                    score = sum(log_probs) / len(log_probs)
                    text, _, _, fallback = finish(token.batch_id, [t for t in tokens if t != "</s>"], score)
                    send({"ready": token.batch_id, "translation": text, "fallback": fallback})
                return False

            results = translator.translate_batch(
                tokenized,
                target_prefix=[[tgt_lang]] * len(texts) if model_type != "sugoi" else None,
                beam_size=beam,
                max_decoding_length=max_output,
                max_input_length=512,
                length_penalty=1.0,
                no_repeat_ngram_size=no_repeat,
                disable_unk=True,
                replace_unknowns=True,
                return_scores=True,
                # Beam search has no finished text before its end.
                callback=on_token if progress and beam == 1 else None,
            )

            # Detokenize and validate each translation
            translations = []
            token_counts = []
            confidences = []
            fallbacks = []
            for i, result in enumerate(results):
                # NLLB sometimes gives no answer at all for odd input.
                tokens = result.hypotheses[0] if result.hypotheses else []
                score = result.scores[0] if tokens and result.scores else 0.0
                text, count, confidence, fallback = finish(i, tokens, score)
                translations.append(text)
                token_counts.append({"input": len(tokenized[i]) - overhead, "output": count})
                confidences.append(confidence)
                fallbacks.append(fallback)

            return {
                "ok": True,
                "translations": translations,
                "token_counts": token_counts,
                "confidences": confidences,
                "fallbacks": fallbacks,
            }
        except Exception as e:
            return {"ok": False, "error": f"Translation failed: {e}"}

    # Main loop with idle timeout
    import select

    while True:
        # fix for leaking RAM
        if os.getppid() == 1:
            break
        if not PERSISTENT and time.monotonic() - last_activity > IDLE_TIMEOUT:
            break

        try:
            ready, _, _ = select.select([sys.stdin], [], [], 30.0)
        except (ValueError, OSError):
            break

        if not ready:
            continue

        line = sys.stdin.readline()
        if not line:
            break

        last_activity = time.monotonic()
        line = line.strip()
        if not line:
            continue

        try:
            cmd = json.loads(line)
        except json.JSONDecodeError:
            send({"ok": False, "error": "Invalid JSON"})
            continue

        command = cmd.get("cmd")

        if command == "load":
            model_dir = cmd.get("model_dir", "")
            result = load_model(model_dir, cmd.get("model_type", "nllb"))
            send(result)

        elif command == "translate":
            texts = cmd.get("texts", [])
            src_langs = cmd.get("src_langs")
            src_lang = cmd.get("src_lang", "")
            tgt_lang = cmd.get("tgt_lang", "")
            if src_langs is None and src_lang:
                src_langs = [src_lang] * len(texts)
            if not texts:
                send({"ok": True, "translations": []})
            elif not src_langs or not tgt_lang:
                send({"ok": False, "error": "src_langs and tgt_lang required"})
            elif len(src_langs) != len(texts):
                send({"ok": False, "error": "src_langs length mismatch"})
            else:
                result = translate_texts(texts, src_langs, tgt_lang, bool(cmd.get("progress")))
                send(result)

        elif command == "lid":
            texts = cmd.get("texts", [])
            candidates = cmd.get("candidates", [])
            if len(candidates) != len(texts):
                send({"ok": False, "error": "candidates length mismatch"})
            else:
                send(lid_texts(texts, candidates))

        elif command == "unload":
            unload_model()
            send({"ok": True})

        elif command == "shutdown":
            send({"ok": True})
            break

        else:
            send({"ok": False, "error": f"Unknown command: {command}"})


if __name__ == "__main__":
    main()
