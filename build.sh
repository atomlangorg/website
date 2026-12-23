#!/bin/sh
# Builds Atom's compiler for WebAssembly into the site.
set -eu
cd "$(dirname "$0")/compiler"
# Panic messages have the paths of source files in them, which would otherwise
# start with this computer's home directory.
export RUSTFLAGS="--remap-path-prefix=$HOME=~"
cargo build --release --locked --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/atom_playground.wasm ../site/atom.wasm
