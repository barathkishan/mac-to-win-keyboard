# MacBook → Windows Keyboard Bridge

Use your MacBook's built-in keyboard as a low-latency wireless external keyboard for any Windows 10/11 laptop over local Wi-Fi — with **zero npm dependencies**, **zero macOS Accessibility/Gatekeeper prompts**, and **zero software installation on Windows**.

## Features

- **Zero Dependencies**: Pure Node.js (`>=18`) server with a built-in RFC 6455 WebSocket implementation.
- **Zero Windows Install**: Download a self-contained PowerShell (`.ps1`) or Python 3 (`.py`) receiver directly from your Mac over LAN; injects native hardware-level keystrokes via Win32 `SendInput`.
- **LAN Pairing Token Security**: Every session generates a random pairing token (`PAIR_TOKEN`). The Mac Sender UI is locked to `localhost`, and Windows receivers authenticate with the session token.
- **Mac-Friendly Shortcuts**: Optional **`⌘ Command` → Windows `Ctrl`** mapping (on by default) plus one-click shortcut buttons for OS-reserved combos (`⊞ Win`, `Alt+Tab`, `Ctrl+W`, `Ctrl+T`, `Alt+F4`, `Task Manager`, `Win+D`, `PrtSc`).
- **Clipboard / Unicode Text Blast**: Paste paragraphs or passwords on your Mac and type them directly into Windows via `KEYEVENTF_UNICODE`.
- **Stuck-Key Protection**: Automatically releases all modifier keys on window blur, disconnect, or server shutdown, and auto-reconnects if Wi-Fi drops.

## Quick Start

### 1. Start on MacBook

```bash
git clone https://github.com/barathkishan/mac-to-win-keyboard.git
cd mac-to-win-keyboard
npm start
```

Or double-click `Start-MacKeyboard.command` in Finder.

Your browser opens `http://localhost:9876` and displays your tokenized **Windows Setup URL**, e.g.:
`http://192.168.1.42:9876/windows?token=A1B2C3D4`

### 2. Connect on Windows (Touchpad Only)

1. Connect both laptops to the same Wi-Fi network (or phone hotspot).
2. Open the **Windows Setup URL** shown on your MacBook in Edge or Chrome.
3. Download either self-contained receiver:
   - **`MacKeyboardReceiver.ps1`** (built-in PowerShell) → Right-click → **Run with PowerShell**
   - **`mac_keyboard_receiver.py`** (if Python 3 is installed) → Double-click to run
4. Leave the receiver window open (you can minimize it). The badge on your MacBook turns **green ("Connected")** — click the typing pad and start typing!

## CLI Options

```bash
node ./bin/mac-to-win-keyboard.mjs [options]

Options:
  --port <number>   Port to listen on (default: 9876 or $PORT)
  --token <string>  Custom pairing token (default: random per session or $PAIR_TOKEN)
  --open            Automatically open the MacBook UI in the default browser
  -h, --help        Show help
```

## Architecture

```text
┌─────────────────────────────┐         LAN WebSocket         ┌──────────────────────────────────┐
│  MacBook (Node.js + UI)     │ ─────────────────────────────▶ │  Windows (PowerShell or Python)  │
│  • Browser captures keys    │   D|vk|ext / U|vk|ext / T|..  │  • Outbound ClientWebSocket      │
│  • Localhost-only sender UI │ ◀───────────────────────────── │  • Native Win32 SendInput        │
│  • Token-authenticated WS   │       HELLO|<HOSTNAME>        │  • Auto-reconnect & key release  │
└─────────────────────────────┘                               └──────────────────────────────────┘
```

### Wire Protocol

| Command | Format | Description |
| --- | --- | --- |
| Key Down | `D\|<vk>\|<ext>` | Win32 virtual-key code (`1..255`) and extended flag (`0\|1`) |
| Key Up | `U\|<vk>\|<ext>` | Releases key |
| Combo | `C\|<vk1,vk2,...>` | Presses modifiers in order, taps final key, releases in reverse |
| Unicode Text | `T\|<base64_utf8>` | Types UTF-8 text via `KEYEVENTF_UNICODE` |
| Release All | `R` | Releases all Shift / Ctrl / Alt / Win modifiers |

## Troubleshooting

- **Antivirus (Avast / Defender) prompt on Windows**: Add a single-file exception for the downloaded `MacKeyboardReceiver.ps1` or `mac_keyboard_receiver.py` instead of disabling antivirus. Using the Python receiver rarely triggers AV heuristics.
- **Can't reach the Windows URL**: Ensure both laptops are on the same Wi-Fi subnet and that macOS Firewall allows incoming connections for `node`.
- **Stuck modifier key**: Click **Release Stuck Keys** in the Mac UI (or press `Esc` / blur the window).

## Development & Tests

```bash
npm test
```

## License

[MIT](./LICENSE)
