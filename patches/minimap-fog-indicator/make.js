#!/usr/bin/env node
// Regenerates files/ for the minimap-fog-indicator patch from the pristine BP.pak.
//
//   node patches/minimap-fog-indicator/make.js          # write files/ and patch.json hashes
//   node patches/minimap-fog-indicator/make.js --check  # fail if files/ would change
//   node patches/minimap-fog-indicator/make.js --list   # print the old and new script
//
// The fog controllers (Maps/Conquest/SpaceWeather/BP_FogController*) call the native
// spaceGameHUD::SetFogStateChanged(area, active) on the local player's HUD when a sector's fog
// starts and ends. The native code passes the area's DetectionAreaId to the Blueprint event
// SpaceGameHUDBlueprint.BP_FogStateChange(id, active). In the 2017 HTML HUD that state drew red
// diagonal stripes over the sector on the minimap (minimap-style.css, ".map-sector.fog:before");
// the UMG HUD that replaced it only prints a debug string there.
//
// This rewrites BP_FogStateChange so the UMG minimap shows the stripes again:
//
//   if (!IsValid(MainHUDWidgetReference)) return;
//   Sector = None;
//   MainHUDWidgetReference.W_Minimap.GetSectorById(id, out Sector);
//   if (!IsValid(Sector)) return;
//   if (active) {
//       Brush = { ResourceObject: T_FogBand, DrawAs: Image, Tiling: Both, ImageSize, TintColor };
//       Sector.Image_74.SetBrush(Brush);
//       Sector.Image_74.SetVisibility(HitTestInvisible);
//   } else {
//       Sector.Image_74.SetVisibility(Hidden);
//   }
//
// Image_74 is an unused, hidden Image filling the bottom layer of every W_MinimapSector (its
// stock brush is M_SectorBackground; nothing references it), so W_MinimapSector itself is not
// changed. The two unused debug-string locals of the function become the Sector and Brush locals
// (renamed, retyped); everything else in the package is copied byte for byte.
//
// The stripes are a new texture, UI/T_FogBand, made from stripes.png (drawn from the
// 2017 CSS by make-stripes.js). Its package is the stock HUD/T_HealthSegment_02 (a cooked UI
// texture, uncompressed B8G8R8A8, pixels inline in the .uexp) with the names, size, pixels and
// GUIDs replaced.
//
// The stripes scroll, like the 2017 ones did: the brush draws a new material, HUD/M_NebulaStorm,
// a copy of the stock UI material Materials/UI/M_HazardScroll (from MAT.pak) whose one texture
// reference (its TextureSample expression) points at T_FogBand instead of the minimap
// hazard texture. Its compiled Slate pixel shader (disassembled with D3DDisassemble) multiplies the
// UV by the brush tiling, adds the view's time to U (one texture width per second; the sampler wraps),
// takes opacity from the texture's alpha and multiplies by the vertex colour, so tint and tiling
// work as for a texture brush. Every export is copied byte for byte; only names and the package
// GUID change.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { openPak, readEntry, loadKey } = require(path.join(ROOT, 'scripts/lib/pak'));
const E = require(path.join(ROOT, 'scripts/lib/uasset-edit'));
const K = require(path.join(ROOT, 'scripts/lib/kismet'));
const { A } = K;

const BASE = path.join(ROOT, 'vanilla/spacegame/Content/Paks/BP.pak');
// MAT.pak from the Steam install (copy it to vanilla/; it is gitignored like the other Steam files).
const MAT_BASE = path.join(ROOT, 'vanilla/spacegame/Content/Paks/MAT.pak');
// The material's package path and name together, and the texture's, must have the same lengths as the
// stock names they replace (47 and 38 characters): see makeMaterial.
const MATERIAL = 'HUD/M_NebulaStorm';
const MATERIAL_TEMPLATE = { pak: 'Materials', name: 'UI/M_HazardScroll', path: '/Game/Materials/UI/M_HazardScroll',
    sha256: { '.uasset': '646cd43c43dbf29d915229853626c51c3e961a77b33bca4c00511ede62f2a901', '.uexp': 'a487ac995e10ef8808d81ebe04dd71322a431cd2d735ead098c52e3f2a74a494' } };
