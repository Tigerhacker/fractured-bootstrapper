#!/usr/bin/env node
// Checks every "historical" provenance claim in patches/*/patch.json against the original Steam
// paks, so a reviewer can confirm restored assets were not altered beyond what the claim says.
// See docs/historical-paks.md.
//
//   node scripts/verify-historical.js [patch-id ...]
//
// Needs the historical builds under vanilla/historical/<manifest>/spacegame/Content/Paks/
// (DepotDownloader, see the doc) and their key in vanilla/historical/.pak-key (or
// FS_HISTORICAL_PAK_KEY). The Jan 2019 (current) build is read from vanilla/spacegame/Content/Paks
// or FS_GAME_DIR, with the normal .pak-key.
//
// Relations:
//   identical          the file is byte-for-byte the historical entry
//   exports-identical  the historical package is a single file (2017 cook); this .uexp equals
//                      its tail byte for byte, i.e. the serialized exports are untouched
//   header-rewritten   .uasset/.umap summary rewritten for the current engine (diffed separately)
//   exports-modified / modified   export data changed; the patch README must explain each change
//   new                no historical counterpart
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { openPak, readEntry, loadKey } = require('./lib/pak');
const { ROOT, loadPatches } = require('./lib/patchfmt');

const CURRENT_MANIFEST = '8101770338226431610';
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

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
function historicalEntry(manifest, pakName, relPath) {
    const key = `${manifest}/${pakName}`;
    if (!cache.has(key)) {
        const file = path.join(paksDir(manifest), pakName);
        if (!fs.existsSync(file)) throw new Error(`missing ${path.relative(ROOT, file)} (download manifest ${manifest}, see docs/historical-paks.md)`);
        const current = manifest === CURRENT_MANIFEST;
        const pak = openPak(file, current ? loadKey() : historicalKey(), { xor: !current });
        const mp = pak.mountPoint.replace(/^(\.\.\/)*spacegame\/Content\//, '');
        cache.set(key, { pak, byPath: new Map(pak.entries.map((e) => [(mp + e.name).toLowerCase(), e])) });
    }
    const { pak, byPath } = cache.get(key);
    const e = byPath.get(relPath.toLowerCase());
    if (!e) throw new Error(`${pakName} in manifest ${manifest} has no ${relPath}`);
    return readEntry(pak, e);
}

function check(p, a) {
    const h = a.historical;
    if (!h) return { status: 'none' };
    if (h.relation === 'new') return { status: 'ok', note: 'new (no historical counterpart)' };
    const mine = fs.readFileSync(path.join(p.dir, a.replace));
    if (sha256(mine) !== a.sha256) return { status: 'FAIL', note: 'replacement file does not match its sha256' };
    const orig = historicalEntry(h.manifest, h.pak, h.path);
    const tail = orig.length >= mine.length && orig.subarray(orig.length - mine.length).equals(mine);
    switch (h.relation) {
        case 'identical':
            return orig.equals(mine) ? { status: 'ok', note: 'byte-identical' } : { status: 'FAIL', note: 'claimed identical but differs' };
        case 'exports-identical':
            return tail ? { status: 'ok', note: `equals the last ${mine.length} of ${orig.length} bytes` } : { status: 'FAIL', note: 'claimed exports-identical but the tail differs' };
        case 'header-rewritten':
            if (!/\.(uasset|umap)$/i.test(a.path)) return { status: 'FAIL', note: 'header-rewritten is only for .uasset/.umap' };
            if (!mine.subarray(0, 4).equals(orig.subarray(0, 4))) return { status: 'FAIL', note: 'not an Unreal package' };
            return { status: 'review', note: `header ${mine.length} B vs historical ${orig.length} B` };
        case 'modified':
        case 'exports-modified':
            if (orig.equals(mine) || tail) return { status: 'FAIL', note: 'claimed modified but is unchanged (use a stronger relation)' };
            return { status: 'review', note: `${mine.length} B vs historical ${orig.length} B` };
        default:
            return { status: 'FAIL', note: `unknown relation ${h.relation}` };
    }
}

function main() {
    const only = process.argv.slice(2);
    const patches = loadPatches().filter((p) => (only.length ? only.includes(p.id) : true));
    let fail = 0, checked = 0;
    for (const p of patches) {
        const rows = [];
        for (const t of p.targets) for (const a of t.assets || []) {
            if (!a.historical) continue;
            let r;
            try { r = check(p, a); } catch (e) { r = { status: 'FAIL', note: e.message }; }
            if (r.status === 'FAIL') fail++;
            checked++;
            rows.push(`  ${r.status.padEnd(6)} ${(a.historical.relation || '').padEnd(17)} ${a.path}  ${r.note || ''}`);
        }
        if (rows.length) console.log(`${p.id}\n${rows.join('\n')}`);
    }
    if (!checked) console.log('no patches with historical provenance');
    console.log(fail ? `\n${fail} provenance claim(s) FAILED` : `\nall ${checked} provenance claims hold ("review" entries are explained in each patch README)`);
    process.exit(fail ? 1 : 0);
}

main();
