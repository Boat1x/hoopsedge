import importlib.util
import io
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import plistlib
import subprocess
from types import SimpleNamespace
import urllib.error
import urllib.request

import pytest


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).parents[1] / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


worker = load_script("mac_market_refresh")
installer = load_script("install_mac_market_refresh")
SHA = "a" * 40
NOW = datetime(2026, 11, 15, 20, tzinfo=timezone.utc)


@pytest.fixture
def publisher(tmp_path, monkeypatch):
    home = tmp_path / "home"
    root = home / ".local/share/slide/publisher"
    (root / "config").mkdir(parents=True)
    (root / "scripts").mkdir()
    (root / ".venv/bin").mkdir(parents=True)
    (root / ".venv/bin/python").touch()
    (root / "scripts/mac_market_refresh.py").touch()
    config = {"activation": {"host": "approved.local", "user": "publisher", "start": (NOW - timedelta(days=1)).isoformat(), "end": (NOW + timedelta(days=1)).isoformat()}}
    (root / "config/execution.json").write_text(json.dumps(config))
    token = home / ".config/slide/publisher-token"
    token.parent.mkdir(parents=True)
    token.write_text("scoped-publisher-secret\n")
    token.chmod(0o600)
    for module in [worker, installer]:
        monkeypatch.setattr(module, "identity", lambda: (home, "publisher", os.getuid()))
    monkeypatch.setattr(worker, "ROOT", root)
    monkeypatch.setattr(worker.platform, "node", lambda: "approved.local")
    monkeypatch.setattr(installer.platform, "system", lambda: "Darwin")
    monkeypatch.setattr(worker, "verified_commit", lambda path: SHA)
    monkeypatch.setattr(worker, "datetime", type("Clock", (), {"now": staticmethod(lambda zone: NOW), "fromisoformat": staticmethod(datetime.fromisoformat)}))
    # The worker intentionally clears its process environment. Isolate that
    # mutation from pytest and all other tests in this shared process.
    monkeypatch.setattr(worker.os, "environ", {"ODDS_API_KEY": "do-not-forward", "GITHUB_SHA": "other", "HTTPS_PROXY": "untrusted"})
    requests = []
    monkeypatch.setattr(worker, "request_server", lambda action, credential: requests.append((action, credential)) or {"status": "ok", "results": []})
    return SimpleNamespace(home=home, root=root, token=token, config=config, requests=requests)


def set_activation(publisher, **changes):
    publisher.config["activation"].update(changes)
    (publisher.root / "config/execution.json").write_text(json.dumps(publisher.config))


def test_tick_one_request_private_atomic_health_and_clean_environment(publisher):
    result = worker.run()
    assert publisher.requests == [("tick", "scoped-publisher-secret")]
    assert result["codeCommit"] == SHA
    assert result["checkedAt"] == NOW.isoformat()
    state = publisher.home / ".local/state/slide"
    receipt = state / "market-refresh-health.json"
    assert json.loads(receipt.read_text()) == result
    assert receipt.stat().st_mode & 0o777 == 0o600
    assert state.stat().st_mode & 0o777 == 0o700
    assert (state / "market-refresh.lock").stat().st_mode & 0o777 == 0o600
    assert not list(state.glob(".market-refresh-*"))
    assert dict(worker.os.environ) == {"HOME": str(publisher.home), "USER": "publisher", "LOGNAME": "publisher", "PATH": worker.PATH, "PYTHONUNBUFFERED": "1", "HOOPSEDGE_HOME": str(publisher.root)}


@pytest.mark.parametrize("start,end,status", [
    (NOW + timedelta(seconds=1), NOW + timedelta(days=1), "activation-pending"),
    (NOW - timedelta(days=1), NOW, "activation-expired"),
])
def test_tick_never_collects_outside_activation(publisher, start, end, status):
    set_activation(publisher, start=start.isoformat(), end=end.isoformat())
    publisher.token.unlink()  # Not even a credential is required to report expiry.
    assert worker.run()["status"] == status
    assert publisher.requests == []


def test_start_boundary_is_inclusive_and_health_allowed_after_expiry(publisher):
    set_activation(publisher, start=NOW.isoformat())
    assert worker.run()["action"] == "tick"
    set_activation(publisher, start=(NOW - timedelta(days=2)).isoformat(), end=NOW.isoformat())
    assert worker.run("health")["action"] == "health"
    assert [request[0] for request in publisher.requests] == ["tick", "health"]


@pytest.mark.parametrize("changes", [
    {"host": "other.local"}, {"user": "other"},
    {"start": "2026-11-14T00:00:00"}, {"end": "2026-11-16T00:00:00"},
    {"end": "2026-11-14T00:00:00+00:00"}, {"start": "not-a-date"},
])
def test_invalid_activation_never_reaches_server(publisher, changes):
    set_activation(publisher, **changes)
    with pytest.raises((ValueError, TypeError)):
        worker.run()
    assert publisher.requests == []


