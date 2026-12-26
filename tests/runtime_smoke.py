"""Build both production images and exercise an isolated, offline Compose replay."""
import io
import json
import subprocess
import tarfile
import time
import uuid
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

from verify_source import verify

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests/source-records"
DATE = "2026-10-25"
PROJECT = "prad-smoke-" + uuid.uuid4().hex


def compose(*args, **kwargs):
    command = ["docker", "compose", "-p", PROJECT, "-f", "compose.yaml",
               "-f", "tests/smoke.compose.yaml", *args]
    return subprocess.run(command, cwd=ROOT, check=True, **kwargs)


def backup():
    # Deliberately stale so any accidental live refresh fails the comparison.
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w") as archive:
        for feed in ("generation", "flows", "prices", "guidance"):
            payload = json.loads((FIXTURES / f"{feed}.json").read_bytes())
            body = json.dumps({"fetchedAt": 1793577600, "payload": payload}).encode()
            name = "generation-v2" if feed == "generation" else feed
            info = tarfile.TarInfo(f"{name}-{DATE}.json.fixture.json")
            info.size = len(body)
            archive.addfile(info, io.BytesIO(body))
    return data.getvalue()


def read_day(origin):
    deadline = time.monotonic() + 40
    while True:
        try:
            with urlopen(origin + "/api/health", timeout=5) as response:
                health = json.load(response)
            break
        except (URLError, TimeoutError):
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.5)
    with urlopen(origin + "/api/ready", timeout=5) as response:
        if json.load(response) != {"status": "ok", "service": "prad-polski-ocaml"}:
            raise ValueError("The restored service is not ready")
    if health["status"] != "ok" or not health["sources"]["alerts"]:
        raise ValueError("Expected a healthy service with stale source alerts")
    with urlopen(f"{origin}/api/v1/day?date={DATE}", timeout=10) as response:
        day = json.load(response)
    if day["date"] != DATE or len(day["points"]) != 100 or len(day["sources"]) != 4:
        raise ValueError("Wrong day or incomplete replay")
    if {s["id"] for s in day["sources"]} != {"generation", "prices", "guidance", "flows"}:
        raise ValueError("Missing or duplicated source")
    for source in day["sources"]:
        if (source["error"] or not source["cached"] or source["revalidating"]
                or source["fetchedAt"] != "2026-11-02T00:00:00Z"):
            raise ValueError(f"Unexpected source edition: {source}")
    print(f"{verify(day, FIXTURES)} source comparisons passed through Nginx")
    return day["points"], day["sources"]


def main():
    try:
        compose("build")
        compose("run", "--rm", "-T", "--no-deps", "api", "sh", "-ec",
                f"mkdir /tmp/backup && tar -xf - -C /tmp/backup && "
                f"/app/archive-tool restore /tmp/backup /data {DATE}", input=backup())
        compose("up", "-d", "--wait", "--wait-timeout", "60")
        origin = "http://" + compose("port", "web", "80", stdout=subprocess.PIPE,
                                     text=True).stdout.strip()
        with urlopen(origin, timeout=10) as response:
            if b'id="root"' not in response.read():
                raise ValueError("Dashboard HTML missing")
        before = read_day(origin)
        compose("restart", "api")
        if read_day(origin) != before:
            raise ValueError("Readings or source metadata changed after restart")
    finally:
        compose("down", "--volumes", "--rmi", "local")


if __name__ == "__main__":
    main()
