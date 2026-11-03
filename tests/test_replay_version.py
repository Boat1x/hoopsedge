"""Historical artifacts must never silently acquire a newer simulator version."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest


def replay_module():
    path = Path(__file__).resolve().parents[1] / "scripts/replay_forward.py"
    spec = importlib.util.spec_from_file_location("exposure_replay_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_old_serialized_params_do_not_inherit_new_allocator_default():
    from hoopsedge.model.exposure import EXPOSURE_VERSION

    class LegacyParams:
        exposure_version = EXPOSURE_VERSION

    params = LegacyParams()
    assert params.exposure_version == EXPOSURE_VERSION
    assert "exposure_version" not in vars(params)
    with pytest.raises(RuntimeError, match="separate checkout of archived code original-commit"):
        replay_module().require_replay_version(params, {"code": {"commit": "original-commit"}})


def test_recorded_current_version_accepted_and_unknown_version_rejected():
    from hoopsedge.model.exposure import EXPOSURE_VERSION
    module = replay_module()
    module.require_replay_version(SimpleNamespace(exposure_version=EXPOSURE_VERSION), {})
    with pytest.raises(RuntimeError, match="Do not upgrade or overwrite"):
        module.require_replay_version(SimpleNamespace(exposure_version="unknown-future-version"), {})


def test_exposure_helper_changes_material_recipe_independently(monkeypatch):
    from hoopsedge.live import material
    before = material.recipe()
    assert "model/exposure.py" in before["source_hashes"]
    original = material.file_hash
    monkeypatch.setattr(material, "file_hash", lambda path:
                        "changed-helper-fixture" if path.as_posix().endswith("model/exposure.py") else original(path))
    after = material.recipe()
    assert after != before
    assert after["source_hashes"]["model/sim.py"] == before["source_hashes"]["model/sim.py"]
