#!/bin/sh
# Installs upstreamer, https://github.com/GustavoWidman/upstreamer, or updates, moves or removes
# the one that is here:
#
#   curl -fsSL https://upstreamer.r3dlust.com | sh
#   curl -fsSL https://upstreamer.r3dlust.com | sh -s -- --help
#
# The file is plain POSIX sh. Everything is in functions and the last line calls the first of
# them, so a download that was cut off runs nothing.
#
# What it leaves on the machine: the program, a receipt with an uninstaller beside it, and, when a
# service is wanted, one systemd unit and a config if there was none. Every file is put in place by
# a rename, and the receipt names a file before the file exists, so a run that was interrupted is
# finished, or undone, by the next one.

usage() {
  cat <<EOF
installs upstreamer, or updates, moves or removes the one that is here.

usage:
  curl -fsSL $SITE | sh
  curl -fsSL $SITE | sh -s -- [command] [options]

commands:
  install            install it, or bring it to the newest version (the default)
  update             bring an installed one to the newest version
  uninstall          remove what this script installed; the config stays

options:
  --version X        this version instead of the newest, older ones too
  --to DIR           the directory for the program
  --service          run it as a systemd service (linux)
  --no-service       only the program
  --restart          when the service can't switch to another version by a reload, restart it
  --purge            with uninstall: delete the config and the certificates too
  --yes              ask nothing, take the defaults
  --dry-run          show what would be done and change nothing
  --help             this text

the same from the environment: UPSTREAMER_VERSION, UPSTREAMER_INSTALL_DIR,
UPSTREAMER_SERVICE=yes or no, UPSTREAMER_YES=yes, and NO_COLOR.
EOF
}

# --- words on the screen ---------------------------------------------------------------------

say() { printf '  %s\n' "$*"; }
dim() { printf '  %s%s%s\n' "$DIM" "$*" "$OFF"; }
gap() { printf '\n'; }

# die <what happened> [what to do next]...
die() {
  printf '\n  %s%s%s\n' "$ACCENT" "$1" "$OFF" >&2
  shift
  for line in "$@"; do printf '%s\n' "$line" | sed 's/^\(.\)/  \1/' >&2; done
  printf '\n' >&2
  exit 1
}

