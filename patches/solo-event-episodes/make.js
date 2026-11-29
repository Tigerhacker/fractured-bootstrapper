#!/usr/bin/env node
// Regenerates files/ for the solo-event-episodes patch from the pristine BP.pak.
//
//   node patches/solo-event-episodes/make.js          # write files/ and patch.json hashes
//   node patches/solo-event-episodes/make.js --check  # fail if files/ would change
//
// Each event gets a SinglePlayerTutorial blueprint cloned from the stock Catalyst legacy episode
// (Tutorials/CatalystSinglePlayer, ESinglePlayerMode::LegacyScenario), with only these changes:
//   ID, TutorialGUID, the one map, the map's game-mode alias, the server game mode, the mode
//   name, the loading screens, and the package/class names.
// BP_TutorialDatabase gets the two new classes appended to TutorialClasses (plus their imports,
// names and preload dependencies). Everything else is copied byte for byte. The engine then
// launches them like the other legacy episodes: engine.call('LaunchTutorialByID', '<ID>').
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { openPak, readEntry, loadKey } = require(path.join(ROOT, 'scripts/lib/pak'));
const ua = require(path.join(ROOT, 'scripts/lib/uasset'));

const BASE = path.join(ROOT, 'vanilla/spacegame/Content/Paks/BP.pak');
const OUT = path.join(__dirname, 'files');
const VERSION = 516; // FileVersionUE4 of the current (unversioned) cook

const EPISODES = [
    {
        pkg: 'CharonEventSinglePlayer', id: 'charon', guidSeed: 'fractured-bootstrapper/charon-event-solo',
        map: 'ActionConquest/Map_ActionConquest_A1_B2_CharonEvent',
    },
    {
        pkg: 'XmasEventSinglePlayer', id: 'xmas', guidSeed: 'fractured-bootstrapper/christmas-event-solo',
        map: 'ActionConquest/Map_ActionConquest_A1_B2_XmasEvent',
    },
    {
        // Space fog: the stock fog game mode (spawns the Alpha/Beta/Gamma fog controllers, which fog
        // one sector at a time on a fixed schedule) on the 30 stock Conquest maps solo Conquest uses.
        // Needs no restored content: every asset is in the current BP.pak.
        pkg: 'FogEventSinglePlayer', id: 'fog', guidSeed: 'fractured-bootstrapper/space-fog-solo',
        mapsFrom: 'Tutorials/ProvingGroundsConquestTutorialData', gameMode: 'BP_ActionConquestGameMode_Fog',
    },
];
const DEFAULT_GAME_MODE = 'BP_ConquestGameMode_ProvingGrounds';
const TEMPLATE = 'Tutorials/CatalystSinglePlayer';
const DATABASE = 'BP_TutorialDatabase';
const PAK_DIR = '/Game/Blueprints/'; // BP.pak mounts at spacegame/Content/Blueprints/

// ---- FName hashes (FNameEntrySerialized: non-case-preserving, then case-preserving) ----------
const T_DEP = new Uint32Array(256), T_REF = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i << 24; for (let k = 0; k < 8; k++) c = (c & 0x80000000) ? ((c << 1) ^ 0x04C11DB7) : (c << 1); T_DEP[i] = c >>> 0;
    let r = i; for (let k = 0; k < 8; k++) r = (r & 1) ? ((r >>> 1) ^ 0xEDB88320) : (r >>> 1); T_REF[i] = r >>> 0;
}
function nameHashes(s) {
    let h = 0;
    for (const ch of s) h = ((h >>> 8) & 0x00FFFFFF) ^ T_DEP[(h ^ (ch.toUpperCase().charCodeAt(0) & 0xFF)) & 0xFF];
    let c = 0xFFFFFFFF;
    for (let i = 0; i < s.length; i++) { let ch = s.charCodeAt(i); for (let k = 0; k < 4; k++) { c = (c >>> 8) ^ T_REF[(c ^ ch) & 0xFF]; ch >>>= 8; } }
    return [h & 0xFFFF, (~c >>> 0) & 0xFFFF];
}

