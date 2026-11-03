"""Execute the real dispatch fragments with offline clocks/commands; no pipeline."""
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import textwrap

import pytest

BASELINE = '689a4ce49f8e88930c2c90695bf96ba8f5b150de'
WORKFLOW = Path(__file__).parents[1] / '.github/workflows/daily.yml'
BASH = str(Path(os.environ.get('ProgramFiles', 'C:/Program Files')) / 'Git/bin/bash.exe') if os.name == 'nt' else shutil.which('bash')


def invoke(script, env, cwd):
    return subprocess.run([BASH, '--noprofile', '--norc', '-c', script],
                          env={**os.environ, **env}, cwd=cwd, capture_output=True, text=True)


@pytest.mark.parametrize('event,due,pinned', [
    ('schedule', '2026-11-04T15:41:00Z', True),
    ('schedule', '2026-11-04T22:17:00Z', True),
    ('schedule', '2026-11-04T23:41:00Z', True),
    ('schedule', '2026-11-03T15:41:00Z', False),
    ('schedule', '2026-11-05T15:41:00Z', False),
    ('schedule', '2026-11-04T14:41:00Z', False),
    ('workflow_dispatch', '2026-11-04T15:41:00Z', False),
])
def test_only_three_existing_pilot_slots_select_frozen_code(tmp_path, event, due, pinned):
    content = WORKFLOW.read_text()
    function = 'resolve_code_ref() {' + content.split('resolve_code_ref() {', 1)[1].split('\n          }', 1)[0] + '\n}'
    result = invoke(function + '\nresolve_code_ref "$DUE"',
                    {'EVENT': event, 'DUE': due, 'DISPATCHER_SHA': 'a'*40}, tmp_path)
    assert result.returncode == 0, result.stderr
    assert result.stdout == (BASELINE if pinned else 'a'*40)
    slate = content.split('\n  slate:', 1)[1]
    assert 'ref: ${{ needs.when.outputs.code_ref }}' in slate
    assert 'EXPECTED_CODE_REF: ${{ needs.when.outputs.code_ref }}' in slate


@pytest.mark.parametrize('actual', [BASELINE, 'b'*40])
def test_dispatcher_and_model_identity_stay_distinct_and_bad_checkout_stops(tmp_path, actual):
    section = WORKFLOW.read_text().split('- name: Execute one durable decision slot', 1)[1]
    run = textwrap.dedent(section.split('        run: |\n', 1)[1].split('\n      - name:', 1)[0])
    python = shlex.quote(str(Path(sys.executable)).replace('\\', '/'))
    prefix = f'''set -e
git() {{ printf '%s' "$MOCK_CHECKOUT"; }}
python() {{
  if [ "$1" = 'scripts/run_decision_slot.py' ]; then
    printf '%s' "$GITHUB_SHA" > worker-code.txt
  else
    {python} "$@"
  fi
}}
'''
    result = invoke(prefix + run, {'MODE':'', 'EVENT':'schedule', 'MOCK_CHECKOUT':actual,
                    'EXPECTED_CODE_REF':BASELINE, 'GITHUB_SHA':'a'*40,
                    'GITHUB_RUN_ID':'fixture', 'GITHUB_RUN_ATTEMPT':'1',
                    'SCHEDULED_FOR':'2026-11-04T15:41:00Z'}, tmp_path)
    if actual != BASELINE:
        assert result.returncode != 0
        assert not (tmp_path/'worker-code.txt').exists()
        assert not (tmp_path/'reports/executions').exists()
    else:
        assert result.returncode == 0, result.stderr
        assert (tmp_path/'worker-code.txt').read_text() == BASELINE
        provenance = json.loads((tmp_path/'reports/executions/dispatcher-fixture-1.json').read_text())
        assert provenance == {'GITHUB_SHA':'a'*40, 'HOOPSEDGE_CODE_COMMIT':BASELINE,
                              'SCHEDULED_FOR':'2026-11-04T15:41:00Z'}
