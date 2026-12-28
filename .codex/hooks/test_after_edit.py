"""Record Codex edits and verify the current sources in a Git worktree."""

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
from datetime import datetime, timezone
import fcntl
import hashlib
from itertools import groupby, islice
import json
import os
from pathlib import Path
import re
import signal
import stat
import subprocess
import sys
import tempfile


RECEIPT = "kanbalone-verification.json"
DIRECTORY_FLAGS = os.O_DIRECTORY | getattr(os, "O_PATH", getattr(os, "O_SEARCH", os.O_RDONLY))
FULL_CHECK = ["pnpm", "check"]
PATCH_HEADER = re.compile(r"\*\*\* (Add File|Update File|Delete File|Move to): (.+)")
CODE_MARKUP = re.compile(
    rb"`|^[ \t]*~{3}|^(?: {4}|\t)[ \t]*\S|<(?:pre|code|script)\b",
    re.MULTILINE | re.IGNORECASE,
)


def now():
    return datetime.now(timezone.utc).isoformat()


def git(cwd, *args, check=True):
    return subprocess.run(
        ["git", *args], cwd=cwd, capture_output=True, check=check,
        env={**os.environ, "LC_ALL": "C"},
    )


def root_at(directory):
    while not directory.is_dir() and directory != directory.parent:
        directory = directory.parent
    result = git(directory, "rev-parse", "--show-toplevel", check=False)
    if result.returncode:
        if b"not a git repository" in result.stderr:
            return None
        raise ValueError("Git could not resolve the affected worktree.")
    return Path(os.fsdecode(result.stdout.rstrip(b"\n"))).resolve()


def receipt_path(root):
    git_dir = git(root, "rev-parse", "--absolute-git-dir").stdout.rstrip(b"\n")
    return Path(os.fsdecode(git_dir)) / RECEIPT


@contextmanager
def lock(receipt, suffix=".lock", blocking=True):
    with receipt.with_name(receipt.name + suffix).open("a") as handle:
        operation = fcntl.LOCK_EX if blocking else fcntl.LOCK_EX | fcntl.LOCK_NB
        fcntl.flock(handle, operation)
        yield


def read_receipt(path):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return {}


def write_receipt(path, receipt):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as output:
        temporary = Path(output.name)
        try:
            json.dump(receipt, output, indent=2)
            output.write("\n")
            output.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def patch_paths(event):
    if not isinstance(event, dict) or event.get("tool_name") != "apply_patch":
        return None
    payload = event.get("tool_input")
    command = payload.get("command") if isinstance(payload, dict) else None
    if not isinstance(command, str):
        return None
    lines = command.strip().split("\n")
    if lines[0].rstrip("\r") != "*** Begin Patch" or lines[-1] != "*** End Patch":
        return None
    paths = []
    previous = None
    for raw_line in lines[1:-1]:
        line = raw_line.rstrip("\r")
        header = PATCH_HEADER.fullmatch(line)
        if header:
            operation, path = header.groups()
            if path != path.strip() or "\0" in path or (operation == "Move to" and previous != "Update File"):
                return None
            paths.append(Path(path))
            previous = operation
        elif line == "*** End of File" or line.startswith(("+", "-", " ", "@@")) or not line:
            previous = None
        else:
            return None
    return paths or None


def record_edit(root, paths, unknown=False):
    path = receipt_path(root)
    with lock(path):
        receipt = read_receipt(path)
        receipt.update(
            state="pending", updated_at=now(), cwd=str(root),
            paths=sorted(set(receipt.get("paths", [])) | set(paths)),
            unknown_scope=unknown or receipt.get("unknown_scope", False),
        )
        write_receipt(path, receipt)


