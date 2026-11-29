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
//       Brush = { ResourceObject: hazard texture, DrawAs: Image, Tiling: Both, ImageSize, TintColor };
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
const OUT = path.join(__dirname, 'files');
const ASSET = 'HUD/SpaceGameHUDBlueprint';

// The look of the 2017 HTML minimap's fog state: stripes of rgb(198,78,59) at 20% opacity, 25deg,
// about 1.5em apart. /Game/Textures/UI/Minimap/hazard is the UMG HUD's own minimap hazard stripe
// (107x60, rgb(208,80,64) stripes on transparent, ~43 px apart); tiled at 40x22.4 the stripes are
// ~16 px apart. The tint keeps the texture's colour and applies the original 20% opacity.
const BRUSH = { imageSize: [40, 22.4], tint: [1, 1, 1, 0.2] };
const DRAW_AS_IMAGE = 3; // ESlateBrushDrawType::Image
const TILE_BOTH = 3; // ESlateBrushTileType::Both
const NO_MIRROR = 0; // ESlateBrushMirrorType::NoMirror
const VIS_HIDDEN = 2, VIS_HIT_TEST_INVISIBLE = 3; // ESlateVisibility
const FUNC_HAS_DEFAULTS = 0x00800000;
const CPF_INSTANCED_REFERENCE = 0x80000n;

// Export table entry fields (UE4 516): class, super, template, outer, object name.
const EXF = { cls: 0, template: 8, outer: 12, name: 16 };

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
    imp('/Game/Textures/UI/Minimap/hazard', '/Script/CoreUObject', 'Package');
    const hazard = imp('/Game/Textures/UI/Minimap/hazard.hazard', '/Script/Engine', 'Texture2D');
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
        A.letObj(A.member(m.resourceObject, brush), A.object(hazard)),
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
    const add = [systemLib, isValid, mainHudClass, minimapProp, sectorClass, image74, imageClass, setBrush, hazard,
        slateBrush, vector2D, margin, slateColor, linearColor, ...Object.values(m)].filter((i) => !deps.cBs.includes(i));
    E.setDeps(pkg, func - 1, { ...deps, cBs: [...deps.cBs, ...add] });

    const nameAt = (b, at) => { const n = b.readInt32LE(at + 4); return pkg.names[b.readInt32LE(at)] + (n ? `_${n - 1}` : ''); };
    checkImports(pak, pkg, P.imports.length, nameAt);

    const listing = (data) => {
        const impPath = (i) => { const b = pkg.imports[-i - 1]; const o = b.readInt32LE(16), n = nameAt(b, 20); return o ? `${impPath(o)}.${n}` : n; };
        const ref = (i) => i === 0 ? 'null' : (i < 0 ? impPath(i) : nameAt(pkg.exportsRaw[i - 1], EXF.name))
            .replace(/^\/Script\/|^\/Game\/Blueprints\//, '').replace(/^.*\.BP_FogStateChange\./, '').replace(/^CallFunc_Conv_IntToString_ReturnValue$/, 'FogSector').replace(/^CallFunc_Conv_BoolToString_ReturnValue$/, 'FogBrush');
        const f = K.parseFunction(data);
        const d = K.disassemble(f.script, { ref, name: (i) => pkg.names[i] });
        if (d.memSize !== f.memSize) throw new Error(`BytecodeBufferSize ${f.memSize} != disassembled ${d.memSize}`);
        return d.statements.map((s) => `${String(s.mem).padStart(5)}  ${s.text}`).join('\n');
    };
    return { files: E.writePkg(pkg), before: listing(before), after: listing(pkg.exportData[func - 1]) };
}

// Every new import of a /Game/Blueprints object must name an export of the package that ships it,
// exactly as the loader matches it: name and number, class, and outer chain. Checked against the
// stock package and against any patch in patches/ that replaces it (e.g. minimap-jamming-display's
// W_MinimapSector). Other /Game imports (the hazard texture) live in paks outside vanilla/.
function checkImports(pak, pkg, stockCount, nameAt) {
    const ua = require(path.join(ROOT, 'scripts/lib/uasset'));
    // Names compare as stored (string#number), the way the loader compares FNames.
    const imp = (i) => { const b = pkg.imports[-i - 1]; return { cls: nameAt(b, 8), outer: b.readInt32LE(16), name: nameAt(b, 20), key: `${pkg.names[b.readInt32LE(20)]}#${b.readInt32LE(24)}` }; };
    const chain = (i) => { const out = []; for (let k = i; k; k = imp(k).outer) out.unshift(imp(k)); return out; };
    const variants = (rel) => {
        const out = [];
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
    for (const [ext, data] of [['.uasset', files.header], ['.uexp', files.uexp]]) {
        const rel = ASSET + ext, file = path.join(OUT, rel);
        const base = pak.entries.find((e) => e.name === rel);
        const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
        assets.push({ path: rel, replace: 'files/' + rel, baseSha256: sha(readEntry(pak, base)), sha256: sha(data) });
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
