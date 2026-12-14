# Task: add a lock to `LineageBuildMemo` (follow-up to PR #103)

Status: **IMPLEMENTED** (2026-12-11). Merged into `main` as PR #114 (`fix_lineage_memo_lock`), and `main` was then merged into `109_tool_tables_support`. Archived; kept as written, including the instructions for a fresh session.

Repo: `/Users/hideo/code/contextspy` (GitHub `RimantasZ/contextspy`). Written 2026-12-10 for a fresh session. Project rules are in `AGENTS.md`; the user commits, you do not (unless asked).

## Precondition
PR #103 ("perf: update the lineage revision and graph inputs incrementally on capture", issue #101) has been merged into `main` by the user. Check with `git log origin/main --oneline | head` and `gh pr view 103`. If it is not merged, stop and ask.

## The bug and the fix (small branch off `main`)

**Bug.** `LineageBuildMemo` (`contextspy/analysis/lineage.py`) is shared by every build of one session (`session_lineage_service.graph_for_session` passes `evidence.memo`). If one build calls `retain()` while another is still inserting through `context()` or `exact_delta()`, the dict comprehension in `retain()` fails with `RuntimeError: dictionary changed size during iteration`. Reviewed and reproduced on 2026-12-04; the review is on PR #103 (comment with a reproduction script).

**Fix.**
- `import threading`; in `__init__` add `self._lock = threading.Lock()`.
- In `context()` and `exact_delta()`, wrap only the dict assignment (`self._contexts[id(request)] = entry`, `self._exact[key] = entry`) in `with self._lock:`; keep the expensive computation outside the lock.
- In `retain()`, wrap both dict rebuilds in `with self._lock:`.

**Test.** Add a concurrency test (for example in `tests/test_lineage_incremental.py`): one thread inserting through `memo.context()` on many fake snapshots while another loops `memo.retain(keep)`; assert no exception over a short run (a few seconds). Confirm it fails without the lock first, then passes with it. Avoid flaky timing: use a fixed iteration count or a stop flag, not tight wall-clock assertions.

**Checks.** `python -m pytest -q` (all pass; there were 799 on the PR head). Add a line to `docs/changelog.md` under Unreleased ("Fixed: rare failed request on a live session when two conversation analyses overlapped") and, if `docs/conversation-tracking-architecture.md` describes the memo, one sentence that it is lock-protected. Branch name suggestion: `fix_lineage_memo_lock`. Leave committing and opening the PR to the user.

## Not in scope
Merging `main` into the branch `109_tool_tables_support` (the user does that in another session), and anything about the Tools view.

## Practical notes
- macOS has no `timeout`; run long probes in the background and poll a log file.
- A shell command with `rm` on a variable target is blocked; use literal paths.
- Do not run Python scripts from a directory containing a file named like a stdlib module (a `concurrent.py` once broke imports).
