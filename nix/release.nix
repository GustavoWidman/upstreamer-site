# The program of a release, as people download it. `release.json` names the version and the
# checksums the release published; `scripts/bump` rewrites it with the flake input.
{
  lib,
  stdenvNoCC,
  fetchurl,
}:
let
  release = lib.importJSON ./release.json;
  inherit (stdenvNoCC.hostPlatform) system;
  file = "upstreamer-${system}";
in
stdenvNoCC.mkDerivation {
  pname = "upstreamer-release";
  inherit (release) version;
  src = fetchurl {
    url = "https://github.com/GustavoWidman/upstreamer/releases/download/v${release.version}/${file}";
    sha256 = release.sha256.${system};
  };
  dontUnpack = true;
  dontFixup = true;
  installPhase = "install -Dm755 $src $out/bin/upstreamer";
  meta.mainProgram = "upstreamer";
}