def test_wrong_checkout_fails_before_remote_request(publisher, monkeypatch):
    monkeypatch.setattr(worker, "ROOT", publisher.home / "Documents/Slide")
    with pytest.raises(ValueError, match="stable"):
        worker.run()
    assert publisher.requests == []


def test_existing_lock_does_not_call_server_or_overwrite_health(publisher):
    state = publisher.home / ".local/state/slide"
    state.mkdir(parents=True)
    (state / "market-refresh-health.json").write_text('{"status":"prior"}')
    with (state / "market-refresh.lock").open("a") as lock:
        worker.fcntl.flock(lock, worker.fcntl.LOCK_EX | worker.fcntl.LOCK_NB)
        assert worker.run() == {"status": "already-running"}
    assert publisher.requests == []
    assert json.loads((state / "market-refresh-health.json").read_text()) == {"status": "prior"}


@pytest.mark.parametrize("mode", [0o644, 0o640, 0o400, 0o700])
def test_token_requires_exact_private_mode(publisher, mode):
    publisher.token.chmod(mode)
    with pytest.raises(ValueError, match="0600"):
        worker.run()
    assert publisher.requests == []


def test_token_refuses_symlink_or_wrong_owner(publisher):
    assert worker.read_token(publisher.home, os.getuid()) == "scoped-publisher-secret"
    with pytest.raises(ValueError, match="owned"):
        worker.read_token(publisher.home, os.getuid() + 1)
    actual = publisher.token.with_name("actual-token")
    publisher.token.rename(actual)
    publisher.token.symlink_to(actual)
    with pytest.raises(ValueError, match="regular"):
        worker.read_token(publisher.home, os.getuid())


@pytest.mark.parametrize("value", ["", "  \n", "secret\nsecond-header", "x" * 16_385])
def test_token_rejects_empty_multiline_and_oversize(publisher, value):
    publisher.token.write_text(value)
    with pytest.raises(ValueError, match="credential"):
        worker.read_token(publisher.home, os.getuid())


def test_blocked_server_receipt_is_preserved_without_local_retry(publisher, monkeypatch):
    calls = []
    blocked = {"status": "degraded", "results": [{"sport": "NBA", "status": "daily-cap-reached"}]}
    monkeypatch.setattr(worker, "request_server", lambda *args: calls.append(args) or blocked)
    assert worker.run()["server"] == blocked
    assert len(calls) == 1


def test_failures_are_sanitized_and_never_retried(publisher, monkeypatch, capsys):
    calls = []
    def lost_response(*args):
        calls.append(args)
        raise TimeoutError("lost response with scoped-publisher-secret")
    monkeypatch.setattr(worker, "request_server", lost_response)
    assert worker.main([]) == 1
    assert len(calls) == 1
    assert json.loads(capsys.readouterr().out) == {"status": "failed", "errorType": "TimeoutError"}


def test_health_cli_uses_health_action_only(publisher, capsys):
    assert worker.main(["--health"]) == 0
    assert publisher.requests == [("health", "scoped-publisher-secret")]
    assert json.loads(capsys.readouterr().out)["action"] == "health"


def test_transport_has_exact_fixed_endpoint_single_post_timeout_and_no_redirects(monkeypatch):
    calls = []
    def open_request(request, *, timeout):
        calls.append((request, timeout))
        return io.BytesIO(b'{"status":"ok"}')
    def opener(handler):
        assert isinstance(handler, worker.NoRedirect)
        return SimpleNamespace(open=open_request)
    monkeypatch.setattr(worker.urllib.request, "build_opener", opener)
    assert worker.request_server("tick", "scoped-token") == {"status": "ok"}
    assert len(calls) == 1
    request, timeout = calls[0]
    assert request.full_url == "https://hoopsedge.vercel.app/api/publisher/markets"
    assert request.get_method() == "POST"
    assert json.loads(request.data) == {"action": "tick"}
    assert request.get_header("X-hoopsedge-token") == "scoped-token"
    assert request.get_header("Content-type") == "application/json"
    assert timeout == 200
    for status in [301, 302, 303, 307, 308]:
        with pytest.raises(urllib.error.HTTPError):
            worker.NoRedirect().redirect_request(request, None, status, "redirect", {}, "https://untrusted.example")


@pytest.mark.parametrize("body", [b"[]", b"invalid", b"x" * 1_048_577])
def test_transport_rejects_invalid_or_excessive_response(monkeypatch, body):
    monkeypatch.setattr(worker.urllib.request, "build_opener", lambda handler: SimpleNamespace(open=lambda *args, **kwargs: io.BytesIO(body)))
    with pytest.raises(ValueError):
        worker.request_server("tick", "token")