# next <command> <what it does>
next() {
  if [ $((${#1} + ${#2} + 10)) -le "$COLUMNS_HERE" ]; then
    printf "    %s%-${NEXT_WIDTH}s%s  %s%s%s\\n" "$BOLD" "$1" "$OFF" "$DIM" "$2" "$OFF"
  else
    printf '    %s%s%s\n      %s%s%s\n' "$BOLD" "$1" "$OFF" "$DIM" "$2" "$OFF"
  fi
}

# A path as a person writes it.
short() {
  case $1 in
    "$HOME"/*) printf '~%s' "${1#"$HOME"}" ;;
    *) printf '%s' "$1" ;;
  esac
}

salmon() {
  [ "$FANCY" = yes ] && [ "$COLUMNS_HERE" -ge 64 ] && [ "$LINES_HERE" -ge 24 ] || return 0
  gap
  printf '%s' "$ACCENT"
  cat <<'EOF'
                      _qM88MMqq_
                   _q888888888oMP
                  qM88.88888M"`
         __      q888888.MM`
          Mqq___q8.8MMM"`
           J888MM""`
          _MMM"
EOF
  printf '         qM"%s  %s.   '"'"'       .\n' "$OFF" "$DIM"
  printf '  ~~~~ ~~~~~  ~~~ . ~~~~~~~~~~~  ~~~~~~~   ~~~~~~~~~%s\n' "$OFF"
}

setup_screen() {
  ESC=$(printf '\033')
  ACCENT='' BOLD='' DIM='' OFF='' FANCY=no RAW=no HAS_TTY=no
  COLUMNS_HERE=80 LINES_HERE=24 NEXT_WIDTH=44
  POINTER='>' BAR_FULL='=' BAR_EMPTY='-'
  # shellcheck disable=SC2188 # opening it is the test
  if (: <>/dev/tty) 2>/dev/null; then HAS_TTY=yes; fi
  if [ -t 1 ] && [ "${TERM:-dumb}" != dumb ]; then
    FANCY=yes
    if [ "$HAS_TTY" = yes ]; then
      size=$(stty size </dev/tty 2>/dev/null) || size=
      case $size in
        [1-9]*' '[1-9]*) LINES_HERE=${size% *} COLUMNS_HERE=${size#* } ;;
      esac
      if stty -g </dev/tty >/dev/null 2>&1; then RAW=yes; fi
    fi
    case ${LC_ALL:-${LC_CTYPE:-${LANG:-}}} in
      *UTF-8* | *utf-8* | *UTF8* | *utf8*) POINTER='›' BAR_FULL='━' BAR_EMPTY='─' ;;
    esac
    if [ -z "${NO_COLOR:-}" ]; then
      BOLD="${ESC}[1m" DIM="${ESC}[2m" OFF="${ESC}[0m"
      case ${TERM:-}:${COLORTERM:-} in
        *256color* | *:truecolor | *:24bit | *kitty* | *ghostty* | alacritty*) ACCENT="${ESC}[38;5;209m" ;;
        *) ACCENT="${ESC}[91m" ;;
      esac
    fi
  fi
}

# --- leaving ---------------------------------------------------------------------------------

# shellcheck disable=SC2329 # the traps call it
leave() {
  ended=$?
  trap - EXIT
  trap '' INT TERM HUP
  restore_terminal
  if [ -n "$DOWNLOAD" ]; then kill "$DOWNLOAD" 2>/dev/null; fi
  # A first install that got nowhere leaves nothing.
  if [ "$UNDO" = yes ] && [ -e "$TMP/uninstall.sh" ]; then
    sh "$TMP/uninstall.sh" --receipt "$SHARE" </dev/null >/dev/null 2>&1
  elif [ -n "$STAGED" ]; then
    if needs_root; then $ROOT_QUIETLY rm -f "$STAGED"; else rm -f "$STAGED"; fi 2>/dev/null
  fi
  if [ -n "$TMP" ]; then cd / && rm -rf "$TMP"; fi
  exit "$ended"
}

restore_terminal() {
  if [ -n "$TERMINAL" ]; then
    stty "$TERMINAL" </dev/tty 2>/dev/null
    printf '%s[?25h' "$ESC" >/dev/tty
    TERMINAL=
  fi
}

# --- questions -------------------------------------------------------------------------------

# menu <question> <item>...: CHOICE is the number of the item, or 0 when there was no answer. An
# item is "label|hint".
menu() {
  question=$1
  shift
  gap
  if [ -n "$question" ]; then say "$question"; gap; fi
  if [ "$RAW" = yes ]; then menu_keys "$@"; else menu_numbers "$@"; fi
}

menu_draw() {
  drawn=0
  for item in "$@"; do
    drawn=$((drawn + 1))
    label=${item%%|*} hint=${item#*|}
    if [ $((${#label} + ${#hint} + 8)) -gt "$COLUMNS_HERE" ]; then hint=; fi
    if [ "$drawn" = "$CHOICE" ]; then
      printf '\r%s[K  %s%s %s%s' "$ESC" "$ACCENT" "$POINTER" "$label" "$OFF"
    else
      printf '\r%s[K    %s' "$ESC" "$label"
    fi
    if [ -n "$hint" ]; then printf '  %s%s%s' "$DIM" "$hint" "$OFF"; fi
    printf '\n'
  done
}

# One key into KEY. The read ends after half a second without one, so a signal is never kept
# waiting for a key.
read_key() {
  KEY=$(dd bs=1 count=1 2>/dev/null </dev/tty && printf x) || return 1
  KEY=${KEY%x}
}

menu_keys() {
  TERMINAL=$(stty -g </dev/tty)
  # ctrl-z would leave the shell with this terminal
  stty -icanon -echo -icrnl min 0 time 5 susp '^-' </dev/tty 2>/dev/null ||
    stty -icanon -echo -icrnl min 0 time 5 </dev/tty
  {
    printf '%s[?25l' "$ESC"
    CHOICE=1
    menu_draw "$@"
    # a line that wraps would throw off the count of lines
    if [ "$COLUMNS_HERE" -gt 52 ]; then
      printf '\n  %sarrows or j and k move, enter chooses, q leaves%s%s[1A\r' "$DIM" "$OFF" "$ESC"
    fi
  } >/dev/tty
  while :; do
    if ! read_key; then CHOICE=0; break; fi
    was=$CHOICE
    case $KEY in
      '') continue ;;
      "$CR" | "$LF") break ;;
      q) CHOICE=0; break ;;
      j) CHOICE=$((CHOICE + 1)) ;;
      k) CHOICE=$((CHOICE - 1)) ;;
      [1-9]) if [ "$KEY" -le $# ]; then CHOICE=$KEY; fi ;;
      "$ESC")
        read_key || KEY=
        case $KEY in
          '[' | O)
            read_key || KEY=
            case $KEY in
              A) CHOICE=$((CHOICE - 1)) ;;
              B) CHOICE=$((CHOICE + 1)) ;;
              # the rest of a longer sequence, as of a delete key
              [0-9]) while read_key; do case $KEY in [0-9\;]) ;; *) break ;; esac; done ;;
            esac
            ;;
          '') CHOICE=0; break ;;
        esac
        ;;
    esac
    if [ "$CHOICE" -lt 1 ]; then CHOICE=$#; fi
    if [ "$CHOICE" -gt $# ]; then CHOICE=1; fi
    if [ "$CHOICE" != "$was" ]; then { printf '%s[%dA' "$ESC" $#; menu_draw "$@"; } >/dev/tty; fi
  done
  # The menu becomes the one line that was chosen.
  printf '\r%s[%dA%s[J' "$ESC" $# "$ESC" >/dev/tty
  restore_terminal
  if [ "$CHOICE" -gt 0 ]; then
    shift $((CHOICE - 1))
    printf '  %s%s %s%s\n' "$ACCENT" "$POINTER" "${1%%|*}" "$OFF"
  fi
}

menu_numbers() {
  number=0
  for item in "$@"; do
    number=$((number + 1))
    hint=${item#*|}
    printf '  %2d  %s%s\n' "$number" "${item%%|*}" "${hint:+  ($hint)}"
  done
  gap
  while :; do
    ask "a number, or enter for 1: " || { CHOICE=0; return; }
    case $ANSWER in
      '') CHOICE=1; return ;;
      q) CHOICE=0; return ;;
      *[!0-9]* | ???*) ;;
      *) if [ "$ANSWER" -ge 1 ] && [ "$ANSWER" -le $# ]; then CHOICE=$((ANSWER)); return; fi ;;
    esac
    say "a number from 1 to $#, please, or q to leave."
  done
}

ask() {
  printf '  %s' "$1" >/dev/tty
  ANSWER=
  IFS= read -r ANSWER </dev/tty || { gap; return 1; }
}

# --- doing things ----------------------------------------------------------------------------

# A command as it can be typed.
command_line() {
  text=
  for word in "$@"; do
    case $word in
      '' | *[!A-Za-z0-9_./:=@%+,-]*) word="'$word'" ;;
    esac
    text="$text${text:+ }$word"
  done
  printf '%s' "$text"
}

needs_root() { [ "$SCOPE" = system ] && [ "$USER_ID" != 0 ]; }

# change <command>...: the only way this script changes anything outside its own temporary
# directory. It uses sudo when the place belongs to root and shows every command that does.
change() {
  if needs_root; then
    if [ "$DRY" != yes ] && [ "$ROOT_SAID" = no ]; then
      ROOT_SAID=yes
      gap
      say "$PLACE belongs to root, so these run with $ROOT_NAME, in $TMP:"
    fi
    dim "  $ROOT_NAME $(command_line "$@")"
    if [ "$DRY" = yes ]; then return 0; fi
    $ROOT "$@" </dev/null
  elif [ "$DRY" = yes ]; then
    dim "  $(command_line "$@")"
  else
    "$@" </dev/null
  fi
}

must() {
  change "$@" || die "this did not work: $(command_line "$@")" \
    "the lines above say why. running the installer again picks up from here."
}

# look <command>...: reads something only root may see, without asking for a password for it.
look() {
  if needs_root; then $ROOT_QUIETLY "$@" </dev/null 2>/dev/null; else "$@" </dev/null 2>/dev/null; fi
}

find_root() {
  USER_ID=$(id -u) ROOT='' ROOT_NAME='' ROOT_QUIETLY=false
  for name in sudo doas; do
    if has "$name"; then
      ROOT_NAME=$name ROOT_QUIETLY="$name -n"
      # Without a person to type a password, a prompt would hang or fail with a riddle.
      if [ "$HAS_TTY" = yes ] && [ -t 1 ]; then ROOT=$name; else ROOT="$name -n"; fi
      return
    fi
  done
}

# Can this run become root, as far as can be told without asking for a password?
can_be_root() {
  [ "$USER_ID" = 0 ] && return 0
  [ -n "$ROOT" ] || return 1
  [ "$ROOT" = "$ROOT_NAME" ] || $ROOT_QUIETLY true </dev/null 2>/dev/null
}

require_root() {
  can_be_root && return 0
  if [ -z "$ROOT" ]; then
    die "$1 needs root, and there is neither sudo nor doas here." \
      "run this as root, or install for yourself alone: $AGAIN --to ~/.local/bin"
  fi
  die "$1 needs root, and $ROOT_NAME wants a password that nobody is here to type." \
    "run it as root:  $FROM | sudo sh${ARGUMENTS:+ -s --$ARGUMENTS}"
}

has() { command -v "$1" >/dev/null 2>&1; }

# Writes to a path that may not exist yet: is its nearest parent that does exist ours?
writable() {
  place=$1
  while [ ! -e "$place" ]; do place=$(dirname "$place"); done
  [ -w "$place" ]
}

sha256() {
  if has sha256sum; then sum=$(sha256sum <"$1")
  elif has shasum; then sum=$(shasum -a 256 <"$1")
  else sum=$(openssl dgst -sha256 -r <"$1"); fi
  printf '%s' "${sum%% *}"
}

same() { [ -e "$1" ] && [ -e "$2" ] && [ "$(sha256 "$1")" = "$(sha256 "$2")" ]; }

older() {
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | newest_last | head -n 1)" = "$1" ]
}
newest_last() { sort -t . -k 1,1n -k 2,2n -k 3,3n; }

# --- the releases ----------------------------------------------------------------------------

find_tools() {
  if has curl; then FETCH=curl; elif has wget; then FETCH=wget; else
    die "this needs curl or wget to download upstreamer, and neither is here." \
      "install one of them with the system's package manager and run this again."
  fi
  WGET="-T 30"
  # the wget of busybox tries once, GNU's 20 times, with longer and longer waits
  case $FETCH:$(wget --version 2>/dev/null </dev/null) in wget:GNU*) WGET="-T 30 -t 3" ;; esac
  has sha256sum || has shasum || has openssl ||
    die "this needs sha256sum, shasum or openssl to check the download, and none is here." \
      "install one of them with the system's package manager and run this again."
  SECURE="--proto =https --tlsv1.2"
  case $REPO in http://*) SECURE= ;; esac
}

# get <url> <file>: HTTP is 200, 404, or 0 with the reason in REASON.
get() {
  # shellcheck disable=SC2086 # options
  if [ "$FETCH" = curl ]; then
    HTTP=$(curl -sSL $SECURE --connect-timeout 15 --max-time 60 --retry 2 -o "$2" -w '%{http_code}' \
      "$1" 2>"$TMP/error" </dev/null) || HTTP=0
  elif wget $WGET -O "$2" "$1" 2>"$TMP/error" </dev/null; then HTTP=200
  elif grep -q '[ :]404' "$TMP/error"; then HTTP=404
  else HTTP=0; fi
  case $HTTP in
    200 | 404) ;;
    0) REASON=$(tail -n 1 "$TMP/error") ;;
    *) REASON="the answer was http $HTTP" HTTP=0 ;;
  esac
}

# NEWEST is the version of the newest release, or empty.
find_newest() {
  if [ "$FETCH" = curl ]; then
    # shellcheck disable=SC2086 # options
    address=$(curl -sSI $SECURE --connect-timeout 15 --max-time 30 --retry 2 -o /dev/null \
      -w '%{redirect_url}' "$REPO/releases/latest" 2>"$TMP/error" </dev/null)
  else
    # shellcheck disable=SC2086 # options
    wget -S --spider $WGET "$REPO/releases/latest" >"$TMP/error" 2>&1 </dev/null
    address=$(sed -n 's/^ *[Ll]ocation: *\([^ ]*\).*/\1/p' "$TMP/error" | head -n 1)
  fi
  NEWEST=${address##*/v}
  if ! is_version "$NEWEST"; then NEWEST=; REASON=$(tail -n 1 "$TMP/error"); fi
}

is_version() {
  case $1 in
    *[!0-9.]* | *..* | .* | *. | *.*.*.*) return 1 ;;
    *.*.*) return 0 ;;
    *) return 1 ;;
  esac
}

# pick <version>: VERSION and WANTED, its checksum, or PROBLEM and what to do about it in ADVICE.
pick() {
  VERSION=${1#v} WANTED='' PROBLEM='' ADVICE="the releases are at $REPO/releases"
  if ! is_version "$VERSION"; then
    PROBLEM="\"$1\" is not a version. one looks like $OLDEST."
  elif older "$VERSION" "$OLDEST"; then
    PROBLEM="$VERSION has no program to download: the releases carry one since $OLDEST."
  else
    get "$REPO/releases/download/v$VERSION/SHA256SUMS" "$TMP/sums"
    case $HTTP in
      404) PROBLEM="there is no release $VERSION." ;;
      0)
        PROBLEM="could not reach the releases: $REASON"
        ADVICE="check the connection and run this again."
        ;;
      *)
        WANTED=$(sed -n "s/^\([0-9a-f]\{64\}\)  *[*]\{0,1\}$ASSET\$/\1/p" "$TMP/sums")
        if [ -z "$WANTED" ]; then PROBLEM="release $VERSION has no program for $PLATFORM."; fi
        ;;
    esac
  fi
  [ -z "$PROBLEM" ]
}

