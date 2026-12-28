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
# service is wanted, one systemd unit and a config if there was none.
#
# This part looks, asks and downloads. Everything outside its own temporary directory is changed by
# files.sh, the script at the end, which is also the uninstaller. It touches only what the receipt
# names and nobody changed since, so a run that was interrupted is finished, or undone, by the next.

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
  --purge            with uninstall: delete the config it wrote and the certificates too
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

# A path as a person writes it, in a sentence.
short() {
  case $1 in
    "${HOME:-/ }"/*) printf '~%s' "${1#"$HOME"}" ;;
    *) printf '%s' "$1" ;;
  esac
}

# A word as a shell takes it.
quoted() {
  case $1 in
    '' | *[!A-Za-z0-9_./:=@%+,-]*) printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")" ;;
    *) printf '%s' "$1" ;;
  esac
}

# A path to be typed.
typed() {
  # shellcheck disable=SC2088 # for the shell it is typed in
  case $1 in
    "${HOME:-/ }"/*) printf '~/%s' "$(quoted "${1#"$HOME"/}")" ;;
    *) quoted "$1" ;;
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
  if [ "$LOCKED" = yes ]; then give_back; fi
  if [ -n "$TMP" ]; then cd / && rm -rf "$TMP"; fi
  exit "$ended"
}

# Undoes what this run began, and says so when the service was in the middle of an update.
# shellcheck disable=SC2329 # leave calls it
give_back() {
  old=$(receipt "$SHARE" old) back=$(receipt "$SHARE" old_version)
  if needs_root; then $ROOT_QUIETLY sh files.sh "$LEAVE"; else sh files.sh "$LEAVE"; fi </dev/null >/dev/null 2>&1
  if [ -z "$old" ] || [ "$LEAVE" != cancel ]; then return; fi
  gap
  if [ -e "$old" ]; then
    say "the service still runs ${back:-the old version}, and the new program is in place already."
    say "run this again to finish the update."
  else say "${back:-the old version} is back in place, and it never stopped serving."; fi
  gap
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
    # ctrl-c can end the read alone, and then no trap runs
    read_key || exit 130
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
  for word in "$@"; do text="$text${text:+ }$(quoted "$word")"; done
  printf '%s' "$text"
}

needs_root() { [ "$SCOPE" = system ] && [ "$USER_ID" != 0 ]; }

# change <command>...: the only way this script changes anything outside its own temporary
# directory. It uses sudo when the place belongs to root and shows every command that does.
change() {
  announce "$@"
  if [ "$DRY" = yes ]; then return 0; fi
  if needs_root; then $ROOT "$@" </dev/null; else "$@" </dev/null; fi
}

announce() {
  if needs_root; then
    if [ "$DRY" != yes ] && [ "$ROOT_SAID" = no ]; then
      ROOT_SAID=yes
      gap
      say "$PLACE belongs to root, so these run with $ROOT_NAME, in $TMP:"
    fi
    dim "  $ROOT_NAME $(command_line "$@")"
  elif [ "$DRY" = yes ]; then dim "  $(command_line "$@")"; fi
}

# put <verb> [target]: has files.sh change something, with the reason when it did not.
put() {
  change sh files.sh "$@" 2>"$TMP/error" || explain "$?" "$@"
}

explain() {
  code=$1
  shift
  if [ "$code" = 3 ] && [ -s "$TMP/error" ]; then die "$(head -n 1 "$TMP/error")" "$(sed 1d "$TMP/error")"; fi
  if needs_root; then set -- "$ROOT_NAME" sh files.sh "$@"; else set -- sh files.sh "$@"; fi
  die "this did not work: $(command_line "$@")" "$(cat "$TMP/error")" \
    "running the installer again picks up from here."
}

# write <file> <text>: whole, or the run ends.
write() {
  if [ -n "$2" ] && printf '%s\n' "$2" >"$1" && [ "$(cat "$1")" = "$2" ]; then return; fi
  die "could not write to $TMP. is ${TMPDIR:-/tmp} full?" "nothing more was changed. make room and run this again."
}

# What files.sh works from, beside it.
write_run() {
  write "$TMP/files.sh" "$(files_script)"
  by=
  if [ "$USER_ID" != 0 ]; then by=$ROOT_NAME; fi
  write "$TMP/run" "share=$SHARE
run=$RUN
pid=$$
target_version=${VERSION:-}
wanted=${WANTED:-}
found_sum=$FOUND_SUM
found_version=$FOUND_VERSION
keep=$KEEP
strict=$SERVICE_WANTED
serves=${PROGRAM:-}
look_at=${CONFIG:-$ETC/config.toml}
sudo=$by"
}

# Takes the lock of this place, and settles what a run before this one left undone.
open_files() {
  if [ "$LOCKED" = yes ]; then return; fi
  if [ "$DRY" != yes ]; then write_run; LOCKED=yes; fi
  put begin
}

close_files() {
  if [ "$LOCKED" = yes ]; then put finish; LOCKED=no; fi
}

# look <command>...: reads something only root may see, without asking for a password for it.
look() {
  if needs_root; then $ROOT_QUIETLY "$@" </dev/null 2>/dev/null; else "$@" </dev/null 2>/dev/null; fi
}

find_root() {
  USER_ID=$(id -u) ROOT='' ROOT_NAME='' ROOT_QUIETLY=false AS_ROOT="sudo "
  if [ "$USER_ID" = 0 ]; then AS_ROOT=; fi
  for name in sudo doas; do
    if has "$name"; then
      ROOT_NAME=$name ROOT_QUIETLY="$name -n"
      if [ "$USER_ID" != 0 ]; then AS_ROOT="$name "; fi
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
      "run this as root, or install for yourself alone: $AGAIN --no-service --to ~/.local/bin"
  fi
  die "$1 needs root, and $ROOT_NAME wants a password that nobody is here to type." \
    "run it as root:  $FROM | $ROOT_NAME sh${ARGUMENTS:+ -s --$ARGUMENTS}"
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
  WGET="-T 30" STEPS=no
  # The wget of busybox tries once, GNU's 20 times, with longer and longer waits. GNU's can also be
  # kept from following a redirect, which busybox's can't.
  case $FETCH:$(wget --version 2>/dev/null </dev/null) in
    wget:GNU*) WGET="-T 30 -t 3 --max-redirect=0" STEPS=yes ;;
  esac
  has sha256sum || has shasum || has openssl ||
    die "this needs sha256sum, shasum or openssl to check the download, and none is here." \
      "install one of them with the system's package manager and run this again."
  SECURE="--proto =https --proto-redir =https --tlsv1.2" SCHEME=https
  case $REPO in http://*) SECURE='' SCHEME=http ;; esac
}

# follow <url>: ADDRESS is where it leads, step by step, as long as every step is https.
follow() {
  ADDRESS=$1 hops=0
  while [ "$STEPS" = yes ] && [ "$hops" -lt 6 ]; do
    # shellcheck disable=SC2086 # options
    if wget -S --spider $WGET "$ADDRESS" >"$TMP/error" 2>&1 </dev/null; then return; fi
    location
    # no redirect: the request itself will hear what is wrong
    if [ -z "$to" ]; then return; fi
    case $to in
      "$SCHEME"://*) ADDRESS=$to hops=$((hops + 1)) ;;
      *) REASON="it leads to $to, which is not https"; return 1 ;;
    esac
  done
}

# Where the answer that wget wrote down leads.
location() { to=$(sed -n 's/^ *[Ll]ocation: *\([^ ]*\).*/\1/p' "$TMP/error" | head -n 1); }

# get <url> <file>: HTTP is 200, 404, or 0 with the reason in REASON.
get() {
  REASON=
  # shellcheck disable=SC2086 # options
  if [ "$FETCH" = curl ]; then
    HTTP=$(curl -sSL $SECURE --connect-timeout 15 --max-time 60 --retry 2 -o "$2" -w '%{http_code}' \
      "$1" 2>"$TMP/error" </dev/null) || HTTP=0
  elif ! follow "$1"; then HTTP=0
  elif wget $WGET -O "$2" "$ADDRESS" 2>"$TMP/error" </dev/null; then HTTP=200
  elif grep -q '[ :]404' "$TMP/error"; then HTTP=404
  else HTTP=0; fi
  case $HTTP in
    200 | 404) ;;
    0) REASON=${REASON:-$(tail -n 1 "$TMP/error")} ;;
    *) REASON="the answer was http $HTTP" HTTP=0 ;;
  esac
}

