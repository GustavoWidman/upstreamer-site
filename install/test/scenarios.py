"""The scenarios of install.sh, each in a box of its own and many at once.

    scenarios.py <directory of releases> <older> <newest> [--containers podman <tools>] [prefix of a name...]

Without --containers they run on this machine, each in a throwaway home, and only those that stay
inside one. With it they run in containers of the images in IMAGES; <tools> holds static programs
for the images that lack them.
"""

import hashlib
import os
import shutil
import signal
import sys
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import host as stand_in
from box import CTRL_C, DOWN, ENTER, ESC, PATIENCE, SCRIPT, UP, Container, Failed, Here

# The newest release and one before it, as the arguments say, and what the stand-in makes up.
OLD, NEW = sys.argv[2:4]
FUTURE, REJECTS, STAYS, BROKEN = stand_in.MADE_UP

HOME, MACHINE, SERVICE, SUDOER, DOER = [], [], [], [], []


def home(run):
    """Stays in a home: runs everywhere, as a user."""
    HOME.append(run)
    return run


def machine(run):
    """Writes to /usr/local, as root in a container without systemd."""
    MACHINE.append(run)
    return run


def service(run):
    """Needs a container that systemd runs."""
    SERVICE.append(run)
    return run


def sudoer(run):
    """Needs an image with sudo, and a user who may use it with the password "swim"."""
    SUDOER.append(run)
    return run


def doer(run):
    """A user who may use doas without a password, where systemd runs."""
    DOER.append(run)
    return run


# --- in a home -------------------------------------------------------------------------------


@home
def installs_updates_and_removes(box):
    program = f"{box.bin}/upstreamer"
    box.install(host="older").ok(f"upstreamer {OLD} is installed in ~/.local/bin", "not in your PATH")
    box.is_version(OLD, program)
    box.sh('"$1" example | grep -q version', program)
    box.install("--version", OLD).ok(f"{OLD} is already in").never("download")
    box.install().ok(f"moving it to {NEW}", "keeps its old version until it is restarted")
    box.is_version(NEW, program)
    box.install().ok(f"{NEW} is already in").never("download")
    box.install("update").ok("already in")
    box.install("--version", OLD).ok(f"this is a downgrade, from {NEW} to {OLD}")
    box.is_version(OLD, program)
    box.install("uninstall").ok("upstreamer is removed")
    box.lacks(box.bin, box.share)
    box.install("uninstall").ok("nothing to remove")


@home
def uninstalls_without_a_network(box):
    box.install().ok()
    other = f"{box.bin}/something-else"
    box.sh('echo hi >"$1"', other)
    box.sh('sh "$1" --dry-run', f"{box.share}/uninstall.sh")
    box.has(f"{box.bin}/upstreamer")
    if "upstreamer is removed" not in box.sh('sh "$1"', f"{box.share}/uninstall.sh"):
        raise Failed("the uninstaller did not say so")
    box.lacks(f"{box.bin}/upstreamer", box.share)
    box.has(other)


@home
def goes_where_it_is_told(box):
    place = f"{box.home}/some where/bin"
    box.install("--to", place).ok(f"upstreamer {NEW} is installed in ~/some where/bin")
    box.is_version(NEW, f"{place}/upstreamer")
    box.install("--to", f"{box.home}/b").fails("already installed upstreamer at ~/some where/bin")
    box.install("--to=~/some where/bin", f"--version=v{OLD}").ok("downgrade")
    # found by its receipt, since that place is not in PATH
    box.install("uninstall").ok("upstreamer is removed")
    box.lacks(place, box.share)
    box.install(env={"UPSTREAMER_INSTALL_DIR": f"{box.home}/c", "UPSTREAMER_VERSION": OLD}).ok()
    box.is_version(OLD, f"{box.home}/c/upstreamer")


@home
def refuses_versions_that_are_not(box):
    box.install("--version", "0.99.0").fails("there is no release 0.99.0", "/releases")
    box.install("--version", "0.12.0").fails("0.12.0 has no program", "since 0.13.0")
    box.install("--version", "new").fails('"new" is not a version')
    box.install("--version").fails("--version needs a value")
    box.install("--sideways").fails('there is no option "--sideways"')
    box.install("--help").ok("--dry-run")
    box.install("update").fails("not installed here")
    nothing_left(box)


@home
def changes_nothing_when_a_download_is_bad(box):
    said = {
        "corrupt": "the download is damaged",
        "cut": "the download did not finish",
        "broken": f"{BROKEN} does not run on this machine: Illegal instruction",
        "down": "could not ask github",
    }
    for host, text in said.items():
        box.install(host=host).fails(text)
        nothing_left(box)
    box.install("--version", OLD).ok()
    before = box.tree()
    for host, text in said.items():
        box.install(host=host).fails(text)
        box.is_version(OLD, f"{box.bin}/upstreamer")
        if box.tree() != before:
            raise Failed(f"{host} left something:\n{box.tree()}")


@home
def dry_run_changes_nothing(box):
    box.install("--dry-run").ok(f"would download {NEW}", "nothing was changed")
    nothing_left(box)
    box.install("--version", OLD).ok()
    before = box.tree()
    box.install("--dry-run").ok("sh files.sh replace")
    box.install("uninstall", "--dry-run").ok("would remove", "nothing was changed")
    if box.tree() != before:
        raise Failed("a dry run changed something")


@home
def knows_a_program_it_did_not_install(box):
    program = f"{box.bin}/upstreamer"
    box.install("--version", OLD).ok()
    box.sh('rm -r "$1"', box.share)
    # by its checksum, since that one has no --version
    box.install("uninstall").fails("did not install", f"rm {program}")
    box.has(program)
    box.install().ok(f"upstreamer {OLD} is in", f"moving it to {NEW}")
    box.sh('rm -r "$1"; printf "#!/bin/sh\\nexit 1\\n" >"$2"', box.share, program)
    box.install().fails("is none of the releases")
    box.install("update").ok()
    box.is_version(NEW, program)
    # by asking it
    box.install(host="future").ok()
    box.sh('rm -r "$1"', box.share)
    box.install(host="future").ok(f"upstreamer {FUTURE} is already in")
    # a build that calls itself a release is none, whatever it says
    for own in (f'echo "# mine" >>"$1"', """printf '#!/bin/sh\necho other 3.4.1\n' >"$1" """):
        box.sh(f'rm -rf "$2"; {own}', program, box.share)
        mine = box.sh('cat "$1"', program)
        for args in ([], ["--version", OLD], ["install"], ["--dry-run"]):
            box.install(*args).fails("is none of the releases", "nothing was changed", "sh -s -- update")
        if box.sh('cat "$1"', program) != mine:
            raise Failed("the build was replaced")
        box.install("update", host="future").ok(f"moving it to {FUTURE}")


@home
def other_machines_are_told(box):
    fakes = f"{box.home}/fakes"
    box.sh('mkdir "$1"; printf \'#!/bin/sh\\ncase $1 in -s) echo "$SYSTEM";; *) echo "$MACHINE";; esac\\n\' >"$1/uname"; '
           'printf "#!/bin/sh\\necho 0\\n" >"$1/sysctl"; chmod +x "$1"/*', fakes)  # fmt: skip
    for system, cpu, text in (
        ("MINGW64_NT", "x86_64", "it runs in wsl"),
        ("FreeBSD", "amd64", "no program for FreeBSD"),
        ("Linux", "armv7l", "no program for a armv7l processor"),
        ("Darwin", "x86_64", "intel processor"),
    ):
        env = {"SYSTEM": system, "MACHINE": cpu}
        box.install(env=env, path=f"{fakes}:{box.path}").fails(text)
    if not Path("/run/systemd/system").exists():
        box.install("--service").fails("a service needs systemd")


@home
def places_that_need_root(box):
    box.install("--to", "/usr/nowhere").fails("writing to /usr/nowhere needs root")
    box.install("--to", "/usr/nowhere", "--dry-run").ok("sh files.sh add /usr/nowhere/upstreamer")
    nothing_left(box)


@home
def the_line_for_each_shell(box):
    for shell, line in (
        ("/bin/bash", "echo 'export PATH=\"$HOME/.local/bin:$PATH\"' >> ~/.bash"),
        ("/usr/bin/zsh", ">> ~/.zshrc"),
        ("/usr/bin/fish", "fish_add_path ~/.local/bin"),
        ("/usr/bin/nu", "save --append $nu.config-path"),
        ("/bin/ash", ">> ~/.profile"),
    ):
        box.install("--version", NEW, env={"SHELL": shell}).ok("~/.local/bin is not in your PATH", line)
    box.install(path=f"{box.path}:{box.bin}").ok("upstreamer example").never("not in your PATH")


