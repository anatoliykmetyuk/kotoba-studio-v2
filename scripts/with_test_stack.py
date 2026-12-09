"""Run a command with an isolated Kotoba test stack for its lifetime."""

import argparse
import fcntl
import os
import signal
import subprocess
from contextlib import suppress
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
STOP_SIGNALS = (signal.SIGINT, signal.SIGTERM)


def interrupt(signum, _frame):
    for sig in STOP_SIGNALS:
        signal.signal(sig, signal.SIG_IGN)
    raise SystemExit(128 + signum)


def run_command(command, env):
    with subprocess.Popen(command, cwd=ROOT, env=env, start_new_session=True) as process:
        try:
            status = process.wait()
        except SystemExit as interruption:
            with suppress(ProcessLookupError):
                os.killpg(process.pid, interruption.code - 128)
            with suppress(subprocess.TimeoutExpired):
                process.wait(timeout=10)
            # A launcher can exit before the children in its process group.
            with suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGKILL)
            raise
    return status if status >= 0 else 128 - status


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stack", choices=("dev", "acceptance"))
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if not args.command:
        parser.error("provide the command to run")

    project = f"kotoba-v2-{args.stack}"
    stack_env = os.environ.copy()
    if args.stack == "dev":
        stack_env.update(KOTOBA_WORKER_TOKEN="dev-only", KOTOBA_DATA_DIR=str(ROOT / "data/docker/development"))
        compose = ["docker", "compose", "-p", project, "-f", "compose.yaml", "-f", "compose.dev.yaml"]
        start = [*compose, "up", "-d", "--wait", "--wait-timeout", "180", "neo4j"]
        stop = [*compose, "stop", "neo4j"]
    else:
        cli = ["./kotoba", "--environment", "acceptance"]
        start = [*cli, "start"]
        stop = [*cli, "stop", "--remove-containers"]

    git_dir = subprocess.check_output(
        ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=ROOT, text=True,
    ).strip()
    runtime = Path(git_dir).parent / ".runtime"
    runtime.mkdir(exist_ok=True)
    with (runtime / f"{project}.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit(f"Another managed session owns {project}.") from None

        running = subprocess.check_output(
            ["docker", "ps", "-q", "--filter", f"label=com.docker.compose.project={project}"],
            cwd=ROOT, text=True,
        )
        if running.strip():
            raise SystemExit(f"{project} is already running. Stop the existing session first.")

        for sig in STOP_SIGNALS:
            signal.signal(sig, interrupt)
        try:
            status = run_command(start, stack_env)
            if status == 0:
                status = run_command(args.command, os.environ)
        finally:
            for sig in STOP_SIGNALS:
                signal.signal(sig, signal.SIG_IGN)
            subprocess.run(stop, cwd=ROOT, env=stack_env, check=True)
    return status


if __name__ == "__main__":
    raise SystemExit(main())
