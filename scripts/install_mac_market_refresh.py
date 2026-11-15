"""Install the authorized market heartbeat on the stable Mac publisher checkout."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import platform
import plistlib
import pwd
import subprocess
import tempfile

LABEL = "com.slide.market-refresh"
PATH = "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"


def identity() -> tuple[Path, str, int]:
    account = pwd.getpwuid(os.getuid())
    return Path(account.pw_dir).resolve(), account.pw_name, account.pw_uid


def agent_definition(root: Path, home: Path, user: str) -> dict:
    if root.resolve() != home / ".local/share/slide/publisher":
        raise ValueError("Use the stable Mac publisher checkout")
    python = root / ".venv/bin/python"
    worker = root / "scripts/mac_market_refresh.py"
    if not python.is_file() or not worker.is_file():
        raise ValueError("Prepare the stable checkout and virtualenv first")
    state = home / ".local/state/slide"
    return {"Label": LABEL, "ProgramArguments": ["/usr/bin/env", "-i", f"HOME={home}", f"USER={user}", f"LOGNAME={user}",
        f"PATH={PATH}", "PYTHONUNBUFFERED=1", str(python), str(worker)],
        "WorkingDirectory": str(root), "StartInterval": 300, "RunAtLoad": True,
        "ProcessType": "Background", "StandardOutPath": str(state / "market-refresh.log"),
        "StandardErrorPath": str(state / "market-refresh-error.log")}


def install(checkout: Path) -> Path:
    if platform.system() != "Darwin":
        raise ValueError("This installer requires macOS launchd")
    home, user, uid = identity()
    root = checkout.resolve()
    definition = agent_definition(root, home, user)
    # Health validates code, configured host/user and private credential before
    # any LaunchAgent is written. It uses the same cleared environment as ticks.
    subprocess.run([*definition["ProgramArguments"], "--health"], check=True, cwd=root)
    state = home / ".local/state/slide"
    state.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(state, 0o700)
    agent = home / "Library/LaunchAgents" / f"{LABEL}.plist"
    agent.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=agent.parent, prefix=f".{LABEL}-", delete=False) as file:
            temporary = Path(file.name)
            os.chmod(temporary, 0o600)
            file.write(plistlib.dumps(definition))
            file.flush()
            os.fsync(file.fileno())
        temporary.replace(agent)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    subprocess.run(["launchctl", "bootout", f"gui/{uid}", str(agent)], capture_output=True, check=False)
    subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", str(agent)], check=True)
    return agent


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        install(args.checkout)
        print(f"Installed {LABEL}. The Mac must remain awake, online and signed in. The configured activation bounds and server-side caps still apply.")
        return 0
    except Exception as error:
        print(f"Market heartbeat installation failed ({type(error).__name__}).")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
