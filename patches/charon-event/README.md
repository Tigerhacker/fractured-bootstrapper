# Charon (Halloween 2017) event maps and assets

Author of the restored assets: Makichika (Tigerhacker/fractured-bootstrapper#7, from
[Makichika/Fractured-space-fixe- @ 7e43fb7](https://github.com/Makichika/Fractured-space-fixe-/tree/7e43fb70ca660c35ae903fcc1f703b9c0a624cb0)).
Provenance check and packaging here. Builds `spacegame/Content/BootstrapperPaks/Event_Charon.pak`
(new, additive, unencrypted; see [docs/historical-paks.md](../../docs/historical-paks.md)).

## Confirmed findings

Source build: Steam depot **310381**, ManifestID **1264392734226822943**, released
**2017-10-26** (build 2231879). Every asset's original pak and path is in `patch.json`
(`historical`). `node scripts/verify-historical.js charon-event` re-checks all claims against the
Steam paks; `node scripts/asset-diff.js charon-event` produced [historical-diff.txt](historical-diff.txt).

The Oct 2017 cook is single-file (no `.uexp`) and **unversioned** (`FileVersionUE4 = 0`, no custom
versions). Each restored package is split into `.uasset/.umap` + `.uexp`.

| Package | Exports | Export data vs Oct 2017 |
|---|---|---|
| Audio/PlaceholderSpeech/GlitchSound | 1 | all identical |
| Blueprints/Ai/FTUE/BotPlayerControllerHalloweenBot | 17 | all identical |
| Blueprints/Ai/FTUE/BP_HalloweenBotBehaviour | 20 | all identical |
| Blueprints/Makichika/Charon/Legacy/BP_Asteroid_Colony_Alpha1b (was Environment/Asteroids/Mined/) | 112 | all identical |
| Environment/Promotions/Halloween_2015/MI_Sun_Alpha_Halloween | 1 | all identical |
| Environment/Sky/Textures/MI_Nebula_Vertex_8 | 1 | all identical |
| Maps/ActionConquest/Map_ActionConquest_A1_B2_CharonEvent (+ _BuiltData) | 51 + 1 | all identical |
| Maps/ActionConquest/Halloween/…_Alpha_Art_01_Fog_Halloween_BuiltData | 82 | all identical |
| Maps/ActionConquest/Halloween/…_Alpha_Art_01_Fog_Halloween | 733 | 732 identical, 1 changed |
| Maps/ActionConquest/Halloween/…_Alpha_Design_Halloween | 951 | 777 identical, 151 changed, 23 added |

For 9 packages the `.uexp` is byte-for-byte the tail of the historical file.

**Header changes common to every package:** `FileVersionUE4` 0 → 510 with 27 explicit custom
versions, and every export's `TemplateIndex` (UE4 version 508) now names its archetype: a
`Default__<Class>` object (one new import per class) or a `*_GEN_VARIABLE` component template.
The 2017 cook left it null. No other export-table field (flags, super, outer, class) changed.

**Other header changes:**
- BP_Asteroid_Colony_Alpha1b moved from `/Game/Environment/Asteroids/Mined/` to
  `/Game/Blueprints/Makichika/Charon/Legacy/`. The Fog_Halloween map's imports point to the new
  path (38 import slots retargeted in place: package, class and 36 components; nothing else).
- Design_Halloween, import slots retargeted in place: `/Script/spacegame.QuickOrderComponent` →
  `BaseQuickOrderComponent` (and its `EventPing`); `EGameMatchType` from `/Script/spacegame` →
  `/Script/OnlineSubsystem`; `ShipDetectionAreaBlueprint_C.CurveFloat_2`/`CurveVector_2` →
  `CurveFloat_0`/`CurveVector_0` (the curves the current blueprint has).

**Changed exports:**
- Fog_Halloween `SphereReflectionCapture_Alpha1.NewReflectionComponent`: 1,573,248 → 283,226 bytes.
- Design_Halloween:
  - all 126 `JP_Alpha1_9_*.BoxComponent`: 468 → 501 bytes, now carrying
    `CollisionProfileName = SpawnPointVolume`.
  - `ShipDetectionArea_Unknown` (461 → 428) and its `Timeline_WarpSphere` (794 → 12 bytes,
    properties emptied: the timeline's curve tracks are gone).
  - the level script class, its CDO, 19 functions (incl. `ExecuteUbergraph`, 12,135 → 12,226 B).
  - **added**: functions `CharonVoiceCombat`, `CharonVoiceFinished`, `CharonDispatchStoryVoice`,
    `CharonRewardReady`, `CharonDisplayRewardBanner`, and 18 variables (`CharonVoice*Sent`,
    `CharonSpotted/CombatVoicePending`, `CharonReward*`, `CharonVisibilityMainHUD/Sector`, …),
    with new imports of `AudioController.TriggerVOEventFromBlueprint/AndWait`,
    `TargetingComponent.GetSelectedTarget`, `W_Notifications` widgets, `W_Minimap(Sector)`.

## What the patch does

Adds the 22 files above to a new pak, `Event_Charon.pak`, mounted at `spacegame/Content/`. No stock
asset is overridden (every path is new to the current game).

## Interpretation

- The header rewrites, template imports, renamed native classes and the asteroid move are what
  the current engine needs to load these cooks: compatibility only.
- The reflection capture, 126 collision profiles, `BreakHitResult`/patrol-index bytecode fixes and
  the minimap refresh match the author's patch notes and are compatibility/bug fixes.
- `Timeline_WarpSphere` losing its tracks and the two removed curve imports look like references
  to sub-objects that no longer exist in the current `ShipDetectionAreaBlueprint`. Not confirmed.
- **The voice triggers and the reward banner are new behaviour**, not compatibility. The author
  says so too ("not claiming … exact original 2017 timing"). They use only existing recordings and
  widgets.

## Not established / limitations

- Bytecode inside the 151 changed Design_Halloween exports was not disassembled here; the list
  above says *which* exports changed, not every instruction. The voice/banner additions cannot be
  removed without re-authoring that bytecode.
- The reflection capture's "lossless" conversion (size drop 1.57 MB → 0.28 MB) is the author's
  claim; not verified pixel by pixel.
- Not tested in-game on this branch. Requires matching server event logic.