# NEWEST is the version of the newest release, or empty.
find_newest() {
  answered=no
  if [ "$FETCH" = curl ]; then
    # shellcheck disable=SC2086 # options
    address=$(curl -sSI $SECURE --connect-timeout 15 --max-time 30 --retry 2 -o /dev/null \
      -w '%{redirect_url}' "$REPO/releases/latest" 2>"$TMP/error" </dev/null) && answered=yes
  else
    # shellcheck disable=SC2086 # options
    wget -S --spider $WGET "$REPO/releases/latest" >"$TMP/error" 2>&1 </dev/null && answered=yes
    location
    address=$to
  fi
  NEWEST=${address##*/v}
  if ! is_version "$NEWEST"; then
    NEWEST='' REASON=$(tail -n 1 "$TMP/error")
    if [ "$answered" = yes ]; then
      get "$REPO/releases/latest" "$TMP/answer"
      if is_page "$TMP/answer"; then REASON="a web page came back instead. $PORTAL"
      else REASON=${REASON:-the answer names no release}; fi
    fi
  fi
}

PORTAL="a network that wants you to sign in first answers like that."
is_page() { [ -e "$1" ] && grep -qi '<html\|<!doctype' "$1"; }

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
      404)
        PROBLEM="there is no release $VERSION."
        get "$REPO/releases/tag/v$VERSION" "$TMP/answer"
        if [ "$HTTP" = 200 ]; then
          PROBLEM="release $VERSION has no list of checksums, so its program can't be checked."
        fi
        ;;
      0)
        PROBLEM="could not reach the releases: $REASON"
        ADVICE="check the connection and run this again."
        ;;
      *)
        WANTED=$(sed -n "s/^\([0-9a-f]\{64\}\)  *[*]\{0,1\}$ASSET\$/\1/p" "$TMP/sums")
        if is_page "$TMP/sums"; then
          PROBLEM="a web page came back instead of the checksums of $VERSION."
          ADVICE="$PORTAL open a page in a browser, then run this again."
        elif ! grep -q '^[0-9a-f]\{64\} ' "$TMP/sums"; then
          PROBLEM="the list of checksums of $VERSION can't be read, so its program can't be checked."
          ADVICE="run this again, and if it stays so, tell $REPO/issues"
        elif [ -z "$WANTED" ]; then PROBLEM="release $VERSION has no program for $PLATFORM."; fi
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
  # empty when ctrl-c ended wc, and dash gives up on a calculation with nothing in it
  got=$(wc -c <"$1" 2>/dev/null)
  got=$((${got:-0}))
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
  if [ "$FETCH" = wget ]; then follow "$1" || return; fi
  if [ "$FETCH" = curl ]; then
    # shellcheck disable=SC2086 # options
    curl -fsSL $SECURE --connect-timeout 15 --speed-limit 1000 --speed-time 30 --retry 2 \
      -D "$TMP/headers" -o "$2" "$1" 2>"$TMP/error" </dev/null &
  else
    # shellcheck disable=SC2086 # options
    wget -S $WGET -O "$2" "$ADDRESS" 2>"$TMP/headers" </dev/null &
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
# RECEIPT says whether there is one. PENDING is the program of the update that did not finish.
find_installed() {
  FOUND='' RECEIPT=no NIX=no
  if [ -n "$TO" ]; then
    if [ -e "$TO/upstreamer" ]; then FOUND=${TO%/}/upstreamer; fi
  else
    for spot in "$(PATH=$USER_PATH command -v upstreamer)" "$(receipt "$SYSTEM_SHARE" program)" \
      "$(receipt "$USER_SHARE" program)" /usr/local/bin/upstreamer "${HOME:+$HOME/.local/bin/upstreamer}"; do
      case $spot in /*) if [ -x "$spot" ] && [ ! -d "$spot" ]; then FOUND=$spot; break; fi ;; esac
    done
  fi
  if [ -n "$FOUND" ]; then
    case $(real_path "$FOUND") in /nix/store/*) NIX=yes; return ;; esac
  fi
  if [ -n "$FOUND" ] && same_file "$FOUND" "$EVERYONE/upstreamer"; then FOUND=$EVERYONE/upstreamer; fi
  for share in "$SYSTEM_SHARE" "$USER_SHARE"; do
    if [ -z "$share" ] || [ ! -d "$share" ]; then continue; fi
    program=$(receipt "$share" program)
    if [ -n "$program" ] && [ -n "$FOUND" ] && same_file "$FOUND" "$program"; then FOUND=$program; fi
    if [ -z "$program" ]; then
      # a service for a program that somebody else put there
      if [ -n "$FOUND" ] && [ -n "$(receipt "$share" unit)" ]; then SHARE=$share RECEIPT=yes LEFTOVER=$FOUND; break; fi
      # what a run that was cut off began
      if [ -z "$FOUND" ]; then SHARE=$share LEFTOVER=$share; fi
      continue
    fi
    if [ "$program" = "$FOUND" ] || { [ -z "$FOUND" ] && [ -z "$TO" ]; }; then
      SHARE=$share RECEIPT=yes
      # what a receipt names and is not there was removed by hand, or never got there
      LEFTOVER=$program
      break
    fi
  done
  PENDING=$(receipt "$SHARE" old) PENDING_VERSION=$(receipt "$SHARE" old_version)
  if [ -n "$PENDING" ] && [ ! -e "$PENDING" ]; then PENDING=; fi
}

# SERVICE is none, stopped or running, of a unit called upstreamer; the rest is what it runs.
# FOLLOWS says whether systemd listens when the process names the one that takes over from it. If
# not, systemd takes the end of the old process for the end of the service.
find_service() {
  FOLLOWS=yes SERVICE=none SERVICE_PROGRAM='' SERVICE_UNIT='' CONFIG=''
  if on_systemd; then
    known=$(systemctl show -p LoadState -p ActiveState -p NotifyAccess -p FragmentPath -p ExecStart upstreamer 2>&1) || known="could not: $known"
    case $LF$known in
      *"$LF"LoadState=not-found*) return ;;
      *"$LF"LoadState=*) SERVICE=stopped ;;
      *) die "systemd did not say whether there is a service called upstreamer: ${known#could not: }" \
        "without knowing that, nothing was changed. see what \"systemctl status upstreamer\" says, then run this again." ;;
    esac
    case $LF$known in *"$LF"NotifyAccess=none*) FOLLOWS=no ;; esac
    SERVICE_UNIT=$(printf '%s\n' "$known" | sed -n 's/^FragmentPath=//p')
    case $LF$known in *"$LF"ActiveState=active* | *"$LF"ActiveState=reloading*) SERVICE=running ;; esac
    # shellcheck disable=SC2046 # no line of it is wanted whole
    set -- $(printf '%s\n' "$known" | sed -n 's/^ExecStart=//p')
    while [ $# -gt 0 ]; do
      case $1 in
        path=*) SERVICE_PROGRAM=${1#path=} ;;
        --config) if [ $# -gt 1 ]; then CONFIG=$2; fi ;;
        --config=*) CONFIG=${1#--config=} ;;
      esac
      shift
    done
  fi
}

# Does the service's process run this very file? 0 is yes, 1 no, and 2 that it can't be seen.
service_runs() {
  main=$(systemctl show -p MainPID upstreamer 2>/dev/null)
  look test -e "/proc/${main#MainPID=}/exe" || return 2
  look test "/proc/${main#MainPID=}/exe" -ef "$1"
}

serves_found() { [ "$SERVICE" != none ] && same_file "$SERVICE_PROGRAM" "$FOUND"; }

# May this run start the program? Only when nobody but root and the one who runs this can have
# changed it, and as root only what is root's.
trusted() {
  file=$(real_path "$1")
  for spot in "$file" "${file%/*}/."; do
    # shellcheck disable=SC2046 # the fields of a line
    set -- $(ls -ldn "$spot" 2>/dev/null)
    case ${1:-} in '' | l* | ?????w* | ????????w*) return 1 ;; esac
    if [ "$3" != 0 ] && [ "$3" != "$USER_ID" ]; then return 1; fi
  done
}

# FOUND_VERSION, or empty when it can't be known: from the receipt, from the program itself if it is
# safe to run, or from the checksums of the releases. IS_RELEASE is no for a build of somebody else.
find_version() {
  FOUND_SUM=$(sha256 "$FOUND") FOUND_VERSION='' IS_RELEASE=yes
  [ -n "$FOUND_SUM" ] || die "could not read $FOUND." "run this as somebody who may."
  for was in '' was_ old_; do
    if [ "$RECEIPT" = yes ] && [ "$(receipt "$SHARE" "${was}sum")" = "$FOUND_SUM" ]; then
      FOUND_VERSION=$(receipt "$SHARE" "${was}version")
      if [ -n "$FOUND_VERSION" ]; then return; fi
    fi
  done
  if trusted "$FOUND" && said=$("$FOUND" --version 2>/dev/null </dev/null); then
    for word in $said; do
      if is_version "${word#v}"; then
        FOUND_VERSION=${word#v}
        if ! pick "$FOUND_VERSION" || [ "$WANTED" != "$FOUND_SUM" ]; then IS_RELEASE=no; fi
        return
      fi
    done
  fi
  known=$(list_releases | cut -d ' ' -f 1)
  if [ -z "$known" ]; then find_newest; known=$NEWEST; fi
  for candidate in $known $SILENT; do
    if pick "$candidate" && [ "$WANTED" = "$FOUND_SUM" ]; then FOUND_VERSION=$candidate; return; fi
  done
  IS_RELEASE=no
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
  say "nothing was installed. every option is at $SITE/docs/nixos"
  gap
}

# --- installing ------------------------------------------------------------------------------

need_home() {
  die "an install for one user needs a home, and HOME names none." \
    "set HOME, or run this as root: that installs for everyone, in $EVERYONE."
}

# set_place <directory>: where the program goes, and with that whose install this is.
set_place() {
  PLACE=$1 PROGRAM=${1%/}/upstreamer had=$SHARE
  case $PLACE in *"$LF"*) die "a directory with a line break in its name is more than this script can handle." ;; esac
  if [ "$USER_ID" = 0 ] || [ "$SERVICE_WANTED" = yes ] || ! writable "$1"; then
    SCOPE=system SHARE=$SYSTEM_SHARE
  else
    SCOPE=user SHARE=$USER_SHARE
    if [ -z "$SHARE" ]; then need_home; fi
  fi
  if [ "$RECEIPT" = yes ] && [ "$had" != "$SHARE" ]; then
    die "the upstreamer in $(short "$PLACE") was installed for one user, not for the whole machine." \
      "to update it, run this as that user and without --service. to have it for everyone, remove it first."
  fi
  other=$(receipt "$SHARE" program)
  if [ -n "$other" ] && [ -e "$other" ] && ! same_file "$other" "$PROGRAM"; then
    die "this script already installed upstreamer at $(short "$other")." \
      "to have it in $(short "$PLACE") instead, remove that one first: $AGAIN uninstall"
  fi
  if [ -d "$PROGRAM" ]; then die "$PROGRAM is a directory, so the program can't go there."; fi
  if [ "$SERVICE_WANTED" = yes ]; then
    case $PROGRAM in
      /home/* | /root/*) die "a service can't run a program from a home directory." \
        "let it go to $EVERYONE: $AGAIN --service --to $EVERYONE" ;;
      *[!A-Za-z0-9_./+-]*) die "a service can't run a program from $PLACE: systemd reads some of those signs its own way." \
        "let it go to $EVERYONE: $AGAIN --service --to $EVERYONE" ;;
    esac
  fi
  if [ "$SCOPE" = system ] && [ "$DRY" != yes ]; then require_root "writing to $PLACE"; fi
}

# Has a run before this one left something undone?
unfinished() {
  for key in staged making old; do
    if [ -n "$(receipt "$SHARE" "$key")" ]; then return 0; fi
  done
  [ -e "$SHARE/lock" ]
}

# Puts VERSION at PROGRAM, unless it is there.
ensure_program() {
  KEEP=no
  if [ -n "$FOUND" ] && [ "$SERVICE" = running ] && serves_found; then KEEP=yes; fi
  if [ "$FOUND_SUM" = "$WANTED" ]; then
    if ! unfinished; then return; fi
    if [ "$KEEP" = yes ] && [ -n "$PENDING" ]; then need_restart; fi
    open_files
    if [ "$KEEP" = yes ] && [ -n "$(receipt "$SHARE" old)" ]; then switch_or_go_back; fi
    return
  fi
  if [ -L "$PROGRAM" ]; then
    to=$(real_path "$PROGRAM")
    set -- "to have a program of its own there, remove the link first: rm $(quoted "$PROGRAM")"
    case $to in */upstreamer) set -- "to update where it leads: $AGAIN update --to $(quoted "${to%/*}")" "$@" ;; esac
    die "$PROGRAM is a link to $to, and this script puts nothing over a link." "$@"
  fi
  if [ -n "$FOUND_VERSION" ] && older "$VERSION" "$FOUND_VERSION"; then
    say "this is a downgrade, from $FOUND_VERSION to $VERSION."
  fi
  if [ "$KEEP" = yes ]; then need_restart; fi

  if [ "$DRY" = yes ]; then
    gap
    say "would download $VERSION for $PLATFORM, check it against the release's SHA256SUMS, and run"
    say "files.sh, a part of this script, which puts it in place:"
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

  open_files
  # Into the program's own directory first: that is the file system the rename needs, and one that
  # runs programs, which /tmp may not.
  put stage "$PROGRAM"
  staged=${PLACE%/}/.upstreamer.$RUN
  if [ "$DRY" != yes ]; then
    # what somebody else could swap is not run as root
    if ! trusted "$staged"; then staged=$TMP/upstreamer; chmod 755 "$staged"; fi
    "$staged" example >/dev/null 2>"$TMP/said" </dev/null
    ended=$?
    if [ "$ended" = 126 ] && [ "$staged" = "$TMP/upstreamer" ]; then
      die "no program may run from ${TMP%/*}, and $VERSION is tried there before it is put in place." \
        "nothing was changed. name another directory: $FROM | TMPDIR=$(quoted "${HOME:-/root}") sh"
    fi
    [ "$ended" = 0 ] ||
      die "$VERSION does not run on this machine: $(tail -n 1 "$TMP/said")" "nothing was changed."
  fi
  if [ -n "$FOUND" ] && [ "$SCOPE" = system ] && { [ -n "$CONFIG" ] || [ -d "$ETC" ]; }; then
    if [ -z "$CONFIG" ]; then CONFIG=$ETC/config.toml; fi
    if [ "$(fact config)" = there ]; then
      check_config "$staged" || die "$VERSION does not accept the config in $CONFIG:" "" \
        "$(cat "$TMP/check")" "" "nothing was changed. fix the config, or pick another version."
    fi
  fi

  if [ -z "$FOUND" ]; then put add "$PROGRAM"; return; fi
  if [ "$KEEP" = yes ]; then LEAVE=cancel; fi
  rights=$(rights_of "$PROGRAM")
  put replace "$PROGRAM"
  if [ "$DRY" != yes ] && [ "$(rights_of "$PROGRAM")" != "$rights" ]; then
    say "the old program had rights that a new file does not get, like using ports below 1024. to give them back:"
    say "  ${AS_ROOT}setcap $(quoted "$rights") $(quoted "$PROGRAM")"
  fi
  if [ "$KEEP" = yes ]; then switch_or_go_back; fi
}

# The capabilities of a file, as setcap takes them.
rights_of() {
  has getcap || return 0
  got=$(getcap "$1" 2>/dev/null)
  got=${got#"$1"} got=${got# }
  printf '%s' "${got#= }"
}

# What files.sh saw: "config" is there or absent, "unit" is ours, taken or absent. In a dry run it
# is as far as this run can see.
fact() {
  if [ "$DRY" != yes ]; then sed -n "s/^$1=//p" "$TMP/facts" 2>/dev/null; return; fi
  spot=$UNIT
  if [ "$1" = config ]; then spot=${CONFIG:-$ETC/config.toml}; fi
  if ! look test -e "$spot" && ! look test -L "$spot" && [ ! -e "$spot" ]; then echo absent
  elif [ "$1" = config ]; then echo there
  elif [ "$(receipt "$SHARE" unit)" = "$UNIT" ] && [ "$(receipt "$SHARE" unit_sum)" = "$(sha256 "$UNIT")" ]; then echo ours
  else echo taken; fi
}

switch_or_go_back() {
  back=$(receipt "$SHARE" old_version) LEAVE=cancel
  if switch_service; then LEAVE=finish; return; fi
  put cancel
  LOCKED=no
  problem="the service did not switch to $VERSION: $REASON"
  if [ "$RESTART" = yes ] || ! systemctl is-active --quiet upstreamer; then
    # systemd refuses to start what failed a few times in a row, until it is told to forget that
    change systemctl reset-failed upstreamer 2>/dev/null
    if ! change systemctl restart upstreamer 2>"$TMP/error" || ! is_up; then
      die "$problem" "${back:-the version before it} is back in place, and the service did not start with it either." \
        "journalctl -u upstreamer says why. once that is fixed: ${AS_ROOT}systemctl start upstreamer"
    fi
    die "$problem" "${back:-the version before it} is back in place, and the service restarted with it."
  fi
  die "$problem" "${back:-the version before it} is back in place, and it never stopped serving." \
    "to switch with a restart, which closes open connections: $AGAIN --version $VERSION --restart"
}

# check_config <program>: what it says is in $TMP/check.
check_config() {
  if [ "$DRY" = yes ]; then dim "  $(command_line "$PROGRAM" check --config "$CONFIG")"; return 0; fi
  if needs_root && [ ! -r "$CONFIG" ]; then
    announce "$1" check --config "$CONFIG"
    $ROOT "$1" check --config "$CONFIG" >"$TMP/check" 2>&1 </dev/null
  else "$1" check --config "$CONFIG" >"$TMP/check" 2>&1 </dev/null; fi
}

# From here on a ctrl-c waits: systemd goes on with what it was told, whoever is still there to see.
switching() { trap '' HUP INT TERM; }

# Moves the running service to the program that is in place. REASON says why it did not.
switch_service() {
  REASON=
  if [ "$FOLLOWS" = yes ]; then
    switching
    if change systemctl reload upstreamer 2>"$TMP/error" && switched; then
      LEAVE=finish
      watch_signals
      if [ "$DRY" != yes ]; then
        say "the running service handed its sockets to $VERSION. no connection was refused."
      fi
      return 0
    fi
    watch_signals
    if [ -z "$REASON" ]; then
      REASON=$(systemctl show -p StatusText upstreamer 2>/dev/null)
      case $REASON in
        *failed*) REASON=${REASON#StatusText=} ;;
        *) REASON="the reload failed. journalctl -u upstreamer says why"
          if ! systemctl is-active --quiet upstreamer; then REASON="it ended after the reload"; fi ;;
      esac
    fi
    # one that ended is not asked about: it goes back to the version that ran
    if [ "$RESTART" != yes ] && [ "$ASKING" = yes ] && systemctl is-active --quiet upstreamer; then ask_restart; fi
  fi
  if [ "$RESTART" != yes ] && [ "$DRY" != yes ]; then return 1; fi
  switching
  if ! change systemctl restart upstreamer 2>"$TMP/error" || { [ "$DRY" != yes ] && ! is_up; }; then
    watch_signals
    REASON="it did not start. journalctl -u upstreamer says why"
    return 1
  fi
  LEAVE=finish
  watch_signals
  if [ "$DRY" != yes ]; then say "the service restarted with $VERSION."; fi
}

# Is the service up after the reload, with the new program?
switched() {
  if [ "$DRY" = yes ]; then return 0; fi
  # a reload that only sends a signal is over before the new program has taken over
  seen='' tries=0
  while [ "$tries" -lt 30 ]; do
    tries=$((tries + 1))
    if ! systemctl is-active --quiet upstreamer; then REASON="it ended after the reload"; return 1; fi
    # which program it runs can be hidden, and then being up for a while has to do
    service_runs "$PROGRAM"
    case $? in 0) return 0 ;; 2) if [ -n "$seen" ]; then return 0; fi; seen=once ;; esac
    sleep 1
  done
  REASON="it took the reload and still runs the program before"
  return 1
}

ask_restart() {
  gap
  say "the service can't switch to $VERSION by a reload: $REASON"
  menu "" "restart it|open connections close, new ones wait a moment" \
    "keep ${back:-the old version}|it is still serving"
  if [ "$CHOICE" = 1 ]; then RESTART=yes; fi
}

# Asks for a restart, or stops, before anything is changed when it is known that no reload will do.
need_restart() {
  if [ "$FOLLOWS" = yes ] || [ "$RESTART" = yes ]; then return; fi
  back=$FOUND_VERSION
  if [ -n "$PENDING" ]; then back=$PENDING_VERSION; fi
  REASON="its unit does not let it tell systemd which process takes over (NotifyAccess=none)"
  if [ "$DRY" = yes ]; then
    say "the service can't switch to $VERSION by a reload: $REASON. this needs --restart."
    return
  fi
  if [ "$ASKING" = yes ]; then
    ask_restart
    if [ "$RESTART" = yes ]; then gap; return; fi
    gap
    say "nothing was changed."
    gap
    exit 0
  fi
  die "the service can't switch to $VERSION by a reload: $REASON." \
    "nothing was changed. to switch with a restart, which closes open connections: $AGAIN update --version $VERSION --restart"
}

is_up() {
  # systemd before 253 does not know the unit's type, and does not wait for the program to be ready:
  # it is when it takes reloads
  case $(systemctl show -p Type upstreamer 2>/dev/null) in *=notify*) seconds=0 ;; *) seconds=10 ;; esac
  while [ "$seconds" -gt 0 ]; do
    sleep 1
    if ! systemctl is-active --quiet upstreamer; then return 1; fi
    if look test -S /run/upstreamer/reload; then return 0; fi
    seconds=$((seconds - 1))
  done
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
CacheDirectory=upstreamer
CacheDirectoryMode=0700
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
    die "there is a service called upstreamer already, and it runs ${SERVICE_PROGRAM:-nothing that systemd names}." \
      "this script did not make it, so it was left as it is."
  fi
  if [ "$SERVICE" != none ] && { [ "$SERVICE_UNIT" != "$UNIT" ] || [ "$(receipt "$SHARE" unit)" != "$UNIT" ]; }; then
    die "there is a service called upstreamer already, in $SERVICE_UNIT, and it is stopped." \
      "this script did not make it, so it was left as it is. to start it: ${AS_ROOT}systemctl enable --now upstreamer"
  fi

  open_files
  CONFIG=$ETC/config.toml
  if [ "$(fact unit)" = taken ]; then
    die "there is a file at $UNIT already, and this script did not make it or somebody changed it." \
      "it was left as it is. move it away and run this again."
  fi
  if [ "$(fact config)" != there ]; then
    for PORT in 80 8080 8081 8888 0; do
      if ! taken "$PORT"; then break; fi
      if [ "$PORT" = 80 ]; then say "port 80 is taken${TAKEN_BY:+ by $TAKEN_BY}."; fi
    done
    if [ "$PORT" != 80 ] && [ "$PORT" != 0 ]; then say "the starting config uses port $PORT instead."; fi
    [ "$PORT" != 0 ] || die "ports 80, 8080, 8081 and 8888 are all taken." \
      "write $ETC/config.toml with a free one and run this again. upstreamer example prints a config."
    too=
    if [ "$PORT" != 80 ]; then too=" too"; fi
    if taken 443; then
      say "port 443 is taken${TAKEN_BY:+ by $TAKEN_BY}$too. a site with tls will need it."
    fi
    if [ "$DRY" != yes ]; then
      write "$TMP/config.toml" "$(starting_config "$PORT")"
      "$PROGRAM" check --config "$TMP/config.toml" >"$TMP/check" 2>&1 </dev/null ||
        die "$VERSION does not accept the starting config:" "$(cat "$TMP/check")" \
          "that is a mistake in this script. please tell $REPO/issues"
    fi
    put add "$CONFIG"
  fi
  if [ -z "$PORT" ]; then
    say "keeping the config in $CONFIG."
    check_config "$PROGRAM" || die "$VERSION does not accept the config in $CONFIG:" "" \
      "$(cat "$TMP/check")" "" "the program is installed. fix the config and run this again."
  fi

  if [ "$SERVICE" = none ]; then
    if [ "$(fact unit)" != ours ]; then
      if [ "$DRY" != yes ]; then write "$TMP/upstreamer.service" "$(unit_file)"; fi
      put add "$UNIT"
    fi
    change systemctl daemon-reload || die "systemd did not take in the new unit." "run this again to finish."
  fi
  if ! change systemctl enable --now upstreamer 2>"$TMP/error" || { [ "$DRY" != yes ] && ! is_up; }; then
    die "the service did not start. its last words:" "" \
      "$(look journalctl -u upstreamer -n 8 --no-pager -o cat || cat "$TMP/error")" "" \
      "once that is fixed: ${AS_ROOT}systemctl start upstreamer"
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
  directory=$(printf '%s' "$PLACE" | sed 's/[\\"$`]/\\&/g')
  # shellcheck disable=SC2016 # for the shell that reads the file
  case $PLACE in "${HOME:-/ }"/*) directory='$HOME'$(printf '%s' "${PLACE#"$HOME"}" | sed 's/[\\"$`]/\\&/g') ;; esac
  line=$(quoted "export PATH=\"$directory:\$PATH\"")
  case ${SHELL:-sh} in
    */fish) fix="fish_add_path $(typed "$PLACE")" ;;
    */nu) fix="\"\\n\$env.PATH = (\$env.PATH | prepend ('$(short "$PLACE")' | path expand))\\n\" | save --append \$nu.config-path" ;;
    */zsh) fix="echo $line >> ~/.zshrc" ;;
    */bash)
      if [ "$(uname -s)" = Darwin ]; then fix="echo $line >> ~/.bash_profile"
      else fix="echo $line >> ~/.bashrc"; fi
      ;;
    *) fix="echo $line >> ~/.profile" ;;
  esac
  gap
  say "$(short "$PLACE") is not in your PATH. this adds it, for shells opened after it:"
  gap
  printf '    %s%s%s\n' "$BOLD" "$fix" "$OFF"
  # until then, the full path works
  CALL=$(typed "$PROGRAM")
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
    next "${root}vi $(quoted "$CONFIG")" "put your app behind it"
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
    dim "to remove it: sh $(typed "$SHARE/uninstall.sh")"
    dim "to update it: $FROM | sh"
    gap
  fi
}

