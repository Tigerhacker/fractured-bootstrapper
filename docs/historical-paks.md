# Historical builds, event paks and `BootstrapperPaks/`

Some patches restore content that was removed from the game (the Charon and Christmas events).
This page covers where that content comes from, how to check it was not altered beyond what is
needed for the current exe, and where it is installed.

## Where restored content goes

Restored and mod content ships as **new, additive paks in `spacegame/Content/BootstrapperPaks/`**,
one pak per feature (`Event_Charon.pak`, `Event_Christmas.pak`). The stock exe never mounts that
folder, so Steam *Verify integrity of game files* (which restores the stock exe) returns the game
to stock behaviour even though the folder stays on disk. The patched exe mounts it; see
`patches/bootstrapper-pak-folder/`.

In `patches/bases.json` such a pak is registered with `"new"` instead of a pristine file:

```jsonc
"spacegame/Content/BootstrapperPaks/Event_Charon.pak": {
    "new": { "mountPoint": "../../../spacegame/Content/", "encrypted": false },
    "data": "BootstrapperPaks/Event_Charon.pak"   // output in data/ until it ships
}
```

The build starts it empty and writes it only when a selected patch puts assets into it. Entries
are unencrypted, so modders can inspect them with any pak tool.

## Getting the historical builds

Depot 310381 of app 310380. Manifests used so far:

| Date | ManifestID | Build | Used for |
|---|---|---|---|
| 2017-10-26 | 1264392734226822943 | 2231879 | Charon maps and assets |
| 2017-12-21 | 5464824359767145256 | 2389924 | Christmas gameplay reference |
| 2018-03-01 | 3764739295157615738 | 2568389 | Christmas maps and assets |
| 2019-01-21 | 8101770338226431610 | 3488541 | current game (last update) |

Download only the paks with [DepotDownloader](https://github.com/SteamRE/DepotDownloader) (needs a
Steam account that owns the game; run it from PowerShell, not Git Bash):

```
DepotDownloader -app 310380 -depot 310381 -manifest <ManifestID> -username <you> -remember-password `
  -filelist paks.txt -dir vanilla/historical/<ManifestID>
```

with `paks.txt` containing `regex:^spacegame[\\/]Content[\\/]Paks[\\/][^\\/]+\.pak$`. Check them
against the manifest's SHA-1s (DepotDownloader `-manifest-only` writes the list). `vanilla/` is
gitignored; never commit these files.

## Decrypting them

Paks from 2017–2018 differ from the current ones:

- 2017 builds are **pak version 3**; same footer and record layout as version 4.
- **Another AES key** than the current game, and each encrypted block is **XOR-masked before AES**:
  stored byte `i` of a block (block-relative, padded to 16) is XORed with
  `53 3a 61 93 34 91 d4 0e 98 24 81 64 33 a9 1d 30` (from the constant `0x3204987523498753`),
  then decrypted with AES-256-ECB. `scripts/lib/pak.js` does this with `openPak(file, key, { xor: true })`.
  The same key and mask open all three historical builds.
- 2017 cooks are **single-file** packages (no `.uexp`) and **unversioned** (`FileVersionUE4 = 0`).

Put that key (hex) in `vanilla/historical/.pak-key` (gitignored) or `FS_HISTORICAL_PAK_KEY`. Ask a
maintainer; don't commit or paste it anywhere.

## Checking restored assets

Every restored asset in a `patch.json` carries its provenance:

```jsonc
{ "path": "Maps/ActionConquest/Map_X.uexp", "replace": "files/...", "sha256": "...",
  "historical": { "build": "2017-10-26", "manifest": "1264392734226822943", "pak": "MP_0.pak",
                  "path": "Maps/ActionConquest/Map_X.umap", "relation": "exports-identical" } }
```

`relation` is one of `identical`, `exports-identical` (the `.uexp` is the tail of a single-file
historical package byte for byte), `header-rewritten`, `modified`/`exports-modified`, or `new`.

```
node scripts/verify-historical.js [patch-id]     # every claim, against the Steam paks
node scripts/asset-diff.js <patch-id>            # per package: header, names, imports, each export
```

`asset-diff.js` lists every export as identical, changed, added or removed, so a reviewer can see
that, for example, a map's 732 of 733 exports are the original bytes and exactly one (a reflection
capture) changed. The patch README must explain every changed or added export. Set `FS_GAME_DIR`
to a game folder (or put the stock paks in `vanilla/spacegame/Content/Paks/`) to compare against
the current build.
