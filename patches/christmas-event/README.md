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

- `ShipDetectionArea_Gamma1` growing by 45 bytes is not explained by the notes.
- The CDO's reward values were not decoded and compared with the Dec 2017 reference.
- Bytecode of the changed functions was not disassembled here.
- Reflection captures' "lossless" conversion is the author's claim.
- Not tested in-game on this branch. Requires a compatible Christmas server.