# --- removing --------------------------------------------------------------------------------

remove_installed() {
  sudo=
  if [ "$USER_ID" != 0 ]; then sudo="${ROOT_NAME:-sudo} "; fi
  if [ -z "$FOUND$LEFTOVER" ] && [ "$RECEIPT" = no ]; then
    gap
    say "upstreamer is not installed here, so there is nothing to remove."
    if [ "$PURGE" = yes ] && [ -e "$ETC" ]; then
      say "there is $ETC, and nothing says that this script made it. to delete it: ${sudo}rm -r $ETC"
    fi
    gap
    return
  elif [ -n "$FOUND" ] && [ "$RECEIPT" = no ]; then
    remedy=
    if serves_found; then
      remedy="    ${sudo}systemctl disable --now upstreamer
    ${sudo}rm $(quoted "$SERVICE_UNIT")
"
    fi
    if writable "$FOUND"; then sudo=; fi
    die "this script did not install $FOUND, so it does not remove it." \
      "these commands do:" "" "$remedy    ${sudo}rm $(quoted "$FOUND")"
  fi
  SCOPE=system PLACE=$(dirname "${FOUND:-$LEFTOVER}")
  if [ "$SHARE" = "$USER_SHARE" ]; then SCOPE=user; fi
  if [ "$ASKING" = yes ] && [ "$PURGE" != yes ] && [ "$SCOPE" = system ] && [ -e "$ETC" ]; then
    menu "remove $(short "${FOUND:-$LEFTOVER}")?" \
      "remove it, keep the config|and the certificates" \
      "remove it and the config|and the certificates" \
      "leave it|"
    case $CHOICE in 1) ;; 2) PURGE=yes ;; *) return 1 ;; esac
  elif [ "$ASKING" = yes ]; then
    menu "remove $(short "${FOUND:-$LEFTOVER}")?" "remove it|" "leave it|"
    [ "$CHOICE" = 1 ] || return 1
  fi
  gap
  if [ "$DRY" != yes ] && [ "$SCOPE" = system ]; then require_root "removing it"; fi
  write_run
  set -- remove
  if [ "$PURGE" = yes ]; then set -- "$@" --purge; fi
  if [ "$DRY" = yes ]; then sh files.sh "$@" --dry-run 2>"$TMP/error" </dev/null || explain "$?" "$@"
  else put "$@"; fi
  if [ "$DRY" != yes ] && [ -n "$FOUND" ] && [ -e "$FOUND" ]; then
    if writable "$FOUND"; then sudo=; fi
    say "$FOUND stays, since this script did not install it. to delete it: ${sudo}rm $(quoted "$FOUND")"
    gap
  fi
}