def record_hook():
    event = json.load(sys.stdin)
    if isinstance(event, dict) and event.get("tool_target_is_remote"):
        return hook_message("Remote edit scope unconfirmed locally. Verify in the affected remote worktree.")
    paths = patch_paths(event)
    cwd = event.get("cwd") if isinstance(event, dict) else None
    if not isinstance(cwd, str) or not Path(cwd).is_absolute():
        paths = None
        cwd = None
    if paths is None:
        root = root_at(Path(cwd)) if cwd else None
        if root:
            record_edit(root, [], unknown=True)
        return hook_message(
            "Edit scope unconfirmed. Confirm the affected worktree(s) and run PR verification there."
        )

    by_root = defaultdict(set)
    outside = set()
    for path in paths:
        path = Path(cwd) / path
        # Resolve directory aliases but keep the leaf name for deletes and moves.
        location = path.parent.resolve() / path.name
        locations = {location}
        if location.is_symlink():
            locations.add(location.resolve())
        for location in locations:
            root = root_at(location.parent)
            if root is None:
                outside.add(location)
            else:
                by_root[root].add(location.relative_to(root).as_posix())
    messages = []
    for root, paths in sorted(by_root.items()):
        record_edit(root, paths)
        messages.append(f"Verification pending in {root} ({len(paths)} edited path(s)).")
    if outside:
        messages.append(f"{len(outside)} edited path(s) outside Git worktrees. Review those changes separately.")
    return hook_message(" ".join(messages))


def hook_message(message):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PostToolUse",
        "additionalContext": message,
    }}))
    return 0


def add_blob(digest, name, mode, object_id):
    digest.update(name + b"\0" + mode + b" " + object_id + b"\0")


def blob_hash(algorithm, size):
    return hashlib.new(algorithm, f"blob {size}\0".encode())


def validate_symlink(root, path, raw_target, files):
    location = path.parent / raw_target
    target = Path(os.path.normpath(location))
    try:
        if (
            target.is_relative_to(root)
            and os.fsencode(target.relative_to(root)) in files
            and not target.is_symlink()
            and target.is_file()
            and location.resolve(strict=True) == target
        ):
            return
    except (FileNotFoundError, RuntimeError):
        pass
    raise ValueError(f"Symlink {path.relative_to(root)} must target a regular file included in the worktree fingerprint.")