const OUT = path.join(__dirname, 'files');
const ASSET = 'HUD/SpaceGameHUDBlueprint';
const TEXTURE = 'UI/T_FogBand';
const TEXTURE_TEMPLATE = 'HUD/T_HealthSegment_02';
const PNG = path.join(__dirname, 'stripes.png');
const png = require(path.join(ROOT, 'scripts/lib/png'));
const { TILE_W, TILE_H } = require('./make-stripes');

// The texture already carries the 2017 colour and 20% opacity; drawn at its tile size (HUD units,
// see make-stripes.js) the stripes are 24 units apart at 25deg, like the 1.5em stripes of the HTML
// HUD, and tile seamlessly. The material scrolls them left by one tile width (56.79 units) per
// second, which for 25deg stripes looks the same as moving down at 56.79 * tan 25deg = 26.5 units/s
// (the HTML moved them down at 10em per 5 s = 32 px/s).
const BRUSH = { imageSize: [TILE_W, TILE_H], tint: [1, 1, 1, 1] };
const DRAW_AS_IMAGE = 3; // ESlateBrushDrawType::Image
const TILE_BOTH = 3; // ESlateBrushTileType::Both
const NO_MIRROR = 0; // ESlateBrushMirrorType::NoMirror
const VIS_HIDDEN = 2, VIS_HIT_TEST_INVISIBLE = 3; // ESlateVisibility
const FUNC_HAS_DEFAULTS = 0x00800000;
const CPF_INSTANCED_REFERENCE = 0x80000n;

// Export table entry fields (UE4 516): class, super, template, outer, object name.
const EXF = { cls: 0, template: 8, outer: 12, name: 16 };

// ---- the stripe texture ---------------------------------------------------------------------
// T_HealthSegment_02's single export (Texture2D, flags public|standalone|transactional):
//   tags: ImportedSize (IntPoint, value at 49), LightingGuid (Guid, value at 106), LODGroup
//   TEXTUREGROUP_UI, CompressionSettings TC_EditorIcon, None
//   UObject has-GUID (4, 0), UTexture and UTexture2D strip flags (2 + 2), bCooked (4)
//   PixelFormatName FName PF_B8G8R8A8, SkipOffset int32 (absolute offset of the next format name)
//   FTexturePlatformData: SizeX, SizeY, NumSlices, PixelFormat FString, FirstMip, NumMips,
//     per mip: bCooked, bulk data (flags 0x48 = ForceInlinePayload|SingleUse, element count,
//     size on disk, absolute offset in file (int64), payload), SizeX, SizeY
//   PixelFormatName None
// ---- the scrolling material ------------------------------------------------------------------
function makeMaterial(matPak) {
    const pkg = E.loadPkg(matPak, MATERIAL_TEMPLATE.name);
    for (const [ext, want] of Object.entries(MATERIAL_TEMPLATE.sha256)) {
        const got = crypto.createHash('sha256').update(readEntry(matPak, matPak.entries.find((e) => e.name === MATERIAL_TEMPLATE.name + ext))).digest('hex');
        if (got !== want) throw new Error(`${MATERIAL_TEMPLATE.name}${ext} in MAT.pak is not the expected stock file (sha256 ${got})`);
    }
    const rename = {
        [MATERIAL_TEMPLATE.path]: `/Game/Blueprints/${MATERIAL}`,
        [path.basename(MATERIAL_TEMPLATE.name)]: path.basename(MATERIAL),
        '/Game/Textures/UI/Minimap/hazard': `/Game/Blueprints/${TEXTURE}`,
        hazard: path.basename(TEXTURE),
    };
    for (const [a, b] of Object.entries(rename)) pkg.names[E.nameIndex(pkg, a)] = b;
    pkg.guid = crypto.createHash('sha256').update('fractured-bootstrapper/minimap-fog-indicator/material-package').digest().subarray(0, 16);
    // The material's export holds absolute file positions (header + .uexp), e.g. the int32
    // EndOffset after each shader's type FName in the inline shader maps, which the loader seeks to
    // after every shader. Shifting those 52 by the header growth was not enough (the game still
    // misread the shader maps: "Bad name index ...", then "shaders were not cooked into this
    // material"), so the header is kept at exactly the stock size instead: the new names have the
    // same total length as the old ones and every stored position stays valid unchanged.
    const files = E.writePkg(pkg);
    const stockHeader = pkg.p.summary.totalHeaderSize;
    if (files.header.length !== stockHeader) throw new Error(`${MATERIAL} header is ${files.header.length} bytes, the stock one ${stockHeader}: keep the renamed names' total length`);
    if (!files.uexp.equals(readEntry(matPak, matPak.entries.find((e) => e.name === MATERIAL_TEMPLATE.name + '.uexp')))) throw new Error('material .uexp changed');
    if (shaderEndOffsets(pkg.exportData[0], stockHeader, pkg.names).length !== 52) throw new Error(`expected 52 shader EndOffsets in ${MATERIAL_TEMPLATE.name}`);
    return { pkg, files };
}

