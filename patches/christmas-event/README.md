# Christmas (Omega) event maps and assets

Author of the restored assets: Makichika (Tigerhacker/fractured-bootstrapper#8, from
[Makichika/Fractured-space-fixe- @ 7e43fb7](https://github.com/Makichika/Fractured-space-fixe-/tree/7e43fb70ca660c35ae903fcc1f703b9c0a624cb0)).
Provenance check and packaging here. Builds `spacegame/Content/BootstrapperPaks/Event_Christmas.pak`
(new, additive, unencrypted; see [docs/historical-paks.md](../../docs/historical-paks.md)).

## Confirmed findings

Map source: Steam depot **310381**, ManifestID **3764739295157615738**, released **2018-03-01**
(build 2568389). `XmasEventLogic` is adapted from the **current** game (ManifestID
8101770338226431610, 2019-01-21, `Blueprints/Maps/XmasEvent/XmasEventLogic`). The author's
gameplay reference was ManifestID 5464824359767145256 (2017-12-21). Each asset's original pak and
path is in `patch.json` (`historical`); `node scripts/verify-historical.js christmas-event`
re-checks them, and `node scripts/asset-diff.js christmas-event` produced
[historical-diff.txt](historical-diff.txt).

**Byte-identical to Mar 2018** (8 files): the `.uexp` of BP_Planet_Omega_A_Atmos, MI_Moon_Omega_A,
MI_Planet_Omega_A, MI_Planet_Omega_A_Atmos and Map_ActionConquest_A1_B2_XmasEvent;
Omega_Art_BuiltData `.uexp` and `.ubulk`; T3Jump `.ubulk`.

| Package | Exports | Export data vs original |
|---|---|---|
| Omega planet materials (4) | 7, 1, 1, 1 | all identical |
| Map_ActionConquest_A1_B2_XmasEvent | 52 | all identical |
| Xmas/Map_ActionConquest_Omega_Art_BuiltData | 270 | all identical |
| Xmas/Map_ActionConquest_Omega_Art | 436 | 435 identical, 1 changed |
| Xmas/Map_ActionConquest_T3Jump | 126 | 125 identical, 1 changed |
| Xmas/Map_ActionConquest_Omega_Design | 1570 | 1163 identical, 403 identical bytes but flags changed, 2 changed, 2 added |
| Blueprints/Makichika/Xmas/XmasEventLogic (vs current game) | 600 | 581 identical, 5 changed, 14 added |

**Changed exports:**
- Omega_Art `SphereReflectionCapture_Alpha1.NewReflectionComponent`: 1,573,174 → 685,837 bytes.
- T3Jump `SphereReflectionCapture_T1Jump1.NewReflectionComponent`: 1,573,129 → 213,914 bytes.
- Omega_Design: the **historical level script is switched off**: all 403 exports of
  `Map_ActionConquest_Omega_Design_C` (class, functions, properties, CDO and the level script actor
  `PersistentLevel.Map_ActionConquest_Omega_Design_C_0`) keep their bytes but gain
  `bNotForClient` and `bNotForServer`, so neither side loads them. Also changed:
  `PersistentLevel` (same size, 2,526 B), `ShipDetectionArea_Gamma1` (446 → 491), and an added
  actor `XmasEventLogic_Restored` (+ its root component), importing
  `/Game/Blueprints/Makichika/Xmas/XmasEventLogic`.
- XmasEventLogic (vs current game): class, CDO, `ExecuteUbergraph` (22,024 → 22,460 B),
  `TickUpGammaClient`, `ReceiveTick` changed; **added** functions `XmasConfigureGammaHUD`,
  `XmasDetectCombat`, `XmasCombatTargeted`, `XmasSelectEncounterVoice` and 10 variables. New
  imports: `ShipPawn.bServerFinishedPostSpawn`, `TargetingComponent.GetSelectedTarget`,
  `ShipPawn.GetCurrentSector`, the `W_ScoreGamma` widgets, `Widget.RemoveFromParent`.

## Where the added combat taunts live

All of it is compiled blueprint bytecode in `Blueprints/Makichika/Xmas/XmasEventLogic` (`.uasset` +
`.uexp`); there is no source for it in this repo, the author's repo or PRs #7/#8. The placed
`XmasEventLogic_Restored` actor in Omega_Design has no taunt-specific properties, and a name scan
of all 11 packages finds the taunt names only in XmasEventLogic. Found by disassembling every
function of this package and of the current game's XmasEventLogic (all decode without error and
match their stored bytecode size); the disassembler is not in this repo. Offsets are in the `.uexp`.

| Export | What it is | `.uexp` range |
|---|---|---|
| e596 `XmasDetectCombat` (+ e597 local) | Dedicated server, polled every tick: once per boss pawn, if the Xmas bot is spawned (`bServerFinishedPostSpawn`), alive and its `TargetingComponent.GetSelectedTarget()` is a ShipPawn in its own sector, call `XmasCombatTargeted` | 0xdf46–0xe128 |
| e595 `XmasCombatTargeted` | Reliable multicast: marks a taunt pending on clients | 0xdf00–0xdf46 |
| e598 `XmasSelectEncounterVoice` (+ e599, e600) | Pure `Name(Name OriginalEvent)`: returns `OriginalEvent`, except on a client with a taunt pending after the first intro line, where it returns `Rutolf_TauntEnemy_01/02/03` and clears the flag | 0xe128–0xe322 |
| e592–e594 | `XmasCombatVoicePending`, `XmasIntroVoicePlayed` (client), `XmasTauntedBossPawn` (server) | 0xde98–0xdf00 |
| e2 class, e3 CDO | 6 `Children` and 3 `FuncMap` entries; 2 defaults (false). The CDO's other +520 B are the reward values | — |
| imports i326–i333 | the last 8 imports, used only by the above | header |

Hooks into the current game's XmasEventLogic:

- `ReceiveTick` (e51): `XmasDetectCombat` call prepended (uexp 0x83f0–0x83fa), next to the
  `XmasConfigureGammaHUD` call (the HUD fix).
- `ExecuteUbergraph` (e8): the stock "Triggering Rutolf VO now" block picks one of three
  `TriggerVOEventAndWait(Rutolf_CharacterSelection_0N)` calls at random. Each is replaced by a
  jump (0x4d15, 0x4d70, 0x4dcb, then padding) to a block appended at the end of the script
  (0x7af0–0x7bd7) that makes the same call with the event name passed through
  `XmasSelectEncounterVoice`.
- `TickUpGammaClient` (e24): resets the two client flags (0x7f57–0x7f65).

So a taunt **replaces the next stock Ru-T0lf intro line**; it does not play when the boss starts
targeting. The current game's English VO bank lists `VO_PLT_04_TauntEnemy_01..03` beside
`VO_PLT_04_CharacterSelection_01..03` for Ru-T0lf, so the recordings exist; how the FName maps to
them was not found.

**Removing it** is separable from the compatibility work: deleting the `ReceiveTick` call alone
stops it. A full removal would restore the three 66-byte original statements in the ubergraph (no
jump target moves), delete the appended block, the `TickUpGammaClient` resets, exports e592–e600
and imports i326–i333 (all at the end of their tables, so nothing renumbers). The spawn fix and
the HUD fix are separate bytes. Not built or tested.

## Fixes made here

Applied on top of the PR's files by [`fix-headers.js`](fix-headers.js) (each checks the value it
replaces; export data unchanged). Found when the solo episode crashed the client on map load:

