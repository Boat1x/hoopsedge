"""Install the approved Mac schedule against a clean, stable checkout outside Documents."""
import argparse
import getpass
import os
from pathlib import Path
import plistlib
import subprocess
import sys
p=argparse.ArgumentParser();p.add_argument('--checkout',type=Path,required=True);args=p.parse_args()
root=args.checkout.resolve();py=root/'.venv/bin/python';worker=root/'scripts/mac_publisher.py'
if not py.exists()or not worker.exists():raise SystemExit('Prepare the stable checkout and virtualenv first')
subprocess.run([str(py),str(worker),'--health'],check=True,cwd=root)
state=Path.home()/'.local/state/slide';state.mkdir(parents=True,exist_ok=True,mode=0o700)
agent=Path.home()/'Library/LaunchAgents/com.slide.publisher.plist';agent.parent.mkdir(parents=True,exist_ok=True)
# Clear launchd's inherited desktop environment before Python imports anything.
# Only explicit non-secret OS settings and the scoped credential loaded by the worker survive.
arguments=['/usr/bin/env','-i',f'HOME={Path.home()}',f'USER={getpass.getuser()}',f'LOGNAME={getpass.getuser()}',
 'PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin','PYTHONUNBUFFERED=1',str(py),str(worker)]
# This scheduled publisher has a five-minute publication target. Background
# priority can heavily throttle Python imports, cached data reads and computation.
# Standard keeps normal system limits without requesting interactive priority.
value={'Label':'com.slide.publisher','ProgramArguments':arguments,'WorkingDirectory':str(root),
 'StartInterval':60,'RunAtLoad':True,'ProcessType':'Standard','StandardOutPath':str(state/'publisher.log'),
 'StandardErrorPath':str(state/'publisher-error.log'),'EnvironmentVariables':{'PATH':'/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin','PYTHONUNBUFFERED':'1'}}
agent.write_bytes(plistlib.dumps(value));os.chmod(agent,0o600)
subprocess.run(['launchctl','bootout',f'gui/{os.getuid()}',str(agent)],capture_output=True)
subprocess.run(['launchctl','bootstrap',f'gui/{os.getuid()}',str(agent)],check=True)
print('Installed com.slide.publisher. Mac must be awake, online and signed in. No wake or sleep settings changed.')
