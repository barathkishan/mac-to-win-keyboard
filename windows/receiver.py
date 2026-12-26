#!/usr/bin/env python3
"""
MacBook -> Windows Keyboard Receiver (Zero-dependency Python 3)
Uses only Python standard library + Win32 user32.dll SendInput.
"""
import base64
import ctypes
import os
import socket
import struct
import time
from urllib.parse import urlparse

WS_URL = "__WS_URL__"

# --- Win32 SendInput via ctypes ---
ULONG_PTR = ctypes.POINTER(ctypes.c_ulong)


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", ctypes.c_long),
        ("dy", ctypes.c_long),
        ("mouseData", ctypes.c_ulong),
        ("dwFlags", ctypes.c_ulong),
        ("time", ctypes.c_ulong),
        ("dwExtraInfo", ULONG_PTR),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", ctypes.c_ushort),
        ("wScan", ctypes.c_ushort),
        ("dwFlags", ctypes.c_ulong),
        ("time", ctypes.c_ulong),
        ("dwExtraInfo", ULONG_PTR),
    ]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [
        ("uMsg", ctypes.c_ulong),
        ("wParamL", ctypes.c_short),
        ("wParamH", ctypes.c_ushort),
    ]


class INPUT_UNION(ctypes.Union):
    _fields_ = [
        ("mi", MOUSEINPUT),
        ("ki", KEYBDINPUT),
        ("hi", HARDWAREINPUT),
    ]


class INPUT(ctypes.Structure):
    _fields_ = [
        ("type", ctypes.c_ulong),
        ("ii", INPUT_UNION),
    ]


INPUT_KEYBOARD = 1
KEYEVENTF_EXTENDEDKEY = 0x0001
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004


def _get_user32():
    return ctypes.windll.user32


def send_key(vk: int, key_up: bool = False, extended: bool = False):
    user32 = _get_user32()
    scan = user32.MapVirtualKeyW(vk, 0)
    flags = 0
    if extended:
        flags |= KEYEVENTF_EXTENDEDKEY
    if key_up:
        flags |= KEYEVENTF_KEYUP
    inp = INPUT(
        type=INPUT_KEYBOARD,
        ii=INPUT_UNION(ki=KEYBDINPUT(wVk=vk, wScan=scan, dwFlags=flags, time=0, dwExtraInfo=None)),
    )
    user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))


def send_unicode_text(text: str):
    user32 = _get_user32()
    for ch in text:
        if ch == "\r":
            continue
        if ch == "\n":
            send_key(0x0D, False, False)
            send_key(0x0D, True, False)
            continue
        if ch == "\t":
            send_key(0x09, False, False)
            send_key(0x09, True, False)
            continue
        code = ord(ch)
        down = INPUT(type=INPUT_KEYBOARD, ii=INPUT_UNION(ki=KEYBDINPUT(0, code, KEYEVENTF_UNICODE, 0, None)))
        up = INPUT(
            type=INPUT_KEYBOARD,
            ii=INPUT_UNION(ki=KEYBDINPUT(0, code, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, None)),
        )
        arr = (INPUT * 2)(down, up)
        user32.SendInput(2, arr, ctypes.sizeof(INPUT))


def release_all_modifiers():
    for vk in (0x10, 0xA0, 0xA1, 0x11, 0xA2, 0xA3, 0x12, 0xA4, 0xA5, 0x5B, 0x5C):
        ext = vk in (0xA3, 0xA5, 0x5B, 0x5C)
        send_key(vk, True, ext)


