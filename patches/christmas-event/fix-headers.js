#!/usr/bin/env node
// Compatibility fixes to the restored Christmas assets, found when the solo episode crashed the
// client on map load (2026-11-29). Each fix checks the value it replaces, so the script is
// idempotent; it updates patch.json's sha256 for every file it touches.
//
//   node patches/christmas-event/fix-headers.js
//
// Bulk data (the crash): a cooked package reads .ubulk data at (stored offset + summary
// BulkDataStartOffset); the cooker stores (position in .ubulk - BulkDataStartOffset). Stock
// packages satisfy (last stored end + BulkDataStartOffset == .ubulk size). Converting the Mar 2018
// cooks grew their headers, which moved BulkDataStartOffset but not the stored offsets, so every
// .ubulk read was shifted: Omega_Art_BuiltData's last lightmap read ran 7,635 bytes past the end of
// its .ubulk and FPakPrecacher crashed (EXCEPTION_ACCESS_VIOLATION writing 0x27 in a pool thread,
// rva 0x1AAA09D, block index 0x8D = the .ubulk's size / 64 KiB).
//   1. Omega_Art_BuiltData (.uexp and .ubulk byte-identical to Mar 2018): BulkDataStartOffset back
//      to the original cook's 1348614. With it, its 393 .ubulk records cover [0, 9240576) exactly.
//   2. T3Jump (.uexp already changed by the reflection-capture conversion, .ubulk identical): its
//      two .ubulk records (flags 0x501) shifted by (original - current BulkDataStartOffset), so they
//      map to the same .ubulk bytes as in Mar 2018 while the header stays self-consistent.
// Imports:
//   3. Omega_Design import -276 /Script/spacegame.StatusEffectInflictorData.InflictorPlayerState: the
//      Mar 2018 cook says ObjectProperty, the current game's native property is a
//      WeakObjectProperty (as every current package and XmasEventLogic import it). The loader logged
//      "FindExistingImport class mismatch WeakObjectProperty != ObjectProperty". -> WeakObjectProperty.
//   4. XmasEventLogic import -326: the taunt local XmasVoiceTarget's class was imported as
//      /Script/Engine.ShipPawn, which doesn't exist ("Skipping import Class /Script/Engine.ShipPawn").
//      Outer -> /Script/spacegame (import -246), so it resolves to the real ShipPawn like import -87.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ua = require(path.join(__dirname, '../../scripts/lib/uasset'));

const FILES = path.join(__dirname, 'files');
const XMAS = 'Maps/ActionConquest/Xmas/';
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const pjFile = path.join(__dirname, 'patch.json');
const pj = JSON.parse(fs.readFileSync(pjFile, 'utf8'));
const touched = new Set();

function load(rel, version) {
    const file = path.join(FILES, rel);
    const exp = file.replace(/\.(umap|uasset)$/, '.uexp');
    const h = fs.readFileSync(file), u = fs.readFileSync(exp);
    return { file, exp, h, u, p: ua.parse(h, u, { assumeVersion: version }) };
}
function save(rel, buf) { const f = path.join(FILES, rel); if (!fs.readFileSync(f).equals(buf)) { fs.writeFileSync(f, buf); } touched.add(rel); }

// Byte position of BulkDataStartOffset in the summary (it directly follows AssetRegistryDataOffset).
function bulkStartPos(h, p) {
    const want = Buffer.alloc(8); want.writeBigInt64LE(BigInt(p.summary.bulkDataStartOffset));
    const reg = Buffer.alloc(4); reg.writeInt32LE(p.summary.assetRegistryDataOffset);
    for (let i = h.indexOf(want); i >= 0 && i < p.summary.nameOffset; i = h.indexOf(want, i + 1)) {
        if (h.subarray(i - 4, i).equals(reg)) return i;
    }
    throw new Error('BulkDataStartOffset not found in the summary');
}

// .ubulk bulk-data records: flags 0x501, ElementCount == SizeOnDisk, int64 offset.
function ubulkRecords(u) {
    const out = [];
    for (let o = 0; o + 20 <= u.length; o++) {
        if (u.readUInt32LE(o) !== 0x501) continue;
        const c = u.readInt32LE(o + 4), sz = u.readInt32LE(o + 8);
        if (c === sz && sz > 0) out.push({ o, sz, off: Number(u.readBigInt64LE(o + 12)) });
    }
    return out;
}
function checkFits(name, recs, bulkStart, ubulkLen) {
    const bad = recs.filter((r) => r.off + bulkStart < 0 || r.off + bulkStart + r.sz > ubulkLen);
    if (bad.length) throw new Error(`${name}: ${bad.length} of ${recs.length} .ubulk records outside the file`);
    const end = Math.max(...recs.map((r) => r.off + bulkStart + r.sz));
    if (end !== ubulkLen) throw new Error(`${name}: records end at ${end}, .ubulk is ${ubulkLen}`);
}

