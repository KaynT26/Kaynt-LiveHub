from __future__ import annotations

import os
import shlex
import subprocess
import tarfile
import tempfile
import uuid
from pathlib import Path

REMOTE_HOST = "kaynt-server-01"
REMOTE_DIRECTORY = "/var/www/live-hub"


def run(command: list[str], action: str, *, cwd: Path | None = None) -> None:
    try:
        subprocess.run(command, cwd=cwd, check=True)
    except FileNotFoundError as ex:
        raise SystemExit(f"{action} failed: command not found: {command[0]}") from ex
    except subprocess.CalledProcessError as ex:
        raise SystemExit(f"{action} failed with exit code {ex.returncode}.") from ex


def main() -> None:
    project_root = Path(__file__).resolve().parent
    frontend = project_root / "frontend"
    dist = frontend / "dist"
    deployment_id = uuid.uuid4().hex
    remote_archive = f"/tmp/kaynt-livehub-{deployment_id}.tar.gz"

    npm = "npm.cmd" if os.name == "nt" else "npm"
    run([npm, "run", "build"], "Frontend build", cwd=frontend)
    if not (dist / "index.html").is_file():
        raise SystemExit("Frontend build did not produce frontend/dist/index.html.")

    archive_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            prefix="kaynt-livehub-",
            suffix=".tar.gz",
            delete=False,
        ) as temporary_archive:
            archive_path = Path(temporary_archive.name)

        with tarfile.open(archive_path, "w:gz") as bundle:
            for entry in dist.iterdir():
                bundle.add(entry, arcname=entry.name)

        run(
            ["scp", str(archive_path), f"{REMOTE_HOST}:{remote_archive}"],
            "Upload frontend bundle",
        )

        remote_directory = shlex.quote(REMOTE_DIRECTORY)
        remote_archive_quoted = shlex.quote(remote_archive)
        remote_command = (
            f"sudo install -d -- {remote_directory} && "
            f"sudo tar -xzf {remote_archive_quoted} -C {remote_directory}; "
            f"status=$?; rm -f -- {remote_archive_quoted}; exit $status"
        )
        run(["ssh", "-t", REMOTE_HOST, remote_command], "Install frontend bundle")
        print(f"Frontend deployed to {REMOTE_HOST}:{REMOTE_DIRECTORY}")
    finally:
        if archive_path is not None:
            archive_path.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