// ---- package model --------------------------------------------------------------------------
const fstr = (s) => { const b = Buffer.alloc(4 + s.length + 1); b.writeInt32LE(s.length + 1, 0); b.write(s, 4, 'latin1'); return b; };
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); return b; };

// Byte positions of the summary fields we rewrite (FPackageFileSummary, legacy version -7, UE4 516)
function summaryLayout(h) {
    const at = {}; let o = 4;
    const legacy = h.readInt32LE(o); o += 4; if (legacy !== -7) throw new Error(`unexpected legacy version ${legacy}`);
    o += 4; o += 4; o += 4; // UE3 version, UE4 version, licensee
    const ncv = h.readInt32LE(o); o += 4 + ncv * 20;
    at.totalHeaderSize = o; o += 4;
    const fl = h.readInt32LE(o); o += 4 + fl; // FolderName
    o += 4; // PackageFlags
    at.nameCount = o; at.nameOffset = o + 4; o += 8;
    o += 8; // gatherable text
    at.exportCount = o; at.exportOffset = o + 4; o += 8;
    at.importCount = o; at.importOffset = o + 4; o += 8;
    at.dependsOffset = o; o += 4;
    o += 8; // soft package references
    o += 4; // searchable names
    o += 4; // thumbnail table
    at.guid = o; o += 16;
    const gens = h.readInt32LE(o); o += 4; at.generations = o; o += gens * 8;
    return { at, gens, rest: o };
}

function loadPkg(pak, name) {
    const h = Buffer.from(readEntry(pak, pak.entries.find((e) => e.name === name + '.uasset')));
    const u = Buffer.from(readEntry(pak, pak.entries.find((e) => e.name === name + '.uexp')));
    const p = ua.parse(h, u, { assumeVersion: VERSION });
    const s = p.summary;
    // The layout every block below assumes (true for these cooks): names, imports, exports,
    // depends, asset registry, preload dependencies, then the end of the header.
    const order = [s.nameOffset, s.importOffset, s.exportOffset, s.dependsOffset, s.assetRegistryDataOffset, s.preloadDependencyOffset, s.totalHeaderSize];
    if (order.some((v, i) => i && v < order[i - 1]) || s.gatherableTextDataCount || s.softPackageReferencesCount) throw new Error(`${name}: unexpected header layout`);
    if (u.readUInt32LE(u.length - 4) !== 0x9E2A83C1) throw new Error(`${name}: .uexp has no trailing tag`);
    const exportSize = (s.dependsOffset - s.exportOffset) / s.exportCount;
    return {
        name, h, u, p,
        names: p.names.slice(),
        imports: Array.from({ length: s.importCount }, (_, i) => h.subarray(s.importOffset + 28 * i, s.importOffset + 28 * (i + 1))),
        exportsRaw: Array.from({ length: s.exportCount }, (_, i) => Buffer.from(h.subarray(s.exportOffset + exportSize * i, s.exportOffset + exportSize * (i + 1)))),
        exportData: p.exports.map((e) => Buffer.from(u.subarray(e.serialOffset - s.totalHeaderSize, e.serialOffset - s.totalHeaderSize + e.serialSize))),
        depends: h.subarray(s.dependsOffset, s.assetRegistryDataOffset),
        registry: h.subarray(s.assetRegistryDataOffset, s.preloadDependencyOffset),
        preload: Array.from({ length: s.preloadDependencyCount }, (_, i) => h.readInt32LE(s.preloadDependencyOffset + 4 * i)),
        guid: null,
    };
}

function nameIndex(pkg, s) { const i = pkg.names.indexOf(s); if (i < 0) throw new Error(`${pkg.name}: no name ${s}`); return i; }
function addName(pkg, s) { let i = pkg.names.indexOf(s); if (i < 0) { i = pkg.names.length; pkg.names.push(s); } return i; }
function importEntry(pkg, classPackage, className, outer, objectName) {
    const b = Buffer.alloc(28);
    b.writeInt32LE(addName(pkg, classPackage), 0); b.writeInt32LE(addName(pkg, className), 8);
    b.writeInt32LE(outer, 16); b.writeInt32LE(addName(pkg, objectName), 20);
    pkg.imports.push(b);
    return -pkg.imports.length;
}