@home
def says_what_is_missing(box):
    tools = f"{box.home}/tools"
    box.sh('mkdir "$1"; for t in $2 sh cat id uname dirname mktemp rm sed stty readlink tail grep sysctl sw_vers sleep; do '
           'p=$(PATH=$PATH:/usr/sbin:/sbin command -v $t) && ln -s "$p" "$1/$t"; done; exit 0', tools, box.shell)  # fmt: skip
    # The installer adds /usr/sbin and /sbin, which hold curl where /sbin is a link to /usr/bin.
    if box.sh("[ /usr/sbin -ef /usr/bin ] && echo same", check=False):
        return
    box.install(path=tools).fails("needs curl or wget")


@home
def a_cut_off_script_does_nothing(box):
    size = SCRIPT.stat().st_size
    cuts = {*range(0, size, size // 40), *range(size - 24, size - 1)}
    script = """
      for cut in $CUTS; do
        head -c "$cut" "$INSTALLER" | $SHELL_UNDER_TEST >"$HOME/out" 2>/dev/null
        [ ! -s "$HOME/out" ] || { echo "cut at $cut it said:"; cat "$HOME/out"; exit 1; }
      done; rm "$HOME/out"
    """
    box.sh(f"{installer_of(box)} SHELL_UNDER_TEST='{box.shell}' CUTS='{' '.join(map(str, sorted(cuts)))}'; {script}")  # fmt: skip
    nothing_left(box)


@home
def nix_keeps_its_own(box):
    links = f"{box.home}/links"
    found = shutil.which("upstreamer") if isinstance(box, Here) else None
    if found and os.path.realpath(found).startswith("/nix/store/"):
        target = os.path.realpath(found)
    elif isinstance(box, Container):
        target = "/nix/store/00000000000000000000000000000000-upstreamer/bin/upstreamer"
        box.sh('mkdir -p "${1%/*}"; echo "#!/bin/sh" >"$1"; chmod +x "$1"', target, root=True)
    else:
        return
    box.sh('mkdir "$1"; ln -s "$2" "$1/upstreamer"', links, target)
    path = f"{links}:{box.path}"
    for args in ([], ["--dry-run"], ["install"]):
        box.install(*args, path=path).ok("nix manages the upstreamer", "nix flake update upstreamer")
    box.install("uninstall", path=path).fails("nix manages")
    box.install("--version", OLD, path=path).fails("nix manages")
    box.lacks(box.bin, box.share)


@home
def the_menu_installs(box):
    result = box.play((f"this installs upstreamer {NEW}", ENTER), save="install-menu")
    result.ok("~/.local/bin", f"upstreamer {NEW} is installed")
    box.is_version(NEW, f"{box.bin}/upstreamer")


@home
def the_menu_can_be_left(box):
    # the last item, from the first one upwards
    box.play(("this installs", [UP, ENTER])).ok("nothing was changed")
    box.play(("this installs", "q")).ok("nothing was changed")
    box.play(("this installs", ESC)).ok("nothing was changed")
    box.play(("this installs", CTRL_C)).ended(130)
    nothing_left(box)
    # the shell can miss a ctrl-c that ends the program it waits for
    box.sh('mkdir "$1" && printf "#!/bin/sh\\nkill -INT \\$\\$\\n" >"$1/dd" && chmod +x "$1/dd"', f"{box.home}/reads")
    box.play(path=f"{box.home}/reads:{box.path}").ended(130)


@home
def the_wizard_updates(box):
    box.install("--version", OLD).ok()
    result = box.play((f"the newest version is {NEW}", ENTER), save="wizard-update", host="slow")
    result.ok(f"update to {NEW}", " MB", f"upstreamer {NEW} is installed")
    box.is_version(NEW, f"{box.bin}/upstreamer")
    result = box.play(("it is the newest version", [DOWN, DOWN, ENTER]), save="wizard-newest")
    result.ok("nothing was changed").never("update to")


@home
def the_wizard_moves_to_a_version(box):
    box.install().ok()
    # another version, then the second in the list
    result = box.play(
        ("it is the newest version", ENTER), ("which version?", ["j", ENTER]), save="wizard-versions"
    )
    result.ok("the newest, installed", "a downgrade", "this is a downgrade").never("0.12.0")
    box.is_version(OLD, f"{box.bin}/upstreamer")
    result = box.play(
        (f"the newest version is {NEW}", ["2", ENTER]),
        ("which version?", ["3", ENTER]),
        ("version, or enter", "0.99.0\r"),
        ("there is no release 0.99.0", "0.12.0\r"),
        ("has no program", f"v{NEW}\r"),
        save="wizard-typed",
    )
    result.ok(f"upstreamer {NEW} is installed")
    result = box.play(
        ("it is the newest version", ENTER),
        ("did not give the list", ""),
        ("version, or enter", f"{NEW}\r"),
        ("is the one you have", ""),
        ("version, or enter", "\r"),
        ("leave it as it is", "q"),
        host="nolist",
        save="wizard-no-list",
    )
    result.ok("nothing was changed")


@home
def the_wizard_removes(box):
    box.install().ok()
    result = box.play(("it is the newest version", ["j", ENTER]), ("?", [DOWN, ENTER]),
                      ("another version", "q"))  # fmt: skip
    result.ok("nothing was changed")
    box.has(f"{box.bin}/upstreamer")
    result = box.play(("it is the newest version", ["j", ENTER]), ("?", ENTER), save="uninstall")
    result.ok("upstreamer is removed")
    nothing_left(box)


@home
def plain_terminals_get_numbers(box):
    env = {"TERM": "dumb"}
    result = box.play(("a number, or enter for 1", "9\r"), ("a number from 1 to", "\r"), env=env, save="numbers")
    result.ok(f"upstreamer {NEW} is installed")
    if "\x1b" in result.raw:
        raise Failed("a dumb terminal got escapes")
    result = box.play(("leave it as it is", "q"), env={"NO_COLOR": "1"}, save="no-color")
    if "[38;" in result.raw or "[1m" in result.raw:
        raise Failed("NO_COLOR got colours")
    box.play(("leave it as it is", "q"), size=(20, 40), save="narrow").never("~~~~")


@home
def an_interrupt_leaves_nothing(box):
    with stand_in.held("ok") as download:
        box.play((" of ", CTRL_C), args=["--yes", "--to", box.bin], host=download.name).ended(130)
    nothing_left(box)


def in_parts(register, parts, *args):
    """Being killed before or after any step, with the steps shared out over a few scenarios."""
    for when in ("before", "after"):
        for part in range(1, parts + 1):

            def run(box, when=when, part=part):
                killed_anywhere(box, f"KILL_{when.upper()}", *args, first=part, every=parts)

            run.__name__ = f"survives_being_killed_{when}_any_step_{part}_of_{parts}"
            register(run)


in_parts(home, 3)


@home
def says_why_a_release_cannot_be_had(box):
    for host, text in {
        "portal": "a web page came back instead. a network that wants you to sign in",
        "portal-for-files": f"a web page came back instead of the checksums of {NEW}",
        "unreadable": f"the list of checksums of {NEW} can't be read",
        "unlisted": f"release {NEW} has no list of checksums",
        "elsewhere": f"release {NEW} has no program for",
    }.items():
        box.install(host=host).fails(text)
    box.install("--version", OLD, host="portal").fails(f"instead of the checksums of {OLD}")
    nothing_left(box)


# --- what is not its own ---------------------------------------------------------------------


@home
def removes_only_what_it_made(box):
    program, uninstaller = f"{box.bin}/upstreamer", f"{box.share}/uninstall.sh"
    edits = {
        # the receipt was edited to name a directory of the user, or a file
        "is no program that the installer makes": ('sed -i.b "s|^program=.*|program=$HOME/mine|" "$2/receipt"', "mine"),
        "is no program": ('sed -i.b "s|^program=.*|program=$HOME/mine/letter|" "$2/receipt"', "mine/letter"),
        "is not the receipt of this place": ('sed -i.b "s|^scope=.*|scope=system|" "$2/receipt"', "mine/letter"),
        # the program is another one now, or its directory leads elsewhere
        "was changed or replaced": ('echo "my own build" >"$1"', ".local/bin/upstreamer"),
        "leads elsewhere": (
            'mkdir "$HOME/other"; cp "$1" "$HOME/other"; mv "${1%/*}" "$HOME/moved"; ln -s "$HOME/other" "${1%/*}"',
            "other/upstreamer",
        ),
    }
    for text, (edit, kept) in edits.items():
        box.install().ok()
        box.sh('mkdir -p "$HOME/mine"; echo hi >"$HOME/mine/letter"')
        box.sh(edit, program, box.share)
        before = box.tree()
        # it takes the program it finds itself for one that is not its own when the receipt names another
        said = box.install("uninstall").fails().output
        if text not in said and "did not install" not in said:
            raise Failed(f"it did not say {text!r}:\n{said}")
        said = box.sh('sh "$1"; echo "ended with $?"', uninstaller)
        if text not in said or "ended with 1" not in said:
            raise Failed(f"the uninstaller did not say {text!r}:\n{said}")
        box.has(f"{box.home}/{kept}", f"{box.home}/mine/letter")
        if box.tree() != before:
            raise Failed(f"{text}: something was changed:\n{box.tree()}")
        box.sh('rm -r "$HOME/.local" "$HOME/mine"; for d in other moved; do rm -rf "$HOME/$d"; done')


@home
def a_directory_that_is_gone_stops_nothing(box):
    box.install("--to", f"{box.home}/up/bin").ok()
    box.sh('rm -r "$HOME/up"')
    box.install("--to", box.bin).ok("installed in ~/.local/bin")
    # and one that the receipt has no business with stays, even when it is empty
    box.sh('mkdir "$HOME/empty"; echo "dir=$HOME/empty" >>"$1/receipt"', box.share)
    box.install("uninstall").ok("upstreamer is removed")
    nothing_left(box)
    box.has(f"{box.home}/empty")


@home
def the_uninstaller_needs_its_receipt(box):
    box.install().ok()
    box.sh("""mkdir "$HOME/mine"; cp "$1/uninstall.sh" "$HOME/mine"
for f in lock.json lock.mdb letter; do echo hi >"$HOME/mine/$f"; done""", box.share)
    before = box.tree()
    for run in ("sh uninstall.sh", "sh uninstall.sh --purge", "sh <uninstall.sh", ": >receipt; sh uninstall.sh; s=$?; rm receipt; (exit $s)"):
        said = box.sh(f'cd "$HOME/mine"; {run}; echo "ended with $?"')
        if "nothing was removed" not in said or "ended with 1" not in said or "is removed" in said:
            raise Failed(f"{run}:\n{said}")
        if box.tree() != before:
            raise Failed(f"{run}: something was changed:\n{box.tree()}")


@home
def a_receipt_that_names_nothing(box):
    program = f"{box.bin}/upstreamer"
    box.install().ok()
    box.sh(': >"$1/receipt"; echo hi >"$1/lock.json"', box.share)
    box.install("--version", OLD).ok("downgrade")
    box.is_version(OLD, program)
    box.install("uninstall").ok("upstreamer is removed")
    box.lacks(program)
    if box.sh('ls -A "$1"', box.share) != "lock.json":
        raise Failed("a file that is not the installer's is gone, or one of its own stayed")


@home
def a_program_that_is_a_link(box):
    program = f"{box.bin}/upstreamer"
    box.install("--version", OLD).ok()
    box.sh('rm -r "$2"; mkdir "$HOME/real"; mv "$1" "$HOME/real"; ln -s "$HOME/real/upstreamer" "$1"', program, box.share)
    box.install().fails(f"{program} is a link to", "/real/upstreamer", "update --to", f"rm {program}")
    box.is_version(OLD, program)
    box.lacks(box.share)
    box.install("update", "--to", f"{box.home}/real").ok(f"moving it to {NEW}")
    box.is_version(NEW, program)


@home
def keeps_files_with_names_like_its_own(box):
    box.sh('mkdir -p "$1"; for n in new old; do echo "$n" >"$1/.upstreamer.$n"; done', box.bin)
    box.install("--version", OLD).ok()
    box.install().ok("moving it to")
    box.install("uninstall").ok("upstreamer is removed")
    if box.sh('cat "$1/.upstreamer.new" "$1/.upstreamer.old"; ls -A "$1" | wc -l', box.bin).split() != ["new", "old", "2"]:
        raise Failed("the user's files were changed")


@home
def one_that_fails_leaves_the_other_alone(box):
    """Two begin on an empty machine. One is done while the other downloads what will not run."""
    with stand_in.held("broken") as download, Meanwhile(box.install, host=download.name) as loser:
        download.wait()
        box.install().ok(f"{NEW} is installed")
        download.go()
    loser.said.fails("does not run on this machine")
    box.is_version(NEW, f"{box.bin}/upstreamer")
    box.has(f"{box.share}/receipt", f"{box.share}/uninstall.sh")
    no_staging(box, box.home)


@home
def only_one_changes_things_at_a_time(box):
    # the first stops when it puts the program in place, for as long as the file "wait" is there
    waits = f"{box.home}/waits"
    box.sh("""mkdir "$1"; touch "$HOME/wait"
printf '#!/bin/sh\ncase $2 in */upstreamer) touch "$HOME/there"; while [ -e "$HOME/wait" ]; do sleep 0.1; done ;; esac
PATH=%s exec ln "$@"\n' "$PATH" >"$1/ln"
chmod +x "$1/ln" """, waits)  # fmt: skip
    with Meanwhile(box.install, path=f"{waits}:{box.path}") as first:
        try:
            until(box, '[ -e "$HOME/there" ]')
            for args in ([], ["--version", OLD], ["uninstall"]):
                box.install(*args).fails("the installer is already at work here, as process")
        finally:
            box.sh('rm "$HOME/wait"')
    first.said.ok(f"{NEW} is installed")
    box.is_version(NEW, f"{box.bin}/upstreamer")
    # one that is gone, or whose number another process has by now, holds nothing up
    for holder in ("gone 999999 then", "gone 1 then", ""):
        box.sh(f'echo "{holder}" >"$1/lock"', box.share)
        box.install("--version", OLD).ok(f"{OLD} is")
    box.install("uninstall").ok("upstreamer is removed")
    nothing_left(box)


@home
def a_loose_umask_opens_nothing(box):
    box.install(before="umask 000; ").ok()
    if loose := box.sh('find "$HOME/.local" -perm -002 ! -type l'):
        raise Failed(f"everybody may write to {loose}")


@home
def does_not_run_what_others_can_change(box):
    program = f"{box.bin}/upstreamer"
    box.sh("""mkdir -p "$1"; printf '#!/bin/sh\ntouch "%s/ran"; echo upstreamer 0.13.9\n' "$HOME" >"$1/upstreamer"
chmod 755 "$1/upstreamer"; chmod 777 "$1" """, box.bin)  # fmt: skip
    ran = f"{box.home}/ran"
    box.install("--dry-run").fails("is none of the releases")
    box.install("update", "--dry-run").ok(f"moving it to {NEW}")
    box.play(("version unknown", ""), (f"update to {NEW}", "q")).ok("nothing was changed")
    box.lacks(ran)
    box.sh('chmod 755 "$1"; chmod 777 "$1/upstreamer"', box.bin)
    box.play(("version unknown", ""), ("leave it", "q")).ok("nothing was changed")
    box.lacks(ran)
    # nobody else can change it: then it is asked
    box.sh('chmod 755 "$1"', program)
    box.play(("upstreamer 0.13.9", ""), ("leave it", "q")).ok("nothing was changed")
    box.has(ran)


@home
def without_a_home(box):
    # podman would fill in one that is empty
    box.install(before="unset HOME; ").fails("an install for one user needs a home", "/usr/local/bin").never("//.local")
    box.install(before="HOME=/no/such/place; ").fails("an install for one user needs a home")
    nothing_left(box)


@home
def paths_it_prints_can_be_typed(box):
    place = f"{box.home}/it's $HERE/bin"
    said = box.install("--to", place, env={"SHELL": "/bin/ash"}).ok("is not in your PATH")
    lines = [line.strip() for line in said.output.splitlines()]
    [remove] = [line.removeprefix("to remove it: ") for line in lines if line.startswith("to remove it: ")]
    [fix] = [line for line in lines if line.endswith(">> ~/.profile")]
    [example] = [line.split(" > ")[0] for line in lines if " example > " in line]
    box.sh(example)
    if box.sh(f'{fix}; . ~/.profile; command -v upstreamer') != f"{place}/upstreamer":
        raise Failed(f"this did not add it to PATH: {fix}")
    box.sh(remove)
    box.lacks(place, box.share)


def the_real_releases(box):
    """From github itself: the redirect to the newest, its checksums, its programs and its feed."""
    program = f"{box.bin}/upstreamer"
    box.install("--version", OLD, host=None).ok(f"{OLD} is installed").never("not from github")
    box.is_version(OLD, program)
    box.play(("another version", ["2", ENTER]), ("which version?", "q"), ("another version", "q"), host=None).ok(
        ", the newest"
    )
    said = box.install(host=None).ok("moving it to")
    # the newest there may be newer than the one this repository follows
    newest = box.sh('"$1" --version', program).split()[-1]
    said.ok(f"moving it to {newest}", f"upstreamer {newest} is installed")
    box.install("--version", OLD, host=None).ok(f"this is a downgrade, from {newest} to {OLD}")
    box.is_version(OLD, program)
    box.install("update", host=None).ok(f"upstreamer {newest} is installed")
    box.install("--version", "0.12.1", host=None).fails("has no program")
    box.install("--version", "0.13.999", host=None).fails("there is no release 0.13.999")
    box.install("uninstall", host=None).ok("upstreamer is removed")
    nothing_left(box)


# --- as root, or with it ---------------------------------------------------------------------


@machine
def root_installs_for_everyone(box):
    box.install(host="older").ok(f"upstreamer {OLD} is installed in /usr/local/bin").never("sudo", "PATH")
    box.sh("upstreamer example | grep -q version")
    box.install().ok(f"moving it to {NEW}")
    box.is_version(NEW, "/usr/local/bin/upstreamer")
    box.install(host="rejects").ok(f"{REJECTS} is installed")
    box.sh("mkdir -p /etc/upstreamer; echo mine >/etc/upstreamer/config.toml")
    box.install("--version", NEW).fails(f"{NEW} does not accept the config", "nothing was changed")
    box.is_version(REJECTS, "/usr/local/bin/upstreamer")
    box.install("uninstall").ok("your config and certificates were kept", "rm -r /etc/upstreamer")
    box.has("/etc/upstreamer/config.toml", "/usr/local/bin")
    box.lacks("/usr/local/bin/upstreamer", box.share)
    # nothing is left that says whose the config is
    box.install("uninstall", "--purge").ok("nothing to remove", "rm -r /etc/upstreamer")
    box.has("/etc/upstreamer/config.toml")


@machine
def root_leaves_no_door_open(box):
    box.install(before="umask 000; ").ok()
    loose = "find /usr/local /etc -perm -002 ! -type l ! -perm -1000"
    if found := box.sh(loose):
        raise Failed(f"everybody may write to {found}")
    box.install("uninstall").ok()
    for place in ("/usr/local/bin", "/usr/local/share", "/usr/local"):
        box.sh('chmod o+w "$1"', place)
        box.install().fails("everybody on this machine may write to", "chmod o-w")
        box.lacks("/usr/local/bin/upstreamer", box.share)
        box.sh('chmod o-w "$1"', place)


@machine
def root_does_not_run_a_program_of_someone_else(box):
    box.sh("""printf '#!/bin/sh\ntouch /tmp/ran; echo upstreamer 0.13.9\n' >/usr/local/bin/upstreamer
chmod 755 /usr/local/bin/upstreamer; chown 1234 /usr/local/bin/upstreamer""")
    box.install("--dry-run").fails("is none of the releases")
    box.play(("version unknown", ""), ("leave it", "q")).ok("nothing was changed")
    box.lacks("/tmp/ran")
    # nor takes its word from a receipt that somebody else wrote
    box.sh("rm /usr/local/bin/upstreamer")
    box.install().ok()
    box.sh('chown 1234 "$1/receipt"', box.share)
    box.install("uninstall").fails("can be changed by others than root")
    box.has("/usr/local/bin/upstreamer")


@machine
def root_on_a_mac(box):
    """Only named one: it goes as far as saying where the program would go."""
    box.sh("""mkdir /tmp/mac; cd /tmp/mac
printf '#!/bin/sh\ncase $1 in -m) echo arm64 ;; *) echo Darwin ;; esac\n' >uname
printf '#!/bin/sh\necho 15.1\n' >sw_vers
chmod 755 uname sw_vers""")
    said = box.install("--dry-run", host="future", path=f"/tmp/mac:{box.path}")
    said.ok("aarch64-darwin", "/usr/local/bin/upstreamer").never(".local")


@machine
def root_works_where_nobody_else_can(box):
    box.sh("mkdir -m 777 /open; mkdir -m 1777 /sticky; mkdir /srv/etc; echo mine >/srv/etc/victim")
    box.install(before="export TMPDIR=/open; ").fails("everybody may move what is in /open", "nothing was changed", "TMPDIR=")
    box.lacks("/usr/local/bin/upstreamer", box.share)
    box.install(before="export TMPDIR=/sticky; ", host="older").ok()
    # the receipt's directory of somebody else, who put a link where root would write
    box.sh('chown 1234 "$1"; ln -s /srv/etc/victim "$1/receipt.next"', box.share)
    box.install().fails(f"{box.share} belongs to another user than root", "nothing was changed", "chown -R 0")
    box.install("uninstall").fails("belongs to another user than root")
    box.is_version(OLD, "/usr/local/bin/upstreamer")
    if box.sh("cat /srv/etc/victim") != "mine":
        raise Failed("root wrote through the link")


@machine
def an_update_keeps_capabilities(box):
    if not box.sh("command -v setcap || true"):
        return
    box.install(host="older").ok()
    box.sh("setcap cap_net_bind_service=+ep /usr/local/bin/upstreamer")
    box.install().ok(f"moving it to {NEW}").never("setcap")
    if "cap_net_bind_service" not in box.sh("getcap /usr/local/bin/upstreamer"):
        raise Failed("the capability is gone")


@machine
def root_without_a_home(box):
    box.install(before="unset HOME; ").ok("installed in /usr/local/bin").never("//.local")
    box.install("uninstall", before="unset HOME; ").ok("upstreamer is removed")


@sudoer
def sudo_is_asked_for_when_it_is_needed(box):
    box.install("--to", "/usr/local/bin").fails("wants a password that nobody is here to type", "| sudo sh")
    box.lacks("/usr/local/bin/upstreamer", box.share)
    result = box.play(
        ("for everyone, in /usr/local/bin", ["2", ENTER]), ("password", "swim\r"), host="older", save="install-sudo"
    )
    result.ok("/usr/local/bin belongs to root", "sudo sh files.sh add /usr/local/bin/upstreamer", f"upstreamer {OLD} is installed in /usr/local/bin")
    if box.sh("stat -c %U /usr/local/bin/upstreamer") != "root":
        raise Failed("the program does not belong to root")
    # the wrong password three times
    result = box.play(
        (f"update to {NEW}", ENTER), *[("password", "sink\r")] * 3, save="sudo-refused"
    )
    result.fails("this did not work: sudo sh files.sh begin")
    box.is_version(OLD, "/usr/local/bin/upstreamer")
    box.play(("another version", ["3", ENTER]), ("?", ENTER), ("password", "swim\r")).ok("upstreamer is removed")
    box.lacks("/usr/local/bin/upstreamer", "/usr/local/share/upstreamer-installer")
    # and without a password there is nothing to ask
    box.sh("echo 'visitor ALL=(ALL) NOPASSWD: ALL' >/etc/sudoers.d/visitor", root=True)
    box.install().ok("sudo sh files.sh add", "installed in /usr/local/bin")
    box.sh("sh /usr/local/share/upstreamer-installer/uninstall.sh")
    box.lacks("/usr/local/bin/upstreamer", "/usr/local/share/upstreamer-installer")


@sudoer
def a_user_is_told_how_to_give_capabilities_back(box):
    box.install("--to", box.bin, host="older").ok()
    program = f"{box.bin}/upstreamer"
    box.sh('setcap cap_net_bind_service=+ep "$1"', program, root=True)
    said = box.install("--to", box.bin).ok(f"moving it to {NEW}", "sudo setcap ").output
    [line] = [line for line in said.splitlines() if "sudo setcap " in line]
    box.sh(line.replace("sudo ", ""), root=True)
    if "cap_net_bind_service" not in box.sh('getcap "$1"', program, root=True):
        raise Failed(f"this gave nothing back: {line}")


@doer
def a_user_with_doas_is_told_of_doas(box):
    box.sh("echo 'permit visitor' | tee /etc/doas.conf >/etc/doasrc", root=True)
    box.install("--service", env={"UPSTREAMER_VERSION": OLD}).fails(
        "doas wants a password", f"| doas sh -s -- --version {OLD} --service"
    ).never("sudo")


@doer
def a_user_sets_up_a_service(box):
    result = box.play(("as a service", ENTER), host="older", save="install-service")
    result.ok("doas systemctl enable --now upstreamer", "answers on port 80", "doas vi /etc/upstreamer/config.toml")
    box.play((f"update to {NEW}", ENTER), save="wizard-service-user").ok(f"handed its sockets to {NEW}")
    box.install("uninstall").ok("stopped and removed the service")
    box.lacks(UNIT, "/usr/local/bin/upstreamer")


# --- a service -------------------------------------------------------------------------------

UNIT = "/etc/systemd/system/upstreamer.service"
CONFIG = "/etc/upstreamer/config.toml"
CACHE = "/var/cache/upstreamer"


@service
def runs_as_a_service(box):
    box.install("--service", host="older").ok("answers on port 80", "curl http://localhost")
    box.sh(f"systemctl is-active upstreamer && systemctl is-enabled upstreamer && upstreamer check {CONFIG}")
    first = main_pid(box)
    box.install("--service", host="older").ok("already running")
    with Visitors(box):
        box.install().ok(f"handed its sockets to {NEW}. no connection was refused")
    second = main_pid(box)
    if first == second or running(box) != NEW:
        raise Failed("the service still runs the old program")
    with Visitors(box):
        box.install("--version", OLD).ok("downgrade", "handed its sockets")
    if running(box) != OLD:
        raise Failed("the service did not go back")
    no_staging(box, "/usr/local/bin")
    box.install("uninstall").ok("stopped and removed the service", "were kept")
    box.has(CONFIG)
    box.lacks(UNIT, "/usr/local/bin/upstreamer", box.share)
    box.install("uninstall").ok("nothing to remove")
    # and again over the config that was kept
    box.sh(f"echo '# mine' >>{CONFIG}")
    box.install("--service").ok("keeping the config", "the service runs")
    box.sh(f"grep -q '# mine' {CONFIG}")
    # that config is not of this install, so it is only told how to delete it
    box.install("uninstall", "--purge").ok("rm -r /etc/upstreamer")
    box.sh(f"grep -q '# mine' {CONFIG}; rm -r /etc/upstreamer; rm -rf /var/lib/upstreamer /var/lib/private/upstreamer")
    box.install("--service").ok("answers on port 80")
    box.sh(f"echo '# mine' >>{CONFIG}")
    box.install("uninstall", "--purge").ok().never("rm -r")
    box.lacks("/etc/upstreamer", "/var/lib/upstreamer", "/var/lib/private/upstreamer", UNIT)


@service
def keeps_a_cache_on_disk(box):
    box.install("--service").ok()
    box.sh(f"""cat >/tmp/origin.toml <<'C'
version = 1
listen.http = ["127.0.0.1:8081"]
[[sites]]
name = "origin"
hosts = ["*"]
routes = [{{ respond.body = "stored" }}]
C
systemd-run --unit=origin /usr/local/bin/upstreamer run --config /tmp/origin.toml
cat >{CONFIG} <<'C'
version = 1
cache.path = "{CACHE}"
[[sites]]
name = "app"
hosts = ["*"]
routes = [{{ proxy = {{ to = "http://127.0.0.1:8081", cache.ttl = "1h" }} }}]
C
systemctl reload upstreamer""")
    stored = "curl -sS http://127.0.0.1/ | grep -qx stored"
    until(box, stored)
    # with its origin gone, the page can only come from the disk
    box.sh("systemctl stop origin; systemctl restart upstreamer")
    until(box, stored)
    # as the docs say to empty it
    box.sh("systemctl stop upstreamer; systemctl clean --what=cache upstreamer; systemctl start upstreamer")
    until(box, ANSWERS)
    if box.sh(f"{stored} && echo yes", check=False):
        raise Failed("the page is still in the cache")
    box.install("uninstall").ok("upstreamer is removed").never(CACHE)
    box.lacks(CACHE, "/var/cache/private/upstreamer")
    box.has(CONFIG)
    # one that was there before is somebody else's
    box.sh(f"rm {CONFIG}; mkdir {CACHE}; touch {CACHE}/mine")
    box.install("--service").ok()
    box.install("uninstall").ok("upstreamer is removed")
    box.has(f"{CACHE}/mine")


@service
def a_version_the_service_cannot_take(box):
    box.install("--service").ok()
    with Visitors(box):
        said = box.install(host="rejects").fails(f"{REJECTS} does not accept the config", "unknown step", "nothing was changed")
        said.never(f"{REJECTS} is installed")
        box.is_version(NEW, "/usr/local/bin/upstreamer")
        box.install(host="stays").fails(f"did not switch to {STAYS}", "cannot hand over", f"{NEW} is back in place", "--restart")
        box.is_version(NEW, "/usr/local/bin/upstreamer")
        # the way back leaves a service that reloads
        box.sh("systemctl reload upstreamer")
        box.install().ok("already in")
    box.install("--restart", host="stays").fails(f"{NEW} is back in place, and the service restarted")
    until(box, ANSWERS)
    if running(box) != NEW:
        raise Failed("the service was not brought back")


@service
def ports_that_are_taken(box):
    box.install("--no-service").ok()
    box.sh("""cp /usr/local/bin/upstreamer /usr/bin/nginx; cat >/tmp/taken.toml <<'C'
version = 1
listen.http = ["0.0.0.0:80", "0.0.0.0:443"]
[[sites]]
name = "other"
hosts = ["*"]
routes = [{ respond.body = "other" }]
C
systemd-run --unit=other nginx run --config /tmp/taken.toml""")
    until(box, ANSWERS)
    said = box.install("--service").ok("port 80 is taken", "port 8080 instead", "port 443 is taken", "answers on port 8080")
    if box.sh("command -v ss || true"):
        said.ok("port 80 is taken by nginx")
    said.ok("curl http://localhost:8080")


@service
def only_port_443_is_taken(box):
    box.install("--no-service").ok()
    box.sh("""cp /usr/local/bin/upstreamer /usr/bin/nginx; cat >/tmp/taken.toml <<'C'
version = 1
listen.http = ["0.0.0.0:443"]
[[sites]]
name = "other"
hosts = ["*"]
routes = [{ respond.body = "other" }]
C
systemd-run --unit=other nginx run --config /tmp/taken.toml""")
    until(box, "curl -sS -o /dev/null http://127.0.0.1:443/")
    box.install("--service").ok("port 443 is taken", "answers on port 80").never(" too.")


def by_hand(box, *lines):
    """The program in the installer's place, and a service of somebody for it, with these lines."""
    box.install("--no-service", host="older").ok()
    unit = "\n".join(lines)
    box.sh(f"""mkdir -p /etc/upstreamer; upstreamer example >/dev/null
printf 'version = 1\n[[sites]]\nname = "app"\nhosts = ["*"]\nroutes = [{{ respond.body = "mine" }}]\n' >{CONFIG}
cat >{UNIT} <<'C'
[Service]
ExecStart=/usr/local/bin/upstreamer run --config {CONFIG} --reload-socket %t/upstreamer/reload
RuntimeDirectory=upstreamer
{unit}
C
systemctl daemon-reload; systemctl restart upstreamer""")
    until(box, ANSWERS)


RELOADS = "ExecReload=/usr/local/bin/upstreamer reload --reload-socket %t/upstreamer/reload"


@service
def a_service_that_systemd_would_lose(box):
    """Its unit has no type, so systemd does not listen when the process names its successor."""
    by_hand(box, RELOADS, "Restart=on-failure")
    first = main_pid(box)
    with Visitors(box):
        box.install().fails("can't switch", "NotifyAccess=none", "nothing was changed", "--restart")
        box.install("--dry-run").ok("this needs --restart", "nothing was changed")
        box.play((f"update to {NEW}", ENTER), ("can't switch", ""), (f"keep {OLD}", [DOWN, ENTER])).ok("nothing was changed")
    box.is_version(OLD, "/usr/local/bin/upstreamer")
    if main_pid(box) != first:
        raise Failed("the service was restarted")
    said = box.play((f"update to {NEW}", ENTER), ("can't switch", ENTER), save="wizard-restart")
    said.ok(f"the service restarted with {NEW}").never("no connection was refused")
    until(box, ANSWERS)
    if running(box) != NEW:
        raise Failed("the service does not run the new program")
    box.install("--version", OLD, "--restart").ok(f"the service restarted with {OLD}")
    until(box, ANSWERS)
    if running(box) != OLD:
        raise Failed("the service does not run the older program")


@service
def a_reload_that_does_not_do_it(box):
    # one that ends the service, and one that does nothing: systemd calls both a success
    by_hand(box, "NotifyAccess=main", "ExecReload=/bin/kill $MAINPID")
    said = box.install().fails("ended after the reload", f"{OLD} is back in place, and the service restarted with it")
    said.never("no connection was refused")
    until(box, ANSWERS)
    if running(box) != OLD:
        raise Failed("the service was not brought back")
    box.sh(f"sed -i 's|^ExecReload=.*|ExecReload=/bin/true|' {UNIT}; systemctl daemon-reload")
    with Visitors(box):
        said = box.install().fails("still runs the program before", f"{OLD} is back in place, and it never stopped")
    said.never("no connection was refused")
    box.is_version(OLD, "/usr/local/bin/upstreamer")
    no_staging(box, "/usr/local")


@service
def a_unit_deleted_by_hand(box):
    before, skipped = ["true", "systemctl daemon-reload"], None
    if box.sh("systemctl --version").startswith("systemd 255 "):
        # Its process 1 now and then crashes in this very reload, before the uninstaller has a part in it.
        before.remove("systemctl daemon-reload")
        skipped = "a daemon-reload while the service runs without its unit, which can crash systemd 255"
    for reload in before:
        box.install("--service").ok()
        box.sh(f"rm {UNIT}; {reload}; systemctl is-active upstreamer")
        box.install("uninstall").ok("stopped and removed the service")
        if box.sh("systemctl is-active upstreamer || true") == "active":
            raise Failed("the service still runs")
        box.lacks("/usr/local/bin/upstreamer", "/etc/systemd/system/multi-user.target.wants/upstreamer.service")
    box.install("--service").ok()
    box.sh(f"systemctl stop upstreamer; rm {UNIT}")
    box.install("uninstall").ok("upstreamer is removed").never("stopped")
    return skipped


@service
def a_dry_run_sees_the_config(box):
    box.install("--service", "--dry-run").ok(f"files.sh add {CONFIG}")
    box.sh(f"mkdir /etc/upstreamer; printf 'version = 1\n' >{CONFIG}")
    box.install("--service", "--dry-run").ok(f"keeping the config in {CONFIG}").never(f"add {CONFIG}", "port 80")
    box.lacks(UNIT, "/usr/local/bin/upstreamer")


@service
def a_temporary_directory_that_runs_nothing(box):
    # the program is tried there when others can write to the place it goes to
    box.sh("mkdir /still; mount -t tmpfs -o noexec,mode=1777 tmpfs /still; chmod g+w /usr/local/bin")
    box.install(before="export TMPDIR=/still; ").fails("no program may run from /still", "nothing was changed", "TMPDIR=")
    box.lacks("/usr/local/bin/upstreamer", box.share)
    box.install(before="export TMPDIR=/root; ").ok()


@service
def takes_over_what_the_readme_installed(box):
    # its steps by hand: the program, a config and a unit
    box.sh(f"""cd /tmp; curl -fsSo upstreamer {box.host}/ok/releases/download/v{OLD}/upstreamer-x86_64-linux
install -m 755 upstreamer /usr/local/bin/upstreamer; mkdir /etc/upstreamer
cat >{CONFIG} <<'C'
version = 1
[[sites]]
name = "app"
hosts = ["*"]
routes = [{{ respond.body = "mine" }}]
C
cat >{UNIT} <<'C'
[Service]
Type=notify-reload
ExecStart=/usr/local/bin/upstreamer run --config {CONFIG} --reload-socket %t/upstreamer/reload
ExecReload=/usr/local/bin/upstreamer reload --reload-socket %t/upstreamer/reload
RuntimeDirectory=upstreamer
C
systemctl daemon-reload; systemctl start upstreamer""")
    until(box, ANSWERS)
    box.install("uninstall").fails("this script did not install /usr/local/bin/upstreamer", f"rm {UNIT}")
    with Visitors(box):
        box.install().ok(f"upstreamer {OLD} is in", f"handed its sockets to {NEW}")
    if running(box) != NEW:
        raise Failed("the service still runs the old program")
    box.install("uninstall").fails("a service that the installer did not make", f"rm {UNIT}")
    box.has("/usr/local/bin/upstreamer", box.share, UNIT)
    box.sh(f"systemctl disable --now upstreamer; rm {UNIT}; systemctl daemon-reload")
    box.install("uninstall").ok("upstreamer is removed")
    box.has(CONFIG)
    box.lacks("/usr/local/bin/upstreamer", box.share)


@service
def leaves_a_service_of_someone_else(box):
    box.install("--no-service").ok()
    box.sh(f"""cat >{UNIT} <<'C'
[Service]
ExecStart=/usr/bin/sleep 1000
C
systemctl daemon-reload; systemctl start upstreamer""")
    box.install("--service").fails("a service called upstreamer already", "/usr/bin/sleep")
    box.install("uninstall").ok()
    box.has(UNIT)
    box.sh("systemctl is-active upstreamer")


in_parts(service, 3, "--service")


FOREIGN = f"""cat >{UNIT} <<'C'
[Service]
ExecStart=/usr/bin/sleep 1000
C
systemctl daemon-reload; systemctl start upstreamer"""


@service
def a_failed_lookup_claims_no_service(box):
    box.sh(FOREIGN)
    box.sh("""mkdir /tmp/fails; cat >/tmp/fails/systemctl <<'C'
#!/bin/sh
[ "$1" != show ] || { echo "Failed to connect to bus" >&2; exit 1; }
PATH=/usr/bin:/bin exec systemctl "$@"
C
chmod +x /tmp/fails/systemctl""")
    path = f"/tmp/fails:{box.path}"
    box.install("--service", path=path).fails("systemd did not say", "Failed to connect to bus")
    box.install(path=path).fails("nothing was changed")
    box.lacks("/usr/local/bin/upstreamer", box.share)
    box.install("--no-service").ok()
    box.install("uninstall", path=path).fails("systemd did not say")
    box.has("/usr/local/bin/upstreamer", UNIT)
    box.sh("systemctl is-active upstreamer && grep -q sleep " + UNIT)


@service
def a_unit_that_is_there_is_kept(box):
    # a link to nowhere, which systemd does not find
    box.sh(f"ln -s /srv/not-mounted-yet {UNIT}")
    box.install("--service").fails()
    if box.sh(f"readlink {UNIT}") != "/srv/not-mounted-yet":
        raise Failed("the link was replaced")
    box.install("uninstall").ok()
    box.has(UNIT)
    box.sh(f"rm {UNIT}")
    # one of the installer, with a change
    box.install("--service").ok()
    box.sh(f"echo '# mine' >>{UNIT}")
    box.install("uninstall").fails(f"{UNIT} was changed or replaced")
    box.sh(f"grep -q '# mine' {UNIT}; systemctl daemon-reload; systemctl is-active upstreamer")
    box.has("/usr/local/bin/upstreamer")


@service
def a_config_that_is_there_is_kept(box):
    box.sh(f"mkdir /etc/upstreamer; ln -s /srv/not-mounted-yet {CONFIG}")
    box.install("--service").fails("does not accept the config")
    if box.sh(f"readlink {CONFIG}; ls -A /etc/upstreamer").split() != ["/srv/not-mounted-yet", "config.toml"]:
        raise Failed("the link was replaced")
    box.lacks(UNIT, "/srv/not-mounted-yet")


@doer
def a_config_only_root_can_see_is_kept(box):
    mine = "version = 1\n[[sites]]\nname = 'mine'\nhosts = ['*']\nroutes = [{ respond.body = 'mine' }]"
    box.sh(f'mkdir -m 700 /etc/upstreamer; echo "$1" >{CONFIG}', mine, root=True)
    # whether the service may read it is up to whoever wrote it
    said = box.install("--service").output
    if "keeping the config" not in said or box.sh(f"cat {CONFIG}", root=True) != mine:
        raise Failed(f"the config was not kept:\n{said}")


@service
def purge_leaves_what_it_did_not_make(box):
    box.install("--service").ok()
    box.sh("echo secret >/etc/upstreamer/key.pem")
    box.install("uninstall", "--purge").ok("rm -r /etc/upstreamer")
    box.has("/etc/upstreamer/key.pem")
    box.lacks(CONFIG, UNIT, "/usr/local/bin/upstreamer")
    # the program was here before the service, and stays
    box.sh(f"curl -fsSo /usr/local/bin/upstreamer {box.host}/ok/releases/download/v{NEW}/upstreamer-x86_64-linux; chmod 755 /usr/local/bin/upstreamer")
    box.install("--service").ok("already in", "the service runs")
    box.install("uninstall").ok("stopped and removed the service", "/usr/local/bin/upstreamer stays")
    box.has("/usr/local/bin/upstreamer")
    box.lacks(UNIT, box.share)


@service
def a_full_disk_leaves_all_or_nothing(box):
    """With every size of what holds the temporary files, and then of what holds the receipt."""
    said = box.sh("""mkdir /small
bad() { echo "$where of $size KB: $1"; cat /tmp/said; exit 1; }
installer() { cat /install.sh | TMPDIR=$tmp UPSTREAMER_TEST_RELEASES=$1 sh -s -- $2 >/tmp/said 2>&1; }
done=0 failed=0
for size in $(seq 292 4 392); do
  where=/small tmp=/small
  mount -t tmpfs -o size=${size}k tmpfs /small
  if installer "$1/future" --no-service; then
    done=$((done + 1))
    case $(tail -n 1 /usr/local/share/upstreamer-installer/uninstall.sh) in "{ "*"; }") ;; *) bad "the uninstaller is cut" ;; esac
    grep -q '^program=' /usr/local/share/upstreamer-installer/receipt || bad "the receipt is cut"
    umount /small
    sh /usr/local/share/upstreamer-installer/uninstall.sh >/tmp/said || bad "could not remove it"
  else
    failed=$((failed + 1))
    umount /small
  fi
  [ ! -e /usr/local/share/upstreamer-installer ] && [ ! -e /usr/local/bin/upstreamer ] || bad "something was left"
done
[ $done -gt 0 ] && [ $failed -gt 0 ] || bad "$done went well and $failed did not"
done=0 failed=0 tmp=/tmp
for size in $(seq 4 4 60); do
  where=/usr/local/share
  mount -t tmpfs -o size=${size}k,mode=755 tmpfs /usr/local/share
  if installer "$1/future" --no-service; then
    done=$((done + 1)); sh /usr/local/share/upstreamer-installer/uninstall.sh >/tmp/said || bad "could not remove it"
  else failed=$((failed + 1)); fi
  [ -z "$(ls -A /usr/local/share)" ] && [ ! -e /usr/local/bin/upstreamer ] || bad "something was left: $(find /usr/local)"
  umount /usr/local/share
done
[ $done -gt 0 ] && [ $failed -gt 0 ] || bad "$done went well and $failed did not"
echo fine""", box.host, patience=1800)
    if not said.endswith("fine"):
        raise Failed(said)


@service
def leaving_at_the_restart_question_goes_back(box):
    box.install("--service").ok()
    with Visitors(box):
        result = box.play((f"the newest version is {STAYS}", ENTER), ("can't switch", CTRL_C), host="stays", save="wizard-ctrl-c")
    result.ended(130)
    box.is_version(NEW, "/usr/local/bin/upstreamer")
    no_staging(box, "/usr/local")
    result.ended(130, f"{NEW} is back in place, and it never stopped serving")
    box.sh("systemctl reload upstreamer")


@service
def an_unfinished_update_is_said_first(box):
    box.install("--service", host="older").ok()
    # the machine goes down before the service was told
    box.sh("""mkdir /tmp/dies; cat >/tmp/dies/systemctl <<'C'
#!/bin/sh
[ "$1" != reload ] || { kill -9 $PPID; exit 1; }
PATH=/usr/bin:/bin exec systemctl "$@"
C
chmod +x /tmp/dies/systemctl""")
    box.install(path=f"/tmp/dies:{box.path}").ended(137)
    if running(box) != OLD:
        raise Failed("the service switched")
    result = box.play((f"the last update did not finish: the service still runs {OLD}", ""), (f"finish the update to {NEW}", ENTER),
                      save="wizard-unfinished")  # fmt: skip
    result.ok(f"handed its sockets to {NEW}")
    if running(box) != NEW:
        raise Failed("the service did not switch")
    no_staging(box, "/usr/local")
    # the version that runs is the one that a question offers to keep
    box.install("--version", OLD, path=f"/tmp/dies:{box.path}").ended(137)
    result = box.play((f"update to {STAYS}", ["2", ENTER]), ("can't switch", ""), (f"keep {NEW}", [DOWN, ENTER]), host="stays")
    result.fails(f"{NEW} is back in place")
    box.is_version(NEW, "/usr/local/bin/upstreamer")
    # a service that has started since runs the new one, and that is what a failure goes back to
    box.install("--version", OLD, path=f"/tmp/dies:{box.path}").ended(137)
    box.sh("systemctl restart upstreamer")
    until(box, ANSWERS)
    box.play((f"upstreamer {OLD}", ""), ("leave it", "q")).ok("nothing was changed").never("did not finish", "finish the update")
    box.install(host="stays").fails(f"{OLD} is back in place").never("did not finish")
    box.is_version(OLD, "/usr/local/bin/upstreamer")
    if running(box) != OLD:
        raise Failed("the service runs another version")
    no_staging(box, "/usr/local")
    box.install().ok(f"handed its sockets to {NEW}")
    # and without anybody to ask
    box.install("--version", OLD, path=f"/tmp/dies:{box.path}").ended(137)
    box.install("--version", OLD).ok("the last update did not finish", f"handed its sockets to {OLD}")
    if running(box) != OLD:
        raise Failed("the service did not switch")


@service
def the_wizard_with_a_service(box):
    result = box.play(("as a service", ENTER), host="older", save="install-service-root")
    result.ok("answers on port 80")
    result = box.play(("as a service that is running", ENTER), save="wizard-service")
    result.ok("the service goes on serving", "handed its sockets")
    result = box.play(
        (f"the newest version is {STAYS}", ENTER), ("can't switch", [DOWN, ENTER]), host="stays", save="wizard-stays"
    )
    result.fails(f"{NEW} is back in place")
    result = box.play((f"the newest version is {REJECTS}", ENTER), host="rejects", save="wizard-rejects")
    result.fails("does not accept the config")
    result = box.play(
        ("it is the newest version", ["j", ENTER]), ("?", ENTER), save="uninstall-service"
    )
    result.ok("were kept")
    box.has(CONFIG)
    box.sh("rm -r /etc/upstreamer")
    box.install("--service").ok()
    box.play(("it is the newest version", ["j", ENTER]), ("?", ["2", ENTER])).ok("is removed")
    box.lacks("/etc/upstreamer", UNIT)


# --- helpers ---------------------------------------------------------------------------------


def installer_of(box):
    return "INSTALLER=/install.sh;" if isinstance(box, Container) else f"INSTALLER='{SCRIPT}';"


def nothing_left(box):
    box.lacks(box.bin, box.share)
    left = [line for line in box.tree().splitlines() if "/tmp." in line or ".upstreamer" in line]
    if left:
        raise Failed(f"left behind: {left}")


def no_staging(box, place):
    if left := box.sh('find "$1" -name ".upstreamer*"', place, root=True):
        raise Failed(f"left behind: {left}")


ANSWERS = "curl -sS -o /dev/null http://127.0.0.1/"


def until(box, test):
    """Waits for what a shell command tests, however long the machine takes."""
    deadline = time.monotonic() + PATIENCE
    while box.sh(f"{test} && echo yes", check=False)[-3:] != "yes":
        if time.monotonic() > deadline:
            raise Failed(f"it never came to this: {test}")
        time.sleep(0.2)


class Meanwhile:
    """Runs the installer beside the scenario. `said` is its result, after the block."""

    def __init__(self, install, **options):
        self.pool = ThreadPoolExecutor(1)
        self.run = self.pool.submit(install, **options)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.pool.shutdown()
        if not self.run.exception():
            self.said = self.run.result()


def main_pid(box):
    return box.sh("systemctl show -p MainPID upstreamer").split("=")[1]


def running(box):
    """The version of the program the service's process runs."""
    for version in (OLD, NEW):
        try:
            box.is_version(version, f"/proc/{main_pid(box)}/exe")
            return version
        except Failed:
            pass
    return None


class Visitors:
    """Asks the service for a page on a new connection, over and over, and counts the failures."""

    LOOP = """i=0; bad=0; while [ ! -e /tmp/enough ] || [ $i -lt 5 ]; do i=$((i + 1))
      curl -fsS -m 60 -o /dev/null http://127.0.0.1/ 2>>/tmp/why || bad=$((bad + 1)); done
      rm /tmp/enough; echo "$i $bad"; [ $bad = 0 ] || cat /tmp/why"""

    def __init__(self, box):
        self.box = box

    def __enter__(self):
        self.thread = threading.Thread(target=self.loop)
        self.thread.start()

    def loop(self):
        self.said = self.box.sh(self.LOOP, patience=3600)

    def __exit__(self, kind, *_):
        self.box.sh("touch /tmp/enough")
        self.thread.join()
        count, bad, *why = self.said.split(maxsplit=2)
        if kind is None and int(bad):
            raise Failed(f"{bad} of {count} requests failed: {why}")


# Stands in for a command that changes something. Just before or after the nth of them the installer
# and what it started are killed, as when the power goes.
KILLER = """#!/bin/sh
case "${0##*/} $1" in "systemctl show" | "systemctl is-active") PATH=$REAL_PATH exec systemctl "$@" ;; esac
n=$(($(cat "$COUNT") + 1)); echo $n >"$COUNT"
[ "$n" != "$KILL_BEFORE" ] || { kill -9 $PPID $(cat "$COUNT.installer"); exit 1; }
PATH=$REAL_PATH "${0##*/}" "$@"; s=$?
[ "$n" != "$KILL_AFTER" ] || kill -9 $PPID $(cat "$COUNT.installer")
exit $s
"""

# Whatever command a run dies at, the next one ends where an undisturbed one would. One script does
# all of it, since entering a container hundreds of times takes minutes. It does every $EVERY-th
# step from $FIRST on, so the steps can be shared out.
KILLS = """
program=$1 share=$2 killer=$3 older=$4 new=$5; shift 5
export COUNT="$HOME/count" REAL_PATH="$PATH"
mkdir "$HOME/killers"
for c in mkdir mv ln rm rmdir chmod systemctl; do
  command -v "$c" >/dev/null || continue
  printf %s "$killer" >"$HOME/killers/$c"; chmod +x "$HOME/killers/$c"
done
sum() { { sha256sum <"$1" || shasum -a 256 <"$1"; } 2>/dev/null | cut -d ' ' -f 1; }
bad() { echo "killed $KILL at step $n: $1"; cat "$HOME/said"; cat "$share/receipt"; exit 1; }
installer() { cat "$INSTALLER" | $SHELL_UNDER_TEST -s -- "$@" >"$HOME/said" 2>&1; }
# to the end, or until it is killed
dies() {
  echo 0 >"$COUNT"
  cat "$INSTALLER" | env "PATH=$HOME/killers:$PATH" "$KILL=$n" \
    sh -c 'echo $$ >"$COUNT.installer"; exec $SHELL_UNDER_TEST -s -- "$@"' sh "$@" >"$HOME/said" 2>&1
  [ $? = 137 ]
}
clean() {
  left=$(find "${program%/*}" "$share" -name '.upstreamer*' -o -name lock -o -name '*.next' 2>/dev/null)
  [ -z "$left" ] || bad "$left was left"
}
n=$FIRST
while :; do
  # an update that dies, and the next run
  installer "$@" --version "$older" || bad "$older did not install"
  died=no
  if dies "$@"; then died=yes; fi
  installer "$@" || bad "the next run failed"
  [ "$(sum "$program")" = "$new" ] || bad "the next run did not end with the newest"
  clean
  if [ $# -gt 0 ]; then
    pid=$(systemctl show -p MainPID upstreamer)
    [ "$(sum "/proc/${pid#MainPID=}/exe")" = "$new" ] || bad "the service does not run the newest"
  fi
  # a removal that dies, and the next one
  if dies uninstall; then died=yes; fi
  installer uninstall || bad "could not uninstall"
  # a first install that dies, and an uninstall over what it left
  if dies "$@"; then died=yes; fi
  installer uninstall || bad "could not uninstall what was left"
  clean
  for f in "$program" "$share" /etc/systemd/system/upstreamer.service; do
    [ ! -e "$f" ] || bad "$f was left"
  done
  [ $died = yes ] || break
  n=$((n + EVERY))
done
echo "$n steps"
"""


def killed_anywhere(box, when, *args, first=1, every=1):
    [program] = [path for path in (stand_in.Host.releases / NEW).iterdir() if path.name != "SHA256SUMS"]
    settings = box.settings("ok", {"KILL": when, "FIRST": first, "EVERY": every}, None, None)
    exports = " ".join(f"{key}='{value}'" for key, value in settings.items() if value)
    said = box.sh(
        f"{installer_of(box)} export INSTALLER {exports}; {KILLS}",
        f"{box.bin}/upstreamer", box.share, KILLER, OLD, hashlib.sha256(program.read_bytes()).hexdigest(), *args, patience=1800,
    )  # fmt: skip
    # the shell mentions each process that was killed
    said = said.splitlines()[-1]
    if int(said.split()[0]) < 5:
        raise Failed(f"only {said} to die at: the killer does not work")


# --- running them ----------------------------------------------------------------------------

# image: the static tools it lacks
IMAGES = {
    "docker.io/library/debian:13-slim": ["curl"],
    "docker.io/library/ubuntu:24.04": ["wget"],
    "docker.io/library/fedora:43": [],
    "docker.io/library/alpine:3.23": [],
    "docker.io/library/archlinux:latest": [],
}
# One image for dash, bash and busybox: being killed depends on the shell, not the distribution.
EACH_SHELL = [image for image in IMAGES if any(name in image for name in ("debian", "fedora", "alpine"))]
# image: its init and the tools it lacks
SYSTEMD = {
    "docker.io/jrei/systemd-ubuntu:24.04": ("/lib/systemd/systemd", ["curl"]),
    "docker.io/almalinux/9-init:latest": ("/sbin/init", []),
    "docker.io/library/archlinux:latest": ("/usr/lib/systemd/systemd", []),
}


def here(server):
    address = f"http://127.0.0.1:{server.server_port}"
    shells = {"sh": "sh", "dash": "dash", "bash": "bash", "zsh": "zsh"}
    for name, shell in shells.items():
        if shutil.which(shell):
            for run in HOME:
                yield f"{name}: {run.__name__}", run, lambda shell=shell: Here(address, shell)
    yield "github: the_real_releases", the_real_releases, lambda: Here(address)


def containers(server, engine, tools):
    address = f"http://{os.environ.get('HOST_ADDRESS', '10.88.0.1')}:{server.server_port}"

    def job(run, image, lacks, **options):
        kind = "systemd " if options.get("init") else ""
        if kind and "killed" in run.__name__:
            kind = "interrupted "
        paths = [str(Path(tools, tool)) for tool in lacks]
        return (
            f"{kind}{image.split('/')[-1]}: {run.__name__}",
            run,
            lambda: Container(engine, image, address, tools=paths, **options),
        )

    for image, lacks in IMAGES.items():
        runs = HOME if image in EACH_SHELL else [run for run in HOME if "killed" not in run.__name__]
        yield from (job(run, image, lacks, user="visitor") for run in runs)
        yield from (job(run, image, lacks) for run in MACHINE)
    fedora, ubuntu = "docker.io/library/fedora:43", "docker.io/jrei/systemd-ubuntu:24.04"
    setup = "echo visitor:swim | chpasswd; usermod -aG wheel visitor"
    yield from (job(run, fedora, [], user="visitor", setup=setup) for run in SUDOER)
    for image, (init, lacks) in SYSTEMD.items():
        # one with dash and the newest unit types, one with bash and none of them
        runs = SERVICE if "archlinux" not in image else [run for run in SERVICE if "killed" not in run.__name__]
        yield from (job(run, image, lacks, init=init) for run in runs)
    setup = "chmod 4755 /usr/bin/doas; echo 'permit nopass visitor' | tee /etc/doas.conf >/etc/doasrc"
    init, lacks = SYSTEMD[ubuntu]
    yield from (job(run, ubuntu, [*lacks, "doas"], init=init, user="visitor", setup=setup) for run in DOER)


def main():
    args = sys.argv[1:]
    releases = args[0]
    del args[:3]
    if args[:1] == ["--containers"]:
        _, engine, tools, *names = args
        server = stand_in.start(releases, OLD, NEW, 8390, "0.0.0.0")
        jobs = containers(server, engine, tools)
    else:
        names = args
        server = stand_in.start(releases, OLD, NEW)
        jobs = here(server)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    jobs = [job for job in jobs if not names or any(job[0].startswith(name) for name in names)]
    started = time.monotonic()

    def attempt(job):
        name, run, make = job
        box, begun, skipped = None, time.monotonic(), None
        try:
            box = make()
            # a scenario returns what it left out, if anything
            skipped = run(box)
            problem = None
        except Failed as error:
            problem = str(error)
        except Exception:
            problem = traceback.format_exc()
        finally:
            if box:
                box.close()
        print(f"{'FAILED' if problem else 'ok    '} {name} ({time.monotonic() - begun:.0f} s)", flush=True)
        if skipped:
            print(f"       skipped: {skipped}", flush=True)
        if problem:
            print("\n".join(f"       {line}" for line in problem.splitlines()), flush=True)
        return problem

    with ThreadPoolExecutor(int(os.environ.get("JOBS", "4"))) as pool:
        failed = sum(1 for problem in pool.map(attempt, jobs) if problem)
    print(f"{len(jobs) - failed} of {len(jobs)} scenarios passed in {time.monotonic() - started:.0f} s")
    sys.exit(1 if failed or not jobs else 0)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    # a shell has its background jobs ignore ctrl-c, and what they start could not trap it either
    signal.signal(signal.SIGINT, signal.default_int_handler)
    main()
