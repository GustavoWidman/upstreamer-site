"""Where a scenario runs: a throwaway home on this machine, or a container.

Both run install.sh the way a visitor does, with the script on stdin, and both can put a person's
terminal and keys in front of it.
"""

import errno
import fcntl
import os
import pty
import re
import select
import shutil
import signal
import struct
import subprocess
import tempfile
import termios
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = HERE.parent / "install.sh"
# How long anything may take, on a machine that is busy with a lot else.
PATIENCE = 300
ESCAPES = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\r")

UP, DOWN, ENTER, CTRL_C, ESC = "\x1b[A", "\x1b[B", "\r", "\x03", "\x1b"


class Failed(Exception):
    pass


class Result:
    def __init__(self, status, output, raw=""):
        self.status, self.output, self.raw = status, output, raw

    def ok(self, *texts):
        return self.ended(0, *texts)

    def fails(self, *texts):
        return self.ended(1, *texts)

    def ended(self, status, *texts):
        if self.status != status:
            raise Failed(f"ended with {self.status}, not {status}:\n{self.output}")
        for text in texts:
            if text not in self.output:
                raise Failed(f"did not say {text!r}:\n{self.output}")
        return self

    def never(self, *texts):
        for text in texts:
            if text in self.output:
                raise Failed(f"said {text!r}:\n{self.output}")
        return self


# The script arrives through a pipe, and `sh` is the shell under test.
PIPE = 'cat "$INSTALLER" | $SHELL_UNDER_TEST -s -- "$@"'
# The same with the terminal's settings before and after it.
# It outlives a ctrl-c, as the shell a person types in does.
WATCHED = 'trap : INT; stty -g; { cat "$INSTALLER" | $SHELL_UNDER_TEST -s -- "$@"; }; s=$?; echo; stty -g; exit $s'


class Box:
    """What scenarios use. A kind of box says how to run a command in it, in `command`."""

    shell = "sh"
    home = "/root"
    host = ""
    user = None

    def install(self, *args, host="ok", env=None, path=None, shell=None, before=""):
        """Runs the installer with no terminal, in a shell that did `before` first."""
        done = subprocess.run(
            self.command(["sh", "-c", before + PIPE, "sh", *args], self.settings(host, env, path, shell), False),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            start_new_session=True,
            timeout=PATIENCE,
        )
        return Result(done.returncode, done.stdout.decode())

    def play(self, *steps, args=(), host="ok", env=None, path=None, size=(40, 100), save=None):
        """Runs it in a terminal. A step is the text to wait for and the keys to press then."""
        env = {"TERM": "xterm-256color", "LANG": "en_US.UTF-8", **(env or {})}
        argv = self.command(["sh", "-c", WATCHED, "sh", *args], self.settings(host, env, path, None), True)
        child, terminal = pty.fork()
        if child == 0:
            time.sleep(0.1)
            os.execvp(argv[0], argv)
        fcntl.ioctl(terminal, termios.TIOCSWINSZ, struct.pack("HHHH", *size, 0, 0))
        raw, seen = "", 0
        deadline = time.monotonic() + PATIENCE

        def read():
            nonlocal raw
            if time.monotonic() > deadline:
                os.kill(child, signal.SIGKILL)
                os.waitpid(child, 0)
                raise Failed(f"nothing happened for {PATIENCE} s, waiting for {wanted!r}:\n{plain(raw)}")
            if not select.select([terminal], [], [], 0.2)[0]:
                return True
            try:
                data = os.read(terminal, 65536)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                data = b""
            raw += data.decode(errors="replace")
            return bool(data)

        for wanted, keys in steps:
            while wanted not in plain(raw)[seen:]:
                if not read():
                    raise Failed(f"ended before it said {wanted!r}:\n{plain(raw)}")
            seen = plain(raw).index(wanted, seen) + len(wanted)
            for key in [keys] if isinstance(keys, str) else keys:
                # a person's keys come one at a time, and the terminal has settled by then
                time.sleep(0.25)
                os.write(terminal, key.encode())
        wanted = "the end"
        while read():
            pass
        os.close(terminal)
        status = os.waitstatus_to_exitcode(os.waitpid(child, 0)[1])
        if save and os.environ.get("SCREENS"):
            Path(os.environ["SCREENS"], f"{save}.raw").write_bytes(raw.encode())
        lines = [line for line in plain(raw).splitlines() if line.strip()]
        if settings(lines[0]) != settings(lines[-1]):
            raise Failed(f"the terminal was not restored: {lines[0]} became {lines[-1]}")
        if raw.rfind("\x1b[?25l") > raw.rfind("\x1b[?25h"):
            raise Failed("the cursor stayed hidden")
        return Result(status, plain(raw), raw)

    def settings(self, host, env, path, shell):
        return {
            "UPSTREAMER_TEST_RELEASES": f"{self.host}/{host}" if host else None,
            "SHELL_UNDER_TEST": shell or self.shell,
            "PATH": path or self.path,
            "HOME": self.home,
            "SHELL": "/bin/bash",
            **(env or {}),
        }

    def sh(self, script, *args, check=True, root=False, patience=PATIENCE):
        done = subprocess.run(
            self.command(["sh", "-c", script, "sh", *args], {"PATH": self.path, "HOME": self.home}, False, root),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=patience,
        )
        output = done.stdout.decode()
        if check and done.returncode:
            raise Failed(f"{script}: ended with {done.returncode}:\n{output}")
        return output.strip()

    def has(self, *paths):
        for path in paths:
            if self.sh('[ -e "$1" ] || [ -L "$1" ] || echo no', path, root=True):
                raise Failed(f"{path} is not there")

    def lacks(self, *paths):
        for path in paths:
            if not self.sh('[ -e "$1" ] || [ -L "$1" ] || echo no', path, root=True):
                raise Failed(f"{path} is there")

    def is_version(self, version, path):
        """Is the program there the release's own?"""
        sums = self.sh(
            f'd=$(mktemp -d); (curl -fsSo $d/s "$1" || wget -qO $d/s "$1") 2>/dev/null; cat $d/s; rm -r $d',
            f"{self.host}/broken/releases/download/v{version}/SHA256SUMS",
        )
        mine = self.sh('{ sha256sum <"$1" || shasum -a 256 <"$1"; } 2>/dev/null', path).split()[0]
        if mine not in sums:
            raise Failed(f"{path} is not {version}")

    def tree(self):
        return self.sh(f'find "$HOME" -type f -o -type l | sort')


