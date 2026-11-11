"""Install the authorized UFC sampler on the stable Mac publisher checkout."""
import argparse
import getpass
import os
from pathlib import Path
import plistlib
import subprocess
p=argparse.ArgumentParser();p.add_argument('--checkout',type=Path,required=True);args=p.parse_args()
root=args.checkout.resolve();py=root/'.venv/bin/python';worker=root/'scripts/mac_ufc_forward.py'
subprocess.run([str(py),str(worker),'--health'],check=True,cwd=root)
state=Path.home()/'.local/state/slide';state.mkdir(parents=True,exist_ok=True,mode=0o700)
agent=Path.home()/'Library/LaunchAgents/com.slide.ufc-forward.plist';agent.parent.mkdir(parents=True,exist_ok=True)
arguments=['/usr/bin/env','-i',f'HOME={Path.home()}',f'USER={getpass.getuser()}',f'LOGNAME={getpass.getuser()}',
 'PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin','PYTHONUNBUFFERED=1',str(py),str(worker)]
value={'Label':'com.slide.ufc-forward','ProgramArguments':arguments,'WorkingDirectory':str(root),'StartInterval':300,'RunAtLoad':True,'ProcessType':'Background','StandardOutPath':str(state/'ufc-forward.log'),'StandardErrorPath':str(state/'ufc-forward-error.log')}
agent.write_bytes(plistlib.dumps(value));os.chmod(agent,0o600)
subprocess.run(['launchctl','bootout',f'gui/{os.getuid()}',str(agent)],capture_output=True)
subprocess.run(['launchctl','bootstrap',f'gui/{os.getuid()}',str(agent)],check=True)
print('Installed com.slide.ufc-forward. Mac must be awake, online and signed in. Activation ends December 7, 2026.')
