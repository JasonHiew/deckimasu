# providers/ct2_translate.py
# CTranslate2 + NLLB-200 translation provider

import json
import logging
import os
import re
import subprocess
import threading
import unicodedata
from typing import List, Optional

from .base import TranslationProvider, ProviderType
from .nllb_downloader import NLLB_LANG_MAP, NLLBDownloader
from .language_detection import (
    CJK_FAMILIES, dominant_family, family_of, flores_families, letter_families,
)
from . import python_runtime

logger = logging.getLogger(__name__)

WORKER_TIMEOUT = 120
WORKER_STARTUP_TIMEOUT = 30

# UI strings NLLB sometimes mistranslates things ("STEAM MENU" -> "СТОМ МЕНУ")
_SKIP_TRANSLATE_TOKENS = {
    "steam menu", "quick menu", "quick access", "main menu",
    "b back", "a select", "a confirm", "x confirm", "y menu",
    "escape back",
    # Controller letters / shortcuts
    "a", "b", "x", "y",
    "l1", "l2", "l3", "l4", "l5",
    "r1", "r2", "r3", "r4", "r5",
    "lb", "rb", "lt", "rt",
    # EXP came out as "end" in Japanese
    "hp", "mp", "sp", "ap", "xp", "exp", "lv", "lvl", "atk", "def", "str", "agi", "dex",
    "int", "vit", "luk", "npc", "dlc", "fps", "pvp",
}

_SHORT_TEXT_CHAR_LIMIT = 20

# NLLB was trained on single sentences: given two or three short ones it often
# leaves out the last. Splitting is faster too (the decoder is O(n^2) in length),
# and in-batch dedup covers the extra fragments.
# End punctuation + whitespace (ASCII and CJK). Candidates shorter than
# 5 chars are rejected so "Mr." and "e.g." don't get split.
# ";" is the Greek question mark.
_SENTENCE_END_RE = re.compile(r"(?:[.!?。！？।؟\u037e]+|(?<=[\u0370-\u03ff\u1f00-\u1fff]);)[\s　]+")

# Not the end of a sentence: Dr. Smith, J. Smith, Nr. 5. Matched together with
# the first character after it
_ABBREVIATION_RE = re.compile(
    r"(?:^|[\s(\"'])(?:"
    r"(?:[^\W\d_]|Mr|Mrs|Ms|Mme|Dr|Dra|Sr|Sra|Hr|Fr|St|Prof|Jr|Lt|Sgt|Capt|Gen|Col|vs|Др|Mt)\..?"
    r"|(?:No|Nr|Lv)\.\d)$")

# Japanese and Chinese have no space after a sentence. Given several at once,
# NLLB often leaves out the last one. Not before a closing quote, as in 「誰だ！」と
_CJK_SENTENCE_END_RE = re.compile(
    r"(?:[。！？]|(?<=[\u3040-\u30ff\u3400-\u9fff])[!?])[。！？!?]*(?![。！？!?」』）)”\"'…\s])")

_PAUSE_RE = re.compile(r"[.!?,;:…。！？、，،]\s*\w")

_CJK_CHAR_RE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff]")

# The model was mostly trained with "?": "؟" gave "Who are you? !", and the
# Greek ";" came back untranslated
_QUESTION_MARK_RE = re.compile(r"؟|(?<=[\u0370-\u03ff\u1f00-\u1fff])[;\u037e](?=\s|$)")

# Comma/semicolon fallback for long prose without periods. Only runs when
# a sentence is still above _CLAUSE_SPLIT_MIN_CHARS after the first pass: cut at
# its commas, a sentence loses its meaning.
_CLAUSE_BREAK_RE = re.compile(r"[,;、，；][\s　]+")
_CLAUSE_SPLIT_MIN_CHARS = 200

_RETRY_WHOLE_CHAR_LIMIT = 60

# "2. Laden" came out as "Secondary storage": the number of a list entry, a
# bullet or the ―― before narration is put back after the translation
_LEAD_RE = re.compile(r"\d{1,2}(?:[.)]\s+|\.(?=[^\W\d_]))|([・•●―─])\1*\s*")