# --- the two screens -------------------------------------------------------------------------

# Nothing is installed: where should it go?
setup() {
  for_all="for everyone, in $EVERYONE" for_me="only for you, in $(short "$HOME/.local/bin")"
  title="this installs upstreamer $VERSION."
  root_hint="needs $ROOT_NAME"
  if [ "$USER_ID" = 0 ]; then root_hint=; fi
  alone=no
  if [ "$USER_ID" = 0 ] || [ -z "$HOME" ]; then alone=yes; fi
  if on_systemd && can_be_root; then
    if [ "$alone" = yes ]; then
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
  elif [ "$alone" = yes ] || ! can_be_root; then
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
  printf '  %supstreamer %s%s\n' "$BOLD" "${FOUND_VERSION:-(version unknown)}" "$OFF"
  where=$(short "$FOUND")
  if serves_found; then where="$where, as a service that is $SERVICE"; fi
  say "$where"
  if [ -z "$NEWEST" ]; then say "could not ask github for the newest version: ${REASON:-no answer}"
  elif [ "$FOUND_VERSION" = "$NEWEST" ]; then say "it is the newest version"
  else say "the newest version is $NEWEST"; fi
}

# Says that an update did not finish. When the service has started since, or does not run, there is
# nothing left of it to do.
say_pending() {
  if [ -z "$PENDING" ]; then return; fi
  if [ "$SERVICE" != running ] || ! serves_found; then PENDING=; return; fi
  service_runs "$FOUND"
  case $? in
    0) PENDING= ;;
    1) say "the last update did not finish: the service still runs ${PENDING_VERSION:-the version before it}." ;;
    *) say "the last update did not finish: the service may still run ${PENDING_VERSION:-the version before it}." ;;
  esac
}

