# The Rust toolchain upstreamer pins, with the standard library of WebAssembly and its source,
# which engine/build.sh compiles for size. `scripts/bump` rewrites toolchain.json, the checksum of
# the toolchain's manifest, and library.lock, the lockfile of that standard library.
{
  lib,
  upstreamer,
  system,
}:
let
  fenix = upstreamer.inputs.fenix.packages.${system};
  pin = lib.importJSON ./toolchain.json;
  pinned = (lib.importTOML "${upstreamer}/rust-toolchain.toml").toolchain.channel;
  # Fetched while evaluating, so a machine can evaluate the packages of a system it cannot build.
  manifest = builtins.fetchurl {
    url = "https://static.rust-lang.org/dist/channel-rust-${pin.channel}.toml";
    inherit (pin) sha256;
  };
  host = fenix.fromManifestFile manifest;
in
assert lib.assertMsg (
  pinned == pin.channel
) "upstreamer pins Rust ${pinned} and nix/toolchain.json ${pin.channel}: run scripts/bump";
fenix.combine [
  host.cargo
  host.clippy
  host.rust-src
  host.rust-std
  host.rustc
  host.rustfmt
  (fenix.targets.wasm32-unknown-unknown.fromManifestFile manifest).rust-std
]
