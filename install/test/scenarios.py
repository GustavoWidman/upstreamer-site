"""The scenarios of install.sh, each in a box of its own and many at once.

    scenarios.py <directory of releases> [--containers podman <tools>] [prefix of a name...]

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
from box import CTRL_C, DOWN, ENTER, ESC, SCRIPT, UP, Container, Failed, Here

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
    box.install(host="older").ok("upstreamer 0.13.0 is installed in ~/.local/bin", "not in your PATH")
    box.is_version("0.13.0", program)
    box.sh('"$1" example | grep -q version', program)
    box.install("--version", "0.13.0").ok("0.13.0 is already in").never("download")
    box.install().ok("moving it to 0.13.1", "keeps its old version until it is restarted")
    box.is_version("0.13.1", program)
    box.install().ok("0.13.1 is already in").never("download")
    box.install("update").ok("already in")
    box.install("--version", "0.13.0").ok("this is a downgrade, from 0.13.1 to 0.13.0")
    box.is_version("0.13.0", program)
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
    box.install("--to", place).ok("upstreamer 0.13.1 is installed in ~/some where/bin")
    box.is_version("0.13.1", f"{place}/upstreamer")
    box.install("--to", f"{box.home}/b").fails("already installed upstreamer at ~/some where/bin")
    box.install("--to=~/some where/bin", "--version=v0.13.0").ok("downgrade")
    # found by its receipt, since that place is not in PATH
    box.install("uninstall").ok("upstreamer is removed")
    box.lacks(place, box.share)
    box.install(env={"UPSTREAMER_INSTALL_DIR": f"{box.home}/c", "UPSTREAMER_VERSION": "0.13.0"}).ok()
    box.is_version("0.13.0", f"{box.home}/c/upstreamer")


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
        "broken": "0.17.0 does not run on this machine: Illegal instruction",
        "down": "could not ask github",
    }
    for host, text in said.items():
        box.install(host=host).fails(text)
        nothing_left(box)
    box.install("--version", "0.13.0").ok()
    before = box.tree()
    for host, text in said.items():
        box.install(host=host).fails(text)
        box.is_version("0.13.0", f"{box.bin}/upstreamer")
        if box.tree() != before:
            raise Failed(f"{host} left something:\n{box.tree()}")


@home
def dry_run_changes_nothing(box):
    box.install("--dry-run").ok("would download 0.13.1", "nothing was changed")
    nothing_left(box)
    box.install("--version", "0.13.0").ok()
    before = box.tree()
    box.install("--dry-run").ok("mv -f")
    box.install("uninstall", "--dry-run").ok("rm -rf", "nothing was changed")
    if box.tree() != before:
        raise Failed("a dry run changed something")


@home
def knows_a_program_it_did_not_install(box):
    program = f"{box.bin}/upstreamer"
    box.install("--version", "0.13.0").ok()
    box.sh('rm -r "$1"', box.share)
    # by its checksum, since 0.13.0 has no --version
    box.install("uninstall").fails("did not install", f"rm {program}")
    box.has(program)
    box.install().ok("upstreamer 0.13.0 is in", "moving it to 0.13.1")
    box.sh('rm -r "$1"; printf "#!/bin/sh\\nexit 1\\n" >"$2"', box.share, program)
    box.install().fails("a build that is no release")
    box.install("update").ok()
    box.is_version("0.13.1", program)
    # by asking it
    box.install(host="future").ok()
    box.sh('rm -r "$1"', box.share)
    box.install(host="future").ok("upstreamer 0.14.0 is already in")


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
    box.install("--to", "/usr/nowhere", "--dry-run").ok("install -m 755 upstreamer /usr/nowhere/.upstreamer.new")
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
        box.install("--version", "0.13.1", env={"SHELL": shell}).ok("~/.local/bin is not in your PATH", line)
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
    box.install("--version", "0.13.0", path=path).fails("nix manages")
    box.lacks(box.bin, box.share)


@home
def the_menu_installs(box):
    result = box.play(("this installs upstreamer 0.13.1", ENTER), save="install-menu")
    result.ok("~/.local/bin", "upstreamer 0.13.1 is installed")
    box.is_version("0.13.1", f"{box.bin}/upstreamer")


@home
def the_menu_can_be_left(box):
    # the last item, from the first one upwards
    box.play(("this installs", [UP, ENTER])).ok("nothing was changed")
    box.play(("this installs", "q")).ok("nothing was changed")
    box.play(("this installs", ESC)).ok("nothing was changed")
    box.play(("this installs", CTRL_C)).ended(130)
    nothing_left(box)


@home
def the_wizard_updates(box):
    box.install("--version", "0.13.0").ok()
    result = box.play(("the newest version is 0.13.1", ENTER), save="wizard-update", host="slow")
    result.ok("update to 0.13.1", " MB", "upstreamer 0.13.1 is installed")
    box.is_version("0.13.1", f"{box.bin}/upstreamer")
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
    box.is_version("0.13.0", f"{box.bin}/upstreamer")
    result = box.play(
        ("the newest version is 0.13.1", ["2", ENTER]),
        ("which version?", ["3", ENTER]),
        ("version, or enter", "0.99.0\r"),
        ("there is no release 0.99.0", "0.12.0\r"),
        ("has no program", "v0.13.1\r"),
        save="wizard-typed",
    )
    result.ok("upstreamer 0.13.1 is installed")
    result = box.play(
        ("it is the newest version", ENTER),
        ("did not give the list", ""),
        ("version, or enter", "0.13.1\r"),
        ("is the one you have", "\r"),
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
    result.ok("upstreamer 0.13.1 is installed")
    if "\x1b" in result.raw:
        raise Failed("a dumb terminal got escapes")
    result = box.play(("leave it as it is", "q"), env={"NO_COLOR": "1"}, save="no-color")
    if "[38;" in result.raw or "[1m" in result.raw:
        raise Failed("NO_COLOR got colours")
    box.play(("leave it as it is", "q"), size=(20, 40), save="narrow").never("~~~~")


@home
def an_interrupt_leaves_nothing(box):
    result = box.play((" of ", CTRL_C), args=["--yes", "--to", box.bin], host="slow")
    result.ended(130)
    nothing_left(box)


@home
def survives_being_killed_before_any_step(box):
    killed_anywhere(box, "KILL_BEFORE")


@home
def survives_being_killed_after_any_step(box):
    killed_anywhere(box, "KILL_AFTER")


def the_real_releases(box):
    """From github itself: the redirect to the newest, its checksums, its programs and its feed."""
    program = f"{box.bin}/upstreamer"
    box.install("--version", "0.13.0", host=None).ok("0.13.0 is installed").never("not from github")
    box.is_version("0.13.0", program)
    box.play(("another version", ["2", ENTER]), ("which version?", "q"), ("another version", "q"), host=None).ok(
        ", the newest"
    )
    box.install(host=None).ok("moving it to")
    box.sh('"$1" example | grep -q version', program)
    box.install("--version", "0.12.1", host=None).fails("has no program")
    box.install("--version", "0.13.999", host=None).fails("there is no release 0.13.999")
    box.install("uninstall", host=None).ok("upstreamer is removed")
    nothing_left(box)


# --- as root, or with it ---------------------------------------------------------------------


@machine
def root_installs_for_everyone(box):
    box.install(host="older").ok("upstreamer 0.13.0 is installed in /usr/local/bin").never("sudo", "PATH")
    box.sh("upstreamer example | grep -q version")
    box.install().ok("moving it to 0.13.1")
    box.is_version("0.13.1", "/usr/local/bin/upstreamer")
    box.install(host="rejects").ok("0.15.0 is installed")
    box.sh("mkdir -p /etc/upstreamer; echo mine >/etc/upstreamer/config.toml")
    box.install("--version", "0.13.1").fails("0.13.1 does not accept the config", "nothing was changed")
    box.is_version("0.15.0", "/usr/local/bin/upstreamer")
    box.install("uninstall").ok("your config and certificates were kept", "rm -r /etc/upstreamer")
    box.has("/etc/upstreamer/config.toml", "/usr/local/bin")
    box.lacks("/usr/local/bin/upstreamer", box.share)
    box.install("uninstall", "--purge").ok("upstreamer is removed")
    box.lacks("/etc/upstreamer")
    box.install("uninstall", "--purge").ok("nothing to remove")


@sudoer
def sudo_is_asked_for_when_it_is_needed(box):
    box.install("--to", "/usr/local/bin").fails("wants a password that nobody is here to type", "| sudo sh")
    box.lacks("/usr/local/bin/upstreamer", box.share)
    result = box.play(
        ("for everyone, in /usr/local/bin", ["2", ENTER]), ("password", "swim\r"), host="older", save="install-sudo"
    )
    result.ok("/usr/local/bin belongs to root", "sudo install -m 755", "upstreamer 0.13.0 is installed in /usr/local/bin")
    if box.sh("stat -c %U /usr/local/bin/upstreamer") != "root":
        raise Failed("the program does not belong to root")
    # the wrong password three times
    result = box.play(
        ("update to 0.13.1", ENTER), *[("password", "sink\r")] * 3, save="sudo-refused"
    )
    result.fails("this did not work: install")
    box.is_version("0.13.0", "/usr/local/bin/upstreamer")
    box.play(("another version", ["3", ENTER]), ("?", ENTER), ("password", "swim\r")).ok("upstreamer is removed")
    box.lacks("/usr/local/bin/upstreamer", "/usr/local/share/upstreamer-installer")
    # and without a password there is nothing to ask
    box.sh("echo 'visitor ALL=(ALL) NOPASSWD: ALL' >/etc/sudoers.d/visitor", root=True)
    box.install().ok("sudo install", "installed in /usr/local/bin")
    box.sh("sh /usr/local/share/upstreamer-installer/uninstall.sh")
    box.lacks("/usr/local/bin/upstreamer", "/usr/local/share/upstreamer-installer")


@doer
def a_user_sets_up_a_service(box):
    result = box.play(("as a service", ENTER), host="older", save="install-service")
    result.ok("doas systemctl enable --now upstreamer", "answers on port 80", "doas vi /etc/upstreamer/config.toml")
    box.play(("update to 0.13.1", ENTER), save="wizard-service-user").ok("handed its sockets to 0.13.1")
    box.install("uninstall").ok("stopped and removed the service")
    box.lacks(UNIT, "/usr/local/bin/upstreamer")


# --- a service -------------------------------------------------------------------------------

UNIT = "/etc/systemd/system/upstreamer.service"
CONFIG = "/etc/upstreamer/config.toml"


@service
def runs_as_a_service(box):
    box.install("--service", host="older").ok("answers on port 80", "curl http://localhost")
    box.sh(f"systemctl is-active upstreamer && systemctl is-enabled upstreamer && upstreamer check {CONFIG}")
    first = main_pid(box)
    box.install("--service", host="older").ok("already running")
    with Visitors(box):
        box.install().ok("handed its sockets to 0.13.1. no connection was refused")
    second = main_pid(box)
    if first == second or running(box) != "0.13.1":
        raise Failed("the service still runs the old program")
    with Visitors(box):
        box.install("--version", "0.13.0").ok("downgrade", "handed its sockets")
    if running(box) != "0.13.0":
        raise Failed("the service did not go back")
    box.lacks("/usr/local/bin/.upstreamer.old", "/usr/local/bin/.upstreamer.new")
    box.install("uninstall").ok("stopped and removed the service", "were kept")
    box.has(CONFIG)
    box.lacks(UNIT, "/usr/local/bin/upstreamer", box.share)
    box.install("uninstall").ok("nothing to remove")
    # and again over the config that was kept
    box.sh(f"echo '# mine' >>{CONFIG}")
    box.install("--service").ok("keeping the config", "the service runs")
    box.sh(f"grep -q '# mine' {CONFIG}")
    box.install("uninstall", "--purge").ok()
    box.lacks("/etc/upstreamer", "/var/lib/upstreamer", "/var/lib/private/upstreamer", UNIT)


@service
def a_version_the_service_cannot_take(box):
    box.install("--service").ok()
    with Visitors(box):
        said = box.install(host="rejects").fails("0.15.0 does not accept the config", "unknown step", "nothing was changed")
        said.never("0.15.0 is installed")
        box.is_version("0.13.1", "/usr/local/bin/upstreamer")
        box.install(host="stays").fails("did not switch to 0.16.0", "cannot hand over", "0.13.1 is back in place", "--restart")
        box.is_version("0.13.1", "/usr/local/bin/upstreamer")
        # the way back leaves a service that reloads
        box.sh("systemctl reload upstreamer")
        box.install().ok("already in")
    box.install("--restart", host="stays").fails("0.13.1 is back in place, and the service restarted")
    box.sh("sleep 1; systemctl is-active upstreamer")
    if running(box) != "0.13.1":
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
systemd-run --unit=other nginx run --config /tmp/taken.toml; sleep 1""")
    said = box.install("--service").ok("port 80 is taken", "port 8080 instead", "port 443 is taken", "answers on port 8080")
    if box.sh("command -v ss || true"):
        said.ok("port 80 is taken by nginx")
    said.ok("curl http://localhost:8080")