- **Bulk data offsets (the crash).** A cooked package reads `.ubulk` data at stored offset +
  `BulkDataStartOffset`, and stock packages satisfy *last stored end + BulkDataStartOffset = .ubulk
  size*. Converting the Mar 2018 cooks grew their headers, which moved `BulkDataStartOffset` but not
  the stored offsets, so every `.ubulk` read was shifted. `Omega_Art_BuiltData`'s last lightmap read
  ran 7,635 bytes past the end of its `.ubulk` and `FPakPrecacher` crashed (access violation writing
  0x27 on a pool thread at rva 0x1AAA09D, block 0x8D = the `.ubulk` size / 64 KiB).
  - `Omega_Art_BuiltData` (`.uexp`/`.ubulk` byte-identical to Mar 2018): `BulkDataStartOffset` back to
    the original 1,348,614; its 393 `.ubulk` records then cover the file exactly.
  - `T3Jump` (`.uexp` already changed by the reflection-capture conversion): its two `.ubulk`
    records shifted so they address the same `.ubulk` bytes as in Mar 2018 under the new header.
- **`Omega_Design` import -276** `/Script/spacegame.StatusEffectInflictorData.InflictorPlayerState`:
  the Mar 2018 cook says `ObjectProperty`, the current game has a `WeakObjectProperty` (as every
  current package, and `XmasEventLogic`, imports it); the loader logged `FindExistingImport class
  mismatch`. Class name changed to `WeakObjectProperty`. Only the disabled level script uses it.
