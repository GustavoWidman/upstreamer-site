# The Rust toolchain upstreamer pins, with the standard library of WebAssembly and its source,
# which engine/build.sh compiles for size.
{ upstreamer, system }:
let
  fenix = upstreamer.inputs.fenix.packages.${system};
  spec = {
    inherit ((fromTOML (builtins.readFile "${upstreamer}/rust-toolchain.toml")).toolchain) channel;
    sha256 = "sha256-MFHoWVcPZKjFrLnQnodCXbUsfZcofGfo9tV9fTTvklg=";
  };
  host = fenix.toolchainOf spec;
in
fenix.combine [
  host.cargo
  host.clippy
  host.rust-src
  host.rust-std
  host.rustc
  host.rustfmt
  (fenix.targets.wasm32-unknown-unknown.toolchainOf spec).rust-std
]