# It is installed. Returns with a VERSION to move to, or 1 when there is nothing left to do.
wizard() {
  while :; do
    set --
    if [ -n "$PENDING" ]; then set -- "finish the update${FOUND_VERSION:+ to $FOUND_VERSION}|"; fi
    if [ -n "$NEWEST" ] && [ "$FOUND_VERSION" != "$NEWEST" ]; then
      verb="update to"
      if [ -n "$FOUND_VERSION" ] && older "$NEWEST" "$FOUND_VERSION"; then verb="go back to"; fi
      hint=
      if [ "$SERVICE" = running ] && serves_found; then hint="the service goes on serving"; fi
      set -- "$@" "$verb $NEWEST|$hint"
    fi
    if on_systemd && ! writable_by_me "$FOUND" && [ "$SERVICE" = none ]; then
      set -- "$@" "run it as a service|starts with the machine"
    fi
    set -- "$@" "another version|" "uninstall|" "leave it as it is|"
    menu "" "$@"
    if [ "$CHOICE" = 0 ]; then return 1; fi
    shift $((CHOICE - 1))
    case $1 in
      finish*) VERSION=${FOUND_VERSION:-the new version} WANTED=$FOUND_SUM; return 0 ;;
      "update to"* | "go back to"*) if pick "$NEWEST"; then return 0; fi; gap; say "$PROBLEM" ;;
      "run it"*)
        if [ -z "$FOUND_VERSION" ]; then gap; say "pick a version first: the one here is unknown."; continue; fi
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
  # the same as options, for a line to run as root, which does not get the environment
  ARGUMENTS="${ASKED_VERSION:+ --version $(quoted "$ASKED_VERSION")}${TO:+ --to $(quoted "$TO")}"
  case $SERVICE_WANTED in yes | 1 | true) ARGUMENTS="$ARGUMENTS --service" ;; no | 0 | false) ARGUMENTS="$ARGUMENTS --no-service" ;; esac
  while [ $# -gt 0 ]; do
    ARGUMENTS="$ARGUMENTS $(quoted "$1")"
    case $1 in
      install | update | uninstall)
        if [ -n "$COMMAND" ]; then die "one command at a time: $COMMAND or $1."; fi
        COMMAND=$1
        ;;
      --version=* | --to=*)
        flag=${1%%=*} value=${1#*=}
        ARGUMENTS=${ARGUMENTS%" $(quoted "$1")"}
        shift
        set -- "$flag" "$value" "$@"
        continue
        ;;
      --version | --to)
        if [ -z "${2:-}" ]; then die "$1 needs a value." "for example: --version $OLDEST --to ~/.local/bin"; fi
        if [ "$1" = --to ]; then TO=$2; else ASKED_VERSION=$2; fi
        shift
        ARGUMENTS="$ARGUMENTS $(quoted "$1")"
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
    case $TO in "~/"*) if [ -z "$HOME" ]; then need_home; fi; TO=$HOME/${TO#"~/"} ;; /*) ;; *) TO=$(pwd)/$TO ;; esac
    case $TO in /) ;; */) TO=${TO%/} ;; esac
  fi
}

watch_signals() {
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
}

main() {
  if [ -n "${ZSH_VERSION:-}" ]; then emulate sh; fi
  # no word here is a pattern for names of files
  set -uf
  umask 022
  SITE=https://upstreamer.r3dlust.com
  # The tests put a stand-in for github here.
  REPO=${UPSTREAMER_TEST_RELEASES:-https://github.com/GustavoWidman/upstreamer}
  # The first release that carries programs.
  OLDEST=0.13.0
  # Those that can't be asked for their version. Every later one can, so this list is complete.
  SILENT="0.13.1 0.13.0"
  EVERYONE=/usr/local/bin ETC=/etc/upstreamer UNIT=/etc/systemd/system/upstreamer.service
  FROM="curl -fsSL $SITE"
  if ! has curl && has wget; then FROM="wget -qO- $SITE"; fi
  AGAIN="$FROM | sh -s --"
  TMP='' DOWNLOAD='' TERMINAL='' SCOPE=user ROOT_SAID=no USER_ID='' ROOT_QUIETLY=false
  NEWEST='' FOUND_SUM='' FOUND_VERSION='' LEFTOVER='' REASON='' PORT='' KEEP=no
  # Whether this run holds the lock, and how files.sh is to end it when the run ends early: close
  # leaves things as they are, cancel puts back the program the service runs, finish forgets it.
  LOCKED=no LEAVE=close
  CR=$(printf '\r') LF='
'
  USER_PATH=$PATH
  PATH=$PATH:/usr/sbin:/sbin
  # cron, containers and accounts of services may have no home, or name one that is not there
  HOME=${HOME:-}
  HOME=${HOME%/}
  case $HOME in /*) if [ ! -d "$HOME" ]; then HOME=; fi ;; *) HOME= ;; esac
  setup_screen
  parse "$@"
  SYSTEM_SHARE=/usr/local/share/upstreamer-installer
  USER_SHARE=
  case ${XDG_DATA_HOME:-} in
    /*) USER_SHARE=${XDG_DATA_HOME%/}/upstreamer-installer ;;
    *) if [ -n "$HOME" ]; then USER_SHARE=$HOME/.local/share/upstreamer-installer; fi ;;
  esac
  SHARE=$SYSTEM_SHARE

  ASKING=no
  if [ "$HAS_TTY" = yes ] && [ -t 1 ] && [ "$YES" = no ]; then ASKING=yes; fi
  trap leave EXIT
  watch_signals
  TMP=$(mktemp -d) || die "could not make a temporary directory." "is ${TMPDIR:-/tmp} full, or read only?"
  if [ "$(id -u)" = 0 ]; then
    # shellcheck disable=SC2046 # the fields of a line
    set -- $(ls -ldn "${TMP%/*}/.")
    case $1 in
      ????????w[!tT]*) die "everybody may move what is in ${TMP%/*}, so root should not work there." \
        "nothing was changed. make it like /tmp with chmod +t, or name another: $FROM | TMPDIR=$(quoted "${HOME:-/root}") sh" ;;
    esac
  fi
  # The files to install are named from here, which keeps the commands that are shown short.
  cd "$TMP" || exit 1
  RUN=${TMP##*/} RUN=${RUN#tmp.}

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
      if [ -n "$PENDING" ]; then gap; say_pending; fi
      show_installed
      wizard
      case $? in 1) gap; say "nothing was changed."; gap; exit 0 ;; 2) exit 0 ;; esac
      gap
    else
      pick_wanted
      gap
      if [ "$IS_RELEASE" = no ] && [ "$WANTED" != "$FOUND_SUM" ] && [ "$COMMAND" != update ]; then
        die "$FOUND is none of the releases, and this script did not put it there." \
          "nothing was changed. to replace it with $VERSION: $AGAIN update${ASKED_VERSION:+ --version $VERSION}"
      fi
      say_pending
      if [ "$WANTED" = "$FOUND_SUM" ]; then say "$(found_name) is already in $(short "$FOUND")."
      else say "$(found_name) is in $(short "$FOUND"). moving it to $VERSION."; fi
    fi
    set_place "$(dirname "$FOUND")"
  else
    pick_wanted
    # a mac belongs to one person, a server to nobody in particular
    if [ -n "$HOME" ] && [ "$USER_ID" != 0 ] && { [ "$PLATFORM" = aarch64-darwin ] || ! can_be_root; }; then
      TO_DEFAULT=$HOME/.local/bin
    else TO_DEFAULT=$EVERYONE; fi
    if [ "$SERVICE_WANTED" = yes ]; then TO_DEFAULT=$EVERYONE; fi
    if [ -z "$TO$HOME" ] && ! can_be_root; then need_home; fi
    if [ "$ASKING" = yes ] && [ -z "$TO$SERVICE_WANTED" ]; then
      setup || { gap; say "nothing was changed."; gap; exit 0; }
    else gap; fi
    set_place "${TO:-$TO_DEFAULT}"
  fi

  ensure_program
  if [ "$SERVICE_WANTED" = yes ]; then ensure_service; fi
  close_files
  farewell
  exit 0
}

# --- the files -------------------------------------------------------------------------------

