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
const { ROOT, loadPatches } = require('./lib/patchfmt');
const { historicalEntry: entry } = require('./lib/historical');
const { totalHeaderSize } = require('./lib/uasset');

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
function historicalEntry(manifest, pakName, relPath) {
    const d = entry(manifest, pakName, relPath);
    if (!d) throw new Error(`${pakName} in manifest ${manifest} has no ${relPath}`);
    return d;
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
        case 'exports-identical': {
            // The .uexp must be the historical file from the end of its header onwards: all exports.
            const headerEnd = totalHeaderSize(orig);
            if (!tail) return { status: 'FAIL', note: 'claimed exports-identical but the tail differs' };
            if (orig.length - mine.length !== headerEnd) return { status: 'FAIL', note: `matches only the last ${mine.length} bytes; the exports start at ${headerEnd}` };
            return { status: 'ok', note: `equals bytes ${headerEnd}..${orig.length} (every export) of the historical package` };
        }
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
    let fail = 0, checked = 0, review = 0;
    for (const p of patches) {
        const rows = [];
        for (const t of p.targets) for (const a of t.assets || []) {
            if (!a.historical) continue;
            let r;
            try { r = check(p, a); } catch (e) { r = { status: 'FAIL', note: e.message }; }
            if (r.status === 'FAIL') fail++;
            if (r.status === 'review') review++;
            checked++;
            rows.push(`  ${r.status.padEnd(6)} ${(a.historical.relation || '').padEnd(17)} ${a.path}  ${r.note || ''}`);
        }
        if (rows.length) console.log(`${p.id}\n${rows.join('\n')}`);
    }
    if (!checked) console.log('no patches with historical provenance');
    console.log(`\n${checked - fail - review} proven unchanged, ${review} changed (review: see the patch README and \`node scripts/asset-diff.js <patch-id>\`), ${fail} FAILED`);
    process.exit(fail ? 1 : 0);
}

main();