# The version to install when no person picks one.
pick_wanted() {
  if [ -n "$ASKED_VERSION" ]; then pick "$ASKED_VERSION" || die "$PROBLEM" "$ADVICE"; return; fi
  if [ -z "$NEWEST" ]; then find_newest; fi
  [ -n "$NEWEST" ] || die "could not ask github for the newest release: ${REASON:-no answer}" \
    "check the connection and run this again, or name one with --version."
  pick "$NEWEST" || die "$PROBLEM" "$ADVICE"
}

# "version date" lines, newest first, from the releases' feed: unlike github's api it is not
# limited to a few requests an hour for everyone behind one address.
list_releases() {
  get "$REPO/releases.atom" "$TMP/feed"
  [ "$HTTP" = 200 ] || return 1
  sed -n -e 's|^ *<id>tag:.*/v\([0-9.]*\)</id>.*|\1|p' \
    -e 's|^ *<updated>\([0-9-]*\)T.*|\1|p' "$TMP/feed" |
    {
      release=
      while read -r word; do
        case $word in
          *-*) if [ -n "$release" ]; then printf '%s %s\n' "$release" "$word"; fi; release= ;;
          *) release=$word ;;
        esac
      done
    } | newest_last | sed '1!G;h;$!d'
}

megabytes() { printf '%d.%d' $(($1 / 1048576)) $(($1 % 1048576 * 10 / 1048576)); }

draw_progress() {
  got=$(($(wc -c <"$1" 2>/dev/null || echo 0)))
  total=$(sed -n 's/^ *[Cc]ontent-[Ll]ength: *\([0-9]*\).*/\1/p' "$TMP/headers" | tail -n 1)
  if [ "${total:-0}" -lt 1 ] || [ "$got" -gt "$total" ]; then return; fi
  cells=$((got * 24 / total)) cell=0 full='' empty=''
  while [ "$cell" -lt 24 ]; do
    if [ "$cell" -lt "$cells" ]; then full=$full$BAR_FULL; else empty=$empty$BAR_EMPTY; fi
    cell=$((cell + 1))
  done
  printf '\r%s[K  %s%s%s%s%s%s  %s of %s MB' "$ESC" "$ACCENT" "$full" "$OFF" "$DIM" "$empty" "$OFF" \
    "$(megabytes "$got")" "$(megabytes "$total")"
}

# download <url> <file>
download() {
  : >"$TMP/headers"
  : >"$2"
  if [ "$FETCH" = curl ]; then
    # shellcheck disable=SC2086 # options
    curl -fsSL $SECURE --connect-timeout 15 --speed-limit 1000 --speed-time 30 --retry 2 \
      -D "$TMP/headers" -o "$2" "$1" 2>"$TMP/error" </dev/null &
  else
    # shellcheck disable=SC2086 # options
    wget -S $WGET -O "$2" "$1" 2>"$TMP/headers" </dev/null &
  fi
  DOWNLOAD=$!
  if [ "$FANCY" = yes ] && [ "$COLUMNS_HERE" -ge 50 ]; then
    while kill -0 "$DOWNLOAD" 2>/dev/null; do
      draw_progress "$2"
      sleep 0.1 2>/dev/null || sleep 1
    done
    printf '\r%s[K' "$ESC"
  fi
  wait "$DOWNLOAD"
  ended=$?
  DOWNLOAD=
  if [ "$ended" != 0 ]; then
    if [ "$FETCH" = wget ]; then cp "$TMP/headers" "$TMP/error"; fi
    REASON=$(tail -n 1 "$TMP/error")
  fi
  return "$ended"
}

# --- this machine ----------------------------------------------------------------------------

find_platform() {
  system=$(uname -s) machine=$(uname -m)
  case $system in
    Linux) system=linux ;;
    Darwin)
      system=darwin
      # a shell under rosetta says x86_64 on apple silicon
      if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then machine=arm64; fi
      ;;
    MINGW* | MSYS* | CYGWIN* | Windows*)
      die "upstreamer has no program for windows." \
        "it runs in wsl: open a linux shell there and run this again." ;;
    *) die "upstreamer has no program for $system, only for linux and macos." \
      "it can be built from source: $REPO" ;;
  esac
  case $machine in
    x86_64 | amd64) machine=x86_64 ;;
    aarch64 | arm64) machine=aarch64 ;;
    *) die "upstreamer has no program for a $machine processor, only for 64-bit x86 and arm." \
      "it can be built from source: $REPO" ;;
  esac
  if [ "$system" = darwin ]; then
    [ "$machine" = aarch64 ] || die "upstreamer has no program for a mac with an intel processor." \
      "it can be built from source: $REPO"
    release=$(sw_vers -productVersion 2>/dev/null)
    [ "${release%%.*}" -ge 14 ] 2>/dev/null ||
      die "upstreamer needs macos 14 or newer, and this is ${release:-older}."
  fi
  PLATFORM=$machine-$system ASSET=upstreamer-$machine-$system
}

on_systemd() { [ -d /run/systemd/system ] && has systemctl; }

# The first line of a receipt that starts with "<key>=".
receipt() { sed -n "s|^$2=||p" "$1/receipt" 2>/dev/null | head -n 1; }