// Export table entry fields (UE4 516): class, super, template, outer, name(8), flags, size(8),
// offset(8), forced, notForClient, notForServer, guid(16), packageFlags, notAlwaysLoaded,
// isAsset, then the five preload-dependency fields.
const EX = { serialSize: 28, serialOffset: 36, firstDep: 84, sBs: 88, cBs: 92, sBc: 96, cBc: 100 };

function writePkg(pkg) {
    const { at, gens, rest } = summaryLayout(pkg.h);
    const summary = Buffer.from(pkg.h.subarray(0, pkg.p.summary.nameOffset));
    const names = Buffer.concat(pkg.names.map((s) => {
        const [a, b] = nameHashes(s); const t = Buffer.alloc(4); t.writeUInt16LE(a, 0); t.writeUInt16LE(b, 2);
        return Buffer.concat([fstr(s), t]);
    }));
    const imports = Buffer.concat(pkg.imports);
    const exportsLen = pkg.exportsRaw.length * pkg.exportsRaw[0].length;
    const preload = Buffer.concat(pkg.preload.map(i32));
    const nameOffset = summary.length, importOffset = nameOffset + names.length, exportOffset = importOffset + imports.length;
    const dependsOffset = exportOffset + exportsLen, registryOffset = dependsOffset + pkg.depends.length;
    const preloadOffset = registryOffset + pkg.registry.length, total = preloadOffset + preload.length;
    let off = total;
    pkg.exportsRaw.forEach((e, i) => {
        e.writeBigInt64LE(BigInt(pkg.exportData[i].length), EX.serialSize);
        e.writeBigInt64LE(BigInt(off), EX.serialOffset);
        off += pkg.exportData[i].length;
    });
    summary.writeInt32LE(total, at.totalHeaderSize);
    summary.writeInt32LE(pkg.names.length, at.nameCount); summary.writeInt32LE(nameOffset, at.nameOffset);
    summary.writeInt32LE(pkg.exportsRaw.length, at.exportCount); summary.writeInt32LE(exportOffset, at.exportOffset);
    summary.writeInt32LE(pkg.imports.length, at.importCount); summary.writeInt32LE(importOffset, at.importOffset);
    summary.writeInt32LE(dependsOffset, at.dependsOffset);
    if (pkg.guid) pkg.guid.copy(summary, at.guid);
    for (let g = 0; g < gens; g++) { summary.writeInt32LE(pkg.exportsRaw.length, at.generations + 8 * g); summary.writeInt32LE(pkg.names.length, at.generations + 8 * g + 4); }
    // After the generations: engine versions, compression, package source, cook list, texture
    // allocations, then AssetRegistryDataOffset, BulkDataStartOffset, WorldTileInfoDataOffset,
    // chunk ids, PreloadDependencyCount/Offset. Find them by their old values (all distinct here).
    const s = pkg.p.summary;
    if (summaryLayout(pkg.h).rest > summary.length) throw new Error('summary layout');
    const tail = summary.subarray(rest);
    const bulk = Buffer.alloc(8); bulk.writeBigInt64LE(BigInt(s.bulkDataStartOffset), 0);
    const bi = tail.indexOf(bulk); if (bi < 0) throw new Error('BulkDataStartOffset not found');
    tail.writeBigInt64LE(BigInt(off), bi);
    if (tail.readInt32LE(bi - 4) !== s.assetRegistryDataOffset) throw new Error('AssetRegistryDataOffset not where expected');
    tail.writeInt32LE(registryOffset, bi - 4);
    const pc = tail.length - 8;
    if (tail.readInt32LE(pc) !== s.preloadDependencyCount || tail.readInt32LE(pc + 4) !== s.preloadDependencyOffset) throw new Error('preload fields not at summary end');
    tail.writeInt32LE(pkg.preload.length, pc); tail.writeInt32LE(preloadOffset, pc + 4);
    const header = Buffer.concat([summary, names, imports, ...pkg.exportsRaw, pkg.depends, pkg.registry, preload]);
    if (header.length !== total) throw new Error('header size mismatch');
    const uexp = Buffer.concat([...pkg.exportData, Buffer.from([0xC1, 0x83, 0x2A, 0x9E])]);
    return { header, uexp };
}