def handle_command(msg: str):
    if not msg:
        return
    parts = msg.split("|", 2)
    cmd = parts[0]
    if cmd == "D":
        send_key(int(parts[1]), False, len(parts) >= 3 and parts[2] == "1")
    elif cmd == "U":
        send_key(int(parts[1]), True, len(parts) >= 3 and parts[2] == "1")
    elif cmd == "C":
        vks = [int(x) for x in parts[1].split(",") if x]
        for vk in vks:
            send_key(vk, False, vk in (0x5B, 0x5C, 0x2C))
        time.sleep(0.025)
        for vk in reversed(vks):
            send_key(vk, True, vk in (0x5B, 0x5C, 0x2C))
    elif cmd == "T":
        text = base64.b64decode(parts[1]).decode("utf-8", errors="replace")
        send_unicode_text(text)
    elif cmd == "R":
        release_all_modifiers()


# --- Minimal RFC 6455 WebSocket Client (stdlib only) ---
def recv_exact(sock: socket.socket, n: int) -> bytes:
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("Socket closed")
        buf.extend(chunk)
    return bytes(buf)


def ws_send(sock: socket.socket, text: str, opcode: int = 0x1):
    payload = text.encode("utf-8")
    mask = os.urandom(4)
    header = bytearray([0x80 | opcode])
    n = len(payload)
    if n < 126:
        header.append(0x80 | n)
    elif n < 65536:
        header.append(0x80 | 126)
        header.extend(struct.pack("!H", n))
    else:
        header.append(0x80 | 127)
        header.extend(struct.pack("!Q", n))
    masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
    sock.sendall(bytes(header) + mask + masked)


def ws_connect(url: str) -> socket.socket:
    u = urlparse(url)
    host = u.hostname
    port = u.port or 80
    path = u.path + (f"?{u.query}" if u.query else "")
    sock = socket.create_connection((host, port), timeout=10)
    sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    sock.settimeout(None)
    key = base64.b64encode(os.urandom(16)).decode("ascii")
    req = (
        f"GET {path} HTTP/1.1\r\n"
        f"Host: {host}:{port}\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        "Sec-WebSocket-Version: 13\r\n\r\n"
    )
    sock.sendall(req.encode("ascii"))
    resp = b""
    while b"\r\n\r\n" not in resp:
        chunk = sock.recv(1024)
        if not chunk:
            raise ConnectionError("Handshake closed")
        resp += chunk
    if b"101" not in resp.split(b"\r\n", 1)[0]:
        raise ConnectionError("WebSocket upgrade failed")
    return sock


def main():
    print("==============================================")
    print("  MacBook Keyboard Receiver (Python)")
    print("==============================================")
    print(f"  Target: {WS_URL}")
    print("  Keep this window open (you can minimize it).")
    print("==============================================\n")

    while True:
        sock = None
        try:
            sock = ws_connect(WS_URL)
            print(f"[{time.strftime('%H:%M:%S')}] Connected to MacBook! Ready for typing.")
            host_name = os.environ.get("COMPUTERNAME", "Windows-PC")
            ws_send(sock, f"HELLO|{host_name}")

            while True:
                b0, b1 = recv_exact(sock, 2)
                opcode = b0 & 0x0F
                masked = (b1 & 0x80) != 0
                length = b1 & 0x7F
                if length == 126:
                    length = struct.unpack("!H", recv_exact(sock, 2))[0]
                elif length == 127:
                    length = struct.unpack("!Q", recv_exact(sock, 8))[0]
                mask = recv_exact(sock, 4) if masked else None
                payload = recv_exact(sock, length) if length else b""
                if mask:
                    payload = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))

                if opcode == 0x8:
                    break
                elif opcode == 0x9:
                    ws_send(sock, payload.decode("utf-8", errors="ignore"), opcode=0xA)
                elif opcode in (0x1, 0x2):
                    handle_command(payload.decode("utf-8", errors="replace"))
        except KeyboardInterrupt:
            release_all_modifiers()
            break
        except Exception:
            print(f"[{time.strftime('%H:%M:%S')}] Waiting for MacBook... retrying in 2s")
        finally:
            release_all_modifiers()
            if sock:
                try:
                    sock.close()
                except Exception:
                    pass
        time.sleep(2)


if __name__ == "__main__":
    main()