# One file under two names? /usr/local/sbin is a link to bin on some distributions.
same_file() {
  [ "$1" = "$2" ] || {
    [ -e "$1" ] && [ "${1##*/}" = "${2##*/}" ] &&
      [ "$(cd -P "${1%/*}/" 2>/dev/null && pwd)" = "$(cd -P "${2%/*}/" 2>/dev/null && pwd)" ]
  }
}

real_path() { readlink -f "$1" 2>/dev/null || printf '%s' "$1"; }

# FOUND is the program on this machine, or empty; SHARE is where the receipt that names it is, and
# RECEIPT says whether there is one.
find_installed() {
  FOUND='' RECEIPT=no NIX=no
  if [ -n "$TO" ]; then
    if [ -e "$TO/upstreamer" ]; then FOUND=$TO/upstreamer; fi
  else
    for spot in "$(PATH=$USER_PATH command -v upstreamer)" "$(receipt "$SYSTEM_SHARE" program)" \
      "$(receipt "$USER_SHARE" program)" /usr/local/bin/upstreamer "$HOME/.local/bin/upstreamer"; do
      case $spot in /*) if [ -x "$spot" ] && [ ! -d "$spot" ]; then FOUND=$spot; break; fi ;; esac
    done
  fi
  if [ -n "$FOUND" ]; then
    case $(real_path "$FOUND") in /nix/store/*) NIX=yes; return ;; esac
  fi
  if [ -n "$FOUND" ] && same_file "$FOUND" "$EVERYONE/upstreamer"; then FOUND=$EVERYONE/upstreamer; fi
  for share in "$SYSTEM_SHARE" "$USER_SHARE"; do
    program=$(receipt "$share" program)
    if [ -n "$program" ] && [ -n "$FOUND" ] && same_file "$FOUND" "$program"; then FOUND=$program; fi
    if [ -z "$program" ]; then
      # a run that died before it wrote the receipt left its directory
      if [ -z "$FOUND" ] && [ -d "$share" ]; then SHARE=$share LEFTOVER=$share; fi
      continue
    fi
    if [ "$program" = "$FOUND" ] || { [ -z "$FOUND" ] && [ -z "$TO" ]; }; then
      SHARE=$share RECEIPT=yes
      # what a receipt names and is not there was removed by hand, or never got there
      LEFTOVER=$program
      break
    fi
  done
}

# SERVICE is none, stopped or running, of a unit called upstreamer; the rest is what it runs.
find_service() {
  SERVICE=none SERVICE_PROGRAM='' CONFIG=''
  if on_systemd; then
    # shellcheck disable=SC2046 # no line of it is wanted whole
    set -- $(systemctl show -p ExecStart upstreamer 2>/dev/null)
    while [ $# -gt 0 ]; do
      case $1 in
        path=*) SERVICE_PROGRAM=${1#path=} SERVICE=stopped ;;
        --config) if [ $# -gt 1 ]; then CONFIG=$2; fi ;;
        --config=*) CONFIG=${1#--config=} ;;
      esac
      shift
    done
    if [ "$SERVICE" = stopped ] && systemctl is-active --quiet upstreamer; then SERVICE=running; fi
  fi
  if [ -z "$CONFIG" ] && [ -e "$ETC/config.toml" ]; then CONFIG=$ETC/config.toml; fi
}

serves_found() { [ "$SERVICE" != none ] && same_file "$SERVICE_PROGRAM" "$FOUND"; }

# FOUND_VERSION, or empty for a program that is no release.
find_version() {
  FOUND_SUM=$(sha256 "$FOUND") FOUND_VERSION=
  if [ "$RECEIPT" = yes ] && [ "$(receipt "$SHARE" sum)" = "$FOUND_SUM" ]; then
    FOUND_VERSION=$(receipt "$SHARE" version)
    if [ -n "$FOUND_VERSION" ]; then return; fi
  fi
  if said=$("$FOUND" --version 2>/dev/null </dev/null); then
    for word in $said; do
      if is_version "${word#v}"; then FOUND_VERSION=${word#v}; return; fi
    done
  fi
  # These have no --version, so their checksum tells them.
  for candidate in 0.13.0 0.13.1; do
    if pick "$candidate" && [ "$WANTED" = "$FOUND_SUM" ]; then FOUND_VERSION=$candidate; return; fi
  done
}

found_name() { printf 'upstreamer%s' "${FOUND_VERSION:+ $FOUND_VERSION}"; }

explain_nix() {
  gap
  say "nix manages the upstreamer on this machine, so this script leaves it alone:"
  dim "  $(real_path "$FOUND")"
  gap
  if [ -e /etc/NIXOS ]; then
    rebuild="sudo nixos-rebuild switch --flake ."
  elif [ -d /run/current-system ]; then
    rebuild="sudo darwin-rebuild switch --flake ."
  else rebuild="home-manager switch --flake ."; fi
  case $FOUND in
    "$HOME"/.nix-profile/* | "$HOME"/.local/state/nix/profile/*)
      if [ -e "$HOME/.local/state/nix/profiles/home-manager" ]; then
        rebuild="home-manager switch --flake ."
      else
        say "it is in your nix profile. to update it:"
        gap
        next "nix profile upgrade upstreamer" "a flake that follows \"stable\" gets the newest release"
        gap
        return
      fi
      ;;
    /run/current-system/* | /etc/profiles/* | /run/wrappers/*) ;;
    *)
      say "it comes from a nix shell or a build, and changes with the flake that made it:"
      gap
      next "nix flake update upstreamer" "in that flake, if its input is called upstreamer"
      gap
      return
      ;;
  esac
  say "its version is that of the flake input it comes from (services.upstreamer.package on nixos):"
  gap
  next "nix flake update upstreamer" "in your configuration, if the input has that name"
  next "$rebuild" "switch to it"
  gap
}

explain_nixos() {
  gap
  say "this is nixos, where a flake installs upstreamer and its module runs it:"
  cat <<'EOF'

    inputs.upstreamer.url = "github:GustavoWidman/upstreamer/stable";

    # in the machine's modules
    imports = [ inputs.upstreamer.nixosModules.default ];
    services.upstreamer = {
      enable = true;
      virtualHosts."app.example.com".proxy = "http://127.0.0.1:3000";
    };

EOF
  say "nothing was installed. every option is at $REPO#nixos"
  gap
}

# --- installing ------------------------------------------------------------------------------

# set_place <directory>: where the program goes, and with that whose install this is.
set_place() {
  PLACE=$1 PROGRAM=$1/upstreamer
  if [ "$USER_ID" = 0 ] || [ "$SERVICE_WANTED" = yes ] || ! writable "$1"; then
    SCOPE=system SHARE=$SYSTEM_SHARE
  else SCOPE=user SHARE=$USER_SHARE; fi
  other=$(receipt "$SHARE" program)
  if [ -n "$other" ] && [ -e "$other" ] && ! same_file "$other" "$PROGRAM"; then
    die "this script already installed upstreamer at $(short "$other")." \
      "to have it in $(short "$PLACE") instead, remove that one first: $AGAIN uninstall"
  fi
  if [ -d "$PROGRAM" ]; then die "$PROGRAM is a directory, so the program can't go there."; fi
  if [ "$SCOPE" = system ] && [ "$DRY" != yes ]; then require_root "writing to $PLACE"; fi
}

# The receipt names everything there is to remove. It is written before the files it names.
#   write_receipt <version> <sum> <pending>
write_receipt() {
  if [ "$DRY" != yes ]; then
    {
      printf '%s\n' "# written by the installer of upstreamer, $SITE" \
        "# uninstall.sh beside it removes what is named here" \
        "program=$PROGRAM" "version=$1" "sum=$2" "scope=$SCOPE"
      if [ -n "$MADE_PLACE" ]; then printf 'directory=%s\n' "$MADE_PLACE"; fi
      if [ -n "$MADE_UNIT" ]; then printf 'unit=%s\n' "$MADE_UNIT"; fi
      if [ -n "$3" ]; then printf 'pending=%s\n' "$3"; fi
    } >"$TMP/receipt"
    uninstaller >"$TMP/uninstall.sh"
  elif [ "$RECEIPT_SHOWN" = yes ]; then return; fi
  RECEIPT_SHOWN=yes
  if [ ! -d "$SHARE" ]; then must mkdir -p "$SHARE"; fi
  if ! same "$TMP/receipt" "$SHARE/receipt"; then
    must install -m 644 receipt "$SHARE/receipt.new"
    must mv -f "$SHARE/receipt.new" "$SHARE/receipt"
  fi
  if ! same "$TMP/uninstall.sh" "$SHARE/uninstall.sh"; then
    must install -m 755 uninstall.sh "$SHARE/uninstall.sh"
  fi
}

read_receipt() {
  MADE_PLACE=$(receipt "$SHARE" directory) MADE_UNIT=$(receipt "$SHARE" unit)
  PENDING=$(receipt "$SHARE" pending)
}

# Puts VERSION at PROGRAM, unless it is there.
ensure_program() {
  read_receipt
  if [ "$SERVICE_WANTED" = yes ] && [ "$SERVICE" = none ]; then MADE_UNIT=$UNIT; fi
  if [ "$FOUND_SUM" = "$WANTED" ]; then
    if [ -n "$PENDING" ]; then
      if [ "$SERVICE" = running ] && serves_found; then
        say "$VERSION is in place, and the service still has to switch to it."
        switch_or_go_back
      fi
      write_receipt "$VERSION" "$WANTED" ""
    fi
    # what a run that was interrupted may have left
    for spot in "$PLACE/.upstreamer.new" "$PLACE/.upstreamer.old"; do
      if [ -e "$spot" ]; then must rm -f "$spot"; fi
    done
    return
  fi
  if [ -n "$FOUND_VERSION" ] && older "$VERSION" "$FOUND_VERSION"; then
    say "this is a downgrade, from $FOUND_VERSION to $VERSION."
  fi

  if [ "$DRY" = yes ]; then
    gap
    say "would download $VERSION for $PLATFORM, check it against the release's SHA256SUMS, and run:"
  else
    if [ "$FANCY" != yes ]; then say "downloading upstreamer $VERSION for $PLATFORM"; fi
    download "$REPO/releases/download/v$VERSION/$ASSET" "$TMP/upstreamer" ||
      die "the download did not finish: $REASON" \
        "nothing was changed. check the connection and run this again."
    [ "$(sha256 "$TMP/upstreamer")" = "$WANTED" ] ||
      die "the download is damaged: its checksum is not the one the release names." \
        "nothing was changed. run this again, and if it stays so, tell $REPO/issues"
    say "downloaded $VERSION, $(megabytes "$(($(wc -c <"$TMP/upstreamer")))") MB, and its checksum is right"
  fi

  # Into the program's own directory first: that is the file system the rename needs, and one that
  # runs programs, which /tmp may not. A copy that root owns can't be changed after this check.
  if [ ! -d "$PLACE" ]; then MADE_PLACE=$PLACE; fi
  if [ -z "$FOUND" ] && [ "$RECEIPT" = no ]; then
    if [ "$DRY" != yes ]; then UNDO=yes; fi
    write_receipt "$VERSION" "$WANTED" ""
  fi
  if [ ! -d "$PLACE" ]; then must mkdir -p "$PLACE"; fi
  STAGED=$PLACE/.upstreamer.new
  must install -m 755 upstreamer "$STAGED"
  if [ "$DRY" != yes ]; then
    [ "$(sha256 "$STAGED")" = "$WANTED" ] ||
      die "the copy in $PLACE is not what was downloaded. is the disk full?" "nothing was changed."
    "$STAGED" example >/dev/null 2>"$TMP/error" </dev/null ||
      die "$VERSION does not run on this machine: $(tail -n 1 "$TMP/error")" "nothing was changed."
  fi
  if [ -n "$FOUND" ] && [ "$SCOPE" = system ] && [ -n "$CONFIG" ] && [ -e "$CONFIG" ]; then
    check_config "$STAGED" || die "$VERSION does not accept the config in $CONFIG:" "" \
      "$(cat "$TMP/check")" "" "nothing was changed. fix the config, or pick another version."
  fi

  running=
  if [ -n "$FOUND" ] && [ "$SERVICE" = running ] && serves_found; then running=reload; fi
  write_receipt "$VERSION" "$WANTED" "$running"
  # The same file under another name: putting it back undoes the change for the running process.
  if [ -n "$running" ]; then must ln -f "$PROGRAM" "$PLACE/.upstreamer.old"; fi
  must mv -f "$STAGED" "$PROGRAM"
  STAGED='' UNDO=no
  if [ -n "$running" ]; then
    switch_or_go_back
    write_receipt "$VERSION" "$WANTED" ""
  fi
}

switch_or_go_back() {
  old=$PLACE/.upstreamer.old
  if switch_service; then
    if [ -e "$old" ] || [ "$DRY" = yes ]; then must rm -f "$old"; fi
    return
  fi
  problem="the service did not switch to $VERSION: $REASON"
  restart="to switch with a restart, which closes open connections: $AGAIN --version $VERSION --restart"
  [ -e "$old" ] || die "$problem" "$restart"
  sum=$(sha256 "$old") name="the version before it"
  if [ "$sum" = "$FOUND_SUM" ]; then name=${FOUND_VERSION:-$name}; else FOUND_VERSION=; fi
  must mv -f "$old" "$PROGRAM"
  write_receipt "$FOUND_VERSION" "$sum" ""
  if [ "$RESTART" = yes ]; then
    must systemctl restart upstreamer
    die "$problem" "$name is back in place, and the service restarted with it."
  fi
  die "$problem" "$name is back in place, and it never stopped serving." "$restart"
}

# check_config <program>: what it says is in $TMP/check.
check_config() {
  if [ "$DRY" = yes ]; then dim "  $(command_line "$PROGRAM" check --config "$CONFIG")"; return 0; fi
  if needs_root && [ ! -r "$CONFIG" ]; then
    change "$1" check --config "$CONFIG" >"$TMP/check" 2>&1
  else "$1" check --config "$CONFIG" >"$TMP/check" 2>&1 </dev/null; fi
}

# Moves the running service to the program that is in place. REASON says why it did not.
switch_service() {
  if change systemctl reload upstreamer 2>"$TMP/error"; then
    if [ "$DRY" != yes ]; then
      say "the running service handed its sockets to $VERSION. no connection was refused."
    fi
    return 0
  fi
  REASON=$(systemctl show -p StatusText upstreamer 2>/dev/null)
  case $REASON in
    *failed*) REASON=${REASON#StatusText=} ;;
    *) REASON="the reload failed. journalctl -u upstreamer says why" ;;
  esac
  if [ "$RESTART" != yes ] && [ "$ASKING" = yes ]; then
    gap
    say "the service can't switch to $VERSION by a reload: $REASON"
    menu "" "restart it|open connections close, new ones wait a moment" \
      "keep ${FOUND_VERSION:-the old version}|it is still serving"
    if [ "$CHOICE" = 1 ]; then RESTART=yes; fi
  fi
  [ "$RESTART" = yes ] || return 1
  if ! change systemctl restart upstreamer 2>"$TMP/error" || ! is_up; then
    REASON="it did not start. journalctl -u upstreamer says why"
    return 1
  fi
  say "the service restarted with $VERSION."
}

is_up() {
  # systemd before 253 does not know the unit's type, and does not wait for the program to be ready
  case $(systemctl show -p Type upstreamer 2>/dev/null) in *=notify*) ;; *) sleep 1 ;; esac
  systemctl is-active --quiet upstreamer
}

# --- the service -----------------------------------------------------------------------------

unit_file() {
  cat <<EOF
[Unit]
Description=upstreamer
After=network.target

[Service]
Type=notify-reload
ExecStart=$PROGRAM run --config $ETC/config.toml --reload-socket %t/upstreamer/reload
ExecReload=$PROGRAM reload --reload-socket %t/upstreamer/reload
Restart=on-failure
DynamicUser=yes
RuntimeDirectory=upstreamer
RuntimeDirectoryMode=0700
StateDirectory=upstreamer
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
LimitNOFILE=1048576
FileDescriptorStoreMax=4096

[Install]
WantedBy=multi-user.target
EOF
}

# starting_config <port>
starting_config() {
  cat <<EOF
# the config of the upstreamer service. after a change:
#
#   upstreamer check --config $ETC/config.toml
#   sudo systemctl reload upstreamer
#
# every key: $REPO/blob/v$VERSION/docs/config.md

version = 1
EOF
  if [ "$1" != 80 ]; then
    cat <<EOF

# port 80 was taken when this was written. without this line, http is on 80 and https on 443.
listen.http = ["0.0.0.0:$1"]
EOF
  fi
  cat <<EOF

[[sites]]
name = "hello"
hosts = ["*"]
routes = [
  { respond.body = "upstreamer is running. next: put your app in $ETC/config.toml\n" },
]

# next step: put an app behind it. in the site above, replace the respond line with
#
#   { proxy = "http://127.0.0.1:3000" },
#
# and for https, with a certificate it gets and renews by itself, name the host and add tls:
#
#   hosts = ["app.example.com"]
#   tls = { acme = { email = "you@example.com" } }
EOF
}

# taken <port>: is something listening there? TAKEN_BY is its name, when that can be known.
taken() {
  TAKEN_BY=
  cat /proc/net/tcp /proc/net/tcp6 2>/dev/null |
    grep -qi "^ *[0-9]*: [0-9A-F]*:$(printf '%04X' "$1") [0-9A-F]*:0000 0A" || return 1
  TAKEN_BY=$(look ss -ltnp | sed -n "s/.*:$1[[:space:]].*users:((\"\([^\"]*\)\".*/\1/p" | head -n 1)
}

ensure_service() {
  PORT=
  gap
  if [ "$SERVICE" = running ] && same_file "$SERVICE_PROGRAM" "$PROGRAM"; then
    say "the service is already running."
    return
  fi
  if [ "$SERVICE" != none ] && ! same_file "$SERVICE_PROGRAM" "$PROGRAM"; then
    die "there is a service called upstreamer already, and it runs $SERVICE_PROGRAM." \
      "this script did not make it, so it was left as it is."
  fi

  if [ ! -e "$ETC/config.toml" ]; then
    for PORT in 80 8080 8081 8888 0; do
      if ! taken "$PORT"; then break; fi
      if [ "$PORT" = 80 ]; then say "port 80 is taken${TAKEN_BY:+ by $TAKEN_BY}."; fi
    done
    if [ "$PORT" != 80 ] && [ "$PORT" != 0 ]; then say "the starting config uses port $PORT instead."; fi
    [ "$PORT" != 0 ] || die "ports 80, 8080, 8081 and 8888 are all taken." \
      "write $ETC/config.toml with a free one and run this again. upstreamer example prints a config."
    if taken 443; then
      say "port 443 is taken${TAKEN_BY:+ by $TAKEN_BY} too. a site with tls will need it."
    fi
    if [ "$DRY" != yes ]; then
      starting_config "$PORT" >"$TMP/config.toml"
      "$PROGRAM" check --config "$TMP/config.toml" >"$TMP/check" 2>&1 </dev/null ||
        die "$VERSION does not accept the starting config:" "$(cat "$TMP/check")" \
          "that is a mistake in this script. please tell $REPO/issues"
    fi
    if [ ! -d "$ETC" ]; then must mkdir -p "$ETC"; fi
    must install -m 644 config.toml "$ETC/config.toml.new"
    must mv -f "$ETC/config.toml.new" "$ETC/config.toml"
  fi
  CONFIG=$ETC/config.toml
  if [ -z "$PORT" ]; then
    say "keeping the config in $CONFIG."
    check_config "$PROGRAM" || die "$VERSION does not accept the config in $CONFIG:" "" \
      "$(cat "$TMP/check")" "" "the program is installed. fix the config and run this again."
  fi

  if [ "$SERVICE" = none ]; then
    MADE_UNIT=$UNIT
    write_receipt "$VERSION" "$WANTED" ""
    if [ "$DRY" != yes ]; then unit_file >"$TMP/upstreamer.service"; fi
    must install -m 644 upstreamer.service "$UNIT.new"
    must mv -f "$UNIT.new" "$UNIT"
    must systemctl daemon-reload
  fi
  if ! change systemctl enable --now upstreamer 2>"$TMP/error" || { [ "$DRY" != yes ] && ! is_up; }; then
    die "the service did not start. its last words:" "" \
      "$(look journalctl -u upstreamer -n 8 --no-pager -o cat || cat "$TMP/error")" "" \
      "once that is fixed: sudo systemctl start upstreamer"
  fi
  if [ "$DRY" = yes ]; then return; fi
  SERVICE=running SERVICE_PROGRAM=$PROGRAM
  if [ -n "$PORT" ]; then
    (SECURE='' && get "http://127.0.0.1:$PORT/" "$TMP/answer")
    if grep -q 'upstreamer is running' "$TMP/answer" 2>/dev/null; then
      say "the service runs and answers on port $PORT."
      return
    fi
  fi
  say "the service runs."
}

# --- the last words --------------------------------------------------------------------------

path_advice() {
  first=$(PATH=$USER_PATH command -v upstreamer)
  if [ -n "$first" ] && same_file "$first" "$PROGRAM"; then return; fi
  case :$USER_PATH: in *:"$PLACE":*)
    if [ -n "$first" ]; then
      gap
      say "note: typing upstreamer runs $(short "$first"), which comes first in your PATH."
    fi
    return
    ;;
  esac
  directory=$PLACE
  # shellcheck disable=SC2016 # for the shell that reads the file
  case $PLACE in "$HOME"/*) directory='$HOME'${PLACE#"$HOME"} ;; esac
  line="export PATH=\"$directory:\$PATH\""
  case ${SHELL:-sh} in
    */fish) fix="fish_add_path $(short "$PLACE")" ;;
    */nu) fix="\"\\n\$env.PATH = (\$env.PATH | prepend ('$(short "$PLACE")' | path expand))\\n\" | save --append \$nu.config-path" ;;
    */zsh) fix="echo '$line' >> ~/.zshrc" ;;
    */bash)
      if [ "$(uname -s)" = Darwin ]; then fix="echo '$line' >> ~/.bash_profile"
      else fix="echo '$line' >> ~/.bashrc"; fi
      ;;
    *) fix="echo '$line' >> ~/.profile" ;;
  esac
  gap
  say "$(short "$PLACE") is not in your PATH. this adds it, for shells opened after it:"
  gap
  printf '    %s%s%s\n' "$BOLD" "$fix" "$OFF"
  # until then, the full path works
  CALL=$(short "$PROGRAM")
}

