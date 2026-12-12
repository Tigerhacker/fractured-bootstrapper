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
// BP_TutorialDatabase gets the new classes appended to TutorialClasses (plus their imports,
// names and preload dependencies). Everything else is copied byte for byte. The engine then
// launches them like the other legacy episodes: engine.call('LaunchTutorialByID', '<ID>').
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const { openPak, readEntry, loadKey } = require(path.join(ROOT, 'scripts/lib/pak'));

const BASE = path.join(ROOT, 'vanilla/spacegame/Content/Paks/BP.pak');
const OUT = path.join(__dirname, 'files');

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
    {
        // Conquest 3v3, the single-lane PvP mode (Alpha, Gamma and the two bases; no Beta), solo
        // against bots. The six stock Map_ActionConquest_3v3_* maps in MP_0.pak, solo Conquest's
        // game mode, the stock UI's mode ID "conquest3v3", and 6 players so drafting fills 3v3.
        pkg: 'Conquest3v3SinglePlayer', id: 'solo3v3', guidSeed: 'fractured-bootstrapper/conquest-3v3-solo',
        maps: ['A1', 'A2', 'A3', 'A5', 'A6', 'A7'].map((a) => `ActionConquest/Map_ActionConquest_3v3_${a}`),
        modeName: 'conquest3v3', players: 6,
    },
];
// The pre-Whizbang Conquest tutorial. In the Oct 2017 - Mar 2018 builds the stock ConquestTutorial
// pointed at this map with the same game mode and ship; the current one points at
// Map_Whizbang_Tutorial. So: a copy of today's ConquestTutorial with the map switched back, plus
// an ID (the stock class has none; the game starts it by FTUE level) for LaunchTutorialByID.
// Everything else, including ESinglePlayerMode::Ftue and the tutorial loading screens, is stock.
const OLD_TUTORIAL = {
    pkg: 'OldTutorialSinglePlayer', id: 'oldtutorial', guidSeed: 'fractured-bootstrapper/old-tutorial-solo',
    map: 'ActionConquest/Tutorial/Map_ActionConquest_Tutorial',
};
const DEFAULT_GAME_MODE = 'BP_ConquestGameMode_ProvingGrounds';
const TEMPLATE = 'Tutorials/CatalystSinglePlayer';
const TUTORIAL_TEMPLATE = 'Tutorials/ConquestTutorial';
const DATABASE = 'BP_TutorialDatabase';
const PAK_DIR = '/Game/Blueprints/'; // BP.pak mounts at spacegame/Content/Blueprints/

const { nameHashes, fstr, i32, loadPkg, writePkg, nameIndex, addName, importEntry, EX, readTags, splice, findTag } = require(path.join(ROOT, 'scripts/lib/uasset-edit'));

// Renames a template's package, class and CDO names to the new package's, and gives it its GUID.
function cloneTemplate(pak, template, ep) {
    const pkg = loadPkg(pak, template);
    const base = path.posix.basename(template);
    const rename = { [PAK_DIR + template]: PAK_DIR + 'Tutorials/' + ep.pkg, [`${base}_C`]: `${ep.pkg}_C`, [`Default__${base}_C`]: `Default__${ep.pkg}_C` };
    for (const [a, b] of Object.entries(rename)) pkg.names[nameIndex(pkg, a)] = b;
    pkg.guid = guidFrom(ep.guidSeed + '/package');
    return pkg;
}

