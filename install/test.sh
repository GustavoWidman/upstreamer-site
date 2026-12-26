#!/bin/sh
# Tests install.sh. With no argument, everything that runs on this machine:
#
#   lint     shellcheck, over the installer and the files.sh inside it
#   here     the scenarios that stay inside a home, each in a throwaway one, in every shell here
#   github   one install, update and removal of the real releases, from github
#
# and, only when named, on machines that nix has as builders:
#
#   linux    every scenario in containers of debian, ubuntu, fedora, alpine and arch, and as a
#            service under three versions of systemd, in virtual machines for x86_64-linux
#   arm      the scenarios that stay inside a home, on aarch64-linux
#
# It never touches this machine's /usr/local, /etc or services.
set -eu
cd "$(dirname "$0")"
export PYTHONDONTWRITEBYTECODE=1

lint() {
  files=$(mktemp)
  sed -n "/<<'FILES'\$/,/^FILES\$/{//!p;}" install.sh >"$files"
  shellcheck --shell=sh install.sh "$files" test.sh
  rm "$files"
  echo "shellcheck has nothing to say"
}

# The releases the stand-in for github serves are real ones: the newest, which the site follows, and
# one before it that can't say its version.
version_in() { sed -n 's/^ *"version": "\(.*\)",*$/\1/p' "$1"; }
releases() {
  older=$(version_in test/older.json) newest=$(version_in ../nix/release.json)
  cache=${XDG_CACHE_HOME:-$HOME/.cache}/upstreamer-installer-test
  case $(uname -sm) in
    Darwin*) asset=upstreamer-aarch64-darwin ;;
    *) asset=upstreamer-$(uname -m)-linux ;;
  esac
  for version in "$older" "$newest"; do
    for file in SHA256SUMS "$asset"; do
      if [ ! -e "$cache/$version/$file" ]; then
        mkdir -p "$cache/$version"
        curl -fsSL -o "$cache/$version/$file.part" \
          "https://github.com/GustavoWidman/upstreamer/releases/download/v$version/$file"
        mv "$cache/$version/$file.part" "$cache/$version/$file"
      fi
    done
  done
}

here() { releases; python3 test/scenarios.py "$cache" "$older" "$newest" sh: dash: bash: zsh:; }
github() { releases; python3 test/scenarios.py "$cache" "$older" "$newest" github:; }

# elsewhere <part of vm.nix>...
elsewhere() {
  logs=$(mktemp -d)
  for part in "$@"; do
    nix build --impure --print-build-logs --out-link "$logs/$part" --expr "
      let packages = (builtins.getFlake (toString ../.)).inputs.nixpkgs.legacyPackages;
      in (import ./test/vm.nix { pkgs = packages.x86_64-linux; arm = packages.aarch64-linux; }).$part
    " >"$logs/$part.log" 2>&1 &
  done
  wait
  failed=0
  for part in "$@"; do
    if [ ! -e "$logs/$part/log" ]; then
      echo "$part: it did not get to the scenarios:"
      tail -n 20 "$logs/$part.log"
      failed=1
      continue
    fi
    cat "$logs/$part/log"
    [ "$(cat "$logs/$part/status")" = 0 ] || failed=1
  done
  [ "$failed" = 0 ]
}

# two virtual machines at a time, which leaves the builder usable
linux() {
  linux=0
  elsewhere distributions systemd || linux=1
  elsewhere interrupted || linux=1
  return "$linux"
}
arm() { elsewhere arm; }

if [ $# = 0 ]; then set -- lint here github; fi
for part in "$@"; do
  case $part in
    lint | here | github | linux | arm) "$part" ;;
    *) echo "usage: install/test.sh [lint] [here] [github] [linux] [arm]" >&2; exit 2 ;;
  esac
done
