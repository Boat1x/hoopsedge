"""Run all optional architecture invariants in a fresh native-library process.

PyTorch and the core application's LightGBM load different OpenMP runtimes on
Apple Silicon. Mixing active thread pools segfaults inside libomp; a process
boundary preserves the full checks without changing model numerical settings.
"""
import importlib.util
from pathlib import Path
import subprocess
import sys

import pytest


def test_architecture_invariants_in_isolated_process():
    missing = [name for name in ["torch", "catboost", "tabm", "rtdl_num_embeddings", "statsmodels"] if importlib.util.find_spec(name) is None]
    if missing:
        pytest.skip("Optional architecture research dependencies missing: " + ", ".join(missing))
    root = Path(__file__).resolve().parents[1]
    result = subprocess.run([sys.executable, str(root / "scripts/ufc/architecture_research/check_invariants.py"), "-v"],
                            cwd=root, text=True, capture_output=True, timeout=120)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Ran 6 tests" in result.stderr
