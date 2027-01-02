# providers/wrapped_lines.py
# OCR boxes keep the game's line breaks. Translators take each line for a
# sentence of its own, so one that is wrapped (often in the middle of a Japanese
# word) has to be put together again first. Menus and lists have to stay apart.

import re
from typing import List

from .language_detection import letter_families

_SENTENCE_ENDERS = set(".!?。！？।…")
_BULLET_RE = re.compile(r"^(?:[-*•·▪●‣◦›»]|\d{1,3}[.)])(?:\s|$)")
# A closing quote or bracket and a colon end a line too: 「はい」, 【村長】, 村長：
_LINE_ENDERS = set("」』）】］〉》〕：")
_PUNCTUATION_RE = re.compile(r"[.!?。！？।…、，,،]")
_COMMAS = set("、，,،")
_LABEL_MIN_CHARS = 16

# Scripts without capital letters, which show in others whether a sentence goes on
_NO_SPACE = {"Hiragana", "Katakana", "Han"}
# まさか君が / ここに来るとは / 思わなかった: these endings lead on to the next line
_JAPANESE_GOES_ON = tuple("をにはがのとでへも")
_CASELESS = _NO_SPACE | {"Hangul", "Arabic", "Devanagari"}


def _written_in(text: str, families: set) -> bool:
    counts = letter_families(text)
    return bool(counts) and 2 * sum(n for f, n in counts.items() if f in families) >= sum(counts.values())


def _joiner(prev: str, last: str, line: str, longest: int, is_prose: bool, labels: bool):
    """What goes between prev and line if line continues it, else None. last is
    the final line in prev, longest the length of the longest line of the box."""
    if prev[-1] in _SENTENCE_ENDERS or prev[-1] in _LINE_ENDERS or prev.endswith(":"):
        return None
    if _BULLET_RE.match(line):
        return None
    if prev.endswith("-"):
        return ""
    if line[0].isalpha() and line[0].islower():
        return " "
    if _written_in(prev, _CASELESS) and _written_in(line, _CASELESS):
        space = "" if _written_in(prev, _NO_SPACE) or _written_in(line, _NO_SPACE) else " "
        # Wrapped lines are about as long as the box is wide; a menu has no punctuation
        full = len(last) >= max(6, 0.6 * longest)
        # もの / ひと are menu entries
        if not space and last.endswith(_JAPANESE_GOES_ON) and not re.fullmatch("(?![こそあど]の)[ぁ-ん]{2}", last):
            return space
        if last[-1] in _COMMAS or (is_prose and full) or (len(prev) >= 20 and not space):
            return space
        return None
    if prev.endswith(","):
        return " "
    # Wrapped label/title ending on a single capitalized word. Short lines are a
    # menu: New Game / Continue
    if (((labels and len(prev) >= _LABEL_MIN_CHARS) or is_prose) and line[0].isalpha() and line[0].isupper()
            and prev[-1].isalpha() and prev[-1].islower()
            and len(line.split()) == 1):
        return " "
    return None


def split_lines(text: str, labels: bool = True) -> List[str]:
    """The lines of text, with wrapped sentences put together. labels: also a
    label whose last word is on the second of two lines (it may be a menu, too)."""
    lines = [l.strip() for l in text.split("\n")]
    lines = [l for l in lines if l]
    if len(lines) <= 1:
        return lines
    longest = max(len(l) for l in lines)
    is_prose = bool(_PUNCTUATION_RE.search(text))
    merged = [lines[0]]
    for last, line in zip(lines, lines[1:]):
        prev = merged[-1]
        joiner = _joiner(prev, last, line, longest, is_prose, labels and len(lines) == 2)
        if joiner is None:
            merged.append(line)
        elif joiner == "" and prev.endswith("-"):
            merged[-1] = prev[:-1] + line
        else:
            merged[-1] = prev + joiner + line
    return merged


def is_caseless(text: str) -> bool:
    """Japanese, Chinese, Korean, Arabic or Hindi: no capitals that show whether a line goes on."""
    return _written_in(text, _CASELESS)


def join_wrapped_lines(text: str) -> str:
    return "\n".join(split_lines(text, labels=False)) if "\n" in text else text


def on_one_line(text: str) -> str:
    """All of the text in one line, for whatever reads only up to the first line break."""
    lines = split_lines(text, labels=False)
    out = lines[0] if lines else ""
    for line in lines[1:]:
        if not (_written_in(out, _NO_SPACE) and _written_in(line, _NO_SPACE)):
            out += " " + line
        elif out[-1] in _SENTENCE_ENDERS or out[-1] in _LINE_ENDERS:
            out += line
        else:
            # Entries of a menu must not run into one word
            out += "\u3000" + line
    return out
