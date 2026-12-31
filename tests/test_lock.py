"""Python packages are installed from uv.lock, and only from it (#86)."""

from __future__ import annotations

import os
import re
import subprocess
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCKERFILES = ("Dockerfile", "Dockerfile.prod", "Dockerfile.worker")


def _code(name: str) -> list[str]:
    return [x for x in (ROOT / name).read_text().splitlines() if not x.startswith("#")]


def _locked() -> dict[str, list[dict]]:
    packages: dict[str, list[dict]] = {}
    for package in tomllib.loads((ROOT / "uv.lock").read_text())["package"]:
        packages.setdefault(package["name"], []).append(package)
    return packages


def test_every_install_fails_on_a_stale_lock_file():
    for name in ("Makefile", *DOCKERFILES):
        syncs = [x for x in _code(name) if re.search(r"(\buv|\(UV\)) sync ", x)]
        assert syncs, f"{name} never runs uv sync"
        assert all("--locked" in x for x in syncs), syncs


def test_nothing_installs_the_project_with_pip():
    for name in ("Makefile", *DOCKERFILES):
        pip = [x for x in _code(name) if "pip install" in x and "uv==" not in x]
        assert not pip, f"{name}: {pip}"


def test_the_makefile_and_every_dockerfile_use_the_same_uv():
    version = re.search(r"^UV_VERSION := (\S+)$", (ROOT / "Makefile").read_text(), re.M)
    assert version
    for name in DOCKERFILES:
        used = re.findall(r"astral-sh/uv:([^,\s]+)", (ROOT / name).read_text())
        assert used == [version[1]], name


def test_every_image_compiles_bytecode_at_build_time():
    """uv skips it by default, and with PYTHONDONTWRITEBYTECODE every start would redo it."""
    for name in DOCKERFILES:
        assert "UV_COMPILE_BYTECODE=1" in "\n".join(_code(name)), name


def test_only_the_worker_image_installs_docling():
    for name in DOCKERFILES:
        assert any("--extra worker" in x for x in _code(name)) == (name == "Dockerfile.worker")


def test_torch_is_locked_to_the_cpu_index_with_no_cuda_packages():
    packages = _locked()
    for name in ("torch", "torchvision"):
        sources = {p["source"].get("registry") for p in packages[name]}
        assert sources == {"https://download.pytorch.org/whl/cpu"}, name
    assert not [n for n in packages if n.startswith(("nvidia-", "cuda-"))]


def test_the_lock_file_records_this_version():
    project = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]
    assert _locked()["my-reader"][0]["version"] == project["version"]


def _uv_that_make_runs(tmp_path: Path, version: str) -> str:
    """The uv `make lock` would run, with a uv of this version first on PATH."""
    fake = tmp_path / "uv"
    fake.write_text(f"#!/bin/sh\necho 'uv {version} (test)'\n")
    fake.chmod(0o755)
    env = {**os.environ, "PATH": f"{tmp_path}:{os.environ['PATH']}"}
    out = subprocess.run(
        ["make", "-n", "lock"], cwd=ROOT, env=env, capture_output=True, text=True, check=True
    ).stdout
    return re.search(r"^(\S+) lock$", out, re.M)[1]


def test_make_ignores_a_uv_on_path_that_is_too_old(tmp_path):
    """#88: uv refuses to run when it doesn't meet required-version."""
    assert _uv_that_make_runs(tmp_path, "0.12.23").endswith(".venv/.uv/bin/uv")


def test_make_uses_a_uv_on_path_that_is_new_enough(tmp_path):
    """The Hermes sandbox lets only its own uv reach PyPI."""
    for version in ("0.13.5", "0.14.0", "1.0.0"):
        assert _uv_that_make_runs(tmp_path, version) == str(tmp_path / "uv")
