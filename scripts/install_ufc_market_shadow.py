"""Install only the independent, authorized UFC shadow worker on this Mac."""
import argparse
import getpass
import json
import os
from pathlib import Path
import platform
import plistlib
import subprocess


def main():
    p = argparse.ArgumentParser(); p.add_argument("--checkout", type=Path, required=True); args = p.parse_args()
    root = args.checkout.resolve(); policy = json.loads((root/"config/ufc-market-shadow-v2.json").read_text())
    if platform.node() != policy["host"] or policy["mode"] != "shadow-only" or policy["automaticPromotion"] is not False:
        raise ValueError("Authorized host and shadow-only policy required")
    py = root/".venv/bin/python"; worker = root/"scripts/ufc_market_shadow.py"
    subprocess.run([str(py), str(worker), "--register"], cwd=root, check=True)
    state = Path.home()/".local/state/slide/ufc-market-shadow"; state.mkdir(parents=True,exist_ok=True,mode=0o700)
    agent = Path.home()/"Library/LaunchAgents/com.slide.ufc-market-shadow.plist"
    command = ["/usr/bin/env", "-i", f"HOME={Path.home()}", f"USER={getpass.getuser()}", f"LOGNAME={getpass.getuser()}",
               "PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin", "PYTHONUNBUFFERED=1", "OMP_NUM_THREADS=2", "OPENBLAS_NUM_THREADS=2", str(py), str(worker)]
    settings = {"Label":"com.slide.ufc-market-shadow", "ProgramArguments":command, "WorkingDirectory":str(root),
                "StartInterval":policy["pollSeconds"], "RunAtLoad":True, "ProcessType":"Background",
                "StandardOutPath":str(state/"worker.log"), "StandardErrorPath":str(state/"worker-error.log")}
    agent.parent.mkdir(parents=True,exist_ok=True); agent.write_bytes(plistlib.dumps(settings)); os.chmod(agent,0o600)
    subprocess.run(["launchctl","bootout",f"gui/{os.getuid()}",str(agent)],capture_output=True)
    subprocess.run(["launchctl","bootstrap",f"gui/{os.getuid()}",str(agent)],check=True)
    print("Installed independent UFC market shadow worker. No incumbent or odds cadence changes. Mac must remain awake, online and signed in.")


if __name__ == "__main__": main()