@service
def takes_over_what_the_readme_installed(box):
    # its steps by hand: the program, a config and a unit
    box.sh(f"""cd /tmp; curl -fsSo upstreamer {box.host}/ok/releases/download/v0.13.0/upstreamer-x86_64-linux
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
systemctl daemon-reload; systemctl start upstreamer; sleep 1""")
    box.install("uninstall").fails("this script did not install /usr/local/bin/upstreamer", f"sudo rm {UNIT}")
    with Visitors(box):
        box.install().ok("upstreamer 0.13.0 is in", "handed its sockets to 0.13.1")
    if running(box) != "0.13.1":
        raise Failed("the service still runs the old program")
    box.install("uninstall").fails("a service that the installer did not make", f"sudo rm {UNIT}")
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


@service
def service_survives_a_kill_before_any_step(box):
    killed_anywhere(box, "KILL_BEFORE", "--service")


@service
def service_survives_a_kill_after_any_step(box):
    killed_anywhere(box, "KILL_AFTER", "--service")


@service
def the_wizard_with_a_service(box):
    result = box.play(("as a service", ENTER), host="older", save="install-service-root")
    result.ok("answers on port 80")
    result = box.play(("as a service that is running", ENTER), save="wizard-service")
    result.ok("the service goes on serving", "handed its sockets")
    result = box.play(
        ("the newest version is 0.16.0", ENTER), ("can't switch", [DOWN, ENTER]), host="stays", save="wizard-stays"
    )
    result.fails("0.13.1 is back in place")
    result = box.play(("the newest version is 0.15.0", ENTER), host="rejects", save="wizard-rejects")
    result.fails("does not accept the config")
    result = box.play(
        ("it is the newest version", ["j", ENTER]), ("?", ENTER), save="uninstall-service"
    )
    result.ok("were kept")
    box.has(CONFIG)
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