// Positions of the int32 EndOffsets in a material export: a shader or vertex-factory type FName
// (T... or F..., not the FMaterialUniformExpression* types; number 0) followed by an int32 v with
// headerSize < v - headerSize <= export end, i.e. a position after the record inside the export.
// In the stock file each one lands on the next record or on the end of its shader map's list.
function shaderEndOffsets(data, headerSize, names) {
    const types = new Set(names.map((n, i) => [n, i]).filter(([n]) => /^[TF][A-Z]/.test(n) && !/^FMaterialUniform/.test(n)).map(([, i]) => i));
    const out = [];
    for (let p = 0; p + 12 <= data.length; p++) {
        if (!types.has(data.readInt32LE(p)) || data.readInt32LE(p + 4) !== 0) continue;
        const v = data.readInt32LE(p + 8) - headerSize;
        if (v > p + 12 && v <= data.length) out.push(p + 8);
    }
    return out;
}

function makeTexture(pak) {
    const pkg = E.loadPkg(pak, TEXTURE_TEMPLATE);
    const oldName = path.basename(TEXTURE_TEMPLATE), newName = path.basename(TEXTURE);
    pkg.names[E.nameIndex(pkg, `/Game/Blueprints/${TEXTURE_TEMPLATE}`)] = `/Game/Blueprints/${TEXTURE}`;
    pkg.names[E.nameIndex(pkg, oldName)] = newName;
    const guid = (what) => crypto.createHash('sha256').update(`fractured-bootstrapper/minimap-fog-indicator/${what}`).digest().subarray(0, 16);
    pkg.guid = guid('package');

    const img = png.decode(fs.readFileSync(PNG));
    const old = pkg.exportData[0];
    const pf = E.nameIndex(pkg, 'PF_B8G8R8A8');
    const key = Buffer.alloc(8); key.writeInt32LE(pf, 0);
    const at = old.indexOf(key);
    if (at !== 224) throw new Error('template texture layout changed');
    if (old.readInt32LE(0) !== E.nameIndex(pkg, 'ImportedSize') || old.readInt32LE(57) !== E.nameIndex(pkg, 'LightingGuid')) throw new Error('template tags changed');
    const head = Buffer.from(old.subarray(0, at + 8)); // tags, strip flags, bCooked, PixelFormatName
    head.writeInt32LE(img.width, 49); head.writeInt32LE(img.height, 53);
    guid('lighting').copy(head, 106);
    const i32 = E.i32;
    const fmt = E.fstr('PF_B8G8R8A8');
    const bgra = Buffer.alloc(img.data.length);
    for (let i = 0; i < img.data.length; i += 4) { bgra[i] = img.data[i + 2]; bgra[i + 1] = img.data[i + 1]; bgra[i + 2] = img.data[i]; bgra[i + 3] = img.data[i + 3]; }
    const build = (headerSize) => {
        const pre = Buffer.concat([i32(img.width), i32(img.height), i32(1), fmt, i32(0), i32(1), i32(1), i32(0x48), i32(bgra.length), i32(bgra.length)]);
        const dataAt = head.length + 4 + pre.length + 8; // after SkipOffset, the platform data so far and the int64 offset
        const off = Buffer.alloc(8); off.writeBigInt64LE(BigInt(headerSize + dataAt), 0);
        const body = Buffer.concat([pre, off, bgra, i32(img.width), i32(img.height)]);
        const none = Buffer.alloc(8); none.writeInt32LE(E.nameIndex(pkg, 'None'), 0);
        const skip = i32(headerSize + head.length + 4 + body.length); // where the closing None starts
        return Buffer.concat([head, skip, body, none]);
    };
    pkg.exportData[0] = build(0);
    const headerSize = E.writePkg(pkg).header.length; // the header's size doesn't depend on export data
    pkg.exportData[0] = build(headerSize);
    const out = E.writePkg(pkg);
    if (out.header.length !== headerSize) throw new Error('texture header size changed');
    return out;
}