files_script() {
  cat <<'FILES'
#!/bin/sh
# Removes what the installer of upstreamer put on this machine:
#
#   sh uninstall.sh [--purge] [--dry-run]
#
# --purge deletes the config that the installer wrote and the service's certificates too.
#
# The installer puts every file in place with this same script, so there is one rule and one place
# that keeps it: a file is replaced or removed only when the receipt beside this script names it and
# it still has the checksum written there. Everything else is somebody else's and stays. What is
# about to be made is written down first, so the run after one that was interrupted knows what to
# finish or to undo.

UNIT=/etc/systemd/system/upstreamer.service
ETC=/etc/upstreamer
STATE=/var/lib/upstreamer
CACHE=/var/cache/upstreamer
SYSTEM_SHARE=/usr/local/share/upstreamer-installer
LF='
'

# stop <what happened> [what to do next]...
stop() {
  tell "$@"
  if [ -n "$indent" ]; then printf '\n' >&2; exit 1; fi
  exit 3
}

# Lines for a person, who runs this alone, or for the installer, which shows them its own way.
tell() {
  for text in "$@"; do printf '%s\n' "${text:+$indent$text}"; done >&2
}

there() { [ -e "$1" ] || [ -L "$1" ]; }

sum_of() {
  if command -v sha256sum >/dev/null 2>&1; then got=$(sha256sum <"$1")
  elif command -v shasum >/dev/null 2>&1; then got=$(shasum -a 256 <"$1")
  else got=$(openssl dgst -sha256 -r <"$1"); fi
  printf '%s' "${got%% *}"
}

# ours <path> <checksum>: the test that every change and every removal goes through.
ours() { [ -n "$2" ] && [ -f "$1" ] && [ ! -L "$1" ] && [ "$(sum_of "$1")" = "$2" ]; }

# Removes a file that is ours.
drop() { ours "$1" "$2" || return 1; rm -f "$1"; }

physical() { (cd -P "$1/" 2>/dev/null && pwd -P); }

# write <file> <text>: whole, or it fails.
write() { printf '%s\n' "$2" >"$1" && [ "$(cat "$1")" = "$2" ]; }

# --- the receipt -----------------------------------------------------------------------------

value() { sed -n "s|^$2=||p" "$1" 2>/dev/null | head -n 1; }

load() {
  file=$share/receipt dirs=
  for key in $KEYS; do eval "$key="; done
  [ -e "$file" ] || return 0
  if [ "$scope" = system ]; then
    # shellcheck disable=SC2046 # the fields of a line
    set -- $(ls -ldn "$file")
    case $1:$3 in
      -????-??-*:0) ;;
      *) stop "$file can be changed by others than root, so what it says was not trusted." \
        "look at it, and remove what it names by hand." ;;
    esac
  fi
  case $(value "$file" scope) in
    "$scope") ;;
    # cut off, or empty: it names nothing
    '') return 0 ;;
    *) stop "$file is not the receipt of this place: it says scope=$(value "$file" scope)." \
      "nothing was changed." ;;
  esac
  for key in $KEYS; do eval "$key=\$(value \"\$file\" $key)"; done
  dirs=$(sed -n 's|^dir=||p' "$file")$LF
}

# Everything the receipt holds besides scope and the directories:
#   place                            the directory for the program
#   version, program, sum, real      the program, its checksum, and the directory it is really in
#   unit, unit_sum, config           the service's files
#   state, cache                     whether its directories of these names are of this install
#   self, was_self                   the checksum of uninstall.sh, and of the one being replaced
#   staged, making, was_*            what is going on right now
#   old, old_*                       the program that the service still runs, until it switched
KEYS="place version program sum real unit unit_sum config config_sum state cache self was_self
  staged making was_sum was_version old old_sum old_version old_foreign"

receipt_text() {
  printf '%s\n' "# written by the installer of upstreamer, https://upstreamer.r3dlust.com" \
    "# uninstall.sh beside it removes what is named here, as long as it has not changed" "scope=$scope"
  for key in $KEYS; do
    eval "text=\$$key"
    # shellcheck disable=SC2154 # the eval sets it
    if [ -n "$text" ]; then printf '%s=%s\n' "$key" "$text"; fi
  done
  each_dir printf 'dir=%s\n'
}

save() {
  if [ "$dry" = yes ]; then return; fi
  if ! write "$share/receipt.next" "$(receipt_text)" || ! mv -f "$share/receipt.next" "$share/receipt"; then
    rm -f "$share/receipt.next"
    stop "could not write $share/receipt. is the disk full?"
  fi
}

# --- directories -----------------------------------------------------------------------------

# each_dir <command>...: for every directory this install made, the deepest last.
each_dir() {
  before=$IFS IFS=$LF
  # shellcheck disable=SC2086 # one a line
  set -- "$#" "$@" $dirs
  IFS=$before
  words=$1
  shift
  # the command comes first, then the directories
  case $words in
    1) command=$1; shift; for directory in "$@"; do "$command" "$directory"; done ;;
    2) command=$1 first=$2; shift 2; for directory in "$@"; do "$command" "$first" "$directory"; done ;;
  esac
}

# guard <directory> <final>: a directory of the system that everybody may write to would let them
# swap what is put there. Writing by a group is left alone: debian gives /usr/local to one.
guard() {
  if [ "$scope" != system ]; then return; fi
  top=$(physical "$1") || stop "could not look into $1." "nothing was put there."
  last=$2
  for at in "$top" "$1"; do
    final=$last
    while :; do
      if [ -z "$at" ]; then at=/; fi
      # shellcheck disable=SC2046 # the fields of a line
      set -- $(ls -ldn "$at/.")
      case $final:$1 in
        # in a sticky one, like /tmp, nobody can move what others made
        no:????????w[tT]*) ;;
        *:????????w*)
          stop "everybody on this machine may write to $at, so what is put there can be swapped." \
            "nothing was put there. this changes that: ${sudo}chmod o-w $(quoted "$at")" ;;
      esac
      if [ "$strict" = yes ] && [ "$3" != 0 ]; then
        stop "$at does not belong to root, so a service must not run a program from there." \
          "let it go to /usr/local/bin."
      fi
      if [ "$at" = / ]; then break; fi
      at=${at%/*} final=no
    done
  done
}

# make_dirs <directory>: with the parents it lacks. MADE names those that this made.
make_dirs() {
  missing='' up=$1 MADE=''
  while ! there "$up"; do
    missing=$up$LF$missing up=${up%/*}
    if [ -z "$up" ]; then up=/; fi
  done
  if [ ! -d "$up" ]; then stop "$up is not a directory." "nothing was put there."; fi
  if [ "$up" = "$1" ]; then guard "$up" yes; else guard "$up" no; fi
  before=$IFS IFS=$LF
  for directory in $missing; do
    IFS=$before
    if mkdir "$directory" 2>/dev/null; then MADE=$MADE$directory$LF; continue; fi
    if [ -d "$directory" ]; then continue; fi
    dirs=$MADE
    empty_dirs
    stop "could not make the directory $directory." "is the file system full, or read only?"
  done
  IFS=$before
}

# Removes the directories this install made and nothing is in, the deepest first. One that is on the
# way to nothing the receipt names, as after the program moved, is left.
empty_dirs() {
  turned=
  each_dir turn
  before=$IFS IFS=$LF
  for directory in $turned; do
    IFS=$before
    case $LF$share/$LF${place%/}/$LF$ETC/ in *"$LF$directory/"*) ;; *) continue ;; esac
    if [ ! -L "$directory" ] && [ -d "$directory" ]; then rmdir "$directory" 2>/dev/null; fi
  done
  IFS=$before
}
# shellcheck disable=SC2329 # each_dir calls it
turn() { turned=$1$LF$turned; }

# --- one run at a time -----------------------------------------------------------------------

# When a process started, or nothing when there is none: a number alone may be another's by now.
born() {
  if [ -r "/proc/$1/stat" ]; then
    line=$(cat "/proc/$1/stat" 2>/dev/null)
    # shellcheck disable=SC2086 # its fields, from the third on: the state, and Z is a dead one
    set -- ${line##*) }
    if [ $# -lt 20 ] || [ "$1" = Z ]; then return 0; fi
    shift 19
    printf '%s-%s' "$1" "$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)"
  else
    case $(ps -o stat= -p "$1" 2>/dev/null) in '' | Z*) return 0 ;; esac
    LC_ALL=C TZ=UTC0 ps -o lstart= -p "$1" 2>/dev/null | tr -s ' ' -
  fi
}

lock() {
  mine="$run $pid $(born "$pid")" tries=0
  while :; do
    tries=$((tries + 1))
    if ! write "$share/.lock.upstreamer.$run" "$mine" 2>/dev/null; then
      rm -f "$share/.lock.upstreamer.$run"
      # the run before this one may have taken the directory with it
      if [ "$tries" -lt 5 ] && [ ! -d "$share" ] && mkdir -p "$share" 2>/dev/null; then continue; fi
      stop "could not write to $share." "is the file system full, or read only?"
    fi
    # A link is there with its text, or not at all. A file system without links gets a copy, which
    # with -C fails on a file that is there.
    if ln "$share/.lock.upstreamer.$run" "$share/lock" 2>/dev/null; then break; fi
    if [ "$tries" -gt 3 ] && (set -C; cat "$share/.lock.upstreamer.$run" >"$share/lock") 2>/dev/null; then break; fi
    if ! there "$share/lock"; then
      if [ "$tries" -lt 9 ]; then continue; fi
      rm -f "$share/.lock.upstreamer.$run"
      stop "could not make $share/lock." "is the file system full, or read only?"
    fi
    holder=$(cat "$share/lock" 2>/dev/null)
    # a copy that is just being written has no text yet
    if [ -z "$holder" ] && [ "$tries" -lt 3 ]; then sleep 1; continue; fi
    # shellcheck disable=SC2086 # its three words
    set -- $holder
    if [ "$tries" -gt 9 ] || { [ $# = 3 ] && [ "$(born "$2")" = "$3" ]; }; then
      rm -f "$share/.lock.upstreamer.$run"
      stop "the installer is already at work here, as process ${2:-unknown}." \
        "nothing was changed. run this again when that one is done."
    fi
    # Its run is gone. Whoever moves the file away has it, and gives back one that was not it.
    if mv "$share/lock" "$share/.lock.upstreamer.$run.gone" 2>/dev/null; then
      if [ "$(cat "$share/.lock.upstreamer.$run.gone")" != "$holder" ]; then
        ln "$share/.lock.upstreamer.$run.gone" "$share/lock" 2>/dev/null
      fi
      rm -f "$share/.lock.upstreamer.$run.gone"
    fi
  done
  # and with them what runs that were cut off here left. one that is alive writes its own again
  (set +f; rm -f "$share"/.lock.upstreamer.*)
}

locked() { [ "$(cat "$share/lock" 2>/dev/null | cut -d ' ' -f 1)" = "$run" ]; }

unlock() { if locked; then rm -f "$share/lock"; fi; }

# --- putting files in place ------------------------------------------------------------------

# service_on <file>: does the service's process run this very file?
service_on() {
  main=$(systemctl show -p MainPID upstreamer 2>/dev/null)
  main=/proc/${main#MainPID=}/exe
  [ -e "$main" ] && [ "$main" -ef "$1" ]
}

# May the service still run the program before this one? Not when it started since, or stands still.
needs_old() {
  main=$(systemctl show -p MainPID upstreamer 2>/dev/null) || return 0
  if [ "$main" = MainPID=0 ] || service_on "$program"; then return 1; fi
}

# Settles what an interrupted run was doing. What it was making is ours if it got there whole.
recover() {
  if [ -n "$staged" ]; then
    # its name was made up for that run, and was free
    case ${staged%/*}:${staged##*/} in
      "${place%/}":.upstreamer.* | "$ETC":.upstreamer.* | "${UNIT%/*}":.upstreamer.*)
        if [ -f "$staged" ] && [ ! -L "$staged" ] && [ "$dry" = no ]; then rm -f "$staged"; fi ;;
    esac
    staged=
  fi
  case $making in
    program)
      if ! ours "$program" "$sum"; then
        if ours "$program" "$was_sum"; then sum=$was_sum version=$was_version
        else program='' sum='' real='' version=''; fi
      fi ;;
    unit) if ! ours "$unit" "$unit_sum"; then unit='' unit_sum='' state='' cache=''; fi ;;
    config) if ! ours "$config" "$config_sum"; then config='' config_sum=''; fi ;;
  esac
  making='' was_sum='' was_version=''
  if [ -n "$old" ] && ! ours "$old" "$old_sum"; then
    # it was put back already
    if [ -n "$old_foreign" ] && ours "$program" "$old_sum"; then program='' sum='' real='' version=''; fi
    old='' old_sum='' old_version='' old_foreign=''
  fi
}

