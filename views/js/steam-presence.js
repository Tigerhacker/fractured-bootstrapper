// Windows: make Steam show the game as running ("Playing Fractured Space", playtime).
//
// The game exe ships steam_api64.dll but never calls SteamAPI_Init (it uses the Fireline online
// subsystem; OnlineSubsystemSteam isn't compiled in), so when the bootstrapper starts it directly
// Steam never learns that app 310380 is running. On Linux Proton's steam.exe wrapper registers
// the app itself, which is why it already works there.
//
// So next to the game we start a hidden PowerShell process that loads the game's own
// steam_api64.dll, calls SteamAPI_Init with SteamAppId=310380, waits for the game process to
// exit, then calls SteamAPI_Shutdown. Steam attributes the running app to that process. No
// overlay (Steam only injects that into processes it starts). Everything fails quietly: no
// Steam, not signed in, PowerShell blocked or missing -> the game just runs as before.

const child_process = require('child_process');
const fs = require('fs');
const path = require('path');

const APP_ID = '310380';
const STEAMWORKS_DIR = path.join('Engine', 'Binaries', 'ThirdParty', 'Steamworks');

// The game folder's steam_api64.dll (Steamworks/Steamv139/Win64 in the shipped game)
function findSteamApi(folder) {
    const root = path.join(folder, STEAMWORKS_DIR);
    let versions = [];
    try {
        versions = fs.readdirSync(root).filter(v => /^steamv\d+$/i.test(v)).sort().reverse();
    } catch (e) { /* no Steamworks folder */ }
    for (const v of versions) {
        const dll = path.join(root, v, 'Win64', 'steam_api64.dll');
        if (fs.existsSync(dll)) return dll;
    }
    const nextToExe = path.join(folder, 'spacegame', 'Binaries', 'Win64', 'steam_api64.dll');
    return fs.existsSync(nextToExe) ? nextToExe : null;
}

// 64-bit Windows PowerShell; from a 32-bit process System32 is redirected, Sysnative isn't
function powershellPath() {
    const root = process.env.SystemRoot || 'C:\\Windows';
    const sys = process.arch === 'ia32' && process.env.PROCESSOR_ARCHITEW6432 ? 'Sysnative' : 'System32';
    return path.join(root, sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

// Inputs come in through the environment, never interpolated into the script.
// Exit codes: 0 ok, 2 dll didn't load, 3 SteamAPI_Init failed (Steam not running / no licence),
// 4 game already gone, 1 anything else.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FsbSteamPresence {
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr LoadLibraryW(string path);
    // Resolves to the module loaded above by its base name
    [DllImport("steam_api64.dll", CallingConvention = CallingConvention.Cdecl)]
    [return: MarshalAs(UnmanagedType.I1)]
    public static extern bool SteamAPI_Init();
    [DllImport("steam_api64.dll", CallingConvention = CallingConvention.Cdecl)]
    public static extern void SteamAPI_Shutdown();
    [DllImport("steam_api64.dll", CallingConvention = CallingConvention.Cdecl)]
    public static extern void SteamAPI_RunCallbacks();
}
'@
    try { $game = Get-Process -Id ([int]$env:FSB_GAME_PID) } catch { exit 4 }
    if ([FsbSteamPresence]::LoadLibraryW($env:FSB_STEAM_API) -eq [IntPtr]::Zero) { exit 2 }
    if (-not [FsbSteamPresence]::SteamAPI_Init()) { exit 3 }
    Write-Output 'registered'
    while (-not $game.WaitForExit(1000)) { [FsbSteamPresence]::SteamAPI_RunCallbacks() }
    [FsbSteamPresence]::SteamAPI_Shutdown()
    exit 0
} catch {
    Write-Output $_.Exception.Message
    exit 1
}
`;

const EXIT_REASONS = {
    1: 'helper error',
    2: 'steam_api64.dll did not load',
    3: 'SteamAPI_Init failed (Steam not running, not signed in, or the account does not own the game)',
    4: 'game exited before the helper started',
};

// Start the helper for a running game process. Returns the helper's ChildProcess, or null.
function start(folder, gamePid) {
    if (process.platform !== 'win32' || !gamePid) return null;
    const dll = findSteamApi(folder);
    if (!dll) {
        console.log('Steam presence: no steam_api64.dll in the game folder, skipping');
        return null;
    }

    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    let helper;
    try {
        helper = child_process.spawn(powershellPath(),
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
                cwd: path.dirname(dll),
                env: Object.assign({}, process.env, {
                    SteamAppId: APP_ID,
                    SteamGameId: APP_ID,
                    FSB_STEAM_API: dll,
                    FSB_GAME_PID: String(gamePid),
                }),
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: true,
            });
    } catch (e) {
        console.log('Steam presence: could not start the helper:', e.message);
        return null;
    }

    let output = '';
    const collect = (d) => { output += d; };
    helper.stdout.on('data', collect);
    helper.stderr.on('data', collect);
    helper.on('error', (e) => console.log('Steam presence: helper failed to start:', e.message));
    helper.on('exit', (code) => {
        const text = output.trim();
        if (code === 0) {
            console.log('Steam presence: registered with Steam until the game exited');
        } else {
            console.log(`Steam presence: helper exited with ${code}: ${EXIT_REASONS[code] || 'unknown'}`, text);
        }
    });
    return helper;
}

module.exports = { start, findSteamApi, SCRIPT };
