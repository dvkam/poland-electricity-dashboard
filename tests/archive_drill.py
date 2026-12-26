"""Offline recovery drill using the built OCaml CLI and a single read-only server."""
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

from verify_source import verify

TESTS = Path(__file__).resolve().parent
BIN = TESTS.parent / "backend/_build/default/bin"
FIXTURES = TESTS / "source-records"
DATE = "2026-10-25"
FEEDS = ("generation", "flows", "prices", "guidance")


def archive(*args):
    return json.loads(subprocess.check_output([BIN / "archive_tool.exe", *args]))


def backup(directory):
    directory.mkdir()
    for feed in FEEDS:
        prefix = "generation-v2" if feed == "generation" else feed
        payload = json.loads((FIXTURES / f"{feed}.json").read_text())
        # Legacy envelopes are deliberately stale. Only immutable copies survive.
        for fetched in (1, 2):
            path = directory / f"{prefix}-{DATE}.json.{fetched}.000000-fixture.json"
            path.write_text(json.dumps({"fetchedAt": fetched, "payload": payload},
                                       ensure_ascii=False, separators=(",", ":")))


def check_readiness(url, directory):
    def ready():
        with urlopen(f"{url}/api/ready", timeout=5) as response:
            if json.load(response) != {"status": "ok", "service": "prad-polski-ocaml"}:
                raise ValueError("Unexpected readiness response")
    ready()
    # Only the temporary read-only replay directory is moved.
    moved = directory.with_name("disconnected")
    directory.rename(moved)
    try:
        try:
            ready()
        except HTTPError as error:
            if error.code != 503:
                raise
        else:
            raise ValueError("A disconnected archive must fail readiness")
    finally:
        moved.rename(directory)
    ready()


def replay(directory):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, ARCHIVE_READ_ONLY="1", HOST="127.0.0.1", PORT=str(port),
               DATA_DIR=str(directory), PATH="")
    with subprocess.Popen([BIN / "main.exe"], env=env, stdout=subprocess.DEVNULL) as service:
        try:
            url = f"http://127.0.0.1:{port}"
            for _ in range(100):
                if service.poll() is not None:
                    raise RuntimeError("Replay server exited during startup")
                try:
                    with urlopen(f"{url}/api/health", timeout=5) as response:
                        health = json.load(response)
                    break
                except URLError as error:
                    if not isinstance(error.reason, ConnectionRefusedError):
                        raise
                    time.sleep(0.05)
            else:
                raise TimeoutError("Replay server failed to start")
            check_readiness(url, directory)
            if health["status"] != "ok" or health["sources"]["status"] != "critical":
                raise ValueError("Stale data must alert independently of service health")
            with urlopen(f"{url}/api/v1/day?date={DATE}", timeout=5) as response:
                day = json.load(response)
            if (day["date"] != DATE or len(day["sources"]) != len(FEEDS)
                    or {s["id"] for s in day["sources"]} != set(FEEDS)):
                raise ValueError("Unexpected replay date or source inventory")
            for source in day["sources"]:
                if (source["error"] or source["revalidating"] or not source["cached"]
                        or source["fetchedAt"] != "1970-01-01T00:00:02Z"):
                    raise ValueError(f"Replay did not serve the latest saved {source['id']} edition")
            return verify(day, FIXTURES)
        finally:
            service.terminate()


def main():
    with tempfile.TemporaryDirectory() as working:
        source, target = Path(working) / "backup", Path(working) / "restored"
        backup(source)
        report = archive("report", source)
        if [feed["disk"]["duplicatePayloads"] for feed in report["feeds"]] != [1] * 4:
            raise ValueError("Expected one exact duplicate per feed")
        compacted = archive("compact", source)
        index = source / "archive-retention-index.json"
        if (compacted["duplicateFilesRemoved"] != 4
                or [entry["retrievalCount"] for entry in json.loads(index.read_text())["editions"]] != [2] * 4):
            raise ValueError("Compaction lost retrieval history")
        restored = archive("restore", source, target, DATE)
        files = {path: path.read_bytes() for path in target.iterdir()}
        total = sum(map(len, files.values()))
        if not restored["verified"] or len(files) != 4 or restored["storageBytes"] != total:
            raise ValueError("Incomplete or unverified restore")
        comparisons = replay(target)
        if files != {path: path.read_bytes() for path in target.iterdir()}:
            raise ValueError("Read-only replay modified the recovered cache")
        print(f"{DATE}: {comparisons} source comparisons passed, "
              f"{restored['restoredFiles']} feeds restored in {restored['recoverySeconds']} s, "
              f"{total} restored bytes, {compacted['bytesReclaimed']} duplicate bytes removed, "
              f"{index.stat().st_size} index bytes")


if __name__ == "__main__":
    main()
