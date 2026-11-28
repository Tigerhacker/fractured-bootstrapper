#!/bin/sh
# Rebuilds files/stub.bin + stub.lst (client) and files/stub-server.bin + stub-server.lst
# (spserver.exe) from src/stub.S. Needs GNU binutils (as, ld, objcopy,
# objdump); verified with GNU Binutils for Ubuntu 2.42 (WSL). The output must match the sha256
# pinned in patch.json.
#   cd patches/bootstrapper-pak-folder && sh build.sh
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tr -d '\015' < src/stub.S > "$tmp/stub.S"   # tolerate CRLF checkouts
# build <name> <claim VA> [as flags]: link at the claim's VA (image base 0x140000000 + rva) so
# rel32 calls resolve.
build() {
    as --64 $3 -o "$tmp/$1.o" "$tmp/stub.S"
    ld -m elf_x86_64 --no-relax -Ttext=$2 -e _start -o "$tmp/$1.elf" "$tmp/$1.o"
    objcopy -O binary -j .text "$tmp/$1.elf" files/$1.bin
    objdump -d -M intel --no-show-raw-insn -j .text "$tmp/$1.elf" | sed -n '/<_start>:/,$p' > $1.lst
    sha256sum files/$1.bin
    wc -c < files/$1.bin
    nm -n "$tmp/$1.elf" | grep -E ' (hook|code_end|unwind_info|str_param)$'
}
build stub 0x143E08000 ""                            # Fractured Space.exe, claim 0x3E08000
build stub-server 0x143965000 "--defsym SERVER=1"    # spserver.exe, claim 0x3965000
