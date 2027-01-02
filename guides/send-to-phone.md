# Sending to your phone (ntfy)

Set it up under Other → **Send to phone (ntfy)**: the server URL (for example `https://ntfy.sh`), your topic, an optional access token, and the **Word link**. Subscribe to the same topic in the ntfy app on your phone.

- **Send to phone** (X) sends the whole text box, on one line even when the game wraps it.
- **Word** (Y) sends just the word in its dictionary form (行ってしまった → 行く). Tapping the notification opens the **Word link** with that word.

Nothing is sent by tapping a box; sending is always an explicit button.

## Opening words in a phone dictionary

The Word link is a link template where `{word}` is replaced by the word. ntfy attaches it to the notification as its click action, so tapping the notification opens it. That window has two presets:

| Preset | Link | Phone |
|--------|------|-------|
| Shirabe Jisho (default) | `shirabelookup://search?w={word}` | iPhone ([Shirabe Jisho](https://apps.apple.com/app/id1005203380) is iOS only) |
| Jisho.org | `https://jisho.org/search/{word}` | Any phone, opens in the browser |

Any other app or site that accepts the word in a link works too; type its link with `{word}` in it. On Android, a dictionary app's deep link works the same way if the app registers one.

If Shirabe searches the clipboard instead of the word, turn off its "search clipboard on open" setting; it can win over the link depending on how Shirabe was opened.

**Optional, iPhone: open Shirabe without tapping** (iOS 27 notification automations). In Shortcuts → Automation, add "When I receive a notification from ntfy". Turn **Automation** on and **Notify** off, so it runs without asking. Then add **URL Encode** with the notification's **Body**, and **Open URLs** `shirabelookup://search?w=` followed by the encoded text. Without the encoding, a space in a sentence can cut it off. This runs for every ntfy notification, including "Send to phone" sentences, so add a filter (Add Filter) if those go to the same topic. Opening an app from an automation may only work while the phone is unlocked.
