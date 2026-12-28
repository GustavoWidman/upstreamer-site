# A released program of upstreamer, as its release page has it.
#
# Nix's own downloader fetches it. A Linux program names the glibc it was built with, and
# `fetchurl` of nixpkgs takes that for a dependency, which a download cannot have, as soon as its
# curl runs on the same glibc.
{
  version,
  system,
  sha256,
}:
import <nix/fetchurl.nix> {
  url = "https://github.com/GustavoWidman/upstreamer/releases/download/v${version}/upstreamer-${system}";
  sha256 = sha256.${system};
}
