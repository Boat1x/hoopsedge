"""Install the approved Mac schedule against a clean, stable checkout outside Documents."""
import argparse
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
value={'Label':'com.slide.publisher','ProgramArguments':[str(py),str(worker)],'WorkingDirectory':str(root),
 'StartInterval':60,'RunAtLoad':True,'ProcessType':'Background','StandardOutPath':str(state/'publisher.log'),
 'StandardErrorPath':str(state/'publisher-error.log'),'EnvironmentVariables':{'PATH':'/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin','PYTHONUNBUFFERED':'1'}}
agent.write_bytes(plistlib.dumps(value));os.chmod(agent,0o600)
subprocess.run(['launchctl','bootout',f'gui/{os.getuid()}',str(agent)],capture_output=True)
subprocess.run(['launchctl','bootstrap',f'gui/{os.getuid()}',str(agent)],check=True)
print('Installed com.slide.publisher. Mac must be awake, online and signed in. No wake or sleep settings changed.')
