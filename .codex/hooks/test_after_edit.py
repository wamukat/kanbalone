import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile


def main():
    event = json.load(sys.stdin)
    root = subprocess.check_output(
        ["git", "rev-parse", "--show-toplevel"],
        cwd=event["cwd"],
        text=True,
    ).strip()
    with tempfile.TemporaryFile() as log:
        try:
            process = subprocess.Popen(
                ["pnpm", "test"],
                cwd=Path(root),
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            process.wait(timeout=540)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait()
            print("pnpm test timed out; verification is incomplete.", file=sys.stderr)
            return 2
        if process.returncode:
            size = log.tell()
            log.seek(max(0, size - 12000))
            print(log.read().decode(errors="replace"), file=sys.stderr)
            print("pnpm test failed; investigate before completion.", file=sys.stderr)
            return 2
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PostToolUse",
        "additionalContext": "Post-edit pnpm test passed."
    }}))
    return 0

try:
    sys.exit(main())
except (OSError, subprocess.SubprocessError, ValueError, KeyError) as error:
    print(f"Verification could not run: {error}", file=sys.stderr)
    sys.exit(2)
