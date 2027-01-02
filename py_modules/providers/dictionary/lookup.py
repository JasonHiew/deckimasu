# providers/dictionary/lookup.py
# Yomitan-style term lookup: scan forward from a character, try every prefix
# (longest first) through text-variant preprocessing and rule deinflection,
# match the candidates against the enabled dictionaries, then group results by
# term+reading and rank them the way Yomitan's translator does.

import logging
import time

from . import japanese
from .deinflector import Deinflector

logger = logging.getLogger(__name__)

DEFAULT_SCAN_LENGTH = 16
DEFAULT_MAX_RESULTS = 32

# Characters skipped while scanning (OCR line breaks inside a box, spacing)
_SKIP_CHARS = set(" \t\r\n　")

_NO_FREQUENCY = float("inf")

# What follows 来 decides how it is read; the dictionary form only gives く (来る).
# Longest prefix wins, and anything not listed is き (来た, 来て, 来ます, 来なさい)
_KURU_READINGS = {
    "る": "く", "れば": "く", "べ": "く",
    "れ": "こ", "ない": "こ", "なか": "こ", "なく": "こ", "なけ": "こ", "なき": "こ",
    "い": "こ", "よ": "こ", "ら": "こ", "さ": "こ", "ず": "こ", "ぬ": "こ", "ん": "こ", "まい": "こ",
}

# Particles a set phrase can end in (今日は, 今晩は); see LookupEngine.annotate
_PARTICLES = set("はがをにでともへの")

# Endings that 行く and 行う share: 行った is いった, and おこなった after を (会議を行った)
_IKU_ENDINGS = ("った", "って", "っち", "っと")


def _without_okonau(entries, surface, before):
    """The entries without 行う where the text most likely has 行く."""
    if surface[:1] != "行" or surface[1:3] not in _IKU_ENDINGS or before == "を":
        return entries
    return [e for e in entries if e["term"] not in ("行う", "行なう")] or entries


def _kuru_reading(following):
    return _KURU_READINGS.get(following[:2]) or _KURU_READINGS.get(following[:1]) or "き"


def _is_katakana(text):
    return bool(text) and all("\u30a0" <= ch <= "\u30ff" for ch in text)


def _name_kana(entry):
    """Kana readings an entry gives as its definition (JMnedict names), or an empty set."""
    if entry["reading"] != entry["term"]:
        return set()
    return {g for d in entry["definitions"] for g in d["glossary"]
            if isinstance(g, str) and g and all(japanese.is_code_point_kana(ord(ch)) for ch in g)}


class _Deinflection:
    __slots__ = ("original_text", "transformed_text", "deinflected_text", "conditions",
                 "processor_chains", "inflection_chain")

    def __init__(self, original_text, transformed_text, deinflected_text, conditions,
                 processor_chains, inflection_chain):
        self.original_text = original_text
        self.transformed_text = transformed_text
        self.deinflected_text = deinflected_text
        self.conditions = conditions
        self.processor_chains = processor_chains
        self.inflection_chain = inflection_chain