_ANSWER_BREAK_RE = re.compile(r"(\s*[/|・]\s*|\s+)")
_YES_NO = {
    "en": ("Yes", "No"), "ja": ("はい", "いいえ"), "zh-CN": ("是", "否"), "zh-TW": ("是", "否"),
    "ko": ("예", "아니오"), "de": ("Ja", "Nein"), "fr": ("Oui", "Non"), "es": ("Sí", "No"),
    "it": ("Sì", "No"), "pt": ("Sim", "Não"), "ru": ("Да", "Нет"), "ar": ("نعم", "لا"),
    "nl": ("Ja", "Nee"), "no": ("Ja", "Nei"), "pl": ("Tak", "Nie"), "tr": ("Evet", "Hayır"),
    "uk": ("Так", "Ні"), "el": ("Ναι", "Όχι"), "fi": ("Kyllä", "Ei"), "th": ("ใช่", "ไม่"),
    "vi": ("Có", "Không"), "ro": ("Da", "Nu"), "bg": ("Да", "Не"), "hi": ("हाँ", "नहीं"),
    "id": ("Ya", "Tidak"), "hr": ("Da", "Ne"), "cs": ("Ano", "Ne"), "hu": ("Igen", "Nem"),
    "sv": ("Ja", "Nej"), "da": ("Ja", "Nej"),
}
_YES_NO_ALIASES = {"네": "예", "아니요": "아니오"}

_SENTENCE_ENDERS = set(".!?。！？।؟…")
_TRAILING_ENDERS = ".!?。！？।؟…"

_BULLET_RE = re.compile(r"^(?:[-*•·▪●‣◦›»]|\d{1,3}[.)])(?:\s|$)")

_FAMILY_LANGS = {}
for _code, _nllb in NLLB_LANG_MAP.items():
    for _fam in flores_families(_nllb):
        _FAMILY_LANGS.setdefault(_fam, set()).add(_code)

_LID_MIN_LETTERS = 12
_PLUGIN_TO_LID = {"zh-CN": "zh", "zh-TW": "zh", "no": "nb"}


_WORD_CHAR_FAMILIES = CJK_FAMILIES | {"Hangul"}

_ZERO_WIDTH_CHARS = "\u200b\u200c\u200d\u200e\u200f\ufeff"

_PUNCT_FOLD = {
    "‘": "'", "’": "'", "‛": "'", "′": "'",
    "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"',
    "–": "-", "—": "-", "‒": "-", "−": "-",
    " ": " ", "　": " ",
}
_NORMALIZE_TABLE = str.maketrans(
    {**_PUNCT_FOLD, "\r": "\n", **{c: None for c in _ZERO_WIDTH_CHARS}}
)


def _normalize_unicode(src: str) -> str:
    return unicodedata.normalize("NFKC", src).translate(_NORMALIZE_TABLE)


def _is_only_punct_or_digits(s: str) -> bool:
    return not any(c.isalpha() for c in s)


def _is_number_heavy(s: str) -> bool:
    """Mostly digits, at most 2 letters: "5 HP", "102", "3/10", etc"""
    # Two kanji, kana or Hangul are already words: 5日目, 10年前, 第3章
    if any(family_of(c) in _WORD_CHAR_FAMILIES for c in s):
        return False
    alpha = sum(1 for c in s if c.isalpha())
    digit = sum(1 for c in s if c.isdigit())
    return digit > 0 and alpha <= 2


def _should_skip_translation(src: str) -> bool:
    stripped = src.strip()
    if not stripped:
        return True
    if len(stripped) > _SHORT_TEXT_CHAR_LIMIT:
        return False
    if stripped.lower() in _SKIP_TRANSLATE_TOKENS:
        return True
    if _is_only_punct_or_digits(stripped):
        return True
    if _is_number_heavy(stripped):
        return True
    return False


def _lower(s: str, lang: str) -> str:
    """Turkish has two letters: I/ı and İ/i. It has no Q, W and X"""
    if lang == "tr" and not re.search("[QWX]", s):
        s = s.replace("I", "ı").replace("İ", "i")
    return s.lower()


def _upper(s: str, lang: str) -> str:
    if lang == "tr":
        s = s.replace("i", "İ")
    return s.upper()


def _normalize_caps(src: str, lang: str = ""):
    """Lowercase short ALL-CAPS strings; NLLB handles cased text better.
    Caller re-uppercases the output."""
    stripped = src.strip()
    upper = sum(1 for c in stripped if c.isupper())
    cased = upper + sum(1 for c in stripped if c.islower())
    if cased >= 4 and upper / cased >= 0.9:
        return _lower(stripped, lang), True
    return src, False


def _sentence_case(s: str, lang: str = "") -> str:
    for i, c in enumerate(s):
        if c.isalpha():
            return s[:i] + _upper(c, lang) + s[i + 1:]
    return s