def main_pid(box):
    return box.sh("systemctl show -p MainPID upstreamer").split("=")[1]


def running(box):
    """The version of the program the service's process runs."""
    for version in ("0.13.0", "0.13.1"):
        try:
            box.is_version(version, f"/proc/{main_pid(box)}/exe")
            return version
        except Failed:
            pass
    return None


class Visitors:
    """Asks the service for a page on a new connection, over and over, and counts the failures."""

    LOOP = """i=0; bad=0; while [ ! -e /tmp/enough ]; do i=$((i + 1))
      curl -fsS -m 5 -o /dev/null http://127.0.0.1/ 2>>/tmp/why || bad=$((bad + 1)); done
      rm /tmp/enough; echo "$i $bad"; [ $bad = 0 ] || cat /tmp/why"""

    def __init__(self, box):
        self.box = box

    def __enter__(self):
        self.thread = threading.Thread(target=self.loop)
        self.thread.start()

    def loop(self):
        self.said = self.box.sh(self.LOOP, patience=600)

    def __exit__(self, kind, *_):
        self.box.sh("touch /tmp/enough")
        self.thread.join()
        count, bad, *why = self.said.split(maxsplit=2)
        if kind is None and (int(count) < 5 or int(bad)):
            raise Failed(f"{bad} of {count} requests failed: {why}")