- **`XmasEventLogic` import -326** (`XmasVoiceTarget`'s class) was `/Script/Engine.ShipPawn`, which
  does not exist; its outer is now `/Script/spacegame`, so it resolves to the real `ShipPawn`.

Still logged and harmless as far as known: `Omega_Design` imports
`/Script/spacegame.AIShipPawn:ForceJumpToDestination`, which the current exe doesn't have; only the
disabled level script calls it. Charon has no `.ubulk` files, so it was not affected.

## What the patch does

Adds the 22 files to a new pak, `Event_Christmas.pak`, mounted at `spacegame/Content/`. All paths
are new to the current game, so nothing stock is overridden; the private copy of `XmasEventLogic`
lives under `Blueprints/Makichika/Xmas/` and the stock one is untouched.

## Interpretation

- Header changes (explicit versions and custom versions, added names) and the reflection
  captures are compatibility work, matching the author's notes. Unlike the 2017 Charon cooks, the
  Mar 2018 packages already carry their templates, so no template imports were added.
- The disabled level script plus the added `XmasEventLogic_Restored` actor are the author's "one
  private controller instead of the historical LevelScript". The same-size `PersistentLevel`
  change is most likely its actor list gaining the new actor; not decoded.
- In XmasEventLogic, `bServerFinishedPostSpawn` (spawn readiness) and `XmasConfigureGammaHUD`
  (remove Gamma HUD widgets that overlap Omega) are fixes for the current game. The restored
  Dec 2017 reward modifier values would be in the changed CDO.
- **`XmasDetectCombat` / `XmasCombatTargeted` / `XmasSelectEncounterVoice` (Ru-T0lf combat taunts)
  are new behaviour**, not compatibility. The author says so ("an added feature using existing
  recordings").

## Not established / limitations

- **Taunts need a dedicated server**: detection is gated on `IsDedicatedServer`, so they never
  happen on a listen server or in standalone play. The first intro line after each reset is never
  swapped, and the reset in `TickUpGammaClient` is only reached while `OmegaNumberServer < 3`.
  Whether taunts are audible in practice needs an in-game check.
- **Undocumented change** in `ExecuteUbergraph` (uexp 0x6a75): in the `OmegaNumberServer` switch,
  case 2's compare `NotEqual_IntInt(OmegaNumberServer, 2)` became `Less_IntInt(OmegaNumberServer, 2)`.
  Not mentioned in the author's notes; purpose not established.
- `ShipDetectionArea_Gamma1` growing by 45 bytes is not explained by the notes.
- The CDO's reward values were not decoded and compared with the Dec 2017 reference.
- Of the changed XmasEventLogic bytecode, only the taunt hooks, the spawn fix and the switch
  change above were decoded in detail.
- Reflection captures' "lossless" conversion is the author's claim.
- Not tested in-game on this branch. Requires a compatible Christmas server.
