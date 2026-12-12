# Mount spacegame/Content/BootstrapperPaks/ (skip with -NoBootstrapperPaks)

Written here (no outside source). Base: the source-built `spacegame-Win64-Shipping-30.exe`
(`fa6288c2…`, see `patches/bases.json`).

## Confirmed findings

`FPakPlatformFile::GetPakFolders(const TCHAR* CmdLine, TArray<FString>& OutPakFolders)` is at
rva **0x1AA54C0** (.pdata entry 0x1AA54C0–0x1AA5693, UNWIND_INFO at 0x325C968):

- It is the only code referencing the three UTF-16 literals `"%sPaks/"` (rva 0x2CF97D8,
  0x2CF98B8, 0x2CF9988; `lea rdx` at 0x1AA54FD, 0x1AA5586, 0x1AA560A).
- `FPakPlatformFile::ShouldBeUsed` (0x1AAE0C0) calls it right after
  `FParse::Param(CmdLine, TEXT("NoPak"))`; the `"NoPak"` literal (0x2CFA258) is referenced only there.
- There is no `-pakdir=` handling (shipping build): the folders are exactly
  `ProjectContentDir()+"Paks/"` (call 0x140792850), `ProjectSavedDir()+"Paks/"` (0x140792F50) and
  `EngineContentDir()+"Paks/"` (0x140780FF0), each built with `FString::Printf` (0x1406C83E0) into
  `[rbp-0x20]` and moved into the array inline (grow: 0x141709710, free: 0x1406E3A70).
- `FParse::Param` = 0x1407904F0 (the `NoPak` call). `FCommandLine::Get` = 0x14075EB10: the call
  whose result is passed straight to `FParse::Param` as `rcx` at 282 sites.

## The local server (spserver.exe)

Solo matches (legacy episodes, proving grounds) run on `spserver.exe`, a separate Steam server build
the client starts and connects to (its output appears in the client log as `<SPServer>` lines). It
mounts paks itself, so it needs the same hook: without it the client lists the event map, drafting
runs, and the server drops the connection when it travels to a map only `BootstrapperPaks/` has.

The base is the Steam `spserver.exe` (sha256 `22e5a945…`; ManifestID 8101770338226431610 lists it
with SHA-1 `c009243d…`). Its `GetPakFolders` (rva 0x182A8D0, `.pdata` 0x182A8D0–0x182AAA3) is the
same code with the same frame; its UNWIND_INFO (0x2E560D8) is byte-identical to the client's.
Addresses, found the same way as above (the three `"%sPaks/"` references at 0x182A90D/996/A1A, the
`"NoPak"` call, and the function passed straight to `FParse::Param` at 195 sites, whose body is
identical to the client's `FCommandLine::Get`):

| | client | server |
|---|---|---|
| hook (epilogue `mov rbx,[rsp+0x60]`) | 0x1AA5679 | 0x182AA89 (file 0x182A089) |
| `FCommandLine::Get` | 0x14075EB10 | 0x1407340B0 |
| `FParse::Param` | 0x1407904F0 | 0x140766050 |
| `FPaths::ProjectContentDir` | 0x140792850 | 0x1407683B0 |
| `FString::Printf` | 0x1406C83E0 | 0x14069DB80 |
| `TArray<FString>` grow | 0x141709710 | 0x141F52D00 |
| free | 0x1406E3A70 | 0x1406B92B0 |
| stub claim | 0x3E08000 (`files/stub.bin`) | 0x3965000 (`files/stub-server.bin`) |

The stub is the same source (`src/stub.S`, `--defsym SERVER=1` for the server; `build.sh` builds
both). The server's `.fspcode`/`.fspdata` windows start at its SizeOfImage (`bases.json`).
`spserver.exe` has no `dataMapping` entry yet: `bases.json` `"data"` names its output, and a build
only produces it when a selected patch changes it, so shipped-only builds are unchanged. The server
is started by the client, so `-NoBootstrapperPaks` on the client does not reach it; with safe mode
on the server still mounts the folder, which only adds maps nobody can select.

## What the patch does

One 5-byte edit and a 0x14C-byte code claim (source `src/stub.S`, build `build.sh`, listing
`stub.lst`; rebuilt output matches the pinned sha256 with GNU binutils 2.42):

| rva | was | now |
|---|---|---|
| 0x1AA5679 | `mov rbx,[rsp+0x60]` (first instruction of the epilogue) | `jmp 0x3E08020` |

The stub (claim 0x3E08000–0x3E0814C in `.fspcode`) runs after the three stock folders are added:

1. `if (FParse::Param(FCommandLine::Get(), TEXT("NoBootstrapperPaks")))` skip to 3.
2. `OutPakFolders.Add(FString::Printf(TEXT("%sBootstrapperPaks/"), *FPaths::ProjectContentDir()))`,
   i.e. `../../../spacegame/Content/BootstrapperPaks/`, using the same instruction sequence as
   the original's three adds, then frees both temporaries the way the original does.
3. Runs GetPakFolders' own epilogue (the four register restores, `add rsp,0x50`, `pop rbp`,
   `ret`), so it returns straight to the caller. Ending in a real epilogue rather than a `jmp`
   back keeps stack walks correct on every instruction (a `jmp` out of the stub's range would
   look like an epilogue tail jump to the unwinder).

It never touches `rsp` before that epilogue, so its unwind entry (0x3E08000–0x3E080E1) points at
a byte copy of GetPakFolders' own UNWIND_INFO (24 bytes, at 0x3E080E4). The first 0x20 bytes are `int3` padding
so no executed address is inside the copied prolog size (0x1C).

**Safe mode:** start the game with `-NoBootstrapperPaks` to load only the stock folders. The
launcher can pass it (see `views/js/bootstrapper-paks.js`).

## Interpretation

- Steam *Verify integrity* restores the stock exe, which has no such folder, so every pak in
  `BootstrapperPaks/` is ignored again without deleting anything.
- A pak's priority comes from its path: under `ProjectContentDir` it ranks with the stock paks
  in `Content/Paks/`. A mod that must override stock assets should use the usual UE4 `_P.pak`
  suffix. Not tested here.
- UE4 searches pak folders recursively, so moving a pak into a subfolder does not disable it;
  the launcher disables a pak by renaming it to `*.pak.disabled`.

## Not established / limitations

- Not run in-game yet. Verified statically: the build's output disassembles to the listing at
  the hook site and claim (objdump), `.pdata2` = base table + this one entry, and the patch builds
  together with every other exe patch.
- `FCommandLine::Get` is identified by its call pattern, not by symbols.