# Stands in for a command that changes something, and kills the installer just before or after the
# nth of them.
KILLER = """#!/bin/sh
case "${0##*/} $1" in "systemctl show" | "systemctl is-active") PATH=$REAL_PATH exec systemctl "$@" ;; esac
n=$(($(cat "$COUNT") + 1)); echo $n >"$COUNT"
[ "$n" != "$KILL_BEFORE" ] || { kill -9 $PPID; exit 1; }
PATH=$REAL_PATH "${0##*/}" "$@"; s=$?
[ "$n" != "$KILL_AFTER" ] || kill -9 $PPID
exit $s
"""

# Whatever command a run dies at, the next one ends where an undisturbed one would. One script does
# all of it, since entering a container hundreds of times takes minutes.
KILLS = """
program=$1 share=$2 killer=$3 old=$4 new=$5; shift 5
export COUNT="$HOME/count" REAL_PATH="$PATH"
mkdir "$HOME/killers"
for c in mkdir install mv ln rm systemctl; do
  printf %s "$killer" >"$HOME/killers/$c"; chmod +x "$HOME/killers/$c"
done
sum() { { sha256sum <"$1" || shasum -a 256 <"$1"; } 2>/dev/null | cut -d ' ' -f 1; }
bad() { echo "killed $KILL at step $n: $1"; cat "$HOME/said"; exit 1; }
installer() { cat "$INSTALLER" | $SHELL_UNDER_TEST -s -- "$@" >"$HOME/said" 2>&1; }
# to the end, or until it is killed
dies() {
  echo 0 >"$COUNT"
  cat "$INSTALLER" | env "PATH=$HOME/killers:$PATH" "$KILL=$n" $SHELL_UNDER_TEST -s -- "$@" >"$HOME/said" 2>&1
  [ $? = 137 ]
}
clean() {
  for f in "${program%/*}/.upstreamer.new" "${program%/*}/.upstreamer.old"; do
    [ ! -e "$f" ] || bad "$f was left"
  done
}
n=1
while :; do
  # an update that dies, and the next run
  installer "$@" --version 0.13.0 || bad "0.13.0 did not install"
  died=no
  if dies "$@"; then died=yes; fi
  installer "$@" || bad "the next run failed"
  [ "$(sum "$program")" = "$new" ] || bad "the next run did not end with 0.13.1"
  clean
  if [ $# -gt 0 ]; then
    pid=$(systemctl show -p MainPID upstreamer)
    [ "$(sum "/proc/${pid#MainPID=}/exe")" = "$new" ] || bad "the service does not run 0.13.1"
  fi
  # a first install that dies, and an uninstall over what it left
  installer uninstall || bad "could not uninstall"
  if dies "$@"; then died=yes; fi
  installer uninstall || bad "could not uninstall what was left"
  clean
  for f in "$program" "$share" /etc/systemd/system/upstreamer.service; do
    [ ! -e "$f" ] || bad "$f was left"
  done
  [ $died = yes ] || break
  n=$((n + 1))
done
echo "$((n - 1)) steps"
"""