class Here(Box):
    """This machine, with a home of its own and none of the user's PATH."""

    path = os.environ.get("SYSTEM_PATH", "/usr/bin:/bin:/usr/sbin:/sbin")

    def __init__(self, host, shell="sh"):
        self.host, self.shell = host, shell
        self.home = tempfile.mkdtemp(prefix="upstreamer-home-")
        self.bin = f"{self.home}/.local/bin"
        self.share = f"{self.home}/.local/share/upstreamer-installer"
        # whatever goes wrong, it never becomes root here
        for name in ("sudo", "doas"):
            refuses = Path(self.home, "no-root", name)
            refuses.parent.mkdir(exist_ok=True)
            refuses.write_text("#!/bin/sh\nexit 1\n")
            refuses.chmod(0o755)
        self.path = f"{self.home}/no-root:{Here.path}"
        if shell == "zsh":
            # called sh it acts as one, and does not read this machine's zshenv, which may set PATH
            self.shell = f"{self.home}/zsh/sh"
            os.mkdir(f"{self.home}/zsh")
            os.symlink(shutil.which("zsh"), self.shell)

    def command(self, argv, env, _terminal, _root=False):
        env = {"INSTALLER": str(SCRIPT), "TMPDIR": self.home, **env}
        return ["env", "-i", *(f"{k}={v}" for k, v in env.items() if v is not None), *argv]

    def close(self):
        shutil.rmtree(self.home, ignore_errors=True)


class Container(Box):
    """A container of an image, as root unless `user` says otherwise."""

    path = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

    def __init__(self, engine, image, host, init=None, tools=(), user=None, setup=None):
        self.engine, self.host, self.user = engine, host, user
        self.name = f"upstreamer-{uuid.uuid4().hex[:8]}"
        self.bin = "/usr/local/bin"
        self.share = "/usr/local/share/upstreamer-installer"
        options = ["--privileged", "--systemd=always"] if init else []
        self.engine_run(
            "run", "--detach", "--name", self.name, *options,
            "--volume", f"{SCRIPT}:/install.sh:ro", image, *([init] if init else ["sleep", "36000"]),
        )  # fmt: skip
        for tool in tools:
            self.engine_run("cp", "-a", tool, f"{self.name}:/usr/bin/")
        if init:
            wait = "for _ in $(seq 3000); do systemctl is-system-running 2>/dev/null | grep -qE 'running|degraded' && exit; sleep 0.2; done; exit 1"
            self.sh(wait, root=True, patience=900)
        if user:
            self.home = f"/home/{user}"
            self.sh(f"useradd -m -s /bin/bash {user} 2>/dev/null || adduser -D {user}", root=True)
            self.bin = f"{self.home}/.local/bin"
            self.share = f"{self.home}/.local/share/upstreamer-installer"
        if setup:
            self.sh(setup, root=True)

    def engine_run(self, *args):
        done = subprocess.run([self.engine, *args], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        if done.returncode:
            raise Failed(f"{self.engine} {' '.join(args)}:\n{done.stdout.decode()}")

    def command(self, argv, env, terminal, root=False):
        env = {"INSTALLER": "/install.sh", **env}
        flags = ["--interactive", "--tty"] if terminal else []
        flags += ["--user", self.user] if self.user and not root else []
        values = [f"--env={k}={v}" for k, v in env.items() if v is not None]
        return [self.engine, "exec", *flags, *values, self.name, *argv]

    def close(self):
        subprocess.run([self.engine, "rm", "--force", "--time=0", self.name], capture_output=True)


def plain(raw):
    return ESCAPES.sub("", raw)


def settings(line):
    """What `stty -g` said, without PENDIN: macos sets it whenever line editing comes back."""
    return re.sub(r"lflag=(\w+)", lambda m: f"lflag={int(m[1], 16) & ~0x20000000:x}", line)
