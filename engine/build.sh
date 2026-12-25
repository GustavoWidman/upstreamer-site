#!/usr/bin/env bash
# Builds the engine for the browser into pkg/: engine.js, engine.d.ts and engine_bg.wasm.
# Needs UPSTREAMER_SRC, upstreamer's source, and the tools of the development shell.
set -euo pipefail
cd "$(dirname "$0")"
: "${UPSTREAMER_SRC:?the path of the source of upstreamer}"

target="${CARGO_TARGET_DIR:-$PWD/target}"
# Paths of the machine that builds it would otherwise be in the panic messages.
RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$PWD=engine --remap-path-prefix=$target=target --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo" \
    cargo build --locked --release --lib --target wasm32-unknown-unknown

rm -rf pkg
wasm-bindgen --target web --out-dir pkg --out-name engine \
    "$target/wasm32-unknown-unknown/release/upstreamer_playground.wasm"
wasm-opt -Oz --converge --strip-debug --strip-producers --strip-target-features \
    pkg/engine_bg.wasm -o pkg/engine_bg.wasm.tmp
mv pkg/engine_bg.wasm.tmp pkg/engine_bg.wasm

bytes() { wc -c | tr -d ' '; }
echo "engine_bg.wasm: $(bytes <pkg/engine_bg.wasm) bytes, $(brotli -q 11 -c pkg/engine_bg.wasm | bytes) after Brotli"
