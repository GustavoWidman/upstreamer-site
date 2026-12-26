"""A stand-in for github's releases of upstreamer, for install.sh's tests.

    host.py <directory of releases> <older> <newest> <port>

The directory holds <version>/<files of the release>, for those two. The first part of a path picks how the
stand-in behaves, so scenarios that run at the same time don't share any state:

    http://127.0.0.1:<port>/corrupt/releases/latest
"""

import hashlib
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PLATFORMS = ("x86_64-linux", "aarch64-linux", "aarch64-darwin")

# Made-up programs, newer than every real one, for what no release does. Each is a script that
# answers like the program: 99.1.0 only that, 99.2.0 rejects every config, 99.3.0 can't take over
# from a running one, and 99.4.0 does not run at all.
PROGRAM = """#!/bin/sh
# {pad}
[ {version} != 99.4.0 ] || {{ echo "Illegal instruction" >&2; exit 132; }}
case $1 in
  --version) echo "upstreamer {version}" ;;
  example) echo "version = 1" ;;
  check)
    [ {version} != 99.2.0 ] || {{ echo "/sites/0/routes/0: unknown step \\"respond\\" (line 9)"; exit 1; }}
    echo "ok: 1 site" ;;
  # what asks the running proxy is the program before this one, so that its answer is the real one
  reload) exec "${{0%/*}}"/.upstreamer.*.old "$@" ;;
  *) echo "upstreamer {version} was asked to $1" >&2; exit 1 ;;
esac
"""
MADE_UP = {
    version: PROGRAM.format(version=version, pad="x" * 300_000).encode()
    for version in ("99.1.0", "99.2.0", "99.3.0", "99.4.0")
}
NEWEST = {
    "future": "99.1.0",
    "rejects": "99.2.0",
    "stays": "99.3.0",
    "broken": "99.4.0",
}
# A release from before there were programs to download.
BARE = "0.12.0"


# What some scenarios answer instead of a release's list of checksums; none is there for the empty one.
PAGE = b"<!DOCTYPE html>\n<html><title>welcome</title>sign in to use this network</html>\n"
LISTS = {
    "portal-for-files": PAGE,
    "unreadable": b"\x00\x01 no list\n",
    "unlisted": b"",
    "elsewhere": f"{'0' * 64}  upstreamer-riscv64-linux\n".encode(),
}


class held:
    """A scenario whose program stops halfway through its download, until `go` is called."""

    all = {}

    def __init__(self, scenario):
        self.name = f"{scenario}-{uuid.uuid4().hex}"
        self.halfway, self.goes_on = threading.Event(), threading.Event()
        self.all[self.name] = self
        self.go = self.goes_on.set

    def wait(self):
        if not self.halfway.wait(300):
            raise TimeoutError("nobody began the download")

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.go()


def number(version):
    return tuple(int(part) for part in version.split("."))


class Host(BaseHTTPRequestHandler):
    releases: Path
    older: str
    newest: str

    def log_message(self, *_):
        pass

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        _, name, *rest = self.path.split("/")
        self.hold = held.all.get(name)
        scenario = name.split("-")[0] if self.hold else name
        newest = self.older if scenario == "older" else NEWEST.get(scenario, self.newest)
        known = [v for v in (BARE, self.older, self.newest, *MADE_UP) if number(v) <= number(newest)]
        match rest:
            case _ if scenario == "portal":
                self.answer(200, PAGE)
            case ["releases", "download", _, "SHA256SUMS"] if scenario in LISTS:
                content = LISTS[scenario]
                self.answer(200 if content else 404, content)
            case ["releases", "latest"]:
                if scenario == "down":
                    return self.answer(503, b"busy")
                self.send_response(302)
                host = self.headers["Host"]
                self.send_header("Location", f"http://{host}/{name}/releases/tag/v{newest}")
                self.send_header("Content-Length", "0")
                self.end_headers()
            case ["releases", "tag", tag] if tag[1:] in known:
                self.answer(200, b"a page")
            case ["releases.atom"]:
                if scenario == "nolist":
                    return self.answer(429, b"slow down")
                self.answer(200, feed(reversed(known)))
            case ["releases", "download", tag, name] if tag[1:] in known:
                self.file(scenario, tag[1:], name)
            case _:
                self.answer(404, b"Not Found")

    def file(self, scenario, version, name):
        if version in MADE_UP:
            content = MADE_UP[version]
            if name == "SHA256SUMS":
                digest = hashlib.sha256(content).hexdigest()
                content = "".join(f"{digest}  upstreamer-{p}\n" for p in PLATFORMS).encode()
        else:
            path = self.releases / version / name
            if not path.is_file():
                return self.answer(404, b"Not Found")
            content = path.read_bytes()
        if name == "SHA256SUMS":
            return self.answer(200, content)
        if scenario == "corrupt":
            content = content[:-1] + bytes([content[-1] ^ 1])
        self.answer(200, content, cut=scenario == "cut", slow=scenario == "slow", hold=self.hold)

    def answer(self, status, content, cut=False, slow=False, hold=None):
        self.send_response(status)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        if self.command == "HEAD":
            return
        if cut:
            content = content[: len(content) // 2]
        if hold:
            self.wfile.write(content[: len(content) // 2])
            hold.halfway.set()
            hold.goes_on.wait()
            content = content[len(content) // 2 :]
        step = max(len(content) // 30, 1) if slow else len(content) or 1
        for start in range(0, len(content), step):
            self.wfile.write(content[start : start + step])
            if slow:
                time.sleep(0.1)


def feed(versions):
    entries = "".join(
        f"""  <entry>
    <id>tag:github.com,2008:Repository/1/v{v}</id>
    <updated>2027-01-{number + 1:02}T21:55:54Z</updated>
    <title>upstreamer v{v}</title>
  </entry>
"""
        for number, v in enumerate(versions)
    )
    head = "<feed>\n  <id>tag:github.com,2008:releases</id>\n  <updated>2027-01-01T00:00:00Z</updated>\n"
    return f"{head}{entries}</feed>\n".encode()


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128

    def handle_error(self, request, client_address):
        # a client that went away is what some scenarios are about
        pass


def start(releases, older, newest, port=0, address="127.0.0.1"):
    Host.releases, Host.older, Host.newest = Path(releases), older, newest
    return Server((address, port), Host)


if __name__ == "__main__":
    start(*sys.argv[1:4], int(sys.argv[4])).serve_forever()