# Is the uninstaller in the receipt's directory the installer's?
own_self() {
  for known in "$self" "$was_self" "$(sum_of "$0")"; do
    if ours "$share/uninstall.sh" "$known"; then return 0; fi
  done
  return 1
}

put_self() {
  new=$(sum_of "$0")
  if [ "$self" = "$new" ] && ours "$share/uninstall.sh" "$new"; then return; fi
  if there "$share/uninstall.sh" && ! own_self; then
    stop "$share/uninstall.sh was changed, so it was left as it is." "move it away and run this again."
  fi
  if ! cat "$0" >"$share/uninstall.next" || ! ours "$share/uninstall.next" "$new" || ! chmod 755 "$share/uninstall.next"; then
    rm -f "$share/uninstall.next"
    stop "could not write $share/uninstall.sh. is the disk full?"
  fi
  was_self=$self self=$new
  save
  mv -f "$share/uninstall.next" "$share/uninstall.sh" || stop "could not write $share/uninstall.sh."
  was_self=
  save
}

begin() {
  make_dirs "$share"
  made=$MADE
  # a run that gets no further leaves no directory behind
  trap 'if ! there "$share/receipt"; then dirs=$made; unlock; empty_dirs; fi' EXIT
  lock
  load
  recover
  if [ -n "$old" ] && ! needs_old; then forget_old; fi
  dirs=$dirs$made
  save
  put_self
  # what only the one who writes can be sure to see
  config_is=absent unit_is=absent
  if there "$look_at"; then config_is=there; fi
  if there "$UNIT"; then
    unit_is=taken
    if [ "$unit" = "$UNIT" ] && ours "$UNIT" "$unit_sum"; then unit_is=ours; fi
  fi
  write "$here/facts" "config=$config_is${LF}unit=$unit_is" || stop "could not write to $here. is the disk full?"
}

# stage <target>: a copy of the file of that name, beside where it will go. The checksum is
# looked at again there, where nobody but the owner can change it any more.
stage() {
  into=${1%/*} source=$here/${1##*/} mode=644
  if [ -z "$into" ]; then into=/; fi
  expected=$(sum_of "$source")
  case $1 in */upstreamer) mode=755 expected=$wanted place=$into ;; esac
  make_dirs "$into"
  dirs=$dirs$MADE staged=${into%/}/.upstreamer.$run
  if there "$staged"; then stop "there is something called $staged already." "run this again."; fi
  save
  (set -C; cat "$source" >"$staged") 2>/dev/null
  if ! ours "$staged" "$expected" || ! chmod "$mode" "$staged"; then
    stop "the copy in $into did not get there whole. is the disk full?" "nothing was changed."
  fi
}

# A service runs its program as the machine does, so nobody but root may be able to swap it.
guard_program() {
  strict=yes
  guard "${1%/*}" yes
  # shellcheck disable=SC2046 # the fields of a line
  set -- "$1" $(ls -ldn "$1")
  case $2:$4 in
    -???????[!w]*:0) ;;
    *) stop "$1 belongs to somebody else than root, or everybody may write to it, so no service was made for it." \
      "remove it, and let the installer put one in /usr/local/bin." ;;
  esac
}

# private_of <directory>: where systemd really has a directory of a service with a user of its own.
private_of() { printf '%s' "${1%/*}/private/${1##*/}"; }

# add <target>: a new file. What is there already, even a link to nowhere, is never touched.
add() {
  if there "$1"; then
    stop "there is something at $1 already, and it was left as it is." \
      "this script puts nothing over what it did not make. move it away and run this again."
  fi
  if [ "$1" = "$UNIT" ]; then guard_program "$serves"; fi
  if [ -z "$staged" ]; then stage "$1"; fi
  new=$(sum_of "$staged") kind=program
  case $1 in
    "$UNIT") kind=unit unit=$1 unit_sum=$new
      if ! there "$STATE" && ! there "$(private_of "$STATE")"; then state=made; fi
      if ! there "$CACHE" && ! there "$(private_of "$CACHE")"; then cache=made; fi ;;
    "$ETC/config.toml") kind=config config=$1 config_sum=$new ;;
    *) program=$1 sum=$new real=$(physical "${1%/*}") version=$target_version ;;
  esac
  making=$kind
  save
  # A link fails on a name that is taken. mv -n is for file systems that have no links.
  if ln "$staged" "$1" 2>/dev/null || { ! there "$1" && mv -n "$staged" "$1" && [ ! -e "$staged" ]; }; then
    making=
  fi
  settled=$making
  recover
  save
  if [ -n "$settled" ]; then stop "could not make $1." "nothing that was there was changed."; fi
}

