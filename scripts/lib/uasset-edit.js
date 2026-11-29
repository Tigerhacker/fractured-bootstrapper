'use strict';
// Helpers for editing cooked UE4.18 packages (FileVersionUE4 516, split .uasset/.uexp) in place:
// load a package from a pak, add names and imports, resize exports and tagged properties, and
// write the package back with every offset, count and preload dependency recomputed.
//
// Used by patches/*/make.js generators. Packages keep their layout (names, imports, exports,
// depends, asset registry, preload dependencies); loadPkg refuses any other.
const { readEntry } = require('./pak');
const ua = require('./uasset');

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

function loadPkg(pak, name, version = 516) {
    const h = Buffer.from(readEntry(pak, pak.entries.find((e) => e.name === name + '.uasset')));
    const u = Buffer.from(readEntry(pak, pak.entries.find((e) => e.name === name + '.uexp')));
    const p = ua.parse(h, u, { assumeVersion: version });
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
// An FName as the engine stores it: a trailing "_<n>" (no leading zero unless n is 0) is split
// off into the number field as n + 1, so "Image_74" is ("Image", 75). Every cooked name is
// stored split; an unsplit "Image_74" never matches the export it names.
function splitName(s) {
    const m = /^(.+)_(0|[1-9][0-9]{0,8})$/.exec(s);
    return m ? [m[1], Number(m[2]) + 1] : [s, 0];
}
// [name index, number] for s, adding the base name if needed.
function fname(pkg, s) { const [base, n] = splitName(s); return [addName(pkg, base), n]; }
function writeFName(pkg, buf, at, s) { const [i, n] = fname(pkg, s); buf.writeInt32LE(i, at); buf.writeInt32LE(n, at + 4); }

function importEntry(pkg, classPackage, className, outer, objectName) {
    const b = Buffer.alloc(28);
    writeFName(pkg, b, 0, classPackage); writeFName(pkg, b, 8, className);
    b.writeInt32LE(outer, 16); writeFName(pkg, b, 20, objectName);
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

// Replace export i's preload dependencies (each list: import/export indices) and shift the
// other exports' ranges to match.
function setDeps(pkg, i, deps) {
    const ex = pkg.exportsRaw[i];
    const first = ex.readInt32LE(EX.firstDep);
    const keys = ['sBs', 'cBs', 'sBc', 'cBc'];
    const old = keys.reduce((n, k) => n + ex.readInt32LE(EX[k]), 0);
    const flat = keys.flatMap((k) => deps[k] || []);
    if (old === 0 && first < 0 && flat.length === 0) return;
    if (first < 0) throw new Error('setDeps: export has no preload range');
    pkg.preload.splice(first, old, ...flat);
    for (const k of keys) ex.writeInt32LE((deps[k] || []).length, EX[k]);
    const delta = flat.length - old;
    for (const e of pkg.exportsRaw) { const f = e.readInt32LE(EX.firstDep); if (e !== ex && f > first) e.writeInt32LE(f + delta, EX.firstDep); }
}

function getDeps(pkg, i) {
    const ex = pkg.exportsRaw[i];
    let f = ex.readInt32LE(EX.firstDep);
    const out = {};
    for (const k of ['sBs', 'cBs', 'sBc', 'cBc']) { const n = ex.readInt32LE(EX[k]); out[k] = pkg.preload.slice(f, f + n); f += n; }
    return out;
}

module.exports = {
    nameHashes, fstr, i32, loadPkg, writePkg, nameIndex, addName, splitName, fname, writeFName, importEntry, EX,
    readTags, splice, findTag, setDeps, getDeps,
};