def test_transport_lost_response_is_not_retried(monkeypatch):
    calls = []
    def fail(*args, **kwargs):
        calls.append(args)
        raise TimeoutError("No response")
    monkeypatch.setattr(worker.urllib.request, "build_opener", lambda handler: SimpleNamespace(open=fail))
    with pytest.raises(TimeoutError):
        worker.request_server("tick", "token")
    assert len(calls) == 1


@pytest.mark.parametrize("commit,dirty,tracked", [
    ("abc", "", True), ("G" * 40, "", True),
    (SHA, " M config/execution.json", True), (SHA, "", False),
])
def test_unverified_or_dirty_source_is_rejected(tmp_path, monkeypatch, commit, dirty, tracked):
    def git(args, **kwargs):
        assert kwargs["cwd"] == tmp_path
        if args[1] == "rev-parse":
            return SimpleNamespace(stdout=commit)
        if args[1] == "status":
            assert args[2:] == ["--porcelain", "--untracked-files=no"]
            return SimpleNamespace(stdout=dirty)
        if not tracked:
            raise subprocess.CalledProcessError(1, args)
        return SimpleNamespace(stdout="")
    monkeypatch.setattr(worker.subprocess, "run", git)
    with pytest.raises((ValueError, subprocess.CalledProcessError)):
        worker.verified_commit(tmp_path)


def test_verified_commit_requires_both_workers_and_config_tracked(tmp_path, monkeypatch):
    calls = []
    def git(args, **kwargs):
        calls.append(args)
        return SimpleNamespace(stdout=SHA if args[1] == "rev-parse" else "")
    monkeypatch.setattr(worker.subprocess, "run", git)
    assert worker.verified_commit(tmp_path) == SHA
    assert calls[-1] == ["git", "ls-files", "--error-unmatch", "scripts/mac_market_refresh.py", "scripts/install_mac_market_refresh.py", "config/execution.json"]


def test_installer_preflights_health_before_private_launch_agent_and_clears_env(publisher, monkeypatch):
    calls = []
    def run(args, **kwargs):
        calls.append((args, kwargs))
        if len(calls) == 1:
            assert not (publisher.home / "Library/LaunchAgents/com.slide.market-refresh.plist").exists()
        return SimpleNamespace(returncode=0)
    monkeypatch.setattr(installer.subprocess, "run", run)
    agent = installer.install(publisher.root)
    value = plistlib.loads(agent.read_bytes())
    assert value["Label"] == "com.slide.market-refresh"
    assert value["StartInterval"] == 300
    assert value["RunAtLoad"] is True
    assert "KeepAlive" not in value and "EnvironmentVariables" not in value
    assert value["ProgramArguments"][:2] == ["/usr/bin/env", "-i"]
    assert value["ProgramArguments"][-2:] == [str(publisher.root / ".venv/bin/python"), str(publisher.root / "scripts/mac_market_refresh.py")]
    assert all("TOKEN" not in argument and "ODDS_API_KEY" not in argument for argument in value["ProgramArguments"])
    assert calls[0][0] == [*value["ProgramArguments"], "--health"]
    assert calls[0][1] == {"check": True, "cwd": publisher.root}
    assert [call[0][1] for call in calls[1:]] == ["bootout", "bootstrap"]
    assert agent.stat().st_mode & 0o777 == 0o600
    assert Path(value["StandardOutPath"]).name == "market-refresh.log"
    assert not list(agent.parent.glob(".com.slide.market-refresh-*"))


def test_installer_does_not_mutate_launch_agents_when_health_fails(publisher, monkeypatch):
    calls = []
    def fail(args, **kwargs):
        calls.append(args)
        raise subprocess.CalledProcessError(1, args)
    monkeypatch.setattr(installer.subprocess, "run", fail)
    with pytest.raises(subprocess.CalledProcessError):
        installer.install(publisher.root)
    assert len(calls) == 1
    assert calls[0][-1] == "--health"
    assert not (publisher.home / "Library/LaunchAgents").exists()


def test_installer_rejects_nonmac_wrong_checkout_and_missing_venv(publisher, monkeypatch):
    monkeypatch.setattr(installer.platform, "system", lambda: "Linux")
    with pytest.raises(ValueError, match="macOS"):
        installer.install(publisher.root)
    with pytest.raises(ValueError, match="stable"):
        installer.agent_definition(publisher.home / "Documents/Slide", publisher.home, "publisher")
    (publisher.root / ".venv/bin/python").unlink()
    with pytest.raises(ValueError, match="virtualenv"):
        installer.agent_definition(publisher.root, publisher.home, "publisher")
