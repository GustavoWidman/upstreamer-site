# The program of a release, as people download it. `release.json` names the version and the
# checksums the release published; `scripts/bump` rewrites it with the flake input.
{
  lib,
  stdenvNoCC,
}:
let
  release = lib.importJSON ./release.json;
  inherit (stdenvNoCC.hostPlatform) system;
in
stdenvNoCC.mkDerivation {
  pname = "upstreamer-release";
  inherit (release) version;
  src = import ./program.nix {
    inherit (release) version sha256;
    inherit system;
  };
  dontUnpack = true;
  dontFixup = true;
  installPhase = "install -Dm755 $src $out/bin/upstreamer";
  meta.mainProgram = "upstreamer";
}
