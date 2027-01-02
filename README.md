<h1 align="center">Deckimasu</h1>

<p align="center"><b>Read Japanese games on your Steam Deck.</b><br>
A fork of <a href="https://github.com/cat-in-a-box/Decky-Translator">Decky Translator</a> that adds furigana and a pop-up dictionary to its translations.</p>

<p align="center">
<a href="https://github.com/JasonHiew/deckimasu/releases/latest/download/deckimasu.zip"><picture><source media="(prefers-color-scheme: light)" srcset="assets/readme/button-download-light.svg"><img height="58" alt="Download" src="assets/readme/button-download-dark.svg"></picture></a>
</p>

![A game line with furigana. The dictionary popup beside it has 帰ってこなかった selected and explains 帰ってくる, "to return; to come back"](assets/screenshots/dictionary.webp)

Decky Translator reads the text on your screen and puts a translation over it. Deckimasu keeps all of that and helps you read the Japanese itself: look up any word without leaving the game, then save it for later.

## What this fork adds

- **Dictionary.** Pick a text and look up its words, with readings, pitch accent, frequency and definitions. Conjugated words are found too: 帰ってこなかった gives 帰ってくる. It works like [Yomitan](https://github.com/yomidevs/yomitan) and takes the same dictionaries.
- **Furigana.** Switch from the translation to the Japanese, with readings above the kanji.
- **Look-ups in Live mode.** One button pauses the game and shows the Japanese, another switches language while you play.
- **Several actions per button.** A single, double or triple press and a hold can each do something different.
- **Saved words.** Keep a word with its sentence and your own note.
- **Send to phone.** Send a word or a whole text with [ntfy](guides/send-to-phone.md), and open it in your phone's dictionary.
- **quickmt.** A small, fast Japanese to English engine that works offline.
- **Incognito.** What you translate is not saved to the Deck.

## How to use it

Press <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/light/qam.svg"><img height="16" alt="the Quick Access button" src="assets/icons/dark/qam.svg"></picture>, go to <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/light/plug.svg"><img height="16" alt="the Decky tab" src="assets/icons/dark/plug.svg"></picture> and open **Deckimasu**. Before the first look-up, press <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/light/gear.svg"><img height="16" alt="Settings" src="assets/icons/dark/gear.svg"></picture> and choose **Dictionary → Install recommended**.

**Screenshot mode** translates one screen. Hold **L4** to translate, press **R1** for the Japanese, then choose a text with the D-pad and press **A** to look it up. You can also tap the text.

**Live mode** keeps translating while you play. The game keeps its buttons, so first give **Pause and look up** and **Switch language** a button in the menu:

<table>
<tr>
<td width="33%"><img src="assets/screenshots/live-translation.webp" alt="Live mode: a line of dialogue shown in English while the game runs"></td>
<td width="33%"><img src="assets/screenshots/live-paused.webp" alt="The game is paused and the same line is shown in Japanese with furigana"></td>
<td width="33%"><img src="assets/screenshots/live-dictionary.webp" alt="The dictionary popup explains 花火, fireworks, with its pitch accent"></td>
</tr>
<tr>
<td align="center">Play with the translation</td>
<td align="center">Pause to see the Japanese</td>
<td align="center">Press A to look up a word</td>
</tr>
</table>

<table>
<tr>
<td width="50%"><img src="assets/screenshots/buttons.webp" alt="Buttons page: L4 is used for Translate (hold), Pick words (double press) and Switch language (press)"></td>
<td width="50%"><img src="assets/screenshots/saved-words.webp" alt="Saved words page: three words with readings, one with a note and one marked as looked up"></td>
</tr>
<tr>
<td align="center">Three actions on one button</td>
<td align="center">Saved words</td>
</tr>
</table>

<sub>Pictures: the plugin running in Chromium over made-up game scenes.</sub>

More: [dictionary, saved words and all controls](guides/dictionary.md).

## Requirements

- Steam Deck (LCD or OLED) with [Decky Loader](https://github.com/SteamDeckHomebrew/decky-loader)
- Internet to download dictionaries and offline engines, and for the online engines

## Installation

Deckimasu is not in the Decky store.

1. [Download deckimasu.zip](https://github.com/JasonHiew/deckimasu/releases/latest/download/deckimasu.zip) to your Deck and don't unzip it
2. Press <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/light/qam.svg"><img height="16" alt="the Quick Access button" src="assets/icons/dark/qam.svg"></picture>, go to the Decky tab <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/light/plug.svg"><img height="16" alt="(plug icon)" src="assets/icons/dark/plug.svg"></picture> and click <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/light/gear.svg"><img height="16" alt="Settings" src="assets/icons/dark/gear.svg"></picture>
3. Turn on **Developer Mode** in the General tab
4. Open the Developer tab, choose **Install Plugin from ZIP file → Browse** and select *deckimasu.zip*

To update, install the newer zip the same way.

> [!NOTE]
> **Coming from Decky Translator?** Install Deckimasu and open it once. It moves your settings, models and saved translations over. Then uninstall Decky Translator, or both will react to the same buttons.

## Engines

You need one engine to read the text and one to translate it. Choose them on the Engines page.

| Reads the text | Works | Needs |
|---|---|---|
| [Chrome Screen AI](https://source.chromium.org/chromium/chromium/src/+/main:services/screen_ai/), the only one for Live mode | Offline | 120 MB, once |
| [RapidOCR](https://github.com/RapidAI/RapidOCR) | Offline | 75 MB, once |
| [Google Cloud Vision](https://cloud.google.com/vision) | Online | [API key](guides/google-cloud-key.md) |
| [Gemini Vision](https://ai.google.dev/gemini-api), translates too | Online | [API key](guides/gemini-key.md) |
| [OCR.space](https://ocr.space/) | Online | Nothing, has usage limits |

| Translates | Works | Needs |
|---|---|---|
| [quickmt](https://huggingface.co/quickmt/quickmt-ja-en), Japanese to English, fastest offline | Offline | 400 MB, once |
| [Sugoi V4](https://huggingface.co/JustFrederik/sugoi-v4-ja-en-ct2-int8), Japanese to English, better with game terms and slang | Offline | 285 MB, once |
| [NLLB-200](https://huggingface.co/facebook/nllb-200-distilled-1.3B), all languages | Offline | 1.4 GB, once |
| [Google Translate](https://translate.google.com/) | Online | Nothing |
| [Google Cloud Translation](https://cloud.google.com/translate) | Online | [API key](guides/google-cloud-key.md) |

## Questions and answers

**How much memory does it use?**<br>
About 400 MB for Chrome Screen AI and 300 MB for quickmt or Sugoi V4, freed after 10 minutes without a translation. NLLB-200 needs well over 1 GB. Set **From** to Japanese rather than auto-detect, or Chrome Screen AI loads every script and needs 550 to 600 MB.

**The text is read or translated badly.**<br>
Try another engine. If it also happens in the original Decky Translator, report it [there](https://github.com/cat-in-a-box/Decky-Translator/issues), otherwise [here](https://github.com/JasonHiew/deckimasu/issues).

**The translated text is too small.**<br>
Raise **Minimum text size** on the Look page.

**A dictionary download is slow or fails.**<br>
Some dictionary servers are slow at times. Try again later, or download the zip yourself and use **Import from file** on the Dictionary page.

**What does the name mean?**<br>
デッキ (*dekki*, Deck) + できます (*dekimasu*, "I can do it").

**How do I try my own changes?**<br>
[Deploy from a PC](guides/deploy-from-a-pc.md) over SSH.

## Credits

Deckimasu is built on **[Decky Translator](https://github.com/cat-in-a-box/Decky-Translator)** by cat-in-a-box. Screen capture, text recognition, translation, Live mode and the settings are their work. If you like it, please support them on [Ko-fi](https://ko-fi.com/alexanderdev).

<details>
<summary>Thanks to</summary>

From the original project:

- [Valve](https://www.valvesoftware.com/) for creating the Steam Deck - a beautiful device that makes projects like this possible
- [UGT (Universal Game Translator)](https://github.com/SethRobinson/UGT) by Seth Robinson for inspiration and the idea of using game translation as a language learning tool
- [Decky Loader](https://github.com/SteamDeckHomebrew/decky-loader) team for the plugin framework
- [Steam Deck Homebrew](https://github.com/SteamDeckHomebrew) community for their amazing plugins, which served as a great reference while building this one
- [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR), [RapidOCR](https://github.com/RapidAI/RapidOCR) and [MeKo-Christian](https://github.com/MeKo-Christian/paddleocr-onnx) for OCR engine, OCR models and ONNX model exports that make offline text recognition possible
- [Chromium project](https://www.chromium.org/) for the screen-ai library
- [Meta AI](https://ai.meta.com/) for the NLLB-200 translation model
- Sugoi V4's authors and [quickmt](https://huggingface.co/quickmt) for the Japanese to English models
- [OpenNMT/CTranslate2](https://github.com/OpenNMT/CTranslate2) for the inference engine and [JustFrederik](https://huggingface.co/JustFrederik) for int8 conversion
- [OCR.space](https://ocr.space/) for the free OCR API
- [Google](https://google.com/) for Vision, Translation and Gemini API
- [astral-sh/python-build-standalone](https://github.com/astral-sh/python-build-standalone) for the portable Python runtime
- [steam3d](https://github.com/steam3d) for the SteamOS UI icons
- And You. Yes, You

Added by this fork:

- [Yomitan](https://github.com/yomidevs/yomitan), whose lookup engine the dictionary is ported from
- [EDRDG](https://www.edrdg.org/) for JMdict and JMnedict, and [yomidevs/jmdict-yomitan](https://github.com/yomidevs/jmdict-yomitan) for the Yomitan builds
- [jiten.moe](https://jiten.moe/) for the frequency list
- [Kanjium](https://github.com/mifunetoshiro/kanjium) and Uros O. for the pitch accent data
- [ntfy](https://ntfy.sh/) for push notifications and [Shirabe Jisho](https://apps.apple.com/app/id1005203380) for the phone lookups

</details>

<details>
<summary>Third-party dependencies and licenses</summary>

This plugin uses the following third-party components. None of the heavy models are bundled; they're downloaded on demand. The one bundled file is the small Kanjium pitch accent dictionary (1 MB).

### Dictionaries

Installed from the Dictionary page. The lookup engine (deinflection rules, text normalization, furigana and structured-content rendering) is ported from [Yomitan](https://github.com/yomidevs/yomitan) (GPL-3.0-or-later).

| Component | Source | License |
|-----------|--------|---------|
| JMdict, JMnedict | [EDRDG](https://www.edrdg.org/) via [jmdict-yomitan](https://github.com/yomidevs/jmdict-yomitan) | CC BY-SA 4.0 |
| Jiten frequency list | [jiten.moe](https://jiten.moe/other) | CC BY-SA 4.0 |
| Kanjium pitch accents (bundled) | [Kanjium](https://github.com/mifunetoshiro/kanjium) `accents.txt`, provided by Uros O. through his free database; converted with `tools/build-kanjium-pitch.py` | CC BY-SA 4.0 |

### Chrome Screen AI library

The default on-device OCR engine that provides very impressive results. 
The shared library libchromescreenai.so and its TFLite models are pulled from Google's CIPD server on demand.

| Component | Source | License |
|-----------|--------|---------|
| libchromescreenai.so + TFLite models | [chromium/third_party/screen-ai](https://source.chromium.org/chromium/chromium/src/+/main:services/screen_ai/) via CIPD | BSD-3-Clause (Chromium) |

### RapidOCR Models (PP-OCRv5)

On-device OCR alternative. Based on [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) models (Apache 2.0), exported to ONNX format.

- Text Detection + Chinese Recognition: [MeKo-Christian/paddleocr-onnx](https://github.com/MeKo-Christian/paddleocr-onnx)
- Chinese Dictionary + per-language Recognition models: [monkt/paddleocr-onnx](https://huggingface.co/monkt/paddleocr-onnx) (Apache 2.0)
- Text Classifier: [SWHL/RapidOCR](https://huggingface.co/SWHL/RapidOCR) (Apache 2.0)

| File | Purpose |
|------|---------|
| ch_PP-OCRv5_mobile_det.onnx | Text detection model (shared across all languages) |
| ch_rec.onnx + ch_dict.txt | Chinese/Japanese/English recognition |
| english_rec.onnx + english_dict.txt | English recognition |
| latin_rec.onnx + latin_dict.txt | Latin script (French, German, Spanish, etc.) |
| eslav_rec.onnx + eslav_dict.txt | East Slavic (Russian, Ukrainian) |
| korean_rec.onnx + korean_dict.txt | Korean recognition |
| greek_rec.onnx + greek_dict.txt | Greek recognition |
| thai_rec.onnx + thai_dict.txt | Thai recognition |
| ch_ppocr_mobile_v2.0_cls_infer.onnx | Text direction classifier |

### quickmt ja-en Translation Model

Used for fast offline Japanese → English translation. Downloaded on demand from Hugging Face, at a pinned revision.

| Component | Source | License |
|-----------|--------|---------|
| quickmt ja-en (CTranslate2, 200M parameters) | [quickmt/quickmt-ja-en](https://huggingface.co/quickmt/quickmt-ja-en) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

### NLLB-200 Translation Model

Used for offline translation. Downloaded on demand from Hugging Face.

| Component | Source | License |
|-----------|--------|---------|
| NLLB-200 1.3B distilled (CT2 int8 conversion) | [JustFrederik/nllb-200-distilled-1.3B-ct2-int8](https://huggingface.co/JustFrederik/nllb-200-distilled-1.3B-ct2-int8) | CC-BY-NC 4.0 (Meta NLLB-200, **non-commercial use only**) |

The NLLB-200 weights are licensed by Meta for non-commercial use. The plugin does not redistribute them — the user downloads them directly from Hugging Face on demand.

### Japanese to English models

Downloaded from Hugging Face on demand by the user, not redistributed by the plugin.

| Component | Source | License |
|-----------|--------|---------|
| quickmt ja-en | [quickmt/quickmt-ja-en](https://huggingface.co/quickmt/quickmt-ja-en) | See the model page |
| Sugoi V4 (CT2 int8 conversion) | [JustFrederik/sugoi-v4-ja-en-ct2-int8](https://huggingface.co/JustFrederik/sugoi-v4-ja-en-ct2-int8) | Not specified |

### PipeWire capture helper

The helper that captures the game for Live mode is [in this repository](native) and uses libpipewire (MIT).

### Python Packages (from PyPI)

| Package | License | Purpose |
|---------|---------|---------|
| Pillow==11.2.1 | MIT-CMU | Image processing for screenshot handling |
| requests==2.32.3 | Apache 2.0 | HTTP library for API calls |
| urllib3==2.4.0 | MIT | HTTP client (dependency of requests) |
| rapidocr>=3.6.0 | Apache 2.0 | OCR engine that runs the PP-OCRv5 ONNX models |
| onnxruntime>=1.7.0 | MIT | ONNX model inference runtime |
| ctranslate2>=4.5.0 | MIT | Inference engine for the NLLB-200 model |
| sentencepiece>=0.2.0 | Apache 2.0 | Tokenizer used by NLLB-200 |
| protobuf>=6.33.1 | BSD-3-Clause | Used by Chrome Screen AI for the inference protocol |

### Bundled Python Runtime

A portable Python 3.13 interpreter is bundled so the plugin works on distros where the system Python doesn't match (Bazzite, etc.). 
Pulled from [astral-sh/python-build-standalone](https://github.com/astral-sh/python-build-standalone), SHA256-verified in CI.

| Component                              | License                                                                     |
|----------------------------------------|-----------------------------------------------------------------------------|
| CPython 3.13 (python-build-standalone) | PSF-2.0, plus various component licenses (see python-build-standalone repo) |

### Web Fonts

Loaded from CDN on demand for the translated text overlay. Not bundled in the plugin.

| Source                                                                                                                                         | License                     |
|------------------------------------------------------------------------------------------------------------------------------------------------|-----------------------------|
| [Google Fonts](https://fonts.google.com/) (Open Sans, Montserrat, Noto Sans, Lexend, Atkinson Hyperlegible Next, Andika, etc.)                 | SIL Open Font License (OFL) |
| [OpenDyslexic](https://opendyslexic.org/) (via [`@fontsource/opendyslexic`](https://www.npmjs.com/package/@fontsource/opendyslexic) on jsDelivr) | SIL Open Font License (OFL) |

</details>