class LookupEngine:
    def __init__(self, store, deinflector=None):
        self._store = store
        self._deinflector = deinflector or Deinflector()

    # Public API

    def lookup(self, text, offset=0, scan_length=DEFAULT_SCAN_LENGTH, max_results=DEFAULT_MAX_RESULTS):
        """
        Looks up the word starting at text[offset].
        Returns {matchStart, matchEnd, entries, elapsedMs}; matchStart/End index into text.
        """
        started = time.perf_counter()
        offset = max(0, min(offset, len(text)))

        # Collapse skippable characters, remembering where each kept one came from
        scan_chars = []
        source_index = []
        for i in range(offset, len(text)):
            c = text[i]
            if c in _SKIP_CHARS:
                continue
            scan_chars.append(c)
            source_index.append(i)
            if len(scan_chars) >= scan_length:
                break
        scan_text = "".join(scan_chars)

        result = {"matchStart": offset, "matchEnd": offset, "entries": [], "elapsedMs": 0}
        if not scan_text or not japanese.is_code_point_japanese(ord(scan_text[0])):
            result["elapsedMs"] = round((time.perf_counter() - started) * 1000, 1)
            return result

        entries, match_length = self.find_terms(scan_text, max_results)
        if entries and match_length > 0:
            result["matchStart"] = source_index[0]
            result["matchEnd"] = source_index[match_length - 1] + 1
        result["entries"] = entries
        result["elapsedMs"] = round((time.perf_counter() - started) * 1000, 1)
        return result

    def annotate(self, text):
        """
        Furigana for running text: greedy longest dictionary match at each position,
        reading from the best-ranked entry. Returns [[text, ruby], ...] covering text
        exactly; ruby is '' where there is none. No tokenizer, so readings of words
        with several readings and of names can be wrong.
        """
        out = []

        def emit(seg_text, ruby=""):
            if not seg_text:
                return
            if not ruby and out and not out[-1][1]:
                out[-1][0] += seg_text
            else:
                out.append([seg_text, ruby])

        for line_no, line in enumerate(text.split("\n")):
            if line_no:
                emit("\n")
            i = 0
            while i < len(line):
                c = line[i]
                window = line[i:i + DEFAULT_SCAN_LENGTH]
                if (not japanese.is_code_point_japanese(ord(c))
                        or not any(japanese.is_code_point_kanji(ord(ch)) for ch in window)):
                    emit(c)
                    i += 1
                    continue
                res = self.lookup(line, i, max_results=4)
                end = res["matchEnd"]
                surface = line[i:end]
                # A particle and the start of the next word can look like a word of their
                # own (は行 in 電車は行った). The word that runs on wins
                if (end - i > 1 and (c in _PARTICLES or c in "かなや") and japanese.is_code_point_kanji(ord(line[i + 1]))
                        and self.lookup(line, i + 1, max_results=4)["matchEnd"] > end):
                    emit(c)
                    i += 1
                    continue
                # Set phrases that swallow a particle (今日は こんにちは) win the longest
                # match; take the word without the particle when it is far more common
                if (res["entries"] and len(surface) > 1 and surface[-1] in _PARTICLES
                        and surface[:-1].strip()):
                    shorter = self.lookup(line[:end - 1], i, max_results=4)
                    if (shorter["entries"] and shorter["matchEnd"] == end - 1
                            and self._best_rank(shorter["entries"]) < self._best_rank(res["entries"])):
                        res, end, surface = shorter, end - 1, line[i:end - 1]
                if not res["entries"] or end <= i or any(ch in _SKIP_CHARS for ch in surface):
                    emit(c)
                    i += 1
                    continue
                if self._name_reading(res["entries"], surface) is not None:
                    # The name dictionary has an entry for almost any run of kanji.
                    # Do not let one cut a word in half (明日来 in 明日来ます)
                    split = self._word_before_split(line, i, end)
                    if split:
                        res, end = split
                        surface = line[i:end]
                for seg_text, ruby in self._align_furigana(
                        _without_okonau(res["entries"], surface, line[i - 1:i]), surface):
                    emit(seg_text, ruby)
                i = end
        return out

    @staticmethod
    def _written_rank(entry):
        """Best frequency rank of the word as written with kanji. Jiten marks ranks
        of the kana spelling with ㋕ (彼 as あれ is common only in kana), and those
        say nothing about how text written in kanji is read."""
        ranks = [f["order"] for f in entry["frequencies"]
                 if isinstance(f.get("order"), (int, float)) and "㋕" not in str(f.get("displayValue", ""))]
        return min(ranks) if ranks else _NO_FREQUENCY

    @classmethod
    def _best_rank(cls, entries):
        longest = max(e["matchLength"] for e in entries)
        return min(cls._written_rank(e) for e in entries if e["matchLength"] == longest)

    def _word_before_split(self, line, start, end):
        """(lookup result, end) of a shorter word at start after which another word
        runs past end, or None when nothing is cut in half there."""
        for mid in range(end - 1, start, -1):
            first = self.lookup(line[:mid], start, max_results=4)
            if first["matchEnd"] != mid or self._name_reading(first["entries"], line[start:mid]) is not None:
                continue
            if self.lookup(line, mid, max_results=4)["matchEnd"] > end:
                return first, mid
        return None

    @staticmethod
    def _best_entry(entries, surface):
        """The entry whose reading goes over the matched text."""
        longest = max(e["matchLength"] for e in entries)
        full = [e for e in entries if e["matchLength"] == longest]
        # Among entries written like the text, the most common written form; ties
        # keep the lookup's own order
        same = [e for e in full if e["term"][:1] == surface[:1]] or full
        # Entries without a reading are links to another spelling, or names
        name_dicts = {d["dictionary"] for e in same if _name_kana(e) for d in e["definitions"]}
        with_reading = [e for e in same if e["reading"] != e["term"]
                        # 田中 as ティエンジョン is a place in China, not たなか
                        and not (_is_katakana(e["reading"])
                                 and all(d["dictionary"] in name_dicts for d in e["definitions"]))]
        return min(with_reading or [e for e in same if e["reading"] == e["term"]] or same,
                   key=LookupEngine._written_rank)

    @classmethod
    def _name_reading(cls, entries, surface):
        """The reading when only the name dictionary knows the matched text: JMnedict
        lists it as the definition. '' when it gives several, because their order
        says nothing (鈴木 starts with すすき). None when it is not such a name."""
        entry = cls._best_entry(entries, surface)
        if entry["reading"] != entry["term"]:
            return None
        kana = _name_kana(entry)
        if not kana:
            return None
        return kana.pop() if len(kana) == 1 and entry["term"] == surface else ""

    @classmethod
    def _align_furigana(cls, entries, surface):
        """Lays the best entry's furigana over the matched text. Inflected endings
        that differ from the dictionary form are left without ruby."""
        has_kanji = any(japanese.is_code_point_kanji(ord(ch)) for ch in surface)
        if not has_kanji:
            return [[surface, ""]]
        entry = cls._best_entry(entries, surface)
        furigana = entry["furigana"]
        name_reading = cls._name_reading(entries, surface)
        if name_reading:
            furigana = japanese.distribute_furigana(entry["term"], name_reading)
        is_kuru = entry["term"].endswith("来る") and entry["reading"].endswith("くる")
        segments, pos = [], 0
        for seg_text, ruby in furigana:
            if surface.startswith(seg_text, pos):
                if is_kuru and seg_text == "来":
                    ruby = _kuru_reading(surface[pos + 1:])
                elif ruby == japanese.convert_katakana_to_hiragana(seg_text):
                    ruby = ""  # の over ノ says nothing
                segments.append([seg_text, ruby])
                pos += len(seg_text)
            else:
                break
        if pos < len(surface):
            segments.append([surface[pos:], ""])
        return segments

    def find_terms(self, text, max_results=DEFAULT_MAX_RESULTS):
        """Returns (grouped_entries, longest_matched_source_length)."""
        handles = self._store.enabled_handles()
        term_dicts = [h for h in handles if h.info.get("counts", {}).get("terms")]
        meta_dicts = [h for h in handles if h.info.get("counts", {}).get("termMeta")]
        if not term_dicts:
            return [], 0

        deinflections = self._get_deinflections(text)
        by_text = {}
        for d in deinflections:
            by_text.setdefault(d.deinflected_text, []).append(d)

        # (dict_index, row id) -> [dict_index, handle, row, best deinflection, inflection chains]
        matches = {}
        for dict_index, handle in enumerate(term_dicts):
            try:
                rows = handle.find_terms(by_text.keys())
            except Exception as e:
                logger.error(f"Lookup failed in dictionary '{handle.title}': {e}")
                continue
            for row in rows:
                pos_flags = self._deinflector.condition_flags_from_parts_of_speech(row["rules"])
                keys = {row["expression"], row["reading"]}
                for key in keys:
                    for d in by_text.get(key, ()):
                        if not Deinflector.conditions_match(d.conditions, pos_flags):
                            continue
                        mkey = (dict_index, row["id"])
                        existing = matches.get(mkey)
                        if existing is None:
                            matches[mkey] = [dict_index, handle, row, d, {d.inflection_chain}]
                            continue
                        best = existing[3]
                        if self._deinflection_rank(d) < self._deinflection_rank(best):
                            existing[3] = d
                            existing[4] = {d.inflection_chain}
                        elif len(d.original_text) == len(best.original_text):
                            existing[4].add(d.inflection_chain)

        if not matches:
            return [], 0

        groups = self._group(matches.values())
        self._attach_meta(groups, meta_dicts)

        groups.sort(key=self._group_sort_key)
        groups = groups[:max_results]
        match_length = max(g["_maxOriginalLength"] for g in groups)
        return [self._finalize(g) for g in groups], match_length

    # Deinflection

    def _get_deinflections(self, text):
        deinflections = []
        cache = {}
        for length in range(len(text), 0, -1):
            raw = text[:length]
            for source, chains in japanese.get_text_variants(raw, cache).items():
                for deinflected, conditions, trace in self._deinflector.transform(source):
                    deinflections.append(_Deinflection(raw, source, deinflected, conditions, chains, trace))
        return deinflections

    @staticmethod
    def _shortest(chains):
        return min((len(c) for c in chains), default=0)

    def _deinflection_rank(self, d):
        # Longer source text wins, then fewer text-processing steps, then fewer inflections
        return (-len(d.original_text), self._shortest(d.processor_chains), len(d.inflection_chain))

    # Grouping and ranking

    def _group(self, matches):
        groups = {}
        for dict_index, handle, row, d, chains in matches:
            key = (row["expression"], row["reading"])
            g = groups.get(key)
            if g is None:
                g = {
                    "term": row["expression"],
                    "reading": row["reading"],
                    "_maxOriginalLength": 0,
                    "_processorChain": 99,
                    "_inflectionChain": 99,
                    "_exactMatch": 0,
                    "_dictIndex": dict_index,
                    "_score": row["score"],
                    "_inflections": set(),
                    "_sourceText": d.transformed_text,
                    "termTags": {},
                    "definitions": [],
                }
                groups[key] = g
            orig_len = len(d.original_text)
            if orig_len > g["_maxOriginalLength"]:
                g["_maxOriginalLength"] = orig_len
                g["_sourceText"] = d.transformed_text
                g["_processorChain"] = 99
                g["_inflectionChain"] = 99
                g["_inflections"] = set()
            if orig_len == g["_maxOriginalLength"]:
                g["_processorChain"] = min(g["_processorChain"], self._shortest(d.processor_chains))
                g["_inflectionChain"] = min(g["_inflectionChain"], min(len(c) for c in chains))
                g["_inflections"].update(chains)
                if row["expression"] == d.deinflected_text:
                    g["_exactMatch"] = 1
            g["_dictIndex"] = min(g["_dictIndex"], dict_index)
            g["_score"] = max(g["_score"], row["score"])

            tags = handle.tags()
            for t in row["termTags"]:
                g["termTags"].setdefault(t, self._tag(tags, t))
            g["definitions"].append({
                "dictionary": handle.title,
                "_dictIndex": dict_index,
                "_rowId": row["id"],
                "score": row["score"],
                "sequence": row["sequence"],
                "tags": [self._tag(tags, t) for t in row["defTags"]],
                "glossary": row["glossary"],
                "isForms": "forms" in row["defTags"],
            })
        return list(groups.values())

    @staticmethod
    def _tag(tags, name):
        t = tags.get(name)
        if t is None:
            return {"name": name, "category": "", "notes": "", "order": 0}
        return {"name": name, "category": t["category"], "notes": t["notes"], "order": t["order"]}

    @staticmethod
    def _group_sort_key(g):
        return (
            -g["_maxOriginalLength"],
            g["_processorChain"],
            g["_inflectionChain"],
            -g["_exactMatch"],
            tuple(sorted(g["_freqOrders"])) + (_NO_FREQUENCY,),
            g["_dictIndex"],
            -g["_score"],
            -len(g["term"]),
            g["term"],
        )

    # Frequency / pitch metadata

    def _attach_meta(self, groups, meta_dicts):
        terms = {g["term"] for g in groups}
        for g in groups:
            g["frequencies"] = []
            g["pitches"] = []
            # All ranks from the first frequency dictionary, best first. Comparing
            # the whole list breaks ties such as Jiten giving 昨日 rank 381 for
            # both readings but ranking the kana spelling きのう far above さくじつ.
            g["_freqOrders"] = []

        by_term = {}
        for g in groups:
            by_term.setdefault(g["term"], []).append(g)

        primary_freq_dict = None
        for handle in meta_dicts:
            try:
                rows = handle.find_term_meta(terms)
            except Exception as e:
                logger.error(f"Metadata lookup failed in '{handle.title}': {e}")
                continue
            occurrence_based = handle.info.get("index", {}).get("frequencyMode") == "occurrence-based"
            for expression, mode, data in rows:
                for g in by_term.get(expression, ()):
                    if mode == "freq":
                        freq = self._parse_frequency(data, g["reading"])
                        if freq is None:
                            continue
                        value, display = freq
                        # Smaller is more common; a list of counts is the other way round
                        order = -value if occurrence_based and isinstance(value, (int, float)) else value
                        g["frequencies"].append({"dictionary": handle.title, "value": value, "displayValue": display,
                                                 "order": order})
                        if primary_freq_dict in (None, handle.id) and isinstance(value, (int, float)):
                            primary_freq_dict = handle.id
                            g["_freqOrders"].append(order)
                    elif mode == "pitch":
                        if isinstance(data, dict) and data.get("reading") == g["reading"]:
                            positions = [p.get("position") for p in data.get("pitches", []) if isinstance(p, dict)]
                            if positions:
                                g["pitches"].append({"dictionary": handle.title, "positions": positions})

    @staticmethod
    def _parse_frequency(data, reading):
        # Reading-specific entries only apply to that reading; bare values apply to all
        if isinstance(data, dict) and "reading" in data:
            if data["reading"] != reading:
                return None
            data = data.get("frequency")
        if isinstance(data, dict):
            value = data.get("value")
            return value, str(data.get("displayValue", value))
        if isinstance(data, (int, float)):
            return data, str(data)
        if isinstance(data, str):
            return None, data
        return None

    # Output

    def _finalize(self, g):
        definitions = sorted(g["definitions"], key=lambda d: (d["isForms"], d["_dictIndex"], -d["score"], d["_rowId"]))
        for d in definitions:
            del d["_dictIndex"]
            del d["_rowId"]

        inflections = []
        for chain in sorted(g["_inflections"], key=len):
            if chain:
                inflections.append([self._deinflector.describe(t) for t in chain])

        return {
            "term": g["term"],
            "reading": g["reading"],
            "furigana": japanese.distribute_furigana(g["term"], g["reading"]),
            "matchLength": g["_maxOriginalLength"],
            "sourceText": g["_sourceText"],
            "inflections": inflections,
            "termTags": sorted(g["termTags"].values(), key=lambda t: (t["order"], t["name"])),
            "frequencies": g["frequencies"],
            "pitches": g["pitches"],
            "definitions": definitions,
        }