def regular_blob(directory, leaf, algorithm):
    fd = os.open(leaf, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("Expected a regular source file.")
        identity = blob_hash(algorithm, info.st_size)
        while chunk := os.read(fd, 128 * 1024):
            identity.update(chunk)
        git_mode = b"100755" if info.st_mode & stat.S_IXUSR else b"100644"
        return git_mode, identity
    finally:
        os.close(fd)


def source_fingerprint(root):
    # Use Git's blob identities so a verified snapshot can be compared with HEAD.
    algorithm = git(root, "rev-parse", "--show-object-format").stdout.decode().strip()
    files = set(git(
        root, "ls-files", "--cached", "--others", "--exclude-standard", "-z",
    ).stdout.split(b"\0")) - {b""}
    # Overlap high-latency file opens on macOS only.
    with (ThreadPoolExecutor(max_workers=8) if sys.platform == "darwin" else nullcontext()) as pool:
        return hash_worktree(root, algorithm, files, pool)


def hash_worktree(root, algorithm, files, pool):
    def read_blob(name):
        # Git can report an embedded repository as "dir/". Stat the
        # directory itself so it fails the regular-file check.
        leaf = os.path.basename(name) or b"."
        try:
            mode = os.lstat(leaf, dir_fd=directory).st_mode
        except FileNotFoundError:
            # A deletion must hash identically before and after commit.
            return None
        if stat.S_ISLNK(mode):
            data = os.readlink(leaf, dir_fd=directory)
            validate_symlink(root, root / os.fsdecode(name), os.fsdecode(data), files)
            identity = blob_hash(algorithm, len(data))
            identity.update(data)
            git_mode = b"120000"
        elif stat.S_ISREG(mode):
            git_mode, identity = regular_blob(directory, leaf, algorithm)
        else:
            raise ValueError("Source fingerprint requires regular files and symlinks.")
        return name, git_mode, identity.hexdigest().encode()

    digest = hashlib.sha256()
    # Keep Git byte order and pin only the current directory. Never reuse a
    # containment check for subsequent lookups through a mutable path.
    for parent, names in groupby(sorted(files), os.path.dirname):
        path = root / os.fsdecode(parent)
        resolved = path.resolve()
        if not resolved.is_relative_to(root):
            raise ValueError("A tracked path has a directory alias outside the worktree.")
        try:
            directory = os.open(path, DIRECTORY_FLAGS)
        except FileNotFoundError:
            continue
        try:
            if not os.path.samestat(os.fstat(directory), resolved.stat()):
                raise ValueError("Source directory changed during verification.")
            # Bound queued work and consume results in byte order.
            while batch := list(islice(names, 64)):
                results = pool.map(read_blob, batch) if pool and len(batch) >= 4 else map(read_blob, batch)
                for blob in results:
                    if blob is not None:
                        add_blob(digest, *blob)
        except BaseException:
            # map can raise while other workers still use this directory.
            if pool:
                pool.shutdown(wait=True)
            raise
        finally:
            os.close(directory)
    return digest.hexdigest()


def commit_fingerprint(root, head):
    tree = git(root, "ls-tree", "-r", "-z", head).stdout.split(b"\0")
    entries = {}
    expected_index = set()
    for entry in filter(None, tree):
        header, name = entry.split(b"\t", 1)
        mode, kind, object_id = header.split(b" ")
        if kind != b"blob":
            return None
        entries[name] = (mode, object_id)
        expected_index.add(mode + b" " + object_id + b" 0\t" + name)
    index = set(git(root, "ls-files", "--stage", "-z").stdout.split(b"\0")) - {b""}
    if index != expected_index:
        return None
    digest = hashlib.sha256()
    for name, (mode, object_id) in sorted(entries.items()):
        add_blob(digest, name, mode, object_id)
    return digest.hexdigest()


def simple_markdown(root, path):
    name = Path(path)
    if name.suffix != ".md" or name.stem.lower() in {"agents", "skill", "claude"}:
        return False
    if "/" in path and not path.startswith("docs/"):
        return False
    if any(term in name.stem.lower() for term in ("schema", "example")):
        return False
    current = root / path
    if current.is_symlink() or not current.parent.resolve().is_relative_to(root):
        return False
    old = git(root, "show", f"HEAD:{path}", check=False).stdout
    new = current.read_bytes() if current.is_file() else b""
    return not (CODE_MARKUP.search(old) or CODE_MARKUP.search(new))


def is_test(root, name):
    path = Path(name)
    return (name.startswith("test/") and name.endswith(".test.ts") and ".." not in path.parts
            and (root / path).is_file())


def pr_plan(root, tests):
    commands = [["pnpm", "lint"], ["pnpm", "exec", "tsc", "--noEmit"], ["pnpm", "check:public"]]
    if tests:
        if not all(is_test(root, t) for t in tests):
            raise ValueError("Specify existing test/*.test.ts files with --test")
        commands.append(["pnpm", "exec", "node", "--import", "tsx", "--test", *tests])
    return "pr", commands


def plan(root, receipt, tests, action):
    if action == "full":
        return "full", [FULL_CHECK]
    if action == "pr" or receipt.get("unknown_scope") or not receipt.get("paths"):
        return pr_plan(root, tests)
    # Git status can omit changes on paths marked assume-unchanged or skip-worktree.
    index = git(root, "ls-files", "-v", "-z").stdout.split(b"\0")
    if any(entry[:1] == b"S" or entry[:1].islower() for entry in index):
        return pr_plan(root, tests)
    dirty = git(root, "status", "--porcelain=v1", "--untracked-files=all", "--no-renames", "-z")
    paths = set(receipt["paths"])
    paths.update(os.fsdecode(entry[3:]) for entry in dirty.stdout.split(b"\0") if entry)
    if not tests and all(simple_markdown(root, path) for path in paths):
        return "docs", [["git", "diff", "--check", "HEAD"], ["pnpm", "docs:build"]]
    if paths.issubset(tests) and all(is_test(root, t) for t in tests):
        return "unit", [["pnpm", "exec", "node", "--import", "tsx", "--test", *tests]]
    return pr_plan(root, tests)


def run(command, root, timeout):
    result = {"command": command, "started_at": now(), "exit": None}
    try:
        process = subprocess.Popen(
            command, cwd=root, stdin=subprocess.DEVNULL, start_new_session=True,
        )
        try:
            result["exit"] = process.wait(timeout=timeout)
        except (subprocess.TimeoutExpired, KeyboardInterrupt) as error:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            result.update(exit=process.wait(), error=(
                "timed out" if isinstance(error, subprocess.TimeoutExpired) else "interrupted"
            ))
    except OSError:
        result["error"] = "could not start"
    result["finished_at"] = now()
    return result


def verify(root, path, args):
    with lock(path, ".run.lock", blocking=False):
        with lock(path):
            receipt = read_receipt(path)
            try:
                before = source_fingerprint(root)
            except (OSError, ValueError) as error:
                receipt.update(state="pending", updated_at=now(), cwd=str(root), reason=str(error))
                write_receipt(path, receipt)
                print(f"Verification incomplete. {error}", file=sys.stderr)
                return 1
            level, commands = plan(root, receipt, args.test, args.action)
            attempt = {
                "level": level, "commands": commands, "results": [],
                "fingerprint": before, "cwd": str(root), "started_at": now(),
            }
            receipt.pop("reason", None)
            receipt.update(state="running", attempt=attempt, updated_at=now())
            write_receipt(path, receipt)
        print(f"Running {level} verification in {root}", flush=True)
        success = True
        for command in commands:
            result = run(command, root, args.timeout)
            attempt["results"].append(result)
            if result["exit"] != 0 or result.get("error"):
                success = False
                break
        with lock(path):
            receipt = read_receipt(path)
            try:
                after = source_fingerprint(root)
            except (OSError, subprocess.SubprocessError, ValueError):
                after = None
            attempt.update(finished_at=now(), final_fingerprint=after)
            if receipt["state"] != "running" or before != after:
                state = "pending"
                attempt["error"] = "source changed or could not be fingerprinted during verification"
            elif success:
                state = "verified"
                receipt.update(paths=[], unknown_scope=False)
            else:
                state = "failed"
            receipt.update(state=state, attempt=attempt, updated_at=now())
            write_receipt(path, receipt)
        detail = attempt.get("error") or result.get("error")
        print(f"{level} verification {state}" + (f" ({detail})" if detail else ""))
        return 0 if state == "verified" else 1


def status(root, path, require_full, require_commit):
    with lock(path):
        receipt = read_receipt(path)
        state = receipt.get("state", "pending")
        attempt = receipt.get("attempt", {})
        if state == "verified":
            try:
                if attempt.get("fingerprint") != source_fingerprint(root):
                    state = "pending"
                    receipt["reason"] = "source differs from the verified fingerprint"
            except (OSError, ValueError) as error:
                state = "pending"
                receipt["reason"] = str(error)
        full_verified = state == "verified" and attempt.get("level") == "full"
        receipt["full_verified"] = full_verified
        if require_commit:
            head = git(root, "rev-parse", "--verify", "HEAD", check=False).stdout.strip()
            eligible = full_verified or (not require_full and state == "verified" and attempt.get("level") == "pr")
            commit_verified = bool(
                eligible and head and attempt["fingerprint"] == commit_fingerprint(root, os.fsdecode(head))
                and git(root, "rev-parse", "--verify", "HEAD", check=False).stdout.strip() == head
            )
            receipt.update(commit_verified=commit_verified, head=os.fsdecode(head) or None)
            if eligible and not commit_verified:
                receipt["commit_reason"] = (
                    "HEAD, index and verified worktree contents must agree. "
                    "For unrelated local changes, verify the candidate in a clean isolated worktree."
                )
        print(json.dumps({**receipt, "state": state, "cwd": str(root)}, indent=2))
    if require_commit:
        return 0 if commit_verified else 1
    return 0 if state == "verified" and (not require_full or full_verified) else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action")
    commands.add_parser("record", help="read a PostToolUse event from stdin")
    for action in ("unit", "pr", "full"):
        command = commands.add_parser(action)
        command.add_argument("--timeout", type=int, default=540, help="seconds per verification command")
        if action != "full":
            command.add_argument("--test", action="append", default=[], help="a related test file")
        else:
            command.set_defaults(test=[])
    status_parser = commands.add_parser("status")
    status_parser.add_argument("--require-full", action="store_true")
    status_parser.add_argument("--require-commit", action="store_true", help="require PR or full verification of HEAD and a matching index")
    args = parser.parse_args()
    if args.action in (None, "record"):
        return record_hook()
    root = root_at(Path.cwd())
    if root is None:
        raise ValueError("Run verification from the affected Git worktree.")
    if args.action == "status":
        return status(root, receipt_path(root), args.require_full, args.require_commit)
    if args.timeout < 1:
        parser.error("--timeout must be positive")
    return verify(root, receipt_path(root), args)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except BlockingIOError:
        sys.exit("Verification is already running in this worktree.")
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as error:
        print(f"Verification incomplete. Confirm the worktree and retry verification. {error}", file=sys.stderr)
        sys.exit(2)