farewell() {
  CALL=upstreamer
  if [ "$DRY" = yes ]; then gap; say "that was a dry run: nothing was changed."; gap; return; fi
  gap
  if [ "$FOUND_SUM" = "$WANTED" ]; then
    printf '  %supstreamer %s is in %s.%s\n' "$BOLD" "$VERSION" "$(short "$PLACE")" "$OFF"
  else
    printf '  %supstreamer %s is installed in %s.%s\n' "$BOLD" "$VERSION" "$(short "$PLACE")" "$OFF"
  fi
  path_advice
  gap
  say "next:"
  gap
  if [ "$SERVICE" = running ] && same_file "$SERVICE_PROGRAM" "$PROGRAM"; then
    root="${ROOT_NAME:+$ROOT_NAME }"
    if [ "$USER_ID" = 0 ]; then root=; fi
    port=${PORT:-80}
    if [ "$port" = 80 ]; then port=; else port=:$port; fi
    if [ -n "$PORT" ]; then
      NEXT_WIDTH=$((${#CONFIG} + ${#root} + 5))
      next "curl http://localhost$port" "see it answer"
    else NEXT_WIDTH=$((${#CONFIG} + ${#root} + 5)); fi
    next "${root}vi $CONFIG" "put your app behind it"
    next "${root}systemctl reload upstreamer" "apply it, no connection is dropped"
  else
    NEXT_WIDTH=$((${#CALL} + 29))
    next "$CALL example > upstreamer.toml" "a commented config to start from"
    next "$CALL run --config upstreamer.toml" "serve it"
    if [ -n "$FOUND" ] && [ "$FOUND_SUM" != "$WANTED" ]; then
      gap
      dim "an upstreamer that is running keeps its old version until it is restarted."
    fi
  fi
  gap
  if [ -e "$SHARE/uninstall.sh" ]; then
    dim "to remove it: sh $(short "$SHARE/uninstall.sh")"
    dim "to update it: $FROM | sh"
    gap
  fi
}

# --- removing --------------------------------------------------------------------------------

# The uninstaller is a script of its own, kept beside the receipt, so it works without a network.
# "uninstall" from here runs this same text.
uninstaller() {
  cat <<'UNINSTALLER'
#!/bin/sh
# Removes what the installer of upstreamer made, as the receipt beside this file names it.
#
#   sh uninstall.sh [--purge] [--dry-run]
#
# --purge deletes the config and the certificates too. The receipt goes last, so a run that was
# interrupted is finished by the next one.

say() { shown=yes; printf '  %s\n' "$*"; }

receipt() { sed -n "s|^$1=||p" "$share/receipt" 2>/dev/null | head -n 1; }

# Runs a command, with sudo when the files belong to root, and shows it when it does.
run() {
  if [ -n "$root" ] || [ "$dry" = yes ]; then shown=yes; printf '    %s\n' "${root:+$root }$*"; fi
  if [ "$dry" = yes ]; then return 0; fi
  $root "$@" </dev/null || {
    printf '\n  this did not work: %s\n  %s\n\n' "${root:+$root }$*" \
      "the lines above say why. run the uninstaller again to finish." >&2
    exit 1
  }
}

remove() {
  for file in "$@"; do
    if [ -e "$file" ] || [ -L "$file" ]; then run rm -rf "$file"; fi
  done
}

uninstall() {
  share=$(cd "$(dirname "$0")" && pwd) purge=no dry=no root='' shown=no
  while [ $# -gt 0 ]; do
    case $1 in
      --purge) purge=yes ;;
      --dry-run) dry=yes ;;
      --receipt) shift; share=$1 ;;
      *) printf '  usage: sh uninstall.sh [--purge] [--dry-run]\n' >&2; exit 2 ;;
    esac
    shift
  done
  program=$(receipt program) unit=$(receipt unit) directory=$(receipt directory) scope=$(receipt scope)
  if [ -z "$program" ] && [ "$purge" = no ] && [ ! -d "$share" ]; then
    say "there is no receipt in $share, so there is nothing to remove."
    exit 0
  fi
  if [ -z "$scope" ] && [ -d "$share" ] && [ -w "$share" ]; then scope=user; fi
  if [ "${scope:-system}" = system ] && [ "$(id -u)" != 0 ]; then
    if command -v sudo >/dev/null 2>&1; then root=sudo
    elif command -v doas >/dev/null 2>&1; then root=doas
    elif [ "$dry" = no ]; then
      printf '\n  removing it needs root, and there is neither sudo nor doas here.\n  %s\n\n' \
        "run this as root." >&2
      exit 1
    fi
    if [ -n "$root" ] && ! { [ -t 1 ] && (: <>/dev/tty) 2>/dev/null; }; then root="$root -n"; fi
  fi

  if [ -n "$unit" ]; then
    if [ -e "$unit" ]; then
      run systemctl --quiet disable --now upstreamer
      remove "$unit"
      run systemctl daemon-reload
      if [ "$dry" = no ]; then say "stopped and removed the service."; fi
    fi
    remove "$unit.new"
  elif [ -n "$program" ] && systemctl show -p ExecStart upstreamer 2>/dev/null | grep -qF "path=$program "; then
    file=$(systemctl show -p FragmentPath upstreamer)
    printf '\n  %s\n  %s\n\n    %s\n    %s\n\n' \
      "a service that the installer did not make runs $program, so it was left." \
      "remove the service first, then run this again:" \
      "sudo systemctl disable --now upstreamer" "sudo rm ${file#FragmentPath=}" >&2
    exit 1
  fi
  if [ -n "$program" ]; then
    remove "$program" "${program%/*}/.upstreamer.new" "${program%/*}/.upstreamer.old"
    if [ -n "$directory" ] && [ -d "$directory" ] && [ -z "$(ls -A "$directory" 2>/dev/null)" ]; then
      run rmdir "$directory"
    fi
  fi

  kept=
  if [ "${scope:-system}" = system ]; then
    if [ -d /etc/upstreamer ]; then kept=/etc/upstreamer; fi
    # systemd keeps the state of a user it makes up in /var/lib/private, which only root can see
    if [ -L /var/lib/upstreamer ]; then kept="$kept /var/lib/upstreamer /var/lib/private/upstreamer"
    elif [ -d /var/lib/upstreamer ]; then kept="$kept /var/lib/upstreamer"; fi
    # shellcheck disable=SC2086 # the paths above, which have no spaces
    if [ "$purge" = yes ] && [ -n "$kept" ]; then run rm -rf $kept; kept=; fi
  fi
  remove "$share/uninstall.sh" "$share/receipt.new" "$share/receipt"
  if [ -d "$share" ] && [ -z "$(ls -A "$share" 2>/dev/null)" ]; then run rmdir "$share"; fi

  if [ "$shown" = yes ]; then printf '\n'; fi
  if [ "$dry" = yes ]; then say "that was a dry run: nothing was changed."
  else say "upstreamer is removed."; fi
  if [ -n "$kept" ]; then
    say "your config and certificates were kept. to delete them too:"
    printf '\n    %s\n' "${root:+sudo }rm -r ${kept# }"
  fi
  printf '\n'
}

{ uninstall "$@"; }
UNINSTALLER
}

remove_installed() {
  if [ -z "$FOUND" ] && [ "$RECEIPT" = no ]; then
    if [ -z "$LEFTOVER" ] && { [ "$PURGE" != yes ] || [ ! -e "$ETC" ]; }; then
      gap
      say "upstreamer is not installed here, so there is nothing to remove."
      gap
      return
    fi
  elif [ "$RECEIPT" = no ]; then
    sudo=
    if ! writable "$FOUND"; then sudo="sudo "; fi
    remedy=
    if serves_found; then
      unit=$(systemctl show -p FragmentPath upstreamer)
      remedy="    sudo systemctl disable --now upstreamer
    sudo rm ${unit#FragmentPath=}
"
    fi
    die "this script did not install $FOUND, so it does not remove it." \
      "these commands do:" "" "$remedy    ${sudo}rm $FOUND"
  fi
  SCOPE=system
  if [ "$SHARE" = "$USER_SHARE" ]; then SCOPE=user; fi
  if [ "$ASKING" = yes ] && [ "$PURGE" != yes ] && [ "$SCOPE" = system ] && [ -e "$ETC" ]; then
    menu "remove $(short "${FOUND:-$LEFTOVER}")?" \
      "remove it, keep the config|and the certificates" \
      "remove it and the config|deletes $ETC and the certificates" \
      "leave it|"
    case $CHOICE in 1) ;; 2) PURGE=yes ;; *) return 1 ;; esac
  elif [ "$ASKING" = yes ]; then
    menu "remove $(short "${FOUND:-$LEFTOVER}")?" "remove it|" "leave it|"
    [ "$CHOICE" = 1 ] || return 1
  fi
  gap
  if [ "$DRY" != yes ] && [ "$SCOPE" = system ]; then require_root "removing it"; fi
  uninstaller >"$TMP/uninstall.sh"
  set -- --receipt "$SHARE"
  if [ "$PURGE" = yes ]; then set -- "$@" --purge; fi
  if [ "$DRY" = yes ]; then set -- "$@" --dry-run; fi
  sh "$TMP/uninstall.sh" "$@" </dev/null || exit 1
}

# --- the two screens -------------------------------------------------------------------------

# Nothing is installed: where should it go?
setup() {
  for_all="for everyone, in $EVERYONE" for_me="only for you, in $(short "$HOME/.local/bin")"
  title="this installs upstreamer $VERSION."
  root_hint="needs $ROOT_NAME"
  if [ "$USER_ID" = 0 ]; then root_hint=; fi
  if on_systemd && can_be_root; then
    if [ "$USER_ID" = 0 ]; then
      menu "$title" "as a service|starts with the machine" "just the program|in $EVERYONE" "not now|"
      case $CHOICE in 1) SERVICE_WANTED=yes ;; 2) SERVICE_WANTED=no ;; *) return 1 ;; esac
      TO=$EVERYONE
    else
      menu "$title" "as a service|starts with the machine, $root_hint" \
        "just the program, $for_me|no $ROOT_NAME" \
        "just the program, $for_all|$root_hint" "not now|"
      case $CHOICE in
        1) SERVICE_WANTED=yes TO=$EVERYONE ;;
        2) SERVICE_WANTED=no TO=$HOME/.local/bin ;;
        3) SERVICE_WANTED=no TO=$EVERYONE ;;
        *) return 1 ;;
      esac
    fi
  elif [ "$USER_ID" = 0 ] || ! can_be_root; then
    menu "$title" "install it|in $(short "$TO_DEFAULT")" "not now|"
    if [ "$CHOICE" != 1 ]; then return 1; fi
    TO=$TO_DEFAULT
  else
    menu "$title" "$for_me|no $ROOT_NAME" "$for_all|$root_hint" "not now|"
    case $CHOICE in 1) TO=$HOME/.local/bin ;; 2) TO=$EVERYONE ;; *) return 1 ;; esac
  fi
  gap
}

