"""The scenarios of install.sh, each in a box of its own and many at once.

    scenarios.py <directory of releases> [--containers podman <tools>] [name...]

Without --containers they run on this machine, each in a throwaway home, and only those that stay
inside one. With it they run in containers of the images in IMAGES; <tools> holds static programs
for the images that lack them.
"""

import os
import shutil
import signal
import subprocess
import sys
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import host as stand_in
from box import CTRL_C, DOWN, ENTER, ESC, SCRIPT, UP, Container, Failed, Here

HOME, MACHINE, SERVICE = [], [], []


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
    box.install("--service", path="/usr/bin:/bin").fails("a service needs systemd")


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
    result = box.play(("this installs upstreamer 0.13.1", ENTER), save="install-menu", env=no_root(box))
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
    result = box.play(("it is the newest version", ["j", ENTER]), ("remove upstreamer from", [DOWN, ENTER]),
                      ("another version", "q"))  # fmt: skip
    result.ok("nothing was changed")
    box.has(f"{box.bin}/upstreamer")
    result = box.play(("it is the newest version", ["j", ENTER]), ("remove upstreamer from", ENTER), save="uninstall")
    result.ok("upstreamer is removed")
    nothing_left(box)


@home
def plain_terminals_get_numbers(box):
    env = {"TERM": "dumb", **no_root(box)}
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
def survives_being_killed_anywhere(box):
    killed_anywhere(box, [], f"{box.bin}/upstreamer")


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
        box.install(host="stays").fails("did not switch to 0.16.0", "0.13.1 is back in place", "--restart")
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
def survives_being_killed_with_a_service(box):
    killed_anywhere(box, ["--service"], "/usr/local/bin/upstreamer")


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
        ("it is the newest version", ["j", ENTER]), ("remove upstreamer from", ENTER), save="uninstall-service"
    )
    result.ok("were kept")
    box.has(CONFIG)
    box.install("--service").ok()
    box.play(("it is the newest version", ["j", ENTER]), ("remove upstreamer from", ["2", ENTER])).ok("is removed")
    box.lacks("/etc/upstreamer", UNIT)


# --- helpers ---------------------------------------------------------------------------------


def installer_of(box):
    return "INSTALLER=/install.sh;" if isinstance(box, Container) else f"INSTALLER='{SCRIPT}';"


def no_root(box):
    return {}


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
        self.said = self.box.sh(self.LOOP)

    def __exit__(self, kind, *_):
        self.box.sh("touch /tmp/enough")
        self.thread.join()
        count, bad, *why = self.said.split(maxsplit=2)
        if kind is None and (int(count) < 5 or int(bad)):
            raise Failed(f"{bad} of {count} requests failed: {why}")


# Kills the installer just before or after the nth of the commands that change something.
KILLER = """#!/bin/sh
n=$(($(cat "$COUNT") + 1)); echo $n >"$COUNT"
[ "$n" != "$KILL_BEFORE" ] || { kill -9 $PPID; exit 1; }
PATH=$REAL_PATH "${0##*/}" "$@"; s=$?
[ "$n" != "$KILL_AFTER" ] || kill -9 $PPID
exit $s
"""


def killed_anywhere(box, args, program):
    """Whatever command a run dies at, the next one ends where an undisturbed one would."""
    fakes, count = f"{box.home}/killers", f"{box.home}/count"
    box.sh('mkdir -p "$1"; for c in mkdir install mv ln rm systemctl; do printf %s "$2" >"$1/$c"; chmod +x "$1/$c"; done',
           fakes, KILLER)  # fmt: skip
    unit = [UNIT] if args else []

    def run(when, nth, *extra, host="ok"):
        box.sh('echo 0 >"$1"', count)
        env = {"COUNT": count, when: str(nth), "REAL_PATH": box.path}
        result = box.install(*args, *extra, env=env, path=f"{fakes}:{box.path}", host=host)
        return result.status in (137, -9), int(box.sh('cat "$1"', count))

    def sound(version):
        box.is_version(version, program)
        box.lacks(program.replace("upstreamer", ".upstreamer.new"), program.replace("upstreamer", ".upstreamer.old"))
        if args and running(box) != version:
            raise Failed(f"the service does not run {version}")

    def gone():
        box.lacks(program, program.replace("upstreamer", ".upstreamer.new"), box.share, *unit)

    for when in ("KILL_BEFORE", "KILL_AFTER"):
        nth, points = 1, 0
        while True:
            box.install(*args, "--version", "0.13.0").ok()
            killed, calls = run(when, nth)
            box.install(*args).ok()
            sound("0.13.1")
            # a removal that died is finished by the next one
            box.install("uninstall").ok()
            gone()
            fresh, _ = run(when, nth)
            box.install("uninstall").ok()
            gone()
            if not killed and not fresh:
                break
            nth, points = nth + 1, points + 1
        if points < 4:
            raise Failed(f"only {points} places to die at: the killer does not work")


# --- running them ----------------------------------------------------------------------------

IMAGES = {
    # image: (its init, static tools it lacks, the shell under test)
    "docker.io/library/debian:13-slim": (None, ["curl"], "sh"),
    "docker.io/library/ubuntu:24.04": (None, ["wget"], "sh"),
    "docker.io/library/fedora:43": (None, [], "sh"),
    "docker.io/library/alpine:3.23": (None, [], "sh"),
    "docker.io/library/archlinux:latest": (None, [], "sh"),
}
SYSTEMD = {
    "docker.io/jrei/systemd-ubuntu:24.04": ("/lib/systemd/systemd", ["curl", "doas"], "sh"),
    "docker.io/almalinux/9-init:latest": ("/sbin/init", [], "sh"),
    "docker.io/library/archlinux:latest": ("/usr/lib/systemd/systemd", [], "sh"),
}


def here(server):
    address = f"http://127.0.0.1:{server.server_port}"
    shells = {"sh": "sh", "dash": "dash", "bash": "bash", "zsh": "zsh"}
    for name, shell in shells.items():
        if shutil.which(shell):
            for run in HOME:
                yield f"{name}: {run.__name__}", run, lambda shell=shell: Here(address, shell)


def containers(server, engine, tools):
    address = f"http://{os.environ.get('HOST_ADDRESS', '10.88.0.1')}:{server.server_port}"

    def box(image, spec, **options):
        init, lacks, shell = spec
        paths = [str(Path(tools, tool)) for tool in lacks]
        return lambda: Container(engine, image, address, init=options.pop("init", None), tools=paths, shell=shell, **options)

    for image, spec in IMAGES.items():
        short = image.split("/")[-1]
        for run in HOME:
            yield f"{short}: {run.__name__}", run, box(image, spec, user="visitor")
        for run in MACHINE:
            yield f"{short}: {run.__name__}", run, box(image, spec)
    for image, spec in SYSTEMD.items():
        short = image.split("/")[-1]
        for run in SERVICE:
            yield f"systemd {short}: {run.__name__}", run, box(image, spec, init=spec[0])


def main():
    args = sys.argv[1:]
    releases = args.pop(0)
    if args[:1] == ["--containers"]:
        _, engine, tools, *names = args
        server = stand_in.start(releases, 8390, "0.0.0.0")
        jobs = containers(server, engine, tools)
    else:
        names = args
        server = stand_in.start(releases)
        jobs = here(server)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    jobs = [job for job in jobs if not names or any(name in job[0] for name in names)]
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
