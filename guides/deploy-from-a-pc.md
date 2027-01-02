# Updating the Deck from a PC

`tools/deploy-to-deck.sh` builds the plugin and copies its code to the Deck over SSH, keeping the dependencies already installed there. Decky reloads the plugin automatically, so the Deck can stay in Game Mode. The plugin has to be [installed](../README.md#installation) once first, which puts its dependencies on the Deck.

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