def _append_terminal_punct(frag: str):
    """NLLB invents continuations for unterminated input - so close every fragment"""
    stripped = frag.rstrip()
    if not stripped or stripped[-1] in _SENTENCE_ENDERS:
        return stripped, False
    if not stripped[-1].isalnum():
        return stripped, False
    fam = dominant_family(stripped)
    if fam in CJK_FAMILIES:
        if len(stripped) <= 8:
            return stripped, False
        return stripped + "。", True
    if len(stripped.split()) <= 3:
        return stripped, False
    if fam == "Devanagari":
        return stripped + "।", True
    return stripped + ".", True


def _soft_wrap_joiner(prev: str, line: str):
    """Joiner if `line` continues `prev`, else None."""
    if prev[-1] in _SENTENCE_ENDERS or prev.endswith(":"):
        return None
    if _BULLET_RE.match(line):
        return None
    if prev.endswith("-"):
        return ""
    first = line[0]
    if first.isalpha() and first.islower():
        return " "
    if prev.endswith(","):
        return " "
    # Wrapped label/title ending on a single capitalized word
    if (first.isalpha() and first.isupper()
            and prev[-1].isalpha() and prev[-1].islower()
            and len(line.split()) == 1):
        return " "
    pf = dominant_family(prev)
    if pf in CJK_FAMILIES and dominant_family(line) in CJK_FAMILIES and len(prev) >= 20:
        return ""
    return None


def _split_lines(text: str) -> List[str]:
    lines = [l.strip() for l in text.split("\n")]
    lines = [l for l in lines if l]
    if len(lines) <= 1:
        return lines
    merged = [lines[0]]
    for line in lines[1:]:
        prev = merged[-1]
        joiner = _soft_wrap_joiner(prev, line)
        if joiner is None:
            merged.append(line)
        elif joiner == "" and prev.endswith("-"):
            merged[-1] = prev[:-1] + line
        else:
            merged[-1] = prev + joiner + line
    return merged


def _lid_eligible(text: str) -> bool:
    letters = sum(1 for c in text if c.isalpha())
    if letters < _LID_MIN_LETTERS:
        return False
    if dominant_family(text) not in CJK_FAMILIES and len(text.split()) < 2:
        return False
    return True


def _has_source_words(text: str, src_fams: set) -> bool:
    """Games mix scripts: HP回復, EXP 획득, BOSS战. Latin has more letters there,
    but the word to translate is in the source script. A stray misread letter in
    an English line is not enough."""
    counts = letter_families(text)
    own = sum(n for f, n in counts.items() if f in src_fams)
    return own * 5 >= sum(counts.values()) - own


def _route_line(text: str, src_code: str, tgt_code: str):
    src_fams = flores_families(NLLB_LANG_MAP.get(src_code, ""))
    tgt_fams = flores_families(NLLB_LANG_MAP.get(tgt_code, ""))
    fam = dominant_family(text)
    if fam is None:
        return "translate", src_code
    if fam in src_fams:
        # Latin source can't be told from English (or a Latin target)
        if fam == "Latin" and _lid_eligible(text):
            cands = list(dict.fromkeys(
                [src_code, "en"] + ([tgt_code] if fam in tgt_fams else [])
            ))
            if len(cands) >= 2:
                on = {c: ("translate", c) for c in cands}
                if tgt_code in on and tgt_code != src_code:
                    on[tgt_code] = ("passthrough", None)
                return "lid", {"cands": cands, "on": on,
                               "default": ("translate", src_code)}
        return "translate", src_code
    if fam == "Latin" and _has_source_words(text, src_fams):
        return "translate", src_code
    if fam in tgt_fams:
        # Already target language
        if fam == "Latin" and tgt_code != "en" and _lid_eligible(text):
            return "lid", {"cands": [tgt_code, "en"],
                           "on": {"en": ("translate", "en"),
                                  tgt_code: ("passthrough", None)},
                           "default": ("passthrough", None)}
        return "passthrough", None
    # Latin text on a non-Latin source/target pair is almost always English
    # (Steam UI, changelogs)
    if fam == "Latin":
        return "translate", "en"
    langs = sorted(_FAMILY_LANGS.get(fam, ()))
    if len(langs) == 1:
        return "translate", langs[0]
    if langs and _lid_eligible(text):
        return "lid", {"cands": langs,
                       "on": {c: ("translate", c) for c in langs},
                       "default": ("translate", src_code)}
    return "translate", src_code


