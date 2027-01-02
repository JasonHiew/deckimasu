# Deckimasu

**A fork of [Decky Translator](https://github.com/cat-in-a-box/Decky-Translator) tuned for learning Japanese.**

**デッキます (Deckimasu)** is デッキ (*dekki*, Deck) folded into できます (*dekimasu*, "I can do it"): with it, you can read the game. It started out as decky-ocr-notify; links to the old name still redirect here.

*Why not Yomideck?* That was the other finalist, and a close one: 読み (*yomi*, "reading") plus Deck, and a nod to [Yomitan](https://github.com/yomidevs/yomitan), the browser dictionary this fork's popup is modelled on (lookups, deinflection, frequency and pitch dictionaries all follow how Yomitan does them). Deckimasu won for being a whole Japanese word you can say, and for saying what the plugin is for: being able to read.

Decky Translator is a [Decky Loader](https://github.com/SteamDeckHomebrew/decky-loader) plugin by cat-in-a-box that captures your Steam Deck screen, recognizes the text with OCR, translates it and shows the result in an overlay. All of that comes from the original project. This fork adds a Yomitan-style dictionary on top, so you can read Japanese games and look up words without leaving them, plus ways to send words to your phone or save them for later.

## What this fork adds

- **Dictionary lookup on the overlay.** Tap a text box (or press A on it) to open its text in a Yomitan-style popup with readings, furigana, definitions, frequency ranks and conjugation (食べさせられなかった → 食べる).
- **Pitch accent graphs.** Each word shows its accent the way most dictionaries draw it: high and low dots joined by lines, with a hollow dot for the following particle and the pattern name (平板, 頭高, 中高, 尾高).
- **Bookmarks.** ☆ Save a word (or press A) to look it up later. The Saved words page reopens it in the sentence it came from, and lets you add a note, mark it looked up and delete it.
- **Send to phone with ntfy.** Send a whole text box, or just one word in its dictionary form. Tapping a word notification opens it in a phone dictionary such as Shirabe Jisho.
- **Saved translations open in the dictionary.** Engines → View saved translations: tap an entry or press A to look up words in its original text.
- **Furigana on the original text.** R1, or a button of your choice, shows the original text with readings above the kanji, and so does the dictionary popup. They are picked from the installed dictionaries (Dictionary → Help with reading).
- **Fast offline Japanese → English** with [quickmt ja-en](https://huggingface.co/quickmt/quickmt-ja-en): no web service, so no rate limits, and quick enough for Live mode.
- **Incognito mode.** Nothing about what you read is written to the Deck: new translations stay in memory, caption text stays out of the logs, and saving a bookmark asks twice.
- **Minimum text size.** Small print is enlarged and larger text stays as it is, and no text covers another.
- **Full controller navigation** of the overlay and the dictionary, with the D-pad or either stick.
- **One-step dictionary install:** JMdict, JMnedict, Jiten frequency and a bundled Kanjium pitch accent dictionary. Any other Yomitan dictionary can be added from a .zip.
- **Deploy from a PC** to the Deck over SSH, staying in Game Mode.

Translation itself, Live mode, the engines and the settings page come from Decky Translator 1.0.0.

## Screenshots

Tap a text box on the overlay to look its words up, with pitch accent graphs, frequency ranks and definitions:

![The dictionary popup over a game: 拭う with its reading, two pitch accent graphs (中高 and 平板), Jiten frequency ranks, a Saved bookmark and JMdict definitions](assets/screenshots/overlay-dictionary.jpg)

<table>
  <tr>
    <td width="34%"><img src="assets/screenshots/bookmarks-tab.png" alt="Saved words: saved words with readings, a note, and buttons to mark looked up, edit the note and delete"></td>
    <td><img src="assets/screenshots/bookmark-dictionary.png" alt="A bookmark opened in the full-screen dictionary, in the sentence it was saved from"></td>
  </tr>
  <tr>
    <td align="center">Saved words</td>
    <td align="center">A bookmark reopened in its original sentence</td>
  </tr>
</table>

<table>
  <tr>
    <td><img src="assets/screenshots/cached-translations.png" alt="All Cached Translations: Japanese source sentences with their English translations"></td>
    <td><img src="assets/screenshots/cached-translation-dictionary.png" alt="A cached translation opened in the dictionary, looking up 先端"></td>
  </tr>
  <tr>
    <td align="center">Cached translations</td>
    <td align="center">Opened in the dictionary</td>
  </tr>
</table>

## Requirements

- Steam Deck (LCD or OLED)
- [Decky Loader](https://github.com/SteamDeckHomebrew/decky-loader) installed
- Internet for web-based OCR/translation providers and for the first download of dictionaries and offline models
- For send to phone: the [ntfy](https://ntfy.sh/) app on your phone and a topic to send to

## Installation

This fork is not in the Decky plugin store. Install it from its release zip:

1. **Download [`deckimasu.zip`](https://github.com/JasonHiew/deckimasu/releases/latest/download/deckimasu.zip)** from the [latest release](https://github.com/JasonHiew/deckimasu/releases/latest). Don't unzip it.
2. **Get it onto the Deck**, for example into Downloads: download it there with a browser in Desktop Mode, or copy it from a PC with `scp deckimasu.zip deck@<deck-ip>:~/Downloads/`.
3. Press <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/light/qam.svg"><img height="16" alt="QAM" src="assets/icons/dark/qam.svg"></picture>, open the Decky tab <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/light/plug.svg"><img height="16" alt="Decky" src="assets/icons/dark/plug.svg"></picture> and open its settings <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/light/gear.svg"><img height="16" alt="Settings" src="assets/icons/dark/gear.svg"></picture>.
4. In **General**, turn on **Developer Mode**. Then open **Developer** → **Install Plugin from ZIP file** → **Browse**, and pick `deckimasu.zip`.

On install Decky downloads the plugin's dependencies, the same ones Decky Translator uses.

- **To update**, install the newer release zip the same way. Deckimasu is not in the Decky store, and has its own name, so the store never replaces it.
- **Coming from Decky Translator, or from this fork before 1.0** (when it still installed as "Decky Translator"): install Deckimasu, open it once, then **uninstall Decky Translator** in Decky's settings. On its first start Deckimasu moves your settings, dictionaries, downloaded models, bookmarks and cached translations over from Decky Translator's folder (a move, not a copy, so no extra space). Until you uninstall Decky Translator both plugins react to the same buttons.
- To try changes from source, [deploy from a PC](#updating-the-deck-from-a-pc) instead.

## Using it

1. Open the plugin, choose **Screenshot** or **Live**, and press **Translate** or **Start Live**. Or hold **L4** in the game, and hold it again to close. All settings are behind the gear button; the button to hold is on the Buttons page.
2. Tap a text box on the overlay, or pick it with the D-pad and press A, to open it in the dictionary. In Live the game keeps the controller: give **Pause and look up** a button in the menu (Pick words on the Buttons page). It pauses the game and shows the original text with furigana, the D-pad and A open the dictionary, and B plays on. Under **Look → Live → Original text** the original can also be shown all the time. Give **Switch language** a button as well, and it changes between the original and the translation while you play.
3. In the dictionary, tap any character to look up the longest word starting there.

## Dictionary

The popup shows the box's recognized text at the top; tap a character to look up from there. Results show readings, furigana, pitch accent, frequency ranks and definitions. Tapping a word inside a definition looks it up too (Back returns).

- **Install dictionaries** from the Dictionary page of the settings in one step: JMdict (English), JMnedict (names), Jiten frequency and Kanjium pitch accents. That is about 35 MB to download and 230 MB on disk. The Kanjium pitch dictionary ships inside the plugin, so it installs without downloading. Other Yomitan-format dictionaries can be added from a [.zip file](#installing-a-dictionary-from-a-zip) or a URL.
- Dictionaries can be reordered, disabled, deleted and updated. Updatable ones are checked automatically (weekly by default). Downloads show their size, speed and time left, and retry if the connection stalls.
- **Help with reading** (Dictionary page): **Romaji** adds romaji under each reading and under the pitch graph's syllables, and **Hiragana and katakana chart** opens a kana table with romaji.
- **Pitch accent** is drawn as a graph under the word: a dot per mora, high or low, joined by lines so each rise or drop is a diagonal. The hollow dot after the word is the following particle (が, は). It tells 平板 (stays high: はし [0] 端) from 尾高 (drops onto the particle: はし [2] 橋). The number is the mora the pitch drops after.

### Installing a dictionary from a .zip

Any dictionary made for [Yomitan](https://github.com/yomidevs/yomitan) works: term dictionaries (definitions), frequency lists and pitch accent dictionaries. Collections of them include the [learnjapanese.moe Yomitan guide](https://learnjapanese.moe/yomichan) and [MarvNC's yomitan-dictionaries](https://github.com/MarvNC/yomitan-dictionaries). For example, the guide's Pitch Accent folder has アクセント辞典v2, which covers more words than Kanjium.

1. **Get the .zip onto the Deck**, into the Downloads folder (`/home/deck/Downloads`). Don't unzip it. Either:
   - in Desktop Mode, download it with a browser, which saves to Downloads; or
   - from a PC on the same network, copy it over SSH (the same setup as [deploying from a PC](#updating-the-deck-from-a-pc)):
     ```bash
     scp "アクセント辞典v2.zip" deck@192.168.0.42:~/Downloads/
     ```
2. Open the settings' **Dictionary** page → **Import from file**, and pick the .zip. The file picker opens in Downloads.
3. Wait for the import to finish (progress is shown at the top). The new dictionary is used in lookups straight away.

If the dictionary has a direct download link, **Install from a link** does the same without copying a file. Links to a dictionary's index `.json` also enable automatic updates.

With more than one pitch dictionary installed, each accent is drawn once even if several dictionaries list it. Reorder, disable or delete dictionaries by selecting them in the list.

### Bookmarks

Press **☆ Save** on an entry (or A with a controller) to save the word. It turns into ★ Saved; press it again to remove it.

The **Saved words** page lists them. The bookmark button in the plugin's menu opens it:

- **Open:** tap a word or press A to open it in the dictionary, in the sentence it was saved from.
- **✓ Looked up:** marks it done (struck through). ↩ undoes it. "Hide looked-up words" hides them.
- **✎ Note:** add or edit a note.
- **🗑 Delete:** one word, or **Delete looked-up words** for all done ones at once (press twice to confirm).
- **Add a word:** type a word to save it without a lookup.

Bookmarks are stored separately from the translation cache, with their own copy of the sentence, so clearing cached translations does not affect them.

### Controller

Each action on the Buttons page can be set to a single press, a double press, a triple press or a hold, in the list beside its button. One button can have several actions that way, for example hold L4 to translate and press L4 to switch the language.

Controller navigation can be turned off under Buttons → Controller navigation (useful if the game reacts to the buttons). The sticks work like the D-pad and repeat while held.

| Where | Button | Action |
|-------|--------|--------|
| Overlay | D-pad or either stick | Pick a text box |
| Overlay | A | Open the dictionary for the picked box |
| Overlay | L1 | Hide or show all translations, to see the game underneath (also the Hide button) |
| Overlay | R1, or the button chosen for Switch language | Switch the boxes between original and translated text |
| Overlay | B | Clear the selection |
| Dictionary | ← → (D-pad or stick) | Previous / next word |
| Dictionary | L1 / R1 | Move the lookup one character |
| Dictionary | ↑ ↓ (D-pad or stick) | Pick an entry |
| Dictionary | A | Save or unsave the picked entry's word |
| Dictionary | X | Send the box's text to your phone |
| Dictionary | Y | Send the picked entry's word (dictionary form only) |
| Dictionary | B | Back after following a cross-reference, otherwise close |
| Dictionary | Select | Move the popup to the other side (also the button with the two arrows); in the Wide size, between top and bottom |
| Dictionary | Start | Change the popup size: ½, ⅓ or ⅔ of the screen's width, or Wide: full width and about half the height, at the top or bottom, so captions stay visible. Remembered for next time |

The same controls work in the dictionary opened from the Saved words page and from saved translations.

## Memory and battery

The Deck's 16 GB is shared with the game and can't be upgraded, so it is worth knowing what this plugin holds:

| Part | Memory | When |
|------|--------|------|
| On-device OCR (Chrome Screen AI) | about **400 MB** | Loaded at the first translation, freed after 10 minutes without one |
| On-device translation: quickmt ja-en | about **300 MB** | Loaded at the first translation, freed after 10 minutes without one |
| On-device translation: Sugoi V4 | about **300 MB** | The same |
| On-device translation: NLLB-200 1.3B | well over 1 GB | Loaded while in use |
| Dictionaries | a few MB | Database connections close after 3 minutes idle |
| Web providers (Google Translate, OCR.space, Gemini) | none on the Deck | |

**The From language does two jobs:** it tells the OCR and translation what language to read, and it decides how much memory on-device OCR uses. With Japanese (or Chinese or Korean) as the input language, the OCR engine only loads the recognizers for those scripts; with auto-detect or any other language it loads all of them (about 550–600 MB). Games often contain graphics it would otherwise mistake for Arabic, Greek or Thai text, and each extra recognizer costs tens of MB: on the Deck this cut the worker from about 550–610 MB to about 400 MB with the same results. Other source languages load every recognizer, as before.

Live mode keeps the OCR loaded and busy for as long as it runs.

## Sending to your phone (ntfy)

Set it up under Other → **Send to phone (ntfy)**: the server URL (for example `https://ntfy.sh`), your topic, an optional access token, and the **Word link**. Subscribe to the same topic in the ntfy app on your phone.

- **Send to phone** (X) sends the whole text box.
- **Word** (Y) sends just the word in its dictionary form (行ってしまった → 行く). Tapping the notification opens the **Word link** with that word.

Nothing is sent by tapping a box; sending is always an explicit button.

### Opening words in a phone dictionary

The Word link is a link template where `{word}` is replaced by the word. ntfy attaches it to the notification as its click action, so tapping the notification opens it. That window has two presets:

| Preset | Link | Phone |
|--------|------|-------|
| Shirabe Jisho (default) | `shirabelookup://search?w={word}` | iPhone ([Shirabe Jisho](https://apps.apple.com/app/id1005203380) is iOS only) |
| Jisho.org | `https://jisho.org/search/{word}` | Any phone, opens in the browser |

Any other app or site that accepts the word in a link works too; type its link with `{word}` in it. On Android, a dictionary app's deep link works the same way if the app registers one.

If Shirabe searches the clipboard instead of the word, turn off its "search clipboard on open" setting; it can win over the link depending on how Shirabe was opened.

**Optional, iPhone: open Shirabe without tapping** (iOS 27 notification automations). In Shortcuts → Automation, add "When I receive a notification from ntfy". Turn **Automation** on and **Notify** off, so it runs without asking. Then add **Open URLs** `shirabelookup://search?w=` followed by the notification's **Body**. This runs for every ntfy notification, including "Send to phone" sentences, so add a filter (Add Filter) if those go to the same topic. Opening an app from an automation may only work while the phone is unlocked.

## Updating the Deck from a PC

`tools/deploy-to-deck.sh` builds the plugin and copies its code to the Deck over SSH, keeping the dependencies already installed there. Decky reloads the plugin automatically, so the Deck can stay in Game Mode. The plugin has to be [installed](#installation) once first, which puts its dependencies on the Deck.

One-time setup on the Deck (Desktop Mode, Konsole): set a password with `passwd` and enable SSH with `sudo systemctl enable --now sshd`. The first deploy asks for the password once more to turn on hot reload for the plugin.

```bash
tools/deploy-to-deck.sh 192.168.0.42
```

From cmd or PowerShell on Windows, `tools\deploy-to-deck.cmd 192.168.0.42` runs the same script through Git Bash. The host can also come from the `DECK_HOST` environment variable. Options: `--no-build`, `--sudo` (if the plugin files are root-owned), `--dry-run`.

To skip the password on every deploy, add an SSH key once (PowerShell):

```powershell
ssh-keygen -t ed25519 -f $HOME\.ssh\id_ed25519 -N '""'
type $HOME\.ssh\id_ed25519.pub | ssh deck@192.168.0.42 "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
```

## Translation and OCR

The rest of this README describes the translation side, which comes from Decky Translator.

![Decky Translator's translation overlay](assets/screenshot_1.jpg)

![Translation demo](assets/translation.gif)

### How does it do that?

Decky Translator allows you to choose different Text Recognition and Translation methods - feel free to experiment.

### Text Recognition (OCR)

| Provider                                                                                               | Type      | Description                                                                                            | Requirements              |
|--------------------------------------------------------------------------------------------------------|-----------|--------------------------------------------------------------------------------------------------------|---------------------------|
| [**Chrome Screen AI**](https://source.chromium.org/chromium/chromium/src/+/main:services/screen_ai/)   | On-device | OCR using Chromium's screen-ai library. The best recognition quality available, and the only one that Live mode uses                         | One-time 120 MB download  |
| [**RapidOCR**](https://github.com/RapidAI/RapidOCR)                                                    | On-device | OCR using PP-OCRv5 ONNX models. Alternative solution for on-device recognition                         | One-time 75 MB download   |
| [**Gemini Vision**](https://ai.google.dev/gemini-api)                                                  | Web       | Recognition and translation in a single API call. Best for stylized/in-game text, but is not very fast | Internet + API key        |
| [**OCR.space**](https://ocr.space/)                                                                    | Web       | Free EU-based Cloud OCR API with some usage limitations. Good choice if you don't translate very often | Internet                  |
| [**Google Cloud Vision**](https://cloud.google.com/vision)                                             | Web       | High accuracy and speed. Great for complex text. Has a great free tier, but requires some setup        | Internet + API key        |

### Translation

| Provider                                                                                     | Type      | Description                                                                                                                          | Requirements                |
|----------------------------------------------------------------------------------------------|-----------|--------------------------------------------------------------------------------------------------------------------------------------|-----------------------------|
| [**quickmt ja-en**](https://huggingface.co/quickmt/quickmt-ja-en) (this fork)                | On-device | **Japanese → English only.** A 200M-parameter CTranslate2 model: about as accurate as NLLB 1.3B on its benchmark, many times faster (ten caption boxes in ~0.3 s on the Deck), ~300 MB of memory while in use. No rate limits, so it suits Live mode | One-time 400 MB download    |
| [**Sugoi V4**](https://huggingface.co/JustFrederik/sugoi-v4-ja-en-ct2-int8)                   | On-device | **Japanese → English only**, trained on games and visual novels. Better than quickmt with slang and game terms, and about three times slower | One-time 285 MB download    |
| [**NLLB-200**](https://huggingface.co/facebook/nllb-200-distilled-1.3B)                      | On-device | Meta's NLLB-200 1.3B distilled model running locally via CTranslate2. Fully offline after download                                   | One-time 1.4 GB download    |
| [**Gemini Vision**](https://ai.google.dev/gemini-api)                                        | Web       | When Gemini is selected as the OCR provider, it returns the translation in the same call — no separate translation provider needed   | Internet + API key          |
| [**Google Translate**](https://translate.google.com/)                                        | Web       | It's Google. And it translates                                                                                                       | Internet                    |
| [**Google Cloud Translation**](https://cloud.google.com/translate)                           | Web       | High quality translations                                                                                                            | Internet + API key          |


**Note:** Google Cloud and Gemini require an API key but offer a generous free tier for personal use.

### API keys

Google Cloud and Gemini need your own key: [get a Google Cloud key](guides/google-cloud-key.md) or [get a Gemini key](guides/gemini-key.md). **Never share a key with anyone.**

## Troubleshooting

### Black screen on capture
Try triggering translation again. If persistent, reboot your Steam Deck

### Translated text is too small
Set "Minimum text size" on the Look page: smaller text is enlarged to that size. "Text size" there enlarges all text, for example on a large external monitor

### Plugin says I'm using a wrong API key
Double-check that you entered it correctly. If the issue persists, please raise an issue - let's investigate it together

### I see nothing / Recognition is bad / It does not translate anything
Try other combination of text recognition and translation methods. If the problem is on the translation side and also happens with the original Decky Translator, it can be reported to that project's [issue tracker](https://github.com/cat-in-a-box/Decky-Translator/issues). Problems with the dictionary, bookmarks or ntfy belong to this fork.

### Dictionary downloads are slow or time out
The plugin retries a stalled download up to 3 times. Some dictionary servers (notably api.jiten.moe) are sometimes slow for everyone; try again later, or download the zip on a PC and import it from a file on the Dictionary page.

## Third-Party Dependencies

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


## Credits

This is a fork of **[Decky Translator](https://github.com/cat-in-a-box/Decky-Translator)** by cat-in-a-box. The screen capture, OCR, translation providers, overlay and almost everything outside the dictionary features are their work. If you find the translator useful, consider supporting the original author on [Ko-fi](https://ko-fi.com/alexanderdev).

## Thanks to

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