// ---- tagged properties (enough for these CDOs) -----------------------------------------------
// Returns every tag with the positions of its Size field and value, including the inner tag of
// struct arrays, so a value can be resized and all enclosing sizes fixed up.
const LEAF_STRUCTS = ['Guid', 'SoftClassPath', 'SoftObjectPath'];
function readTags(buf, start, end, names, out = []) {
    let o = start;
    const nm = () => { const i = buf.readInt32LE(o), n = buf.readInt32LE(o + 4); o += 8; if (!(i in names)) throw new Error(`bad name index ${i} at ${o - 8}`); return n ? `${names[i]}_${n - 1}` : names[i]; };
    // One tag list, up to and including its "None"; returns the position after it.
    const list = (from, limit) => {
        o = from;
        while (o < limit) {
            const tagAt = o, name = nm();
            if (name === 'None') return o;
            const type = nm(); const sizeAt = o; const size = buf.readInt32LE(o); o += 8;
            let struct, inner;
            if (type === 'StructProperty') { struct = nm(); o += 16; } else if (type === 'BoolProperty') o += 1;
            else if (type === 'ByteProperty' || type === 'EnumProperty') nm(); else if (type === 'ArrayProperty') inner = nm();
            if (buf[o++]) o += 16;
            const valueAt = o;
            out.push({ name, type, struct, inner, tagAt, sizeAt, valueAt, size });
            if (type === 'StructProperty' && !LEAF_STRUCTS.includes(struct)) list(valueAt, valueAt + size);
            if (type === 'ArrayProperty' && inner === 'StructProperty') {
                const count = buf.readInt32LE(valueAt); o = valueAt + 4;
                nm(); nm(); const isizeAt = o; const isize = buf.readInt32LE(o); o += 8; const istruct = nm(); o += 16; if (buf[o++]) o += 16;
                out.push({ name: `${name}.inner`, type: 'inner', sizeAt: isizeAt, valueAt: o, size: isize });
                let p = o;
                if (!LEAF_STRUCTS.includes(istruct)) for (let k = 0; k < count; k++) p = list(p, o + isize);
            }
            o = valueAt + size;
        }
        throw new Error(`tag list at ${from} has no None`);
    };
    list(start, end);
    return out;
}

// Replace bytes [at, at+len) of an export with `data`, growing/shrinking every enclosing tag.
function splice(pkg, exp, tags, at, len, data) {
    const buf = pkg.exportData[exp];
    const delta = data.length - len;
    // Every tag whose value contains [at, at+len) grows (an append at a value's end counts).
    for (const t of tags) if (t.valueAt <= at && at + len <= t.valueAt + t.size) buf.writeInt32LE(buf.readInt32LE(t.sizeAt) + delta, t.sizeAt);
    pkg.exportData[exp] = Buffer.concat([buf.subarray(0, at), data, buf.subarray(at + len)]);
}

function findTag(tags, name, pred = () => true) {
    const hits = tags.filter((t) => t.name === name && pred(t));
    if (hits.length !== 1) throw new Error(`expected one ${name}, found ${hits.length}`);
    return hits[0];
}

function guidFrom(seed) { return crypto.createHash('sha256').update(seed).digest().subarray(0, 16); }

