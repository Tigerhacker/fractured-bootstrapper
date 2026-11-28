#!/usr/bin/env node
// Two header-only import fixes to the restored Christmas assets, found when the solo episode
// crashed the client on map load (2026-11-29). Each changes one int32 in the import table; no
// export data changes. Idempotent: checks the original value, then sets the new one, and updates
// patch.json's sha256 for the file.
//
//   node patches/christmas-event/fix-imports.js
//
// 1. Map_ActionConquest_Omega_Design.umap, import -384 /Script/spacegame.spaceGameHUD.InGameCoherentUIHUD:
//    the Mar 2018 cook declares its class as WeakObjectProperty; in the current exe the native
//    property is an ObjectProperty. The loader logs "FindExistingImport class mismatch
//    WeakObjectProperty != ObjectProperty", fails the HUD imports after it ("Could not find import
//    ... SpaceGameHUDBlueprint") and the client crashes. Only the disabled historical level script
//    uses it. Class name -> ObjectProperty (already in the name map).
// 2. XmasEventLogic.uasset, import -326: the taunt local XmasVoiceTarget's class was imported as
//    /Script/Engine.ShipPawn, which doesn't exist ("Skipping import Class /Script/Engine.ShipPawn,
//    depends on missing native class"). Outer -> /Script/spacegame (import -246), so it resolves to
//    the real ShipPawn, like import -87.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ua = require(path.join(__dirname, '../../scripts/lib/uasset'));

const FILES = path.join(__dirname, 'files');
const FIXES = [
    {
        file: 'Maps/ActionConquest/Xmas/Map_ActionConquest_Omega_Design.umap', version: undefined,
        import: -384, path: '/Script/spacegame.spaceGameHUD.InGameCoherentUIHUD',
        field: 'className', from: 'WeakObjectProperty', to: 'ObjectProperty',
    },
    {
        file: 'Blueprints/Makichika/Xmas/XmasEventLogic.uasset', version: 516,
        import: -326, path: '/Script/Engine.ShipPawn', fixedPath: '/Script/spacegame.ShipPawn',
        field: 'outerIndex', from: -243, to: -246,
    },
];

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const pjFile = path.join(__dirname, 'patch.json');
const pj = JSON.parse(fs.readFileSync(pjFile, 'utf8'));

for (const f of FIXES) {
    const file = path.join(FILES, f.file);
    const h = fs.readFileSync(file);
    const u = fs.readFileSync(file.replace(/\.(umap|uasset)$/, '.uexp'));
    const p = ua.parse(h, u, { assumeVersion: f.version });
    const i = -f.import - 1;
    const at = p.summary.importOffset + 28 * i; // classPackage(8) className(8) outer(4) objectName(8)
    const now = p.resolve(f.import);
    let changed = false;
    if (f.field === 'className') {
        const from = p.names.indexOf(f.from), to = p.names.indexOf(f.to);
        if (to < 0) throw new Error(`${f.file}: no name ${f.to}`);
        const cur = h.readInt32LE(at + 8);
        if (now !== f.path) throw new Error(`${f.file}: import ${f.import} is ${now}`);
        if (cur === from) { h.writeInt32LE(to, at + 8); changed = true; } else if (cur !== to) throw new Error(`${f.file}: import ${f.import} class is ${p.names[cur]}`);
    } else {
        const cur = h.readInt32LE(at + 16);
        if (cur === f.from && now === f.path) { h.writeInt32LE(f.to, at + 16); changed = true; } else if (!(cur === f.to && now === f.fixedPath)) throw new Error(`${f.file}: import ${f.import} is ${now} (outer ${cur})`);
    }
    if (changed) fs.writeFileSync(file, h);
    const asset = pj.assets.find((a) => a.replace === 'files/' + f.file);
    if (!asset) throw new Error(`${f.file} not in patch.json`);
    asset.sha256 = sha256(fs.readFileSync(file));
    console.log(`${changed ? 'fixed' : 'already fixed'}: ${f.file} import ${f.import} ${f.field} ${f.from} -> ${f.to}`);
}
fs.writeFileSync(pjFile, JSON.stringify(pj, null, 2) + '\n');