def killed_anywhere(box, when, *args):
    sums = {}
    for version in ("0.13.0", "0.13.1"):
        [name] = [path.name for path in (stand_in.Host.releases / version).iterdir() if path.name != "SHA256SUMS"]
        sums[version] = hashlib.sha256((stand_in.Host.releases / version / name).read_bytes()).hexdigest()
    settings = box.settings("ok", {"KILL": when}, None, None)
    exports = " ".join(f"{key}='{value}'" for key, value in settings.items() if value)
    said = box.sh(
        f"{installer_of(box)} export INSTALLER {exports}; {KILLS}",
        f"{box.bin}/upstreamer", box.share, KILLER, sums["0.13.0"], sums["0.13.1"], *args, patience=600,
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
        yield from (job(run, image, lacks, init=init) for run in SERVICE)
    setup = "chmod 4755 /usr/bin/doas; echo 'permit nopass visitor' | tee /etc/doas.conf >/etc/doasrc"
    init, lacks = SYSTEMD[ubuntu]
    yield from (job(run, ubuntu, [*lacks, "doas"], init=init, user="visitor", setup=setup) for run in DOER)


def main():
    args = sys.argv[1:]
    releases = args.pop(0)
    stand_in.Host.releases = Path(releases)
    if args[:1] == ["--containers"]:
        _, engine, tools, *names = args
        server = stand_in.start(releases, 8390, "0.0.0.0")
        jobs = containers(server, engine, tools)
    else:
        names = args
        server = stand_in.start(releases)
        jobs = here(server)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    jobs = [job for job in jobs if not names or any(job[0].startswith(name) for name in names)]
    started = time.monotonic()

    def attempt(job):
        name, run, make = job
        box, begun = None, time.monotonic()
        try:
            box = make()
            run(box)
            problem = None
        except Failed as error:
            problem = str(error)
        except Exception:
            problem = traceback.format_exc()
        finally:
            if box:
                box.close()
        print(f"{'FAILED' if problem else 'ok    '} {name} ({time.monotonic() - begun:.0f} s)", flush=True)
        if problem:
            print("\n".join(f"       {line}" for line in problem.splitlines()), flush=True)
        return problem

    with ThreadPoolExecutor(int(os.environ.get("JOBS", "4"))) as pool:
        failed = sum(1 for problem in pool.map(attempt, jobs) if problem)
    print(f"{len(jobs) - failed} of {len(jobs)} scenarios passed in {time.monotonic() - started:.0f} s")
    sys.exit(1 if failed or not jobs else 0)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    main()