show_installed() {
  gap
  printf '  %supstreamer %s%s\n' "$BOLD" "${FOUND_VERSION:-(a build that is no release)}" "$OFF"
  where=$(short "$FOUND")
  if serves_found; then where="$where, as a service that is $SERVICE"; fi
  say "$where"
  if [ -z "$NEWEST" ]; then say "could not ask github for the newest version: ${REASON:-no answer}"
  elif [ "$FOUND_VERSION" = "$NEWEST" ]; then say "it is the newest version"
  else say "the newest version is $NEWEST"; fi
}

# It is installed. Returns with a VERSION to move to, or 1 when there is nothing left to do.
wizard() {
  while :; do
    set --
    if [ -n "$NEWEST" ] && [ "$FOUND_VERSION" != "$NEWEST" ]; then
      verb="update to"
      if [ -n "$FOUND_VERSION" ] && older "$NEWEST" "$FOUND_VERSION"; then verb="go back to"; fi
      hint=
      if [ "$SERVICE" = running ] && serves_found; then hint="the service goes on serving"; fi
      set -- "$@" "$verb $NEWEST|$hint"
    fi
    if on_systemd && ! writable_by_me "$FOUND" && [ "$SERVICE" != running ]; then
      set -- "$@" "run it as a service|starts with the machine"
    fi
    set -- "$@" "another version|" "uninstall|" "leave it as it is|"
    menu "" "$@"
    if [ "$CHOICE" = 0 ]; then return 1; fi
    shift $((CHOICE - 1))
    case $1 in
      "update to"* | "go back to"*) if pick "$NEWEST"; then return 0; fi; gap; say "$PROBLEM" ;;
      "run it"*)
        if [ -z "$FOUND_VERSION" ]; then gap; say "pick a release first: this build is none."; continue; fi
        SERVICE_WANTED=yes
        if pick "$FOUND_VERSION"; then return 0; fi
        gap; say "$PROBLEM"
        ;;
      another*) if pick_version; then return 0; fi ;;
      uninstall*) if remove_installed; then return 2; fi ;;
      *) return 1 ;;
    esac
  done
}

