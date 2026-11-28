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

const FOLDER = 'spacegame/Content/BootstrapperPaks';
const DISABLED_SUFFIX = '.disabled';
const SAFE_MODE_ARG = '-NoBootstrapperPaks';
const SAFE_MODE_SETTING = 'bootstrapper_paks_safe_mode';

function folderPath(gameDir) {
    return path.join(gameDir, ...FOLDER.split('/'));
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

// Rename <name> <-> <name>.disabled. Throws on anything outside the folder or a name clash.
function setEnabled(gameDir, name, enabled) {
    const root = folderPath(gameDir);
    const on = path.resolve(root, ...name.split('/'));
    if (!on.startsWith(path.resolve(root) + path.sep) || !/\.pak$/i.test(on)) throw new Error(`not a pak in ${FOLDER}: ${name}`);
    const off = on + DISABLED_SUFFIX;
    const [from, to] = enabled ? [off, on] : [on, off];
    if (!fs.existsSync(from)) return false; // already in the wanted state
    if (fs.existsSync(to)) throw new Error(`both ${path.basename(on)} and ${path.basename(off)} exist; remove one first`);
    fs.renameSync(from, to);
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

module.exports = { FOLDER, SAFE_MODE_ARG, SAFE_MODE_SETTING, folderPath, list, extraEnabled, setEnabled, installPath, isInFolder };