def _translate_yes_no(line: str, source_lang: str, target_lang: str) -> Optional[str]:
    """はい, or はい　いいえ. Alone, NLLB makes "Yes, I did" of it, which is rejected."""
    line = line.strip()
    # The cursor of a menu: ▶はい
    body = line.lstrip("▶►・●■¡¿ ")
    end = re.search(r"\s*[.!?。！？]*$", body)
    body, end = body[:end.start()], end[0].strip()
    if target_lang not in ("ja", "zh-CN", "zh-TW"):
        end = end.replace("。", ".")
    words = _ANSWER_BREAK_RE.split(body)
    answers = [_lower(w, source_lang) for w in _YES_NO.get(source_lang, ())]
    out = []
    for i, word in enumerate(words):
        if i % 2:
            out.append(word)
            continue
        key = _lower(word, source_lang)
        key = _YES_NO_ALIASES.get(key, key)
        if key not in answers or target_lang not in _YES_NO:
            return None
        answer = _YES_NO[target_lang][answers.index(key)]
        out.append(_upper(answer, target_lang) if word.isupper() and len(word) > 1 else answer)
    cursor = re.match(r"[▶►・●■ ]*", line)[0]
    return cursor + "".join(out) + end


def _split_lead(line: str):
    m = _LEAD_RE.match(line)
    # Not when it is on both sides, like ――10年後――
    if not m or line.rstrip()[-1] == line[0]:
        return "", line
    rest = line[m.end():]
    return ("", line) if _should_skip_translation(rest) else (m.group(), rest)


# John: Hey, over here! / 村長:よく来たな
_SPEAKER_RE = re.compile(r"([^\s:][^:]{0,19}:)(?:\s+|(?=[\u3040-\u30ff\u3400-\u9fff]{4}|[\u3040-\u30ff\u3400-\u9fff]+\W*$))")


def _build_frags(body: str, was_caps: bool, lang: str) -> List[dict]:
    fragments = [body]
    split = _split_sentences(body, was_caps)
    if len(split) > 1:
        fragments = split
    frags = []
    for f in fragments:
        source = _upper(f, lang) if was_caps else f
        if was_caps:
            f = _sentence_case(f, lang)
        f = _QUESTION_MARK_RE.sub("?", f)
        f, punct_added = _append_terminal_punct(f)
        frags.append({"text": f, "source": source, "caps": was_caps,
                      "punct": punct_added, "idx": None})
    return frags


def _split_sentences(text: str, was_caps: bool = False) -> List[str]:
    text = text.strip()
    if not text:
        return []
    sentences = []
    start = 0
    ends = {m.end() for regex in (_SENTENCE_END_RE, _CJK_SENTENCE_END_RE) for m in regex.finditer(text)}
    for end in sorted(ends):
        candidate = text[start:end].rstrip()
        following = text[end:end + 1]
        # Text in capitals arrives in lower case
        cased = candidate.title() if was_caps else candidate
        # Drop tiny pieces so "Mr." and "e.g." don't split.
        shortest = 3 if _CJK_CHAR_RE.match(candidate) else 5
        if len(candidate) < shortest or _ABBREVIATION_RE.search(cased + following):
            continue
        # "But... why?" is one sentence
        if following.islower() and not was_caps:
            continue
        if len(candidate) < 10 and candidate.endswith(".."):
            continue
        sentences.append(candidate)
        start = end
    if start < len(text):
        tail = text[start:].rstrip()
        if tail:
            sentences.append(tail)

    # Long fragments get a second pass on commas/semicolons.
    result = []
    for s in sentences:
        if len(s) >= _CLAUSE_SPLIT_MIN_CHARS:
            clauses = _split_on_clauses(s)
            if len(clauses) > 1:
                result.extend(clauses)
                continue
        result.append(s)
    return result


def _split_on_clauses(text: str) -> List[str]:
    clauses = []
    start = 0
    for match in _CLAUSE_BREAK_RE.finditer(text):
        end = match.end()
        candidate = text[start:end].rstrip().rstrip(",;、，；")
        if len(candidate) < 5:
            continue
        clauses.append(candidate)
        start = end
    if start < len(text):
        tail = text[start:].rstrip()
        if tail:
            clauses.append(tail)
    return clauses


