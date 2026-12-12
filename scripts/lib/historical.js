// Reads entries from historical Steam builds kept under vanilla/historical/ (see
// docs/historical-paks.md). Shared by verify-historical.js and asset-diff.js.
'use strict';
const fs = require('fs');
const path = require('path');
const { openPak, readEntry, loadKey } = require('./pak');
const { ROOT } = require('./patchfmt');

const CURRENT_MANIFEST = '8101770338226431610'; // Jan 21 2019, the last Steam update

function historicalKey() {
    let k = process.env.FS_HISTORICAL_PAK_KEY;
    const f = path.join(ROOT, 'vanilla', 'historical', '.pak-key');
    if (!k && fs.existsSync(f)) k = fs.readFileSync(f, 'utf8');
    if (!k) throw new Error('No historical pak key: put it in vanilla/historical/.pak-key or set FS_HISTORICAL_PAK_KEY');
    return loadKey(k);
}

function paksDir(manifest) {
    if (manifest === CURRENT_MANIFEST) {
        const game = process.env.FS_GAME_DIR;
        return game ? path.join(game, 'spacegame', 'Content', 'Paks') : path.join(ROOT, 'vanilla', 'spacegame', 'Content', 'Paks');
    }
    return path.join(ROOT, 'vanilla', 'historical', manifest, 'spacegame', 'Content', 'Paks');
}

const cache = new Map();
function openBuildPak(manifest, pakName) {
    const key = `${manifest}/${pakName}`;
    if (!cache.has(key)) {
        const file = path.join(paksDir(manifest), pakName);
        if (!fs.existsSync(file)) throw new Error(`missing ${path.relative(ROOT, file)} (download manifest ${manifest}, see docs/historical-paks.md)`);
        const current = manifest === CURRENT_MANIFEST;
        const pak = openPak(file, current ? loadKey() : historicalKey(), { xor: !current });
        const mp = pak.mountPoint.replace(/^(\.\.\/)*spacegame\/Content\//, '');
        cache.set(key, { pak, byPath: new Map(pak.entries.map((e) => [(mp + e.name).toLowerCase(), e])) });
    }
    return cache.get(key);
}

// The entry at relPath (relative to spacegame/Content/), or null if the pak has none.
function historicalEntry(manifest, pakName, relPath) {
    const { pak, byPath } = openBuildPak(manifest, pakName);
    const e = byPath.get(relPath.toLowerCase());
    return e ? readEntry(pak, e) : null;
}

module.exports = { CURRENT_MANIFEST, historicalEntry };
