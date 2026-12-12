// Minimal reader for cooked Unreal Engine 4 package headers (.uasset/.umap, optionally with the
// .uexp that holds the exports when the cook splits them). Enough to diff two packages: summary,
// name map, imports, exports and each export's serialized bytes. Not a property parser.
// Field order follows FPackageFileSummary / FObjectImport / FObjectExport serialization in UE4.
'use strict';

const TAG = 0x9e2a83c1;
// FileVersionUE4 thresholds used below (EUnrealEngineObjectUE4Version).
const V = {
    WORLD_LEVEL_INFO: 224, CHUNKID_ARRAY: 326, ENGINE_VERSION_OBJECT: 336, LOAD_FOR_EDITOR_GAME: 365,
    STRING_ASSET_REFERENCES: 384, COMPATIBLE_ENGINE_VERSION: 444, TEXT_IN_PACKAGES: 459,
    COOKED_ASSETS_IN_EDITOR: 485, NAME_HASHES: 504, PRELOAD_DEPENDENCIES: 507, TEMPLATE_INDEX: 508,
    SEARCHABLE_NAMES: 510, SERIALSIZE_64: 511,
};

class R {
    constructor(b, o = 0) { this.b = b; this.o = o; }
    i32() { const v = this.b.readInt32LE(this.o); this.o += 4; return v; }
    u32() { const v = this.b.readUInt32LE(this.o); this.o += 4; return v; }
    u16() { const v = this.b.readUInt16LE(this.o); this.o += 2; return v; }
    i64() { const v = Number(this.b.readBigInt64LE(this.o)); this.o += 8; return v; }
    guid() { const v = this.b.toString('hex', this.o, this.o + 16); this.o += 16; return v; }
    fstring() {
        const n = this.i32();
        if (n === 0) return '';
        if (n < 0) { const s = this.b.toString('utf16le', this.o, this.o - 2 * n - 2); this.o -= 2 * n; return s; }
        const s = this.b.toString('latin1', this.o, this.o + n - 1); this.o += n; return s;
    }
    fname(names) { const i = this.i32(), num = this.i32(); const s = names ? (names[i] ?? `#${i}`) : `#${i}`; return num ? `${s}_${num - 1}` : s; }
}