function makeEpisode(pak, ep) {
    const pkg = loadPkg(pak, TEMPLATE);
    const oldPath = PAK_DIR + TEMPLATE, newPath = PAK_DIR + 'Tutorials/' + ep.pkg;
    const rename = { [oldPath]: newPath, CatalystSinglePlayer_C: `${ep.pkg}_C`, Default__CatalystSinglePlayer_C: `Default__${ep.pkg}_C` };
    for (const [a, b] of Object.entries(rename)) pkg.names[nameIndex(pkg, a)] = b;
    pkg.guid = guidFrom(ep.guidSeed + '/package');

    const cdo = 1; // export #2
    const str = (s) => fstr(s);
    // Edit from the end of the export backwards so earlier positions stay valid.
    const edits = [];
    const tags = () => readTags(pkg.exportData[cdo], 0, pkg.exportData[cdo].length, pkg.names);
    const t0 = tags();
    const hints = nameIndex(pkg, '/Game/UI/LoadingScreens/Textures/LoadingScreenV2_Screens/W_LoadingTip_In-GameHints-1.W_LoadingTip_In-GameHints-1_C');
    for (const n of ['LoadingInScreenRef', 'LoadingOutScreenRef']) {
        const t = findTag(t0, n); const b = Buffer.alloc(8); b.writeInt32LE(hints, 0); edits.push({ at: t.valueAt, len: 8, data: b });
    }
    const inMaps = (t) => t0.some((m) => m.name === 'Maps' && m.valueAt <= t.tagAt && t.tagAt < m.valueAt + m.size);
    const readStr = (t) => { const b = pkg.exportData[cdo]; const n = b.readInt32LE(t.valueAt); return b.toString('latin1', t.valueAt + 4, t.valueAt + 3 + n); };
    const expect = (t, v) => { if (readStr(t) !== v) throw new Error(`${t.name}: expected "${v}", found "${readStr(t)}"`); return t; };
    const set = (t, v) => edits.push({ at: t.valueAt, len: t.size, data: str(v) });
    set(expect(findTag(t0, 'ID'), 'payload'), ep.id);
    edits.push({ at: findTag(t0, 'TutorialGUID').valueAt, len: 16, data: guidFrom(ep.guidSeed + '/tutorial') });
    if (ep.mapsFrom) {
        // Replace the whole Maps array with the source tutorial's map list (rebuilt with this
        // package's name indices), every map with the Conquest alias.
        const maps = findTag(t0, 'Maps'), inner = findTag(t0, 'Maps.inner');
        const buf = pkg.exportData[cdo];
        expect(findTag(t0, 'MapName'), 'Payload/Map_Payload');
        const fname = (n) => { const b = Buffer.alloc(8); b.writeInt32LE(nameIndex(pkg, n), 0); return b; };
        const strTag = (name, v) => { const val = str(v); const t = Buffer.alloc(9); t.writeInt32LE(val.length, 0); return Buffer.concat([fname(name), fname('StrProperty'), t, val]); };
        const elems = Buffer.concat(mapListFrom(pak, ep.mapsFrom).map((m) => Buffer.concat([strTag('MapName', m), strTag('GameMode', 'Conquest'), fname('None')])));
        const head = Buffer.from(buf.subarray(maps.valueAt, inner.valueAt)); // count + inner tag header
        head.writeInt32LE(mapListFrom(pak, ep.mapsFrom).length, 0);
        head.writeInt32LE(elems.length, inner.sizeAt - maps.valueAt);
        edits.push({ at: maps.valueAt, len: maps.size, data: Buffer.concat([head, elems]) });
    } else {
        set(expect(findTag(t0, 'MapName'), 'Payload/Map_Payload'), ep.map);
        set(expect(findTag(t0, 'GameMode', inMaps), 'catalyst'), 'Conquest');
    }
    set(expect(findTag(t0, 'GameMode', (t) => !inMaps(t)), 'BP_PayloadGameMode'), ep.gameMode || DEFAULT_GAME_MODE);
    set(expect(findTag(t0, 'ModeName'), 'payload'), 'conquest');
    edits.sort((a, b) => b.at - a.at);
    for (const e of edits) splice(pkg, cdo, tags(), e.at, e.len, e.data);
    return writePkg(pkg);
}

