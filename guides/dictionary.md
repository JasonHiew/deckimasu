# Dictionary, saved words and controls

The popup shows the box's recognized text at the top; tap a character to look up from there. Results show readings, furigana, pitch accent, frequency ranks and definitions. Tapping a word inside a definition looks it up too (Back returns).

- **Install dictionaries** from the Dictionary page of the settings in one step: JMdict (English), JMnedict (names), Jiten frequency and Kanjium pitch accents. That is about 35 MB to download and 230 MB on disk. The Kanjium pitch dictionary ships inside the plugin, so it installs without downloading. Other Yomitan-format dictionaries can be added from a [.zip file](#installing-a-dictionary-from-a-zip) or a URL.
- Dictionaries can be reordered, disabled, deleted and updated. Updatable ones are checked automatically (weekly by default). Downloads show their size, speed and time left, and retry if the connection stalls.
- **Help with reading** (Dictionary page): **Romaji** adds romaji under each reading and under the pitch graph's syllables, and **Hiragana and katakana chart** opens a kana table with romaji.
- **Pitch accent** is drawn as a graph under the word: a dot per mora, high or low, joined by lines so each rise or drop is a diagonal. The hollow dot after the word is the following particle (が, は). It tells 平板 (stays high: はし [0] 端) from 尾高 (drops onto the particle: はし [2] 橋). The number is the mora the pitch drops after.

## Installing a dictionary from a .zip

Any dictionary made for [Yomitan](https://github.com/yomidevs/yomitan) works: term dictionaries (definitions), frequency lists and pitch accent dictionaries. Collections of them include the [learnjapanese.moe Yomitan guide](https://learnjapanese.moe/yomichan) and [MarvNC's yomitan-dictionaries](https://github.com/MarvNC/yomitan-dictionaries). For example, the guide's Pitch Accent folder has アクセント辞典v2, which covers more words than Kanjium.

1. **Get the .zip onto the Deck**, into the Downloads folder (`/home/deck/Downloads`). Don't unzip it. Either:
   - in Desktop Mode, download it with a browser, which saves to Downloads; or
   - from a PC on the same network, copy it over SSH (the same setup as [deploying from a PC](deploy-from-a-pc.md)):
     ```bash
     scp "アクセント辞典v2.zip" deck@192.168.0.42:~/Downloads/
     ```
2. Open the settings' **Dictionary** page → **Import from file**, and pick the .zip. The file picker opens in Downloads.
3. Wait for the import to finish (progress is shown at the top). The new dictionary is used in lookups straight away.

If the dictionary has a direct download link, **Install from a link** does the same without copying a file. Links to a dictionary's index `.json` also enable automatic updates.

With more than one pitch dictionary installed, each accent is drawn once even if several dictionaries list it. Reorder, disable or delete dictionaries by selecting them in the list.

## Bookmarks

Press **☆ Save** on an entry (or A with a controller) to save the word. It turns into ★ Saved; press it again to remove it.

The **Saved words** page lists them. The bookmark button in the plugin's menu opens it:

- **Open:** tap a word or press A to open it in the dictionary, in the sentence it was saved from.
- **✓ Looked up:** marks it done (struck through). ↩ undoes it. "Hide looked-up words" hides them.
- **✎ Note:** add or edit a note.
- **🗑 Delete:** one word, or **Delete looked-up words** for all done ones at once (press twice to confirm).
- **Add a word:** type a word to save it without a lookup.

Bookmarks are stored separately from the translation cache, with their own copy of the sentence, so clearing cached translations does not affect them.

## Controller

Each action on the Buttons page can be set to a single press, a double press, a triple press or a hold, in the list beside its button. One button can have several actions that way, for example hold L4 to translate and press L4 to switch the language.

A single press waits about 0.3 seconds only if its button also has a double or triple press. **Pause and look up** (Pick words on the Buttons page) and **Switch language** have no button until you choose one.

The button for **Pause and look up** also closes everything again: pressed the same way in the dictionary or over the text boxes, it goes straight back to the game. B goes back one step at a time. If you choose a button that the dictionary uses too, such as R1, it only closes it there.

In Live mode the Japanese appears when you pause. To see it all the time, or only with Switch language, change **Look → Live → Original text**.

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