# Is the program in a place of this user alone? A service must not run a program from there.
writable_by_me() { [ "$USER_ID" != 0 ] && writable "$(dirname "$1")"; }

pick_version() {
  list_releases >"$TMP/releases"
  set --
  while read -r release date; do
    if older "$release" "$OLDEST"; then continue; fi
    note=$date
    if [ "$release" = "$NEWEST" ]; then note="$note, the newest"; fi
    if [ "$release" = "$FOUND_VERSION" ]; then note="$note, installed"
    elif [ -n "$FOUND_VERSION" ] && older "$release" "$FOUND_VERSION"; then note="$note, a downgrade"; fi
    set -- "$@" "$release|$note"
  done <"$TMP/releases"
  if [ $# -gt 0 ]; then
    menu "which version?" "$@" "type a version|" "back|"
    if [ "$CHOICE" = 0 ] || [ "$CHOICE" -gt $(($# + 1)) ]; then return 1; fi
    if [ "$CHOICE" -le $# ]; then
      shift $((CHOICE - 1))
      if chosen "${1%%|*}"; then return 0; fi
      return 1
    fi
  else
    gap
    say "github did not give the list of releases${REASON:+: $REASON}"
    say "a version you type is still looked up."
  fi
  gap
  while :; do
    ask "version, or enter to go back: " || return 1
    if [ -z "$ANSWER" ]; then return 1; fi
    if chosen "$ANSWER"; then return 0; fi
  done
}

chosen() {
  if ! pick "$1"; then say "$PROBLEM"; return 1; fi
  if [ "$WANTED" = "$FOUND_SUM" ]; then say "$VERSION is the one you have."; return 1; fi
}

# --- the whole of it -------------------------------------------------------------------------

parse() {
  COMMAND='' ASKED_VERSION=${UPSTREAMER_VERSION:-} TO=${UPSTREAMER_INSTALL_DIR:-}
  SERVICE_WANTED=${UPSTREAMER_SERVICE:-} YES=${UPSTREAMER_YES:-} DRY=no PURGE=no RESTART=no
  ARGUMENTS=
  while [ $# -gt 0 ]; do
    ARGUMENTS="$ARGUMENTS $1"
    case $1 in
      install | update | uninstall)
        if [ -n "$COMMAND" ]; then die "one command at a time: $COMMAND or $1."; fi
        COMMAND=$1
        ;;
      --version=* | --to=*)
        flag=${1%%=*} value=${1#*=}
        shift
        set -- "$flag" "$value" "$@"
        ARGUMENTS=${ARGUMENTS% *}
        continue
        ;;
      --version | --to)
        if [ -z "${2:-}" ]; then die "$1 needs a value." "for example: --version $OLDEST --to ~/.local/bin"; fi
        if [ "$1" = --to ]; then TO=$2; else ASKED_VERSION=$2; fi
        shift
        ARGUMENTS="$ARGUMENTS $1"
        ;;
      --service) SERVICE_WANTED=yes ;;
      --no-service) SERVICE_WANTED=no ;;
      --restart) RESTART=yes ;;
      --purge) PURGE=yes ;;
      --yes | -y) YES=yes ;;
      --dry-run) DRY=yes ;;
      --help | -h | help) usage; exit 0 ;;
      *) die "there is no option \"$1\"." "--help lists them." ;;
    esac
    shift
  done
  case $SERVICE_WANTED in
    '' | yes | no) ;;
    1 | true) SERVICE_WANTED=yes ;;
    0 | false) SERVICE_WANTED=no ;;
    *) die "UPSTREAMER_SERVICE is \"$SERVICE_WANTED\", and it can be yes or no." ;;
  esac
  case $YES in '' | 0 | no | false) YES=no ;; *) YES=yes ;; esac
  if [ -n "$TO" ]; then
    # shellcheck disable=SC2088 # a tilde that no shell expanded, as in --to=~/bin
    case $TO in "~/"*) TO=$HOME/${TO#"~/"} ;; /*) ;; *) TO=$(pwd)/$TO ;; esac
    case $TO in /) ;; */) TO=${TO%/} ;; esac
  fi
}