// The MapName list of a stock tutorial's ServerConfig (e.g. the 30 Conquest maps of solo Conquest).
function mapListFrom(pak, name) {
    const pkg = loadPkg(pak, name);
    const cdo = pkg.exportData.length - 1;
    const tags = readTags(pkg.exportData[cdo], 0, pkg.exportData[cdo].length, pkg.names);
    const b = pkg.exportData[cdo];
    const list = tags.filter((t) => t.name === 'MapName').map((t) => b.toString('latin1', t.valueAt + 4, t.valueAt + 3 + b.readInt32LE(t.valueAt)));
    if (!list.length) throw new Error(`${name}: no maps`);
    return list;
}

function makeDatabase(pak) {
    const pkg = loadPkg(pak, DATABASE);
    const added = EPISODES.map((ep) => {
        const pkgPath = PAK_DIR + 'Tutorials/' + ep.pkg;
        const p = importEntry(pkg, '/Script/CoreUObject', 'Package', 0, pkgPath);
        const c = importEntry(pkg, '/Script/Engine', 'BlueprintGeneratedClass', p, `${ep.pkg}_C`);
        importEntry(pkg, pkgPath, `${ep.pkg}_C`, p, `Default__${ep.pkg}_C`);
        return c;
    });
    const cdo = 1;
    const tags = readTags(pkg.exportData[cdo], 0, pkg.exportData[cdo].length, pkg.names);
    const arr = findTag(tags, 'TutorialClasses');
    if (arr.inner !== 'ObjectProperty') throw new Error('TutorialClasses is not an object array');
    const buf = pkg.exportData[cdo];
    const n = buf.readInt32LE(arr.valueAt);
    splice(pkg, cdo, tags, arr.valueAt + 4 + 4 * n, 0, Buffer.concat(added.map(i32)));
    pkg.exportData[cdo].writeInt32LE(n + added.length, arr.valueAt);
    // The CDO's create-before-serialization dependencies list every class in the array; add ours.
    const ex = pkg.exportsRaw[cdo];
    const first = ex.readInt32LE(EX.firstDep), sBs = ex.readInt32LE(EX.sBs), cBs = ex.readInt32LE(EX.cBs);
    const insertAt = first + sBs + cBs;
    pkg.preload.splice(insertAt, 0, ...added);
    ex.writeInt32LE(cBs + added.length, EX.cBs);
    for (const e of pkg.exportsRaw) { const f = e.readInt32LE(EX.firstDep); if (e !== ex && f >= insertAt) e.writeInt32LE(f + added.length, EX.firstDep); }
    return writePkg(pkg);
}

function main() {
    const check = process.argv.includes('--check');
    const pak = openPak(BASE, loadKey());
    const out = { [DATABASE]: makeDatabase(pak) };
    for (const ep of EPISODES) out['Tutorials/' + ep.pkg] = makeEpisode(pak, ep);
    const assets = [];
    let stale = false;
    for (const [name, { header, uexp }] of Object.entries(out)) {
        for (const [ext, data] of [['.uasset', header], ['.uexp', uexp]]) {
            const rel = name + ext, file = path.join(OUT, rel);
            const base = pak.entries.find((e) => e.name === rel);
            const sha = crypto.createHash('sha256').update(data).digest('hex');
            assets.push({ path: rel, replace: 'files/' + rel, baseSha256: base ? crypto.createHash('sha256').update(readEntry(pak, base)).digest('hex') : null, sha256: sha });
            if (check) { if (!fs.existsSync(file) || !fs.readFileSync(file).equals(data)) { console.error(`stale: ${rel}`); stale = true; } continue; }
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, data);
        }
    }
    if (check) { if (stale) process.exit(1); console.log('files/ up to date'); return; }
    const pjFile = path.join(__dirname, 'patch.json');
    const pj = JSON.parse(fs.readFileSync(pjFile, 'utf8'));
    pj.assets = assets;
    fs.writeFileSync(pjFile, JSON.stringify(pj, null, 2) + '\n');
    console.log(`wrote ${assets.length} files`);
}

if (require.main === module) main();
module.exports = { readTags, nameHashes };
