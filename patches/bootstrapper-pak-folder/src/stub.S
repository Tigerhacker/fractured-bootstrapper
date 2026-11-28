# Mount spacegame/Content/BootstrapperPaks/ in addition to the stock pak folders, unless the
# command line has -NoBootstrapperPaks. GNU as, Intel syntax; build with ./build.sh.
#
# Entered by a jmp that replaces the first instruction of the epilogue of
# FPakPlatformFile::GetPakFolders (client rva 0x1AA54C0, hook at 0x1AA5679; server rva 0x182A8D0,
# hook at 0x182AA89), after it has added
# Content/Paks/, Saved/Paks/ and Engine/Content/Paks/ to OutPakFolders. State at that point,
# from the original code:
#   rbx = TArray<FString>* OutPakFolders      rbp = frame pointer (mov rbp,rsp in its prolog)
#   [rbp-0x30], [rbp-0x20] = FString temporaries it has finished with (both already freed)
#   rsi, rdi, r14 = callee-saved, restored by the epilogue; free to use
#   rsp = 16-byte aligned, [rsp .. rsp+0x20) = its shadow space for callees
# The stub never changes rsp before its epilogue, so GetPakFolders' unwind info describes its
# frame exactly; its .pdata2 entry points at a copy of that info (unwind_info below). Code
# starts 0x20 bytes into the claim so every address in it lies past the copied prolog size
# (0x1C). It ends with GetPakFolders' own epilogue instead of jumping back into it: a jmp to an
# address outside the stub's range would look like an epilogue tail jump to the unwinder.
#
# Behaviour is the original's own "OutPakFolders.Add(FString::Printf(TEXT("%sPaks/"), *Dir))"
# with Dir = FPaths::ProjectContentDir() and the format "%sBootstrapperPaks/".

    .intel_syntax noprefix
    .text
    .globl _start

# Functions in the base exe (absolute VAs at the default image base; calls are rel32, so the
# stub is position independent like the rest of the image). The same code goes into the client
# (Fractured Space.exe, source build -30) and the local server the client starts for solo play
# (spserver.exe, Steam). Assemble with --defsym SERVER=1 for the server; see build.sh.
.ifndef SERVER
    .set FCommandLine_Get,          0x14075EB10
    .set FParse_Param,              0x1407904F0   # bool (const TCHAR* Stream, const TCHAR* Param)
    .set FPaths_ProjectContentDir,  0x140792850   # FString* (FString* Result)
    .set FString_Printf,            0x1406C83E0   # FString* (FString* Result, const TCHAR* Fmt, ...)
    .set TArray_FString_ResizeGrow, 0x141709710   # void (TArray<FString>* this, int32 OldNum)
    .set FMemory_Free,              0x1406E3A70   # void (void*)
.else
    # spserver.exe: GetPakFolders at rva 0x182A8D0 (hook 0x182AA89), same code and frame,
    # UNWIND_INFO at 0x2E560D8 byte-identical to the client's.
    .set FCommandLine_Get,          0x1407340B0
    .set FParse_Param,              0x140766050
    .set FPaths_ProjectContentDir,  0x1407683B0
    .set FString_Printf,            0x14069DB80
    .set TArray_FString_ResizeGrow, 0x141F52D00
    .set FMemory_Free,              0x1406B92B0
.endif

_start:
    .fill 0x20, 1, 0xCC                 # keep code past the copied prolog size; never executed

hook:                                   # rva 0x3E08020, target of the hook jmp
    xor     r14d, r14d                  # r14 = 0 (the original also keeps 0 in r14 here)
    call    FCommandLine_Get
    mov     rcx, rax
    lea     rdx, [rip + str_param]
    call    FParse_Param
    test    al, al
    jnz     done                        # -NoBootstrapperPaks: leave the list as stock

    lea     rcx, [rbp - 0x30]
    call    FPaths_ProjectContentDir    # [rbp-0x30] = "../../../spacegame/Content/"
    lea     r8, [rip + str_empty]
    cmp     dword ptr [rax + 8], 0      # FString::operator*: Num ? Data : TEXT("")
    je      1f
    mov     r8, [rax]
1:
    lea     rdx, [rip + str_format]
    lea     rcx, [rbp - 0x20]
    call    FString_Printf              # [rbp-0x20] = ".../Content/BootstrapperPaks/"

    # OutPakFolders.Add(MoveTemp(temp)), as the original inlines it
    movsxd  rsi, dword ptr [rbx + 8]    # index = ArrayNum
    lea     eax, [rsi + 1]
    mov     [rbx + 8], eax              # ++ArrayNum
    cmp     eax, [rbx + 0xC]
    jle     2f
    mov     edx, esi
    mov     rcx, rbx
    call    TArray_FString_ResizeGrow
2:
    mov     rcx, rsi
    shl     rcx, 4                      # sizeof(FString) = 16
    add     rcx, [rbx]
    je      3f
    mov     [rcx], r14
    mov     rax, [rbp - 0x20]           # move Data, Num, Max; leave the temp empty
    mov     [rcx], rax
    mov     eax, [rbp - 0x18]
    mov     [rbp - 0x20], r14
    mov     [rcx + 8], eax
    mov     eax, [rbp - 0x14]
    mov     [rcx + 0xC], eax
    mov     [rbp - 0x18], r14
3:
    mov     rcx, [rbp - 0x20]           # ~FString(temp): empty after the move
    test    rcx, rcx
    je      4f
    call    FMemory_Free
4:
    mov     rcx, [rbp - 0x30]           # ~FString(ProjectContentDir result)
    test    rcx, rcx
    je      done
    call    FMemory_Free

done:                                   # GetPakFolders' epilogue (rva 0x1AA5679-0x1AA5692), verbatim
    mov     rbx, [rsp + 0x60]
    mov     rsi, [rsp + 0x68]
    mov     rdi, [rsp + 0x70]
    mov     r14, [rsp + 0x78]
    add     rsp, 0x50
    pop     rbp
    ret
code_end:

    .balign 4
unwind_info:                            # byte copy of GetPakFolders' UNWIND_INFO (rva 0x325C968):
    .byte 0x01, 0x1C, 0x0A, 0x00        # version 1, no flags, prolog 0x1C, 10 codes, no frame reg
    .byte 0x1C, 0xE4, 0x0F, 0x00        # save r14 at [rsp+0x78]
    .byte 0x1C, 0x74, 0x0E, 0x00        # save rdi at [rsp+0x70]
    .byte 0x1C, 0x64, 0x0D, 0x00        # save rsi at [rsp+0x68]
    .byte 0x1C, 0x34, 0x0C, 0x00        # save rbx at [rsp+0x60]
    .byte 0x1C, 0x92, 0x15, 0x50        # alloc 0x50; push rbp

    .balign 2
str_param:  .string16 "NoBootstrapperPaks"
str_format: .string16 "%sBootstrapperPaks/"
str_empty:  .short 0
