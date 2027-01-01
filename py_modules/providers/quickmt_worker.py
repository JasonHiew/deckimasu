# providers/quickmt_worker.py
# Subprocess worker for quickmt-ja-en (Japanese -> English, CTranslate2 +
# SentencePiece). Runs in the bundled Python, which has ctranslate2 and
# sentencepiece; talks JSON lines over stdin/stdout:
#   {"cmd": "load", "model_dir": "..."}            -> {"ok": true}
#   {"cmd": "translate", "texts": ["..."]}         -> {"ok": true, "translations": [...]}
#   {"cmd": "shutdown"}                            -> {"ok": true}

import json
import os
import re
import sys

# Sentence ends: split here so each model input stays short (the model was
# trained on sentences; long OCR paragraphs drift). Not inside "！？", and a
# closing quote stays with its sentence: 「待て！ and 」 alone translate badly
_SENTENCE_END = re.compile(
    r"(?<=[。！？!?])(?![。！？!?」』）)”\"…])"
    r"|(?<=[。！？!?][」』）)”])(?=[「『（(“])")

# A line of a conversation log: 主人公「おはよう」
_LOG_LINE = re.compile(r"[^「『」』。]{0,12}[「『]")
_LIST_ENTRY = re.compile(r"[・•●▶►◆■□]|\d{1,2}[.．)）](?!\d)")
_JAPANESE = re.compile(r"[\u3041-\u30fa\u3400-\u9fff\uff66-\uff9d]")
# Alone, the model makes "Yes Yes" of はい
_YES_NO = {"はい": "Yes", "いいえ": "No"}
_PUNCTUATION = re.compile(r"[。、！？!?…,]")
# 伝説の / 勇者 and 敵を / 倒せ go on, たたかう / まほう / どうぐ do not
_GOES_ON = tuple("をにはがのとでへもなたて")
# So do 村人を助け / るんだ and 勇者よ目覚 / めなさい, but not 薬を買う / やめる
_PARTICLE = re.compile(r"\w[をがは]")
_VERB_END = tuple("うくぐすつぬぶむるだ")
# が明けて goes on from the line before, がんばれ does not
_STARTS_WITH_PARTICLE = re.compile(r"[をがはのに][\u4e00-\u9fff]|よ、")
_MENU_LINE_CHARS = 10


def _is_cut_sentence(prev, line, text):
    if _PARTICLE.search(text) and not prev.endswith(_VERB_END):
        return True
    return len(prev) >= 5 and "\u4e00" <= prev[-1] <= "\u9fff" and "\u3041" <= line[0] <= "\u3096"


def _is_new_entry(prev, line, text):
    if prev[-1] in "」』" and _LOG_LINE.match(line):
        return True
    if _LIST_ENTRY.match(line) or line.lstrip("▶►・●■ ") in _YES_NO:
        return True
    return (not _PUNCTUATION.search(text) and 2 <= len(line) <= _MENU_LINE_CHARS
            and len(prev) <= _MENU_LINE_CHARS and not prev.endswith(_GOES_ON)
            and not _is_cut_sentence(prev, line, text))


def prepare(text):
    """OCR boxes keep the game's line breaks. Japanese has no spaces between
    words, so the lines of a sentence are joined directly, but Latin letters or
    digits ("New Game", "HP 100") need one. Returns the sentences to translate,
    in a list for each entry of a menu, list or conversation: joined, the model
    leaves some of them out."""
    entries = []
    last = ""
    for line in (l.strip() for l in text.splitlines()):
        if not line:
            continue
        # A first line far shorter than the next is no wrapped one but a name: 村長
        is_name = (len(entries) == 1 and entries[0] == last and 2 * len(last) <= len(line)
                   and not _PUNCTUATION.search(last) and not last.endswith(_GOES_ON)
                   and not _STARTS_WITH_PARTICLE.match(line))
        if not entries or is_name or _is_new_entry(last, line, text):
            entries.append(line)
        else:
            space = " " if last[-1].isascii() and line[0].isascii() else ""
            entries[-1] += space + line
        last = line
    split = ([s for s in (p.strip() for p in _SENTENCE_END.split(e)) if s] for e in entries)
    return [sentences for sentences in split if sentences]


class QuickMT:
    def __init__(self, model_dir, threads=4):
        import ctranslate2
        import sentencepiece as spm
        self.translator = ctranslate2.Translator(
            model_dir, device="cpu", compute_type="int8",
            inter_threads=1, intra_threads=threads,
        )
        self.src = spm.SentencePieceProcessor(os.path.join(model_dir, "src.spm.model"))
        self.tgt = spm.SentencePieceProcessor(os.path.join(model_dir, "tgt.spm.model"))

    def translate(self, texts, beam_size=2):
        pieces, owner = [], []
        out = []
        for text in texts:
            entries = []
            # A box without any Japanese comes back unchanged
            for sentences in prepare(text) if _JAPANESE.search(text) else []:
                entry = []
                entries.append(entry)
                # Given "100" the model writes "100 100", given OPTIONS "The Opts"
                if not any(_JAPANESE.search(s) for s in sentences):
                    entry.append(" ".join(sentences))
                    continue
                words = sentences[0].split() if len(sentences) == 1 else []
                # ▶はい: with the cursor of a menu
                answers = [(w[0], w[1:]) if w[0] in "▶►・●■" else ("", w) for w in words]
                if words and all(w in _YES_NO for _, w in answers):
                    entry.append("   ".join(cursor + _YES_NO[w] for cursor, w in answers))
                    continue
                for sentence in sentences:
                    pieces.append(self.src.encode(sentence, out_type=str))
                    owner.append(entry)
            out.append(entries)
        if pieces:
            results = self.translator.translate_batch(
                pieces,
                beam_size=beam_size,
                max_decoding_length=256,
                max_input_length=512,
                no_repeat_ngram_size=4,
                max_batch_size=16,
            )
            for entry, result in zip(owner, results):
                hyp = result.hypotheses[0] if result.hypotheses else []
                entry.append(self.tgt.decode(hyp).strip())
        # A box with nothing translatable comes back unchanged
        return [
            "\n".join(filter(None, (" ".join(filter(None, e)) for e in entries))) or text
            for text, entries in zip(texts, out)
        ]


def main():
    engine = None

    def send(obj):
        sys.stdout.write(json.dumps(obj) + "\n")
        sys.stdout.flush()

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            cmd = json.loads(line)
        except json.JSONDecodeError:
            send({"ok": False, "error": "Invalid JSON"})
            continue
        command = cmd.get("cmd")
        try:
            if command == "load":
                engine = QuickMT(cmd["model_dir"], int(cmd.get("threads", 4)))
                engine.translate(["こんにちは"])  # warm-up
                send({"ok": True})
            elif command == "translate":
                if engine is None:
                    send({"ok": False, "error": "No model loaded"})
                else:
                    send({"ok": True, "translations": engine.translate(cmd.get("texts", []))})
            elif command == "shutdown":
                send({"ok": True})
                break
            else:
                send({"ok": False, "error": f"Unknown command: {command}"})
        except Exception as e:
            send({"ok": False, "error": f"{type(e).__name__}: {e}"})


if __name__ == "__main__":
    main()