class CT2TranslateProvider(TranslationProvider):
    """
    Offline translation using CTranslate2 + NLLB-200 int8 model.
    Runs a persistent subprocess worker to avoid reloading models per request.
    """

    SUPPORTED_LANGUAGES = list(NLLB_LANG_MAP.keys())

    def __init__(self, model_manager: NLLBDownloader, plugin_dir: str = ""):
        self._model_manager = model_manager
        self._plugin_dir = plugin_dir or os.environ.get(
            "DECKY_PLUGIN_DIR",
            "/home/deck/homebrew/plugins/deckimasu"
        )
        self._worker_process = None
        self._worker_lock = threading.Lock()
        self._loaded_model_dir = None
        self._python_path = None
        self._persistent_mode = False

        bin_worker = os.path.join(
            self._plugin_dir, "bin", "py_modules", "providers", "ct2_translate_worker.py"
        )
        root_worker = os.path.join(
            self._plugin_dir, "py_modules", "providers", "ct2_translate_worker.py"
        )
        self._worker_script = bin_worker if os.path.exists(bin_worker) else root_worker

        bin_py_modules = os.path.join(self._plugin_dir, "bin", "py_modules")
        root_py_modules = os.path.join(self._plugin_dir, "py_modules")
        py_paths = [p for p in [bin_py_modules, root_py_modules] if os.path.exists(p)]
        self._py_modules_path = os.pathsep.join(py_paths) if py_paths else root_py_modules

    def _find_python_interpreter(self) -> Optional[str]:
        if self._python_path:
            return self._python_path
        self._python_path = python_runtime.find_python(self._plugin_dir)
        return self._python_path

    def _ensure_worker(self) -> bool:
        with self._worker_lock:
            if self._worker_process and self._worker_process.poll() is None:
                return True

            python_path = self._find_python_interpreter()
            if not python_path:
                logger.error("CT2 translation: No Python interpreter found")
                return False

            env = os.environ.copy()
            env['PYTHONPATH'] = self._py_modules_path
            env['PYTHONNOUSERSITE'] = '1'
            env['PYTHONDONTWRITEBYTECODE'] = '1'
            env['OMP_NUM_THREADS'] = '4'
            env['MKL_NUM_THREADS'] = '4'
            if self._persistent_mode:
                env['CT2_PERSISTENT'] = '1'

            try:
                self._worker_process = subprocess.Popen(
                    [python_path, '-S', self._worker_script],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    env=env,
                    bufsize=0,
                )
                self._loaded_model_dir = None
                logger.info("CT2 translation worker started")
                return True
            except Exception as e:
                logger.error(f"Failed to start CT2 translation worker: {e}")
                self._worker_process = None
                return False

    def _send_command(self, cmd: dict, timeout: float = WORKER_TIMEOUT) -> dict:
        with self._worker_lock:
            if not self._worker_process or self._worker_process.poll() is not None:
                return {"ok": False, "error": "Worker not running"}

            try:
                line = json.dumps(cmd) + "\n"
                self._worker_process.stdin.write(line.encode('utf-8'))
                self._worker_process.stdin.flush()

                import select
                ready, _, _ = select.select(
                    [self._worker_process.stdout], [], [], timeout
                )
                if not ready:
                    return {"ok": False, "error": "Worker timed out"}

                response_line = self._worker_process.stdout.readline()
                if not response_line:
                    return {"ok": False, "error": "Worker closed unexpectedly"}

                return json.loads(response_line.decode('utf-8'))
            except BrokenPipeError:
                self._worker_process = None
                self._loaded_model_dir = None
                return {"ok": False, "error": "Worker crashed"}
            except Exception as e:
                return {"ok": False, "error": str(e)}

    def _load_model(self) -> dict:
        """Load the NLLB model in the worker. Skips if already loaded."""
        model_dir = self._model_manager.get_model_dir()
        if self._loaded_model_dir == model_dir:
            return {"ok": True}

        result = self._send_command({"cmd": "load", "model_dir": model_dir})
        if result.get("ok"):
            self._loaded_model_dir = model_dir
        else:
            self._loaded_model_dir = None
        return result

    @property
    def name(self) -> str:
        return "Offline (NLLB)"

    @property
    def provider_type(self) -> ProviderType:
        return ProviderType.CT2

    def is_available(self, source_lang: str = "auto", target_lang: str = "en") -> bool:
        if source_lang == "auto":
            return False
        return self._model_manager.is_model_downloaded()

    def get_supported_languages(self) -> List[str]:
        return self.SUPPORTED_LANGUAGES.copy()

    async def translate(self, text: str, source_lang: str, target_lang: str) -> str:
        results = await self.translate_batch([text], source_lang, target_lang)
        return results[0] if results else text

    async def translate_batch(
        self, texts: List[str], source_lang: str, target_lang: str
    ) -> List[str]:
        import asyncio
        return await asyncio.to_thread(
            self._translate_batch_sync, texts, source_lang, target_lang
        )

    def _retry_whole_lines(self, lines_meta, fallback_flags, target_lang):
        """One word alone ("Nein!") is often rejected, but fine with the rest of
        its line. Longer lines keep their sentences: whole, they would lose some."""
        retry = [
            lm for lm in lines_meta
            if len(lm["frags"]) == 2 and len(lm["body"]) < _RETRY_WHOLE_CHAR_LIMIT
            and any(fallback_flags[fe["idx"]] for fe in lm["frags"])
        ]
        if not retry:
            return
        result = self._send_command({
            "cmd": "translate",
            "texts": [lm["body"] for lm in retry],
            "src_langs": [lm["tag"] for lm in retry],
            "tgt_lang": NLLB_LANG_MAP[target_lang],
        })
        if not result.get("ok"):
            return
        for lm, out, rejected in zip(
            retry, result.get("translations") or [], result.get("fallbacks") or []
        ):
            # "Stop! Who are you?" must not lose its first sentence
            if not rejected and _PAUSE_RE.search(out):
                lm["whole"] = _upper(out, target_lang) if lm["caps"] else out

    def _restore_speakers(self, fragments, tags, translations, fallback_flags, tgt_nllb):
        """The name in "John: Hey, over here!" is often lost. Translate it and the
        rest apart then."""
        redo = []
        for i, fragment in enumerate(fragments):
            speaker = _SPEAKER_RE.match(fragment)
            if (speaker and any(c.isalpha() for c in speaker[1])
                    and not fallback_flags[i] and not re.search("[:：]", translations[i])):
                redo.append((i, speaker[1], fragment[speaker.end():]))
        if not redo:
            return
        result = self._send_command({
            "cmd": "translate",
            "texts": [text for _, name, rest in redo for text in (name, rest)],
            "src_langs": [tags[i] for i, _, _ in redo for _ in range(2)],
            "tgt_lang": tgt_nllb,
        })
        if not result.get("ok"):
            return
        outs = result.get("translations") or []
        rejected = result.get("fallbacks") or []
        if not len(outs) == len(rejected) == 2 * len(redo):
            return
        for n, (i, name, _) in enumerate(redo):
            new_name, rest = outs[2 * n].strip(), outs[2 * n + 1].strip()
            if rejected[2 * n + 1] or not rest:
                continue
            if rejected[2 * n] or not new_name.endswith((":", "：")):
                new_name = name
            translations[i] = f"{new_name} {rest}"

    def _translate_batch_sync(
        self, texts: List[str], source_lang: str, target_lang: str
    ) -> List[str]:
        if not texts:
            return []

        if source_lang == "auto":
            logger.error("CT2 translation does not support auto-detect")
            return texts

        src_nllb = self._model_manager.get_nllb_lang_code(source_lang)
        tgt_nllb = self._model_manager.get_nllb_lang_code(target_lang)
        if not src_nllb or not tgt_nllb:
            logger.error(f"Unsupported language: {source_lang} or {target_lang}")
            return texts

        if not self._model_manager.is_model_downloaded():
            from .base import NetworkError
            raise NetworkError("NLLB model not downloaded")

        if not self._ensure_worker():
            logger.error("Could not start CT2 translation worker")
            return texts

        load_result = self._load_model()
        if not load_result.get("ok"):
            error = load_result.get("error", "Unknown error")
            logger.error(f"Failed to load NLLB model: {error}")
            self._kill_worker()
            if not self._ensure_worker():
                return texts
            load_result = self._load_model()
            if not load_result.get("ok"):
                return texts

        slots = []
        lines_meta = []
        for t in texts:
            normalized = _normalize_unicode(t)
            if _should_skip_translation(normalized):
                slots.append({"source": t, "kind": "skip", "start": 0, "end": 0})
                continue

            start = len(lines_meta)
            for li, line in enumerate(_split_lines(normalized)):
                sep = "" if li == 0 else "\n"
                answer = _translate_yes_no(line, source_lang, target_lang)
                if answer is not None:
                    lines_meta.append({"orig": line, "sep": sep, "kind": "translate",
                                       "whole": answer, "tag": src_nllb, "frags": []})
                    continue
                if _should_skip_translation(line):
                    lines_meta.append({"orig": line, "sep": sep,
                                       "kind": "skip", "frags": []})
                    continue
                lead, rest = _split_lead(line)
                sep_lead = sep + lead
                body, was_caps = _normalize_caps(rest, source_lang)
                # Route on the lowercased body: LID misreads ALL-CAPS text
                kind, route = _route_line(body, source_lang, target_lang)
                if kind == "passthrough":
                    lines_meta.append({"orig": rest, "sep": sep_lead,
                                       "kind": "passthrough", "frags": []})
                elif kind == "lid":
                    lines_meta.append({"orig": rest, "sep": sep_lead, "kind": "lid",
                                       "spec": route, "body": body,
                                       "caps": was_caps, "frags": []})
                else:
                    lines_meta.append({"orig": rest, "sep": sep_lead,
                                       "kind": "translate",
                                       "body": body, "caps": was_caps,
                                       "frags": _build_frags(body, was_caps, source_lang),
                                       "tag": NLLB_LANG_MAP.get(route) or src_nllb})
            slots.append({"source": t, "kind": "translate",
                          "start": start, "end": len(lines_meta)})

        pending = [lm for lm in lines_meta if lm["kind"] == "lid"]
        if pending:
            lid_maps = []
            lid_cands = []
            for lm in pending:
                m = {}
                for c in lm["spec"]["cands"]:
                    m.setdefault(_PLUGIN_TO_LID.get(c, c), c)
                lid_maps.append(m)
                lid_cands.append(sorted(m))
            resp = self._send_command({
                "cmd": "lid",
                "texts": [lm["orig"].lower() if lm["caps"] else lm["body"] for lm in pending],
                "candidates": lid_cands,
            })
            langs = resp.get("langs") if resp.get("ok") else None
            for j, lm in enumerate(pending):
                detected = None
                if isinstance(langs, list) and j < len(langs) and langs[j]:
                    detected = lid_maps[j].get(langs[j])
                action = lm["spec"]["on"].get(detected) if detected else None
                if action is None:
                    action = lm["spec"]["default"]
                kind, code = action
                if detected:
                    logger.debug(f"  CT2 LID {detected} -> {action}: {lm['orig'][:80]}")
                if kind == "passthrough":
                    lm["kind"] = "passthrough"
                else:
                    lm["kind"] = "translate"
                    lm["tag"] = NLLB_LANG_MAP.get(code) or src_nllb
                    if lm["caps"] and code != source_lang:
                        lm["body"] = lm["orig"].lower()
                    lm["frags"] = _build_frags(lm["body"], lm["caps"], code)

        # Dedupe identical fragments (repeated UI strings, names, HP/Lv labels)
        unique_fragments = []
        unique_tags = []
        dedupe_index = {}
        for lm in lines_meta:
            # The model reads Traditional Chinese better under the Simplified code:
            # 繼續, 設定 and 儲存 came back untranslated
            if lm.get("tag") == "zho_Hant" and tgt_nllb != "zho_Hans":
                lm["tag"] = "zho_Hans"
            for fe in lm["frags"]:
                key = (fe["text"], lm["tag"])
                idx = dedupe_index.get(key)
                if idx is None:
                    idx = len(unique_fragments)
                    dedupe_index[key] = idx
                    unique_fragments.append(fe["text"])
                    unique_tags.append(lm["tag"])
                fe["idx"] = idx

        skipped = sum(1 for s in slots if s["kind"] == "skip")
        logger.debug(
            f"CT2 translate: {len(texts)} inputs, {len(lines_meta)} lines "
            f"({len(unique_fragments)} unique fragments, {skipped} regions skipped), "
            f"{src_nllb} -> {tgt_nllb}"
        )
        for lm in lines_meta:
            if lm["kind"] == "passthrough":
                logger.debug(f"  CT2 line passthrough: {lm['orig'][:80]}")
            elif lm["kind"] == "translate" and lm["tag"] != src_nllb:
                logger.debug(f"  CT2 line re-tagged {lm['tag']}: {lm['orig'][:80]}")

        if unique_fragments:
            for i, f in enumerate(unique_fragments):
                logger.debug(
                    f"  CT2 input[{i}]: ({len(f)} chars, {unique_tags[i]}) {f[:200]}"
                )
            result = self._send_command({
                "cmd": "translate",
                "texts": unique_fragments,
                "src_langs": unique_tags,
                "tgt_lang": tgt_nllb,
            })
            if not result.get("ok"):
                logger.error(f"Translation failed: {result.get('error')}")
                return texts

            unique_translations = result.get("translations")
            if not isinstance(unique_translations, list) or len(unique_translations) != len(unique_fragments):
                logger.error(
                    f"Worker returned malformed response: expected {len(unique_fragments)} "
                    f"translations, got {len(unique_translations) if isinstance(unique_translations, list) else type(unique_translations).__name__}"
                )
                return texts
            fallback_flags = result.get("fallbacks")
            if not isinstance(fallback_flags, list) or len(fallback_flags) != len(unique_fragments):
                fallback_flags = [False] * len(unique_fragments)

            self._restore_speakers(
                unique_fragments, unique_tags, unique_translations, fallback_flags, tgt_nllb)

            token_counts = result.get("token_counts") or []
            if token_counts:
                logger.debug(f"  CT2 token counts: {token_counts}")
            if result.get("confidences"):
                logger.debug(f"  CT2 per-token log-probs: {result['confidences']}")
            for i, tc in enumerate(token_counts):
                # Output pinned at the decoding cap means the tail was cut off
                if tc.get("output", 0) >= min(32 + 3 * tc.get("input", 0), 256):
                    logger.warning(
                        f"  CT2 possible truncation on fragment {i}: {unique_fragments[i][:80]}"
                    )
        else:
            unique_translations = []
            fallback_flags = []

        self._retry_whole_lines(lines_meta, fallback_flags, target_lang)

        translations = []
        for slot in slots:
            if slot["kind"] == "skip":
                translations.append(slot["source"])
                continue
            parts = []
            translated_lines = 0
            for lm in lines_meta[slot["start"]:slot["end"]]:
                if lm["kind"] != "translate":
                    parts.append(lm["sep"] + lm["orig"])
                    continue
                if lm.get("whole"):
                    translated_lines += 1
                    parts.append(lm["sep"] + lm["whole"])
                    continue
                pieces = []
                failed = 0
                for fe in lm["frags"]:
                    out = unique_translations[fe["idx"]]
                    if fallback_flags[fe["idx"]] or not out or not out.strip():
                        failed += 1
                        pieces.append(fe["source"])
                        continue
                    if fe["punct"]:
                        out = out.rstrip().rstrip(_TRAILING_ENDERS).rstrip()
                    if fe["caps"]:
                        out = _upper(out, target_lang)
                    pieces.append(out)
                # A rejected sentence stays as it is, the others are still useful
                if failed == len(lm["frags"]):
                    parts.append(lm["sep"] + lm["orig"])
                else:
                    translated_lines += 1
                    parts.append(lm["sep"] + " ".join(p for p in pieces if p))
            if translated_lines == 0:
                # Nothing got translated
                translations.append(slot["source"])
            else:
                translations.append("".join(parts))

        for i, t in enumerate(translations):
            src_len = len(texts[i]) if i < len(texts) else 0
            logger.debug(
                f"  CT2 output[{i}]: ({len(t)} chars, input was {src_len}) {t[:200]}"
            )

        return translations

    def _kill_worker(self):
        with self._worker_lock:
            if self._worker_process:
                try:
                    self._worker_process.kill()
                    self._worker_process.wait(timeout=5)
                except Exception:
                    pass
                self._worker_process = None
                self._loaded_model_dir = None

    def set_persistent_mode(self, enabled: bool) -> None:
        enabled = bool(enabled)
        if enabled == self._persistent_mode:
            return
        self._persistent_mode = enabled
        logger.info(f"CT2 persistent mode: {enabled}")
        if enabled:
            # Warm up so the first translate is faster
            threading.Thread(target=self._warmup_worker, daemon=True).start()
        else:
            self.shutdown()

    def _warmup_worker(self) -> None:
        if not self._persistent_mode:
            return
        if not self._model_manager.is_model_downloaded():
            return
        # recycle existing worker so the env var takes effect.
        if self._worker_process and self._worker_process.poll() is None:
            self._kill_worker()
        if self._ensure_worker():
            self._load_model()

    def shutdown(self):
        with self._worker_lock:
            if self._worker_process and self._worker_process.poll() is None:
                try:
                    line = json.dumps({"cmd": "shutdown"}) + "\n"
                    self._worker_process.stdin.write(line.encode('utf-8'))
                    self._worker_process.stdin.flush()
                    self._worker_process.wait(timeout=5)
                except Exception:
                    try:
                        self._worker_process.kill()
                        self._worker_process.wait(timeout=5)
                    except Exception:
                        pass
                self._worker_process = None
                self._loaded_model_dir = None
                logger.info("CT2 translation worker shut down")

    def unload_current_model(self):
        if self._worker_process and self._worker_process.poll() is None:
            self._send_command({"cmd": "unload"})
            self._loaded_model_dir = None
