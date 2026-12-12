// Extra paks in spacegame/Content/BootstrapperPaks/. The patched exe mounts every *.pak there
// (patches/bootstrapper-pak-folder), unless it is started with -NoBootstrapperPaks; the stock exe
// never looks there, so Steam "Verify integrity" restores stock behaviour.
//
// Paks the bootstrapper ships are the dataMapping entries whose dest is in that folder; anything
// else there was put there by the user or a mod. A pak is disabled by renaming it to
// *.pak.disabled (the engine searches pak folders recursively, so moving it to a subfolder would
// not stop it loading). Safe to require from the main process: no renderer-only APIs.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataMapping } = require('./patch_manifest.js');
const { resolveGamePath } = require('./game-folder.js');

const FOLDER = 'spacegame/Content/BootstrapperPaks';
const DISABLED_SUFFIX = '.disabled';
const SAFE_MODE_ARG = '-NoBootstrapperPaks';
const SAFE_MODE_SETTING = 'bootstrapper_paks_safe_mode';

// The folder as it is (or would be) on disk. On Linux the existing spacegame/Content parts are
// matched case-insensitively like Wine does, so we never create a second "content" beside them.
function folderPath(gameDir) {
    const r = resolveGamePath(gameDir, FOLDER);
    if (r.error) throw new Error(r.error);
    return r.path;
}

// name relative to the folder ('/' separated) -> sha256, for the paks the bootstrapper ships
function shippedPaks() {
    const out = new Map();
    for (const m of dataMapping) {
        if (m.dest.startsWith(FOLDER + '/') && /\.pak$/i.test(m.dest)) out.set(m.dest.slice(FOLDER.length + 1).toLowerCase(), m.sha256);
    }
    return out;
}

function sha256File(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function walk(dir, rel, out) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
    for (const e of entries) {
        const full = path.join(dir, e.name);
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(full, r, out);
        else if (/\.pak$/i.test(e.name) || /\.pak\.disabled$/i.test(e.name)) out.push({ full, rel: r });
    }
    return out;
}

// [{ name, file, enabled, shipped, modified, size }], sorted by name. `name` is the pak's path
// relative to the folder without the .disabled suffix.
function list(gameDir) {
    if (!gameDir) return [];
    const shipped = shippedPaks();
    return walk(folderPath(gameDir), '', []).map(({ full, rel }) => {
        const enabled = /\.pak$/i.test(rel);
        const name = enabled ? rel : rel.slice(0, -DISABLED_SUFFIX.length);
        const want = shipped.get(name.toLowerCase());
        let size = 0;
        try { size = fs.statSync(full).size; } catch (e) { /* vanished */ }
        let modified = false;
        if (want) { try { modified = sha256File(full) !== want; } catch (e) { modified = true; } }
        return { name, file: full, enabled, shipped: !!want, modified, size };
    }).sort((a, b) => a.name.localeCompare(b.name) || (b.enabled - a.enabled))
        // X.pak and X.pak.disabled side by side: the enabled one loads, and toggling can't work
        .map((p, i, all) => ({ ...p, duplicate: all.some((q, j) => j !== i && q.name.toLowerCase() === p.name.toLowerCase()) }));
}

// Enabled paks the bootstrapper doesn't ship (or ships with different contents).
function extraEnabled(gameDir) {
    return list(gameDir).filter((p) => p.enabled && (!p.shipped || p.modified));
}

// Rename <name> <-> <name>.disabled. Only paks list() found can be renamed (so nothing outside
// the folder), using their actual on-disk names (any suffix case). Throws on a name clash.
function setEnabled(gameDir, name, enabled) {
    const all = list(gameDir);
    const same = all.filter((p) => p.name.toLowerCase() === String(name).toLowerCase());
    if (!same.length) throw new Error(`not a pak in ${FOLDER}: ${name}`);
    if (same.length > 1) throw new Error(`both ${name} and ${name}${DISABLED_SUFFIX} exist; delete one first`);
    const p = same[0];
    if (p.enabled === !!enabled) return false; // already in the wanted state
    const to = enabled ? p.file.slice(0, -DISABLED_SUFFIX.length) : p.file + DISABLED_SUFFIX;
    const dir = path.dirname(p.file), base = path.basename(to).toLowerCase();
    if (fs.readdirSync(dir).some((n) => n.toLowerCase() === base)) throw new Error(`${path.basename(to)} already exists; delete one first`);
    fs.renameSync(p.file, to);
    return true;
}

// Where the installer should copy a shipped pak: keep a user's "disabled" choice across reinstalls.
function installPath(destPath) {
    if (!/\.pak$/i.test(destPath)) return destPath;
    const off = destPath + DISABLED_SUFFIX;
    return !fs.existsSync(destPath) && fs.existsSync(off) ? off : destPath;
}

function isInFolder(dest) {
    return dest.startsWith(FOLDER + '/');
}

// Event paks that have a solo episode (patches/solo-event-episodes: SinglePlayerTutorial IDs the
// game launches with LaunchTutorialByID). The game's mode picker only shows an episode's Legacy
// tile when the launcher says its pak is installed and enabled (bootstrapper-launch.json
// "events"), so a disabled or missing pak never leaves a tile that loads a map that isn't there.
const EVENT_EPISODES = { 'event_charon.pak': 'charon', 'event_christmas.pak': 'xmas' };
// Episodes that use only stock content (the space fog game mode, the old tutorial map, the 3v3
// maps), so they
// need no event pak and are offered whenever the solo episodes are installed, safe mode included.
const STOCK_EPISODES = ['fog', 'oldtutorial', 'solo3v3'];

// Episode IDs whose event pak is enabled. Empty in safe mode (the exe then skips the folder).
function eventEpisodes(gameDir, safeMode) {
    if (!gameDir) return [];
    if (safeMode) return STOCK_EPISODES.slice();
    let paks;
    try { paks = list(gameDir); } catch (e) { return []; }
    const ids = new Set(STOCK_EPISODES);
    for (const p of paks) {
        const id = EVENT_EPISODES[p.name.toLowerCase()];
        if (id && p.enabled && !p.duplicate) ids.add(id);
    }
    return [...ids].sort();
}

module.exports = { FOLDER, SAFE_MODE_ARG, SAFE_MODE_SETTING, folderPath, list, extraEnabled, setEnabled, installPath, isInFolder, eventEpisodes };
