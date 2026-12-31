#!/bin/bash
# Builds engine.wasm (browser) and libengine.so (tools/verify_engine.py). Needs clang and rust-lld or wasm-ld.
cd "$(dirname "$0")"; set -e
L=$(command -v wasm-ld || find ~/.rustup/toolchains/stable* -name rust-lld | head -1); [[ $L == *rust-lld ]] && L="$L -flavor wasm"
clang -O3 -march=native -ffp-contract=off -shared -fPIC -fvisibility=hidden -o libengine.so engine.c -lm
clang --target=wasm32 -O3 -mbulk-memory -ffreestanding -fvisibility=hidden -c engine.c -o engine.o
$L --no-entry --export-dynamic --strip-all -o engine.wasm engine.o; rm engine.o; ls -l engine.wasm libengine.so
