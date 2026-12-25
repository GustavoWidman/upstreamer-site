#!/bin/sh
# Tests install.sh. With no argument, everything that runs on this machine:
#
#   lint     shellcheck, over the installer and the uninstaller inside it
#   here     the scenarios that stay inside a home, each in a throwaway one, in every shell here
#   github   one install, update and removal of the real releases, from github
#
# and, only when named, in a virtual machine that nix builds or sends to a builder for x86_64-linux:
#
#   linux    every scenario in containers of debian, ubuntu, fedora, alpine and arch, and as a
#            service under three versions of systemd
#
# It never touches this machine's /usr/local, /etc or services.
set -eu
cd "$(dirname "$0")"
export PYTHONDONTWRITEBYTECODE=1

lint() {
  uninstaller=$(mktemp)
  sed -n "/<<'UNINSTALLER'\$/,/^UNINSTALLER\$/{//!p;}" install.sh >"$uninstaller"
  shellcheck --shell=sh install.sh "$uninstaller" test.sh
  rm "$uninstaller"
  echo "shellcheck has nothing to say"
}

# The releases the stand-in for github serves are the real ones.
releases() {
  cache=${XDG_CACHE_HOME:-$HOME/.cache}/upstreamer-installer-test
  case $(uname -sm) in
    Darwin*) asset=upstreamer-aarch64-darwin ;;
    *) asset=upstreamer-$(uname -m)-linux ;;
  esac
  for version in 0.13.0 0.13.1; do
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

here() { releases; python3 test/scenarios.py "$cache" sh: dash: bash: zsh:; }
github() { releases; python3 test/scenarios.py "$cache" github:; }

linux() {
  logs=$(mktemp -d)
  for part in distributions systemd; do
    nix build --impure --print-build-logs --out-link "$logs/$part" --expr "
      (import ./test/vm.nix {
        pkgs = (builtins.getFlake (toString ../.)).inputs.nixpkgs.legacyPackages.x86_64-linux;
      }).$part" >"$logs/$part.log" 2>&1 &
  done
  wait
  failed=0
  for part in distributions systemd; do
    if [ ! -e "$logs/$part/log" ]; then
      echo "$part: the virtual machine did not get to the scenarios:"
      tail -n 20 "$logs/$part.log"
      failed=1
      continue
    fi
    cat "$logs/$part/log"
    [ "$(cat "$logs/$part/status")" = 0 ] || failed=1
  done
  [ "$failed" = 0 ]
}

if [ $# = 0 ]; then set -- lint here github; fi
for part in "$@"; do
  case $part in
    lint | here | github | linux) "$part" ;;
    *) echo "usage: install/test.sh [lint] [here] [github] [linux]" >&2; exit 2 ;;
  esac
done
