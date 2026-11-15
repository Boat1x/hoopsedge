"""Five-minute market heartbeat; the server owns scheduling and paid-request caps.

One invocation makes at most one authenticated request. A lost response is never
retried here: the server retains its claim for any attempted paid collection.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import platform
import pwd
import stat
import subprocess
import tempfile
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
URL = "https://hoopsedge.vercel.app/api/publisher/markets"
PATH = "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
REQUEST_TIMEOUT = 200


def identity() -> tuple[Path, str, int]:
    account = pwd.getpwuid(os.getuid())
    return Path(account.pw_dir).resolve(), account.pw_name, account.pw_uid


def stable_checkout(root: Path, home: Path) -> Path:
    approved = home / ".local/share/slide/publisher"
    if root.resolve() != approved:
        raise ValueError("Use the stable Mac publisher checkout")
    return approved


def clean_environment(root: Path, home: Path, user: str) -> None:
    # launchd also uses env -i. Keep direct invocations from forwarding shell
    # credentials, proxy overrides, provider keys or an inherited CI identity.
    os.environ.clear()
    os.environ.update(HOME=str(home), USER=user, LOGNAME=user, PATH=PATH,
                      PYTHONUNBUFFERED="1", HOOPSEDGE_HOME=str(root))


def verified_commit(root: Path) -> str:
    # Same committed-source contract as run_decision_slot. This heartbeat stays
    # standard-library-only and does not import any model or provider client.
    def git(*args: str) -> str:
        return subprocess.run(["git", *args], cwd=root, check=True,
                              capture_output=True, text=True).stdout.strip()
    commit = git("rev-parse", "HEAD")
    if len(commit) != 40 or any(char not in "0123456789abcdef" for char in commit):
        raise ValueError("Verified full code commit required")
    if git("status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Worker requires clean committed source and configuration")
    git("ls-files", "--error-unmatch", "scripts/mac_market_refresh.py",
        "scripts/install_mac_market_refresh.py", "config/execution.json")
    return commit


def activation(root: Path, host: str, user: str) -> tuple[datetime, datetime]:
    config = json.loads((root / "config/execution.json").read_text(encoding="utf-8-sig"))
    approved = config.get("activation")
    if not isinstance(approved, dict) or approved.get("host") != host or approved.get("user") != user:
        raise ValueError("Unapproved publisher host or user")
    start = datetime.fromisoformat(approved["start"])
    end = datetime.fromisoformat(approved["end"])
    if start.tzinfo is None or end.tzinfo is None or start >= end:
        raise ValueError("A bounded timezone-aware activation is required")
    return start, end


def read_token(home: Path, uid: int) -> str:
    token_file = home / ".config/slide/publisher-token"
    metadata = token_file.lstat()
    if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != uid or stat.S_IMODE(metadata.st_mode) != 0o600:
        raise ValueError("Publisher credential must be an owned regular file with mode 0600")
    if metadata.st_size > 16_384:
        raise ValueError("Invalid publisher credential")
    token = token_file.read_text().strip()
    if not token or "\r" in token or "\n" in token:
        raise ValueError("Invalid publisher credential")
    return token


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        # A redirect must not replay a tick or forward the scoped credential.
        raise urllib.error.HTTPError(request.full_url, code, "Redirect refused", headers, response)


def request_server(action: str, token: str) -> dict:
    request = urllib.request.Request(URL, data=json.dumps({"action": action}).encode(),
        headers={"content-type": "application/json", "x-hoopsedge-token": token}, method="POST")
    opener = urllib.request.build_opener(NoRedirect())
    with opener.open(request, timeout=REQUEST_TIMEOUT) as response:
        raw = response.read(1_048_577)
    if len(raw) > 1_048_576:
        raise ValueError("Unexpected publisher response size")
    result = json.loads(raw)
    if not isinstance(result, dict):
        raise ValueError("Unexpected publisher response")
    return result


def write_health(state: Path, result: dict) -> None:
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=state,
                                         prefix=".market-refresh-", delete=False) as file:
            temporary = Path(file.name)
            os.chmod(temporary, 0o600)
            json.dump(result, file)
            file.flush()
            os.fsync(file.fileno())
        temporary.replace(state / "market-refresh-health.json")
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def run(action: str = "tick") -> dict:
    if action not in {"tick", "health"}:
        raise ValueError("Unsupported heartbeat action")
    home, user, uid = identity()
    root = stable_checkout(ROOT, home)
    clean_environment(root, home, user)
    start, end = activation(root, platform.node(), user)
    commit = verified_commit(root)
    now = datetime.now(timezone.utc)
    state = home / ".local/state/slide"
    state.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(state, 0o700)
    with (state / "market-refresh.lock").open("a") as lock:
        os.chmod(state / "market-refresh.lock", 0o600)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {"status": "already-running"}
        if action == "tick" and not start <= now < end:
            result = {"status": "activation-pending" if now < start else "activation-expired",
                      "checkedAt": now.isoformat(), "activationStart": start.isoformat(), "activationEnd": end.isoformat()}
        else:
            result = {"action": action, "checkedAt": now.isoformat(), "codeCommit": commit,
                      "activationEnd": end.isoformat(), "server": request_server(action, read_token(home, uid))}
        write_health(state, result)
        return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--health", action="store_true", help="Read server health without requesting a collection")
    args = parser.parse_args(argv)
    try:
        print(json.dumps(run("health" if args.health else "tick")), flush=True)
        return 0
    except Exception as error:
        # Request URLs, headers and exception messages can contain credentials.
        print(json.dumps({"status": "failed", "errorType": type(error).__name__}), flush=True)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
