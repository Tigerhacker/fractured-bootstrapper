#!/bin/sh
# Rebuilds files/stub.bin and stub.lst from src/stub.S. Needs GNU binutils (as, ld, objcopy,
# objdump); verified with GNU Binutils for Ubuntu 2.42 (WSL). The output must match the sha256
# pinned in patch.json.
#   cd patches/bootstrapper-pak-folder && sh build.sh
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tr -d '\015' < src/stub.S > "$tmp/stub.S"   # tolerate CRLF checkouts
as --64 -o "$tmp/stub.o" "$tmp/stub.S"
# Link at the claim's VA (image base 0x140000000 + rva 0x3E08000) so rel32 calls resolve.
ld -m elf_x86_64 --no-relax -Ttext=0x143E08000 -e _start -o "$tmp/stub.elf" "$tmp/stub.o"
objcopy -O binary -j .text "$tmp/stub.elf" files/stub.bin
objdump -d -M intel --no-show-raw-insn -j .text "$tmp/stub.elf" | sed -n '/<_start>:/,$p' > stub.lst
sha256sum files/stub.bin
wc -c < files/stub.bin
nm -n "$tmp/stub.elf" | grep -E ' (hook|code_end|unwind_info|str_param)$'