function makeOldTutorial(pak, ep) {
    const pkg = cloneTemplate(pak, TUTORIAL_TEMPLATE, ep);
    const cdo = 1; // export #2
    const tags = () => readTags(pkg.exportData[cdo], 0, pkg.exportData[cdo].length, pkg.names);
    const t0 = tags();
    if (t0.some((t) => t.name === 'ID')) throw new Error(`${TUTORIAL_TEMPLATE} already has an ID`);
    const map = findTag(t0, 'MapName');
    const old = pkg.exportData[cdo].toString('latin1', map.valueAt + 4, map.valueAt + map.size - 1);
    if (old !== 'ActionConquest/Tutorial/Map_Whizbang_Tutorial') throw new Error(`unexpected tutorial map "${old}"`);
    // Later positions first, so earlier ones stay valid.
    splice(pkg, cdo, tags(), findTag(t0, 'MapName').valueAt, map.size, fstr(ep.map));
    guidFrom(ep.guidSeed + '/tutorial').copy(pkg.exportData[cdo], findTag(tags(), 'TutorialGUID').valueAt);
    // A new top-level StrProperty "ID" at the start of the CDO's tag list: name, type, size,
    // array index, no property GUID, value.
    const tagName = (s) => { const b = Buffer.alloc(8); b.writeInt32LE(addName(pkg, s), 0); return b; };
    const value = fstr(ep.id);
    const head = Buffer.alloc(9); head.writeInt32LE(value.length, 0);
    pkg.exportData[cdo] = Buffer.concat([tagName('ID'), tagName('StrProperty'), head, value, pkg.exportData[cdo]]);
    return writePkg(pkg);
}

function guidFrom(seed) { return crypto.createHash('sha256').update(seed).digest().subarray(0, 16); }

function makeEpisode(pak, ep) {
    const pkg = cloneTemplate(pak, TEMPLATE, ep);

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
    if (ep.mapsFrom || ep.maps) {
        // Replace the whole Maps array with the given list or the source tutorial's (rebuilt with
        // this package's name indices), every map with the Conquest alias.
        const list = ep.maps || mapListFrom(pak, ep.mapsFrom);
        const maps = findTag(t0, 'Maps'), inner = findTag(t0, 'Maps.inner');
        const buf = pkg.exportData[cdo];
        expect(findTag(t0, 'MapName'), 'Payload/Map_Payload');
        const fname = (n) => { const b = Buffer.alloc(8); b.writeInt32LE(nameIndex(pkg, n), 0); return b; };
        const strTag = (name, v) => { const val = str(v); const t = Buffer.alloc(9); t.writeInt32LE(val.length, 0); return Buffer.concat([fname(name), fname('StrProperty'), t, val]); };
        const elems = Buffer.concat(list.map((m) => Buffer.concat([strTag('MapName', m), strTag('GameMode', 'Conquest'), fname('None')])));
        const head = Buffer.from(buf.subarray(maps.valueAt, inner.valueAt)); // count + inner tag header
        head.writeInt32LE(list.length, 0);
        head.writeInt32LE(elems.length, inner.sizeAt - maps.valueAt);
        edits.push({ at: maps.valueAt, len: maps.size, data: Buffer.concat([head, elems]) });
    } else {
        set(expect(findTag(t0, 'MapName'), 'Payload/Map_Payload'), ep.map);
        set(expect(findTag(t0, 'GameMode', inMaps), 'catalyst'), 'Conquest');
    }
    set(expect(findTag(t0, 'GameMode', (t) => !inMaps(t)), 'BP_PayloadGameMode'), ep.gameMode || DEFAULT_GAME_MODE);
    set(expect(findTag(t0, 'ModeName'), 'payload'), ep.modeName || 'conquest');
    if (ep.players) {
        // Team size: bots fill drafting up to PlayersNeededToStartMatch (Catalyst: 10, i.e. 5v5)
        for (const n of ['MaxPlayers', 'PlayersNeededToStartMatch']) {
            const t = findTag(t0, n), b = pkg.exportData[cdo];
            if (t.size !== 4 || b.readInt32LE(t.valueAt) !== 10) throw new Error(`${n}: expected 10`);
            const v = Buffer.alloc(4); v.writeInt32LE(ep.players, 0); edits.push({ at: t.valueAt, len: 4, data: v });
        }
    }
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
    const added = [...EPISODES, OLD_TUTORIAL].map((ep) => {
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
    out['Tutorials/' + OLD_TUTORIAL.pkg] = makeOldTutorial(pak, OLD_TUTORIAL);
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