function make(pak) {
    const pkg = E.loadPkg(pak, ASSET);
    const P = pkg.p;
    const exportIndex = (name, outerName) => {
        const hits = P.exports.map((e, i) => i).filter((i) => P.exports[i].objectName === name
            && (outerName === undefined || P.resolve(P.exports[i].outerIndex).endsWith(outerName)));
        if (hits.length !== 1) throw new Error(`expected one export ${name} in ${outerName}, found ${hits.length}`);
        return hits[0] + 1; // package index
    };
    // Existing import by full path, or a new one.
    const imports = new Map(P.imports.map((_, i) => [P.resolve(-(i + 1)), -(i + 1)]));
    const imp = (full, classPackage, className) => {
        if (imports.has(full)) return imports.get(full);
        const cut = Math.max(full.lastIndexOf('.'), full.lastIndexOf(':'));
        const outerPath = full.slice(0, cut);
        const outer = cut < 0 ? 0 : (imports.get(outerPath) || imp(outerPath, ...outerKind(outerPath)));
        const objectName = cut < 0 ? full : full.slice(cut + 1);
        const i = E.importEntry(pkg, classPackage, className, outer, objectName);
        imports.set(full, i);
        return i;
    };
    const outerKind = (full) => {
        if (!full.includes('.')) return ['/Script/CoreUObject', 'Package'];
        throw new Error(`no import for ${full}`);
    };
    const cls = (full) => imp(full, '/Script/CoreUObject', 'Class');
    const fn = (full) => imp(full, '/Script/CoreUObject', 'Function');
    const struct = (full) => imp(full, '/Script/CoreUObject', 'ScriptStruct');
    const prop = (full, type) => imp(full, '/Script/CoreUObject', type);

    // ---- what the new script references ----
    const func = exportIndex('BP_FogStateChange', 'SpaceGameHUDBlueprint_C');
    const id = exportIndex('id', 'BP_FogStateChange');
    const active = exportIndex('active', 'BP_FogStateChange');
    const sectorLocal = exportIndex('CallFunc_Conv_IntToString_ReturnValue', 'BP_FogStateChange');
    const brushLocal = exportIndex('CallFunc_Conv_BoolToString_ReturnValue', 'BP_FogStateChange');
    const hudRef = exportIndex('MainHUDWidgetReference', 'SpaceGameHUDBlueprint_C');

    const isValid = imp('/Script/Engine.KismetSystemLibrary.IsValid');
    const systemLib = imp('/Script/Engine.Default__KismetSystemLibrary');
    const minimapProp = imp('/Game/Blueprints/HUD/W_MainHUD_01.W_MainHUD_01_C.W_Minimap');
    const mainHudClass = imp('/Game/Blueprints/HUD/W_MainHUD_01.W_MainHUD_01_C');
    const linearColor = imp('/Script/CoreUObject.LinearColor');

    imp('/Game/Blueprints/HUD/W_MinimapSector', '/Script/CoreUObject', 'Package');
    const sectorClass = imp('/Game/Blueprints/HUD/W_MinimapSector.W_MinimapSector_C', '/Script/UMG', 'WidgetBlueprintGeneratedClass');
    // The cooker imports a Blueprint class's CDO with every Blueprint class it imports (all 5735
    // such imports in BP.pak). Without it the event-driven loader can't resolve the class's
    // members while W_MinimapSector is still loading ("Could not find import None.Image_74"),
    // and the unresolved property crashed the first fog event.
    imp('/Game/Blueprints/HUD/W_MinimapSector.Default__W_MinimapSector_C', '/Game/Blueprints/HUD/W_MinimapSector', 'W_MinimapSector_C');
    const image74 = prop('/Game/Blueprints/HUD/W_MinimapSector.W_MinimapSector_C.Image_74', 'ObjectProperty');
    imp(`/Game/Blueprints/${MATERIAL}`, '/Script/CoreUObject', 'Package');
    const stripes = imp(`/Game/Blueprints/${MATERIAL}.${path.basename(MATERIAL)}`, '/Script/Engine', 'Material');
    imp('/Script/UMG', '/Script/CoreUObject', 'Package');
    const imageClass = cls('/Script/UMG.Image');
    const setBrush = fn('/Script/UMG.Image.SetBrush');
    imp('/Script/SlateCore', '/Script/CoreUObject', 'Package');
    const slateBrush = struct('/Script/SlateCore.SlateBrush');
    const vector2D = struct('/Script/CoreUObject.Vector2D');
    const margin = struct('/Script/SlateCore.Margin');
    const slateColor = struct('/Script/SlateCore.SlateColor');
    const m = {
        imageSize: prop('/Script/SlateCore.SlateBrush.ImageSize', 'StructProperty'),
        margin: prop('/Script/SlateCore.SlateBrush.Margin', 'StructProperty'),
        tintColor: prop('/Script/SlateCore.SlateBrush.TintColor', 'StructProperty'),
        resourceObject: prop('/Script/SlateCore.SlateBrush.ResourceObject', 'ObjectProperty'),
        drawAs: prop('/Script/SlateCore.SlateBrush.DrawAs', 'ByteProperty'),
        tiling: prop('/Script/SlateCore.SlateBrush.Tiling', 'ByteProperty'),
        mirroring: prop('/Script/SlateCore.SlateBrush.Mirroring', 'ByteProperty'),
    };
    const getSectorById = E.fname(pkg, 'GetSectorById');
    const setVisibility = E.fname(pkg, 'SetVisibility');

    // ---- the two locals: CallFunc_Conv_IntToString_ReturnValue (StrProperty) becomes
    // FogSector (ObjectProperty, W_MinimapSector_C), CallFunc_Conv_BoolToString_ReturnValue
    // becomes FogBrush (StructProperty, SlateBrush). Property data: None, Next, ArrayDim,
    // PropertyFlags, RepNotifyFunc, then PropertyClass / Struct.
    const retype = (index, newName, className, extra) => {
        const ex = pkg.exportsRaw[index - 1];
        if (P.resolve(ex.readInt32LE(EXF.cls)) !== '/Script/CoreUObject.StrProperty') throw new Error(`export ${index} is not a StrProperty`);
        ex.writeInt32LE(imp(`/Script/CoreUObject.${className}`), EXF.cls);
        ex.writeInt32LE(imp(`/Script/CoreUObject.Default__${className}`), EXF.template);
        E.writeFName(pkg, ex, EXF.name, newName);
        if (pkg.exportData[index - 1].length !== 32) throw new Error(`export ${index}: unexpected property data`);
        pkg.exportData[index - 1] = Buffer.concat([pkg.exportData[index - 1], E.i32(extra)]);
    };
    retype(sectorLocal, 'FogSector', 'ObjectProperty', sectorClass);
    // CPF_InstancedReference, which the compiler gives every widget-typed local (all 232 such
    // ObjectProperty locals in BP.pak). PropertyFlags are the uint64 at offset 16.
    const sectorData = pkg.exportData[sectorLocal - 1];
    sectorData.writeBigUInt64LE(sectorData.readBigUInt64LE(16) | CPF_INSTANCED_REFERENCE, 16);
    retype(brushLocal, 'FogBrush', 'StructProperty', slateBrush);
    // Preload dependencies as the cooker writes them for such locals: the BP class an object
    // property points to is created before it is serialized; a struct is serialized first.
    const funcCbc = { cBc: [func] };
    if (JSON.stringify(E.getDeps(pkg, sectorLocal - 1)) !== JSON.stringify({ sBs: [], cBs: [], sBc: [], cBc: [func] })) throw new Error('unexpected local deps');
    E.setDeps(pkg, sectorLocal - 1, { cBs: [sectorClass], ...funcCbc });
    E.setDeps(pkg, brushLocal - 1, { sBs: [slateBrush], ...funcCbc });

    // ---- the script ----
    const valid = (e) => A.context(A.object(systemLib), A.final(isValid, e));
    const sector = A.local(sectorLocal), brush = A.local(brushLocal);
    const image = A.context(sector, A.instance(image74), image74);
    const program = [
        A.jumpIfNot('end', valid(A.instance(hudRef))),
        A.letObj(sector, A.noObject()),
        A.context(A.context(A.instance(hudRef), A.instance(minimapProp), minimapProp), A.virtual(getSectorById, A.local(id), sector)),
        A.jumpIfNot('end', valid(sector)),
        A.jumpIfNot('clear', A.local(active)),
        A.let(m.imageSize, A.member(m.imageSize, brush), A.struct(vector2D, 8, ...BRUSH.imageSize.map(A.float))),
        A.let(m.margin, A.member(m.margin, brush), A.struct(margin, 16, A.float(0), A.float(0), A.float(0), A.float(0))),
        A.let(m.tintColor, A.member(m.tintColor, brush), A.struct(slateColor, 40, A.struct(linearColor, 16, ...BRUSH.tint.map(A.float)), A.byte(0))),
        A.letObj(A.member(m.resourceObject, brush), A.object(stripes)),
        A.let(m.drawAs, A.member(m.drawAs, brush), A.byte(DRAW_AS_IMAGE)),
        A.let(m.tiling, A.member(m.tiling, brush), A.byte(TILE_BOTH)),
        A.let(m.mirroring, A.member(m.mirroring, brush), A.byte(NO_MIRROR)),
        A.context(image, A.final(setBrush, brush)),
        A.context(image, A.virtual(setVisibility, A.byte(VIS_HIT_TEST_INVISIBLE))),
        A.jump('end'),
        A.label('clear'),
        A.context(image, A.virtual(setVisibility, A.byte(VIS_HIDDEN))),
        A.label('end'),
        A.ret(A.nothing()),
        A.end(),
    ];
    const { script, memSize } = K.assemble(program);
    const before = pkg.exportData[func - 1];
    pkg.exportData[func - 1] = K.replaceScript(before, script, memSize);
    // FUNC_HasDefaults: with it, UFunction::InitializeDerivedMembers sets FirstPropertyToInit to the
    // first local that isn't zero-constructible (FogBrush), so the VM runs FSlateBrush's
    // constructor on each call. Without it the local stays zeroed but is still destroyed on return
    // (FSlateBrush has a virtual destructor): a null vtable call. All 665 BP.pak functions with a
    // non-parameter struct local have this flag.
    const fd = pkg.exportData[func - 1], pf = K.parseFunction(fd);
    fd.writeUInt32LE((pf.flags | FUNC_HAS_DEFAULTS) >>> 0, pf.scriptAt + pf.diskSize);

    // The function's own dependencies: everything its script references is created before the
    // function is serialized (the stock list keeps the debug-print imports; they stay valid).
    const deps = E.getDeps(pkg, func - 1);
    const add = [systemLib, isValid, mainHudClass, minimapProp, sectorClass, image74, imageClass, setBrush, stripes,
        slateBrush, vector2D, margin, slateColor, linearColor, ...Object.values(m)].filter((i) => !deps.cBs.includes(i));
    E.setDeps(pkg, func - 1, { ...deps, cBs: [...deps.cBs, ...add] });

    const nameAtIn = (q) => (b, at) => { const n = b.readInt32LE(at + 4); return q.names[b.readInt32LE(at)] + (n ? `_${n - 1}` : ''); };
    const nameAt = nameAtIn(pkg);
    const texture = makeTexture(pak);
    const material = makeMaterial(openPak(MAT_BASE, loadKey()));
    const added = { [TEXTURE]: texture, [MATERIAL]: material.files };
    checkImports(pak, pkg, P.imports.length, nameAt, added);
    checkImports(pak, material.pkg, 0, nameAtIn(material.pkg), added);

    const listing = (data) => {
        const impPath = (i) => { const b = pkg.imports[-i - 1]; const o = b.readInt32LE(16), n = nameAt(b, 20); return o ? `${impPath(o)}.${n}` : n; };
        const ref = (i) => i === 0 ? 'null' : (i < 0 ? impPath(i) : nameAt(pkg.exportsRaw[i - 1], EXF.name))
            .replace(/^\/Script\/|^\/Game\/Blueprints\//, '').replace(/^.*\.BP_FogStateChange\./, '').replace(/^CallFunc_Conv_IntToString_ReturnValue$/, 'FogSector').replace(/^CallFunc_Conv_BoolToString_ReturnValue$/, 'FogBrush');
        const f = K.parseFunction(data);
        const d = K.disassemble(f.script, { ref, name: (i) => pkg.names[i] });
        if (d.memSize !== f.memSize) throw new Error(`BytecodeBufferSize ${f.memSize} != disassembled ${d.memSize}`);
        return d.statements.map((s) => `${String(s.mem).padStart(5)}  ${s.text}`).join('\n');
    };
    return { files: { [ASSET]: E.writePkg(pkg), [TEXTURE]: texture, [MATERIAL]: material.files }, before: listing(before), after: listing(pkg.exportData[func - 1]) };
}

// Every new import of a /Game/Blueprints object must name an export of the package that ships it,
// exactly as the loader matches it: name and number, class, and outer chain. Checked against the
// stock package and against any patch in patches/ that replaces it (e.g. minimap-jamming-display's
// W_MinimapSector), and the packages this patch itself adds (`extra`: rel -> {header, uexp}).
function checkImports(pak, pkg, stockCount, nameAt, extra = {}) {
    const ua = require(path.join(ROOT, 'scripts/lib/uasset'));
    // Names compare as stored (string#number), the way the loader compares FNames.
    const imp = (i) => { const b = pkg.imports[-i - 1]; return { cls: nameAt(b, 8), outer: b.readInt32LE(16), name: nameAt(b, 20), key: `${pkg.names[b.readInt32LE(20)]}#${b.readInt32LE(24)}` }; };
    const chain = (i) => { const out = []; for (let k = i; k; k = imp(k).outer) out.unshift(imp(k)); return out; };
    const variants = (rel) => {
        const out = [];
        if (extra[rel]) out.push({ src: 'this patch', h: extra[rel].header, u: extra[rel].uexp });
        const base = pak.entries.find((e) => e.name === rel + '.uasset');
        if (base) out.push({ src: 'BP.pak', h: readEntry(pak, base), u: readEntry(pak, pak.entries.find((e) => e.name === rel + '.uexp')) });
        for (const dir of fs.readdirSync(path.join(ROOT, 'patches'))) {
            const f = path.join(ROOT, 'patches', dir, 'files', rel);
            if (dir !== path.basename(__dirname) && fs.existsSync(f + '.uasset')) out.push({ src: dir, h: fs.readFileSync(f + '.uasset'), u: fs.readFileSync(f + '.uexp') });
        }
        return out;
    };
    for (let i = -(stockCount + 1); -i <= pkg.imports.length; i--) {
        const c = chain(i);
        if (c.length < 2 || !c[0].name.startsWith('/Game/Blueprints/')) continue;
        const rel = c[0].name.slice('/Game/Blueprints/'.length);
        const vs = variants(rel);
        if (!vs.length) throw new Error(`import ${c.map((x) => x.name).join('.')}: no ${rel} in BP.pak`);
        for (const v of vs) {
            const p = ua.parse(v.h, v.u, { assumeVersion: 516 });
            const raw = (e) => { const s = p.summary; const k = p.exports.indexOf(e); return v.h.subarray(s.exportOffset + k * ((s.dependsOffset - s.exportOffset) / s.exportCount)); };
            const ename = (e) => { const b = raw(e); const n = b.readInt32LE(EXF.name + 4); const nm = p.names[b.readInt32LE(EXF.name)]; return `${nm.name || nm}#${n}`; };
            let outer = 0;
            for (const link of c.slice(1)) {
                const hit = p.exports.findIndex((e) => e.outerIndex === outer && ename(e) === link.key && p.resolve(e.classIndex).split('.').pop() === link.cls);
                if (hit < 0) throw new Error(`import ${c.map((x) => x.name).join('.')}: ${link.name} (${link.cls}) not found in ${rel} from ${v.src}`);
                outer = hit + 1;
            }
        }
    }
}

function main() {
    const args = process.argv.slice(2);
    const pak = openPak(BASE, loadKey());
    const { files, before, after } = make(pak);
    if (args.includes('--list')) { console.log(`stock BP_FogStateChange:\n${before}\n\npatched BP_FogStateChange:\n${after}`); return; }
    const check = args.includes('--check');
    const assets = [];
    let stale = false;
    for (const [name, pkgFiles] of Object.entries(files)) for (const [ext, data] of [['.uasset', pkgFiles.header], ['.uexp', pkgFiles.uexp]]) {
        const rel = name + ext, file = path.join(OUT, rel);
        const base = pak.entries.find((e) => e.name === rel);
        const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
        assets.push({ path: rel, replace: 'files/' + rel, baseSha256: base ? sha(readEntry(pak, base)) : null, sha256: sha(data) });
        if (check) { if (!fs.existsSync(file) || !fs.readFileSync(file).equals(data)) { console.error(`stale: ${rel}`); stale = true; } continue; }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, data);
    }
    if (check) { if (stale) process.exit(1); console.log('files/ up to date'); return; }
    const pjFile = path.join(__dirname, 'patch.json');
    const pj = JSON.parse(fs.readFileSync(pjFile, 'utf8'));
    pj.assets = assets;
    fs.writeFileSync(pjFile, JSON.stringify(pj, null, 2) + '\n');
    console.log(`wrote ${assets.length} files`);
}

if (require.main === module) main();
module.exports = { make };
