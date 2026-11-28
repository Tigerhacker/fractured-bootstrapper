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
    15 of the functions differ only in their ubergraph entry `IntConst` (+18, a side effect of the
    longer ubergraph).
  - **added**: 23 exports (#929–#951) and 65 imports (337 → 402). #929–#932
    (`CharonVisibilityMainHUD/Sector`, `CharonLineHitDistance`, `CharonSphereHitDistance`) are
    locals for the minimap refresh and the extra `BreakHitResult` outputs: compatibility, despite
    the prefix. #933–#951 are the voice lines and reward banner (next section).

## Where the added voice lines and reward banner live

All of it is compiled blueprint bytecode in `Map_ActionConquest_Alpha_Design_Halloween` (`.umap` +
`.uexp`); there is no source for it in this repo, the author's repo or PRs #7/#8. The other 10
packages take no part. Found by disassembling every function of the old and new package (all
decode without error and match their stored bytecode size); the disassembler is not in this repo.
Offsets below are in the `.uexp` (export offset − 170,107, the header size).

| Export | What it is | `.uexp` range |
|---|---|---|
| #943 `CharonDispatchStoryVoice` | Client VO sequencer, polled every tick. Plays one line at a time through `AudioController.TriggerVOEventAndWait` (stock), callback `CharonVoiceFinished`: `Halloween_StartLevel` once at match start (game stage 4); `Halloween_CharonSpotsPlayer` once the local player is in the hidden sector; `Halloween_CharonEngage` once Charon has a target | 227978–228704 |
| #941 `CharonVoiceFinished` (+ #942) | Latent callback: clears `CharonVoiceBusy` | 227888–227978 |
| #937 `CharonVoiceCombat` | Reliable multicast: marks the Engage line pending on clients | 227668–227774 |
| #948 `CharonRewardReady` (+ #949, #950) | Reliable multicast: stores winning team and bounty, marks the banner pending | 228852–229099 |
| #951 `CharonDisplayRewardBanner` | Client, polled every tick: fills `W_Notifications`' ally/enemy "+amount" texts and images and plays its `KillNotification_Charon` animation. That animation is already in the stock `W_Notifications` (Oct 2017 and current `BP.pak`); no widget is added | 229099–231456 |
| #933–#936, #938–#940, #944–#947 | 9 bool and 2 int state variables (`CharonVoice*Sent`, `CharonVoiceBusy`, `Charon*Pending`, `CharonRewardBannerShown`, `CharonRewardTeam/Amount`), not replicated | 227516–228852 (interleaved) |
| #427 class, #428 CDO | 5 `FuncMap` entries and the `Children` chain for the above; 11 defaults, all false/0 | — |

Hooks into the historical level script:

- `ReceiveTick` (#375, 72 → 305 B): two calls prepended (`CharonDisplayRewardBanner`,
  `CharonDispatchStoryVoice`, uexp 27286–27306); original body kept; a **dedicated-server-only**
  combat detector appended (27331–27544): once per match, if the Halloween bot's
  `TargetingComponent.GetSelectedTarget()` is valid and the bot is alive, call `CharonVoiceCombat`.
- `PlayerJoinedHiddenSector` (#346, 74 → 200 B): after the original call (25623–25749), if the
  joining player is the local one, mark the Spotted line pending.
- `ExecuteUbergraph` (#336): the single `MiningGameState.BP_AddResource(team, BadmanBounty)` that
  pays Charon's bounty (uexp 13760–13810; every bounty value, 2,000–12,500, goes through it) is
  replaced by a jump to a block appended at the end of the script (25012–25073). That block makes
  the same `BP_AddResource` call, then calls `CharonRewardReady`, then jumps back.

**Removing it** is separable from the compatibility work: deleting the two prepended calls in
`ReceiveTick` alone silences every line and the banner (nothing else calls the two functions). A
full removal would also drop the detector and the `PlayerJoinedHiddenSector` addition, restore the
original 30-byte `BP_AddResource` statement and delete the appended block (no jump target moves),
and delete exports #933–#951 (the last 19, so nothing renumbers). Not built or tested.

The rest of the 151 changed `Design_Halloween` exports (126 `BoxComponent`s,
`ShipDetectionArea_Unknown`, `Timeline_WarpSphere`, `SetHiddenSectorVisibility`'s minimap
refresh, the entry-offset shifts) and the remaining ubergraph edits (`BreakHitResult` outputs,
patrol-index fix) are compatibility work, in byte ranges separate from the hooks above.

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
  says so too ("not claiming … exact original 2017 timing"). They use existing VO event names and
  the stock notification widget.

## Not established / limitations

- **The Engage line needs a dedicated server**: its detector is gated on `IsDedicatedServer`, so
  it never plays on a listen server or in standalone play. The intro and Spotted lines and the
  banner do not depend on it.
- If the VO callback never fires, `CharonVoiceBusy` stays set and no later line plays.
- The `Halloween_*` VO event names were not checked against the game's audio banks.
- Leftovers: `AudioController.TriggerVOEventFromBlueprint` is imported and named in the
  preload-dependency lists of `BeginForPvP`, `PlayerJoinedHiddenSector` and `CharonVoiceCombat`
  (as is `CharonVoiceIntroSent` for `BeginForPvP`), but no script calls it. Probably an earlier
  design; harmless as far as can be seen statically.
- The reflection capture's "lossless" conversion (size drop 1.57 MB → 0.28 MB) is the author's
  claim; not verified pixel by pixel.
- Not tested in-game on this branch. Requires matching server event logic.
