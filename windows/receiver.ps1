$ErrorActionPreference = 'Stop'
$wsUrl = '__WS_URL__'

$csharp = @"
using System;
using System.Runtime.InteropServices;

public static class WinKeyInjector
{
    [StructLayout(LayoutKind.Sequential)]
    struct INPUT
    {
        public uint type;
        public InputUnion U;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct HARDWAREINPUT
    {
        public uint uMsg;
        public ushort wParamL;
        public ushort wParamH;
    }

    const uint INPUT_KEYBOARD = 1;
    const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    const uint KEYEVENTF_KEYUP = 0x0002;
    const uint KEYEVENTF_UNICODE = 0x0004;

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    static extern uint MapVirtualKeyW(uint uCode, uint uMapType);

    public static void SendKey(ushort vk, bool keyUp, bool extended)
    {
        ushort scan = (ushort)MapVirtualKeyW(vk, 0);
        uint flags = 0;
        if (extended) flags |= KEYEVENTF_EXTENDEDKEY;
        if (keyUp) flags |= KEYEVENTF_KEYUP;

        INPUT[] inputs = new INPUT[1];
        inputs[0].type = INPUT_KEYBOARD;
        inputs[0].U.ki.wVk = vk;
        inputs[0].U.ki.wScan = scan;
        inputs[0].U.ki.dwFlags = flags;
        inputs[0].U.ki.time = 0;
        inputs[0].U.ki.dwExtraInfo = IntPtr.Zero;

        SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendUnicodeText(string text)
    {
        foreach (char c in text)
        {
            if (c == '\r') continue;
            if (c == '\n')
            {
                SendKey(0x0D, false, false);
                SendKey(0x0D, true, false);
                continue;
            }
            if (c == '\t')
            {
                SendKey(0x09, false, false);
                SendKey(0x09, true, false);
                continue;
            }

            INPUT[] inputs = new INPUT[2];
            inputs[0].type = INPUT_KEYBOARD;
            inputs[0].U.ki.wVk = 0;
            inputs[0].U.ki.wScan = (ushort)c;
            inputs[0].U.ki.dwFlags = KEYEVENTF_UNICODE;

            inputs[1].type = INPUT_KEYBOARD;
            inputs[1].U.ki.wVk = 0;
            inputs[1].U.ki.wScan = (ushort)c;
            inputs[1].U.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;

            SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
        }
    }

    public static void ReleaseAllModifiers()
    {
        ushort[] mods = new ushort[] {
            0x10, 0xA0, 0xA1,
            0x11, 0xA2, 0xA3,
            0x12, 0xA4, 0xA5,
            0x5B, 0x5C
        };
        foreach (ushort vk in mods)
        {
            bool ext = (vk == 0xA3 || vk == 0xA5 || vk == 0x5B || vk == 0x5C);
            SendKey(vk, true, ext);
        }
    }
}
"@

if (-not ("WinKeyInjector" -as [type])) {
    Add-Type -TypeDefinition $csharp -Language CSharp
}

Write-Host ""
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  MacBook Keyboard Receiver (Windows)" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  Target: $wsUrl" -ForegroundColor Gray
Write-Host "  Keep this window open (you can minimize it)." -ForegroundColor Gray
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host ""

function Handle-Command([string]$msg) {
    if ([string]::IsNullOrEmpty($msg)) { return }
    $parts = $msg.Split('|', 3)
    $cmd = $parts[0]

    switch ($cmd) {
        'D' {
            $vk = [uint16]$parts[1]
            $ext = ($parts.Length -ge 3 -and $parts[2] -eq '1')
            [WinKeyInjector]::SendKey($vk, $false, $ext)
        }
        'U' {
            $vk = [uint16]$parts[1]
            $ext = ($parts.Length -ge 3 -and $parts[2] -eq '1')
            [WinKeyInjector]::SendKey($vk, $true, $ext)
        }
        'C' {
            $vks = $parts[1].Split(',') | ForEach-Object { [uint16]$_ }
            for ($i = 0; $i -lt $vks.Count; $i++) {
                $vk = $vks[$i]
                $ext = ($vk -eq 0x5B -or $vk -eq 0x5C -or $vk -eq 0x2C)
                [WinKeyInjector]::SendKey($vk, $false, $ext)
            }
            Start-Sleep -Milliseconds 25
            for ($i = $vks.Count - 1; $i -ge 0; $i--) {
                $vk = $vks[$i]
                $ext = ($vk -eq 0x5B -or $vk -eq 0x5C -or $vk -eq 0x2C)
                [WinKeyInjector]::SendKey($vk, $true, $ext)
            }
        }
        'T' {
            $bytes = [Convert]::FromBase64String($parts[1])
            $text = [System.Text.Encoding]::UTF8.GetString($bytes)
            [WinKeyInjector]::SendUnicodeText($text)
        }
        'R' {
            [WinKeyInjector]::ReleaseAllModifiers()
        }
    }
}

$buffer = New-Object byte[] 65536

while ($true) {
    $ws = New-Object System.Net.WebSockets.ClientWebSocket
    $cts = New-Object System.Threading.CancellationTokenSource
    try {
        $uri = [Uri]$wsUrl
        $connectTask = $ws.ConnectAsync($uri, $cts.Token)
        $connectTask.Wait()

        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Connected to MacBook! Ready for typing." -ForegroundColor Green

        $helloBytes = [System.Text.Encoding]::UTF8.GetBytes("HELLO|$env:COMPUTERNAME")
        $helloSeg = New-Object System.ArraySegment[byte](,$helloBytes)
        $ws.SendAsync($helloSeg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $cts.Token).Wait()

        while ($ws.State -eq [System.Net.WebSockets.WebSocketState]::Open) {
            $ms = New-Object System.IO.MemoryStream
            do {
                $seg = New-Object System.ArraySegment[byte](,$buffer)
                $recvTask = $ws.ReceiveAsync($seg, $cts.Token)
                $recvTask.Wait()
                $result = $recvTask.Result
                if ($result.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) {
                    break
                }
                if ($result.Count -gt 0) {
                    $ms.Write($buffer, 0, $result.Count)
                }
            } while (-not $result.EndOfMessage)

            if ($result.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) {
                break
            }

            $msg = [System.Text.Encoding]::UTF8.GetString($ms.ToArray())
            $ms.Dispose()
            Handle-Command $msg
        }
    }
    catch {
        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Disconnected / waiting for MacBook... retrying in 2s" -ForegroundColor Yellow
    }
    finally {
        [WinKeyInjector]::ReleaseAllModifiers()
        try { $ws.Dispose() } catch {}
        try { $cts.Dispose() } catch {}
    }

    Start-Sleep -Seconds 2
}