main() {
  set -u
  if [ -n "${ZSH_VERSION:-}" ]; then emulate sh; fi
  SITE=https://upstreamer.r3dlust.com
  # The tests put a stand-in for github here.
  REPO=${UPSTREAMER_TEST_RELEASES:-https://github.com/GustavoWidman/upstreamer}
  # The first release that carries programs.
  OLDEST=0.13.0
  EVERYONE=/usr/local/bin ETC=/etc/upstreamer UNIT=/etc/systemd/system/upstreamer.service
  FROM="curl -fsSL $SITE"
  if ! has curl && has wget; then FROM="wget -qO- $SITE"; fi
  AGAIN="$FROM | sh -s --"
  TMP='' STAGED='' DOWNLOAD='' TERMINAL='' SCOPE=user ROOT_SAID=no USER_ID='' ROOT_QUIETLY=false
  NEWEST='' FOUND_SUM='' FOUND_VERSION='' LEFTOVER='' REASON='' PORT='' RECEIPT_SHOWN=no UNDO=no
  CR=$(printf '\r') LF='
'
  USER_PATH=$PATH
  PATH=$PATH:/usr/sbin:/sbin
  if [ -z "${HOME:-}" ]; then HOME=/; fi
  setup_screen
  parse "$@"
  SYSTEM_SHARE=/usr/local/share/upstreamer-installer
  USER_SHARE=${XDG_DATA_HOME:-$HOME/.local/share}/upstreamer-installer
  SHARE=$SYSTEM_SHARE

  ASKING=no
  if [ "$HAS_TTY" = yes ] && [ -t 1 ] && [ "$YES" = no ]; then ASKING=yes; fi
  trap leave EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  TMP=$(mktemp -d) || die "could not make a temporary directory." "is ${TMPDIR:-/tmp} full, or read only?"
  # The files to install are named from here, which keeps the commands that are shown short.
  cd "$TMP" || exit 1

  salmon
  if [ "$REPO" != https://github.com/GustavoWidman/upstreamer ]; then
    gap
    say "taking the releases from $REPO, not from github."
  fi
  find_root
  find_installed
  if [ "$NIX" = yes ]; then
    explain_nix
    case $COMMAND$ASKED_VERSION in '' | install) exit 0 ;; *) exit 1 ;; esac
  fi
  find_service

  if [ "$COMMAND" = uninstall ]; then remove_installed || { gap; say "nothing was changed."; gap; }; exit 0; fi
  if [ -e /etc/NIXOS ] && [ -z "$TO" ]; then explain_nixos; exit 1; fi
  if [ "$COMMAND" = update ] && [ -z "$FOUND" ]; then
    die "upstreamer is not installed here, so there is nothing to update." "to install it: $FROM | sh"
  fi
  if [ "$SERVICE_WANTED" = yes ] && ! on_systemd; then
    die "a service needs systemd, and this machine does not run it." \
      "without --service this installs the program, and \"upstreamer run\" starts it."
  fi
  find_platform
  find_tools
  if [ -n "$FOUND" ]; then find_version; fi

  if [ -n "$FOUND" ]; then
    if [ "$ASKING" = yes ] && [ -z "$COMMAND$ASKED_VERSION$SERVICE_WANTED" ]; then
      find_newest
      show_installed
      wizard
      case $? in 1) gap; say "nothing was changed."; gap; exit 0 ;; 2) exit 0 ;; esac
      gap
    else
      if [ -z "$FOUND_VERSION" ] && [ "$RECEIPT" = no ] && [ "$COMMAND" != update ] && [ "$YES" = no ]; then
        die "$FOUND is a build that is no release, and this script did not put it there." \
          "to replace it with a release: $AGAIN update"
      fi
      pick_wanted
      gap
      if [ "$WANTED" = "$FOUND_SUM" ]; then say "$(found_name) is already in $(short "$FOUND")."
      else say "$(found_name) is in $(short "$FOUND"). moving it to $VERSION."; fi
    fi
    set_place "$(dirname "$FOUND")"
  else
    pick_wanted
    if [ "$SERVICE_WANTED" = yes ] || can_be_root && [ "$PLATFORM" != aarch64-darwin ]; then
      TO_DEFAULT=$EVERYONE
    else TO_DEFAULT=$HOME/.local/bin; fi
    if [ "$ASKING" = yes ] && [ -z "$TO$SERVICE_WANTED" ]; then
      setup || { gap; say "nothing was changed."; gap; exit 0; }
    else gap; fi
    set_place "${TO:-$TO_DEFAULT}"
  fi

  if [ "$SERVICE_WANTED" = yes ]; then
    case $PLACE in
      /home/* | /root | /root/*) die "a service can't run a program from a home directory." \
        "let it go to $EVERYONE: $AGAIN --service --to $EVERYONE" ;;
    esac
  fi
  ensure_program
  if [ "$SERVICE_WANTED" = yes ]; then ensure_service; fi
  farewell
  exit 0
}

{ main "$@"; }