# replace <program>: by the staged one, if it is still the one the installer looked at.
replace() {
  if ! ours "$1" "$found_sum"; then
    stop "$1 changed while this ran, so it was left as it is." "run this again to look anew."
  fi
  foreign=yes was_sum='' was_version=''
  if [ "$program" = "$1" ] && [ "$sum" = "$found_sum" ]; then foreign='' was_sum=$sum was_version=$version; fi
  if [ "$keep" = yes ] && [ -z "$old" ]; then
    old=${1%/*}/.upstreamer.$run.old
    if there "$old"; then stop "there is something at $old already."; fi
    old_sum=$found_sum old_version=$found_version old_foreign=$foreign
    save
    # The same file under another name: putting it back undoes the change for the running process.
    ln "$1" "$old" 2>/dev/null || cp -p "$1" "$old"
    if ! ours "$old" "$old_sum"; then stop "could not keep a copy of $1. is the disk full?"; fi
  fi
  # what setcap gave the old file, like the right to use port 80
  rights=$(getcap "$1" 2>/dev/null)
  rights=${rights#"$1"} rights=${rights# }
  if [ -n "$rights" ]; then setcap "${rights#= }" "$staged" 2>/dev/null; fi
  program=$1 sum=$wanted real=$(physical "${1%/*}") version=$target_version making=program
  save
  mv -f "$staged" "$1" || stop "could not replace $1."
  recover
  save
}

# The service runs the new program, so the one before it can go.
forget_old() {
  if [ -n "$old" ]; then drop "$old" "$old_sum"; fi
  old='' old_sum='' old_version='' old_foreign=''
}

# Back to the program that the service still runs.
restore() {
  if [ -z "$old" ] || ! ours "$program" "$sum"; then return; fi
  was_sum=$sum was_version=$version sum=$old_sum version=$old_version making=program
  save
  mv -f "$old" "$program" || stop "could not put $old back at $program."
  recover
  save
}

# What nothing depends on any more goes, and so does this run's lock.
end() {
  if [ -z "$program$unit$config" ]; then
    empty_dirs
    if own_self; then rm -f "$share/uninstall.sh"; fi
    rm -f "$share/receipt" "$share/receipt.next" "$share/uninstall.next"
    unlock
    empty_dirs
    rmdir "$share" 2>/dev/null
  else
    save
    unlock
  fi
  return 0
}

# --- removing --------------------------------------------------------------------------------

say() { printf '  %s\n' "$*"; }

quoted() {
  case $1 in
    *[!A-Za-z0-9_./:=@%+,-]*) printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")" ;;
    *) printf '%s' "$1" ;;
  esac
}

object() { objections="$objections$1$LF"; }

# Everything is looked at before anything goes: the parts need each other.
check_all() {
  objections=
  if [ -n "$program" ] && there "$program"; then
    if [ "$program" != "${place%/}/upstreamer" ] || [ "${program#/}" = "$program" ]; then
      object "$program is no program that the installer makes"
    elif [ "$(physical "${program%/*}")" != "$real" ]; then
      object "${program%/*} led to $real when upstreamer was installed, and leads elsewhere"
    elif ! ours "$program" "$sum"; then object "$program was changed or replaced"; fi
  fi
  if [ -n "$old" ]; then
    case ${old##*/}:${old%/*} in
      .upstreamer.*.old:"${place%/}") ;;
      *) object "$old is no file that the installer makes" ;;
    esac
  fi
  if [ -n "$unit" ] && [ "$unit" != "$UNIT" ]; then object "$unit is no unit that the installer makes"
  elif [ -n "$unit" ] && there "$unit" && ! ours "$unit" "$unit_sum"; then object "$unit was changed or replaced"; fi
  if [ -n "$config" ] && [ "$config" != "$ETC/config.toml" ]; then object "$config is no config that the installer makes"; fi

  runs='' from=''
  if [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
    known=$(systemctl show -p ExecStart -p FragmentPath upstreamer 2>&1) ||
      stop "could not ask systemd about a service called upstreamer: $known" "nothing was removed."
    from=$(printf '%s\n' "$known" | sed -n 's/^FragmentPath=//p')
    case $known in *"path=$program "*) runs=yes ;; esac
  fi
  if [ -z "$objections" ] && [ -n "$program" ] && [ -n "$runs" ] && [ "$from" != "$unit" ]; then
    stop "a service that the installer did not make runs $program, so nothing was removed." \
      "remove the service first, then run this again:" "" \
      "  ${sudo}systemctl disable --now upstreamer" "  ${sudo}rm $(quoted "$from")"
  fi
  if [ -n "$objections" ]; then
    stop "nothing was removed, because not everything is as the installer left it:" "" \
      "$(printf '%s' "$objections" | sed "2,\$s/^/$indent/")" "" \
      "remove by hand what you don't need of that, then run this again for the rest."
  fi
}

# goes <path> <checksum>
goes() {
  if [ -z "$1" ] || ! there "$1"; then return; fi
  if [ "$dry" = yes ]; then say "would remove $1"
  else drop "$1" "$2" || stop "could not remove $1." "run this again to finish."; fi
}

# service_dir_goes <directory> <made, if it is of this install>: when all in it is the service's own.
service_dir_goes() {
  if [ "$2" != made ]; then return; fi
  link=$1
  directory=$(physical "$1")
  case $directory in "$1" | "$(private_of "$1")") ;; *) return ;; esac
  # shellcheck disable=SC2046 # the fields of a line
  set -- $(ls -ldn "$directory/.")
  if [ -n "$(find "$directory" ! -user "$3" 2>&1 | head -n 1)" ]; then return; fi
  if [ "$dry" = yes ]; then say "would remove $directory"; return; fi
  rm -rf "$directory"
  if [ -L "$link" ]; then rm -f "$link"; fi
}

# The config is meant to be edited, so its checksum says nothing. It goes when the installer wrote
# it and --purge asks for it.
purge_all() {
  if [ -n "$config" ] && there "$config"; then
    if [ "$dry" = yes ]; then say "would remove $config"; else rm -f "$config"; fi
  fi
  service_dir_goes "$STATE" "$state"
}

remove() {
  if [ "$dry" = no ]; then
    trap unlock EXIT
    trap 'exit 130' HUP INT TERM
    lock
  fi
  load
  recover
  check_all

  had=yes had_service=
  if [ -z "$program$unit$config" ]; then had=no; fi
  if [ -n "$unit" ]; then
    had_service=yes
    if [ "$dry" = no ] && there "$unit"; then
      systemctl --quiet disable --now upstreamer || stop "systemd did not stop the service." "run this again to finish."
    elif [ "$dry" = no ]; then
      # Somebody deleted the unit, and what it started may run still. It is stopped before systemd
      # reads its units again: version 255 can crash when one that runs is gone.
      had_service=
      case $from in '' | "$unit")
        if systemctl is-active --quiet upstreamer; then
          systemctl stop upstreamer || stop "systemd did not stop the service." "run this again to finish."
          had_service=yes
        fi ;;
      esac
      # systemctl disable knows nothing of a unit that is gone
      link=${UNIT%/*}/multi-user.target.wants/${UNIT##*/}
      case $(readlink "$link" 2>/dev/null) in
        "$UNIT" | "../${UNIT##*/}") if [ ! -e "$link" ]; then rm -f "$link"; fi ;;
      esac
    fi
    goes "$unit" "$unit_sum"
    if [ "$dry" = no ]; then
      systemctl daemon-reload
      if [ -n "$had_service" ]; then say "stopped and removed the service."; fi
      had_service=yes
    fi
  fi
  goes "$program" "$sum"
  goes "$old" "$old_sum"
  # it holds copies of what the origins have
  service_dir_goes "$CACHE" "$cache"
  if [ "$purge" = yes ]; then purge_all; fi

  left=
  if [ "$scope" = system ]; then
    program='' unit='' config=''
    if [ "$dry" = no ]; then empty_dirs; fi
    if [ -d "$ETC" ] && { [ "$purge" = no ] || [ "$dry" = no ]; }; then left=$ETC; fi
    if [ -n "$had_service" ] || [ "$purge" = yes ]; then
      if [ -L "$STATE" ]; then left="$left $STATE $(private_of "$STATE")"
      elif [ -d "$STATE" ]; then left="$left $STATE"; fi
    fi
    if [ "$dry" = yes ] && [ "$purge" = yes ]; then left=; fi
  fi
  if [ "$dry" = no ]; then program='' unit='' config=''; end; fi

  printf '\n'
  if [ "$dry" = yes ]; then say "that was a dry run: nothing was changed."
  elif [ "$had" = no ]; then say "what an earlier run left behind is removed."
  else say "upstreamer is removed."; fi
  if [ -n "$left" ]; then
    if [ "$purge" = yes ]; then say "there is more than the installer and its service made in there. to delete it too:"
    else say "your config and certificates were kept. to delete them too:"; fi
    printf '\n    %s\n' "${sudo}rm -r ${left# }"
  fi
  printf '\n'
}

# --- the start of it -------------------------------------------------------------------------

files() {
  # no word here is a pattern, and no file is for the eyes of others only
  set -uf
  umask 022
  here=$(cd "$(dirname "$0")" && pwd) dry=no purge=no sudo='' target='' indent=''
  strict='' keep='' serves='' look_at='' wanted='' found_sum='' found_version='' target_version=''
  verb=${1:-}
  case $verb in
    begin | stage | add | replace | close | cancel | finish | remove)
      # what the installer wants, beside this file
      shift
      for key in share run pid target_version wanted found_sum found_version keep strict serves look_at sudo; do
        eval "$key=\$(value \"\$here/run\" $key)"
      done
      if [ -z "$share" ] || [ -z "$run" ] || [ -z "$pid" ]; then stop "could not read $here/run. is the disk full?"; fi
      if [ -n "$sudo" ]; then sudo="$sudo "; fi
      ;;
    *) verb='' share=$here run=$$ pid=$$ indent='  ' ;;
  esac
  for word in "$@"; do
    case $word in
      --purge) purge=yes ;;
      --dry-run) dry=yes ;;
      /*) target=$word ;;
      *) printf '  usage: sh uninstall.sh [--purge] [--dry-run]\n' >&2; exit 2 ;;
    esac
  done
  scope=user
  if [ "$share" = "$SYSTEM_SHARE" ] || { [ -d "$share" ] && [ "$(physical "$share")" = "$(physical "$SYSTEM_SHARE")" ]; }; then
    scope=system
  fi
  me=$(id -u)
  if [ "$me" = 0 ] && [ -d "$share" ]; then
    # shellcheck disable=SC2046 # the fields of a line
    set -- $(ls -ldn "$share/.") "$@"
    if [ "$3" != 0 ] && [ "$scope" = user ]; then
      stop "the upstreamer that $share is about belongs to another user than root." "run this as that user, without sudo."
    elif [ "$3" != 0 ]; then
      stop "$share belongs to another user than root, who could swap what is in it." \
        "nothing was changed. look at what is in it, then give it to root: chown -R 0 $(quoted "$share")"
    fi
  fi

  if [ -z "$verb" ]; then
    # Run by a person, who sees what the installer would have shown.
    if [ "$me" != 0 ] && [ "$scope" = system ]; then
      for root in sudo doas ''; do if command -v "$root" >/dev/null 2>&1; then break; fi; done
      if [ -z "$root" ] && [ "$dry" = no ]; then
        stop "removing it needs root, and there is neither sudo nor doas here." "run this as root."
      fi
      sudo="${root:-sudo} "
      if [ "$dry" = no ]; then
        if ! { [ -t 1 ] && (: <>/dev/tty) 2>/dev/null; }; then root="$root -n"; fi
        set --
        if [ "$purge" = yes ]; then set -- --purge; fi
        say "$root sh $(quoted "$share/uninstall.sh")${1:+ $1}"
        exec $root sh "$share/uninstall.sh" "$@" </dev/null
      fi
    fi
    load
    if [ -z "$program$unit$config$staged$old$making${dirs%"$LF"}" ]; then
      stop "there is no receipt of the installer in $share, so nothing says what to remove." \
        "nothing was removed. the uninstaller only works from where the installer put it."
    fi
    printf '\n'
    remove
    exit 0
  fi

  case $verb in
    begin) begin; exit 0 ;;
    remove) remove; exit 0 ;;
  esac
  if ! locked; then stop "this run does not hold the lock of $share any more." "run it again."; fi
  load
  case $verb in
    stage) stage "$target" ;;
    add) add "$target" ;;
    replace) replace "$target" ;;
    cancel) trap unlock EXIT; recover; restore; end ;;
    close) trap unlock EXIT; recover; end ;;
    finish) trap unlock EXIT; recover; forget_old; end ;;
  esac
  exit 0
}

{ files "$@"; }
FILES
}

{ main "$@"; }
