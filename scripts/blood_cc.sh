#!/usr/bin/env bash
out=()
for arg in "$@"; do
    if [[ "$arg" == "-fno-gnu-inline-asm" ]]; then
        continue
    fi
    out+=("$arg")
done
exec /usr/bin/clang "${out[@]}"