// 1. Omega_Art_BuiltData: restore the original BulkDataStartOffset.
{
    const rel = XMAS + 'Map_ActionConquest_Omega_Art_BuiltData.uasset', ORIGINAL = 1348614;
    const { h, u, p } = load(rel);
    const ubulk = fs.readFileSync(path.join(FILES, XMAS + 'Map_ActionConquest_Omega_Art_BuiltData.ubulk'));
    const recs = ubulkRecords(u);
    if (p.summary.bulkDataStartOffset !== ORIGINAL) {
        if (p.summary.bulkDataStartOffset !== 1356249) throw new Error(`${rel}: unexpected BulkDataStartOffset ${p.summary.bulkDataStartOffset}`);
        h.writeBigInt64LE(BigInt(ORIGINAL), bulkStartPos(h, p));
    }
    checkFits(rel, recs, ORIGINAL, ubulk.length);
    save(rel, h);
    console.log(`${rel}: BulkDataStartOffset ${ORIGINAL} (${recs.length} .ubulk records fit)`);
}

// 2. T3Jump: shift its .ubulk record offsets to the current BulkDataStartOffset.
{
    const rel = XMAS + 'Map_ActionConquest_T3Jump.umap', urel = XMAS + 'Map_ActionConquest_T3Jump.uexp', ORIGINAL = 1666988;
    const { u, p } = load(rel);
    const ubulk = fs.readFileSync(path.join(FILES, XMAS + 'Map_ActionConquest_T3Jump.ubulk'));
    const B = p.summary.bulkDataStartOffset, recs = ubulkRecords(u);
    if (recs.length !== 2) throw new Error(`${urel}: expected 2 .ubulk records, found ${recs.length}`);
    const fitsAt = (b) => recs.every((r) => r.off + b >= 0 && r.off + b + r.sz <= ubulk.length);
    if (!fitsAt(B)) {
        if (!fitsAt(ORIGINAL)) throw new Error(`${urel}: records fit neither the current nor the original BulkDataStartOffset`);
        for (const r of recs) u.writeBigInt64LE(BigInt(r.off + ORIGINAL - B), r.o + 12);
    }
    checkFits(urel, ubulkRecords(u), B, ubulk.length);
    save(urel, u);
    console.log(`${urel}: ${recs.length} .ubulk records relative to BulkDataStartOffset ${B}`);
}

// 3./4. Import table entries: classPackage(8) className(8) outerIndex(4) objectName(8).
for (const f of [
    { rel: XMAS + 'Map_ActionConquest_Omega_Design.umap', imp: -276, path: '/Script/spacegame.StatusEffectInflictorData.InflictorPlayerState', field: 'className', from: 'ObjectProperty', to: 'WeakObjectProperty' },
    { rel: 'Blueprints/Makichika/Xmas/XmasEventLogic.uasset', version: 516, imp: -326, path: '/Script/Engine.ShipPawn', fixedPath: '/Script/spacegame.ShipPawn', field: 'outerIndex', from: -243, to: -246 },
]) {
    const { h, p } = load(f.rel, f.version);
    const at = p.summary.importOffset + 28 * (-f.imp - 1), now = p.resolve(f.imp);
    if (f.field === 'className') {
        const from = p.names.indexOf(f.from), to = p.names.indexOf(f.to), cur = h.readInt32LE(at + 8);
        if (now !== f.path || to < 0) throw new Error(`${f.rel}: import ${f.imp} is ${now}`);
        if (cur === from) h.writeInt32LE(to, at + 8); else if (cur !== to) throw new Error(`${f.rel}: import ${f.imp} class is ${p.names[cur]}`);
    } else {
        const cur = h.readInt32LE(at + 16);
        if (cur === f.from && now === f.path) h.writeInt32LE(f.to, at + 16);
        else if (!(cur === f.to && now === f.fixedPath)) throw new Error(`${f.rel}: import ${f.imp} is ${now} (outer ${cur})`);
    }
    save(f.rel, h);
    console.log(`${f.rel}: import ${f.imp} ${f.field} -> ${f.to}`);
}

for (const rel of touched) {
    const a = pj.assets.find((x) => x.replace === 'files/' + rel);
    if (!a) throw new Error(`${rel} not in patch.json`);
    a.sha256 = sha256(fs.readFileSync(path.join(FILES, rel)));
}
fs.writeFileSync(pjFile, JSON.stringify(pj, null, 2) + '\n');