// opts.assumeVersion: FileVersionUE4 to use for unversioned packages (cooked with -unversioned,
// which write 0 and no custom versions; the loading engine then applies its own version).
function parse(header, exportsFile = null, opts = {}) {
    const r = new R(header);
    const s = {};
    if (r.u32() !== TAG) throw new Error('not an Unreal package (bad tag)');
    s.legacyFileVersion = r.i32();
    if (s.legacyFileVersion !== -4) s.legacyUE3Version = r.i32();
    s.fileVersionUE4 = r.i32();
    s.fileVersionLicenseeUE4 = r.i32();
    s.customVersions = [];
    if (s.legacyFileVersion <= -2) {
        const n = r.i32();
        for (let i = 0; i < n; i++) {
            if (s.legacyFileVersion === -2) s.customVersions.push({ tag: r.i32(), version: r.i32() });
            else if (s.legacyFileVersion >= -5) s.customVersions.push({ key: r.guid(), version: r.i32(), name: r.fstring() });
            else s.customVersions.push({ key: r.guid(), version: r.i32() });
        }
    }
    s.unversioned = s.fileVersionUE4 === 0;
    const ver = s.unversioned ? opts.assumeVersion : s.fileVersionUE4;
    if (!ver) throw new Error('unversioned package: pass opts.assumeVersion');
    s.totalHeaderSize = r.i32();
    s.folderName = r.fstring();
    s.packageFlags = r.u32();
    s.nameCount = r.i32(); s.nameOffset = r.i32();
    if (ver >= V.TEXT_IN_PACKAGES) { s.gatherableTextDataCount = r.i32(); s.gatherableTextDataOffset = r.i32(); }
    s.exportCount = r.i32(); s.exportOffset = r.i32();
    s.importCount = r.i32(); s.importOffset = r.i32();
    s.dependsOffset = r.i32();
    if (ver >= V.STRING_ASSET_REFERENCES) { s.softPackageReferencesCount = r.i32(); s.softPackageReferencesOffset = r.i32(); }
    if (ver >= V.SEARCHABLE_NAMES) s.searchableNamesOffset = r.i32();
    s.thumbnailTableOffset = r.i32();
    s.guid = r.guid();
    s.generations = []; { const n = r.i32(); for (let i = 0; i < n; i++) s.generations.push({ exportCount: r.i32(), nameCount: r.i32() }); }
    const engineVersion = () => ({ major: r.u16(), minor: r.u16(), patch: r.u16(), changelist: r.u32(), branch: r.fstring() });
    if (ver >= V.ENGINE_VERSION_OBJECT) s.savedByEngineVersion = engineVersion(); else s.engineChangelist = r.i32();
    if (ver >= V.COMPATIBLE_ENGINE_VERSION) s.compatibleWithEngineVersion = engineVersion();
    s.compressionFlags = r.u32();
    { const n = r.i32(); if (n) throw new Error('compressed packages not supported'); }
    s.packageSource = r.u32();
    s.additionalPackagesToCook = []; { const n = r.i32(); for (let i = 0; i < n; i++) s.additionalPackagesToCook.push(r.fstring()); }
    if (s.legacyFileVersion > -7) s.numTextureAllocations = r.i32();
    s.assetRegistryDataOffset = r.i32();
    s.bulkDataStartOffset = r.i64();
    if (ver >= V.WORLD_LEVEL_INFO) s.worldTileInfoDataOffset = r.i32();
    if (ver >= V.CHUNKID_ARRAY) { s.chunkIds = []; const n = r.i32(); for (let i = 0; i < n; i++) s.chunkIds.push(r.i32()); }
    if (ver >= V.PRELOAD_DEPENDENCIES) { s.preloadDependencyCount = r.i32(); s.preloadDependencyOffset = r.i32(); }

    const names = [];
    r.o = s.nameOffset;
    for (let i = 0; i < s.nameCount; i++) { names.push(r.fstring()); if (ver >= V.NAME_HASHES) r.o += 4; }

    const imports = [];
    r.o = s.importOffset;
    for (let i = 0; i < s.importCount; i++) {
        imports.push({ classPackage: r.fname(names), className: r.fname(names), outerIndex: r.i32(), objectName: r.fname(names) });
    }
    const exports = [];
    r.o = s.exportOffset;
    for (let i = 0; i < s.exportCount; i++) {
        const e = { classIndex: r.i32(), superIndex: r.i32() };
        if (ver >= V.TEMPLATE_INDEX) e.templateIndex = r.i32();
        e.outerIndex = r.i32();
        e.objectName = r.fname(names);
        e.objectFlags = r.u32();
        if (ver >= V.SERIALSIZE_64) { e.serialSize = r.i64(); e.serialOffset = r.i64(); } else { e.serialSize = r.i32(); e.serialOffset = r.i32(); }
        e.forcedExport = r.i32(); e.notForClient = r.i32(); e.notForServer = r.i32();
        e.packageGuid = r.guid(); e.packageFlags = r.u32();
        if (ver >= V.LOAD_FOR_EDITOR_GAME) e.notAlwaysLoadedForEditorGame = r.i32();
        if (ver >= V.COOKED_ASSETS_IN_EDITOR) e.isAsset = r.i32();
        if (ver >= V.PRELOAD_DEPENDENCIES) {
            e.firstExportDependency = r.i32();
            e.serializationBeforeSerializationDependencies = r.i32(); e.createBeforeSerializationDependencies = r.i32();
            e.serializationBeforeCreateDependencies = r.i32(); e.createBeforeCreateDependencies = r.i32();
        }
        exports.push(e);
    }
    // Serialized export bytes: offsets are into header+exports as one stream.
    const whole = exportsFile ? Buffer.concat([header, exportsFile]) : header;
    for (const e of exports) e.data = whole.subarray(e.serialOffset, e.serialOffset + e.serialSize);

    const pkg = { summary: s, names, imports, exports, headerEnd: r.o };
    pkg.resolve = (idx) => resolve(pkg, idx);
    for (const e of exports) e.path = pkg.resolve(exports.indexOf(e) + 1);
    return pkg;
}

// Object index: >0 export (1-based), <0 import (-1-based), 0 null. Returns a readable path.
function resolve(pkg, idx, depth = 0) {
    if (!idx) return '';
    if (depth > 64) return '<cycle>';
    if (idx < 0) {
        const im = pkg.imports[-idx - 1]; if (!im) return `<bad import ${idx}>`;
        const outer = resolve(pkg, im.outerIndex, depth + 1);
        return (outer ? outer + '.' : '') + im.objectName;
    }
    const ex = pkg.exports[idx - 1]; if (!ex) return `<bad export ${idx}>`;
    const outer = resolve(pkg, ex.outerIndex, depth + 1);
    return (outer ? outer + '.' : '') + ex.objectName;
}

function importKey(pkg, im) { return `${im.classPackage}.${im.className} ${resolve(pkg, -(pkg.imports.indexOf(im) + 1))}`; }

// TotalHeaderSize from a package summary, without parsing the rest (works for unversioned too):
// in a single-file cook the exports start right after it.
function totalHeaderSize(buf) {
    const r = new R(buf);
    if (r.u32() !== TAG) throw new Error('not an Unreal package (bad tag)');
    const legacy = r.i32();
    if (legacy !== -4) r.i32();
    r.i32(); r.i32();
    if (legacy <= -2) {
        const n = r.i32();
        for (let i = 0; i < n; i++) {
            if (legacy === -2) { r.i32(); r.i32(); } else if (legacy >= -5) { r.guid(); r.i32(); r.fstring(); } else { r.guid(); r.i32(); }
        }
    }
    return r.i32();
}

module.exports = { parse, resolve, importKey, totalHeaderSize, V };
