# Separate "Reopen" and "Switch" for sessions (issue #54)

Status: **implemented 2026-11-30, committed (`1a55390`), not released**. See *Implementation status* at the end.

Issue [#54](https://github.com/RimantasZ/contextspy/issues/54), *feat: ability to resume and switch sessions*.
Follows `106-reopen-last-session.md` (issue #106), released in v0.6.4.

The issue allows either separate stopped/closed states or reopening any session. This plan takes the
second: no new state.

## Problem

The one action, *Reopen session*, does two different things:

- With no active session it resumes the last closed one. No other session can be chosen.
- With an active session it ends that session and resumes the last *closed* one. The button gives
  no sign of this beyond a tooltip, and the dashboard drops the server's warning.

## Behaviour

| | Reopen | Switch |
|---|---|---|
| Available when | no session is active | a session is active |
| Target | any ended, not archived session | any ended, not archived session |
| Effect | target becomes active | active session ends, target becomes active |
| Dashboard confirmation | none | yes, naming both sessions |
| CLI | `session reopen [id]` | `session switch <id>` |

Common to both, unchanged from today:

- `id`, name, `started_at` and request numbering are kept; `ended_at` becomes `NULL`.
- A request belongs to the session that was active when it **started**.
- Requests captured while the target was closed are not added to it. Its duration includes that time.
- An archived session, or one being archived, cannot be resumed.
- No schema change, no migration.

**Changes from v0.6.4:** the "last closed only" limit is gone, and reopen no longer ends an active
session.

## Side effects to accept and document

From reading the code; the A → B → A case was also run (below). Starting a new session in the middle of a
conversation already splits it; what is new is that a session can have holes, and can be resumed
long after later ones.

- Where lineage is matched by content, the first request in the target is not linked to turns captured
  in another session. It can appear as a new conversation that starts large.
- An explicit provider predecessor id keeps the link across sessions, marked external. Deleting the
  other session with its requests leaves it unresolved.
- After A → B → A, A's next request links to A's last one only while what was added during B is small
  next to the shared history; the difference then shows as one jump. Otherwise it is marked ambiguous
  and starts a new lineage fragment. Run with synthetic full-history requests of equal-sized turns:
  with 20 turns in A, linked after 1, 2 or 5 turns in B, not after 10 or more; with only 2 turns in A,
  not linked even after 1. How fragments group into conversations was not checked.
- Hot spots, carried tokens and first-seen cover only the session's own requests.
- The active session is global, so a switch moves the traffic of every running agent.
- Session time spans overlap. Lists ordered by start time can show the active session far down.

Totals are unaffected: each request is in one session or none.

## API

- `POST /api/sessions/{id}/reopen`: 409 if **any** session is active (the message names it and says
  to switch), the target is archived or being archived. 404 unknown id. Returns `{ session }` with
  `warning: null`. Broadcasts `session_reopened`.
- `POST /api/sessions/{id}/switch`, body `{ "from_session_id": "<active id>" }`: ends that session
  and resumes the target in one transaction. 409 if the active session is not `from_session_id`
  (none, or a different one), or the target is active, archived or being archived. Returns
  `{ session, warning }`. Broadcasts `session_ended`, then `session_reopened`.
- A refused call changes nothing.
- `from_session_id` makes sure the session ended is the one the user was shown, even if the page is
  stale or another client started a session meanwhile.
- Remove `reopenable_session_id` from `GET /api/sessions` and `GET /api/sessions/{id}`. `status` and
  `is_active` are enough. It shipped in v0.6.4; the only readers in this repo are our UI and CLI.
- `POST /api/sessions/{id}/end` on an already ended session: return it unchanged instead of
  overwriting `ended_at`. The CLI default below depends on that value.

## CLI

- `contextspy session reopen [ID]`: `ID` is a session id or unique prefix. Without it, the session
  with the latest `ended_at`. If that one is archived, say so and ask for an id; do not fall back.
- `contextspy session switch ID`: reads the active session, sends it as `from_session_id`, prints
  the warning. No prompt: the command names its target and `session start` does not prompt either.
- If a session is active, `reopen` fails and suggests `session switch`. If none is, `switch` fails
  and suggests `session reopen`.
- Move the id/prefix lookup out of `session archive` into a helper used by all three.
- Update `contextspy help`.

## Dashboard

- `ReopenSessionButton` becomes `ResumeSessionButton`, shown on every ended session (Sessions list
  rows and Session Detail):
  - no active session: **Reopen session**, acts at once;
  - otherwise: **Switch to session**, opens `SwitchSessionModal`.
- The modal says which session ends and which resumes, that traffic from all running agents moves,
  and that a conversation spanning both is analysed separately in each. Cancel is focused, Escape
  closes, as in `ArchiveSessionModal`.
- Errors show the server's message, not a fixed "Could not reopen this session".
- `useReopenSession` stays; add `useSwitchSession` with the same query invalidation.
- No change to `useWebSocket.ts`: both events are already handled.
- No sort change in the Sessions list.

## Work items

1. `db/crud.py`: replace `_last_closed_session`, `get_reopenable_session` and the current
   `reopen_session` with `reopen_session(db, id)` and `switch_session(db, id, from_id)`, sharing the
   target checks. Keep `lock_sessions` before reading. Make `end_session` a no-op on an ended one.
2. `api/routers/sessions.py`: the two endpoints, both inside `session_archive.excluding_archive`;
   remove `reopenable_session_id`.
3. `cli.py`: as above.
4. UI: `client.ts`, `hooks.ts`, the button, the modal, both pages.
5. Docs: `SPEC.md` (API table, Session Detail and Sessions actions, CLI list, session rules),
   `docs/cli.md`, `docs/changelog.md` (new version entry).

The timeline fix from #106 (gap rows bounded by session starts only) already covers overlaps.

## Tests

- Reopen an older session, not just the last closed one; numbering continues.
- Reopen with an active session: 409, active session unchanged.
- Switch: previous session ended with its requests kept, exactly one active, event order.
- Switch refusals: stale `from_session_id`, no active session, target active, archived, being
  archived, unknown. Nothing changes and nothing is broadcast.
- Archive race for both operations.
- Ending an ended session keeps `ended_at`.
- A request started before a switch and saved after it stays in the old session.
- Lineage after A → B → A with a content-matched conversation: run it and replace "probably" under
  *Side effects* with what happens.
- CLI: default target, archived default, ambiguous prefix, wrong-command hints.
- Vitest: button label by state, none on active or archived, modal confirm and cancel, server error.
- `pytest`, `cd ui && npm test`, `make ui`, then a browser check against a copy of a database.

## Not in scope

Moving requests between sessions, merging sessions, linking lineage across sessions, tracking several
active intervals per session, a session per agent, request pinning (left for later by the issue).

## Implementation status (2026-11-30)

Implemented as described under *Work items*. `pytest` (837), `npm run check` (241 Vitest tests,
typecheck, lint, knip, build) pass.

Checked against a live server on a throwaway database with made-up sessions, **not** a copy of a real
one: the dashboard flows in headless Chrome (switch, cancel, stale dialog, reopen) and the CLI.
No agent traffic was captured, so no request was in flight during a switch.

Differences from the plan:
- Sessions list rows say **Reopen** / **Switch**; the full labels did not fit the table.
- No new test for a request started before a switch and saved after it: `proxy/addon.py` was not
  changed.
- The archive race test covers both operations by injecting one at the lock, not with threads.

Also added, beyond the work items: a paragraph in `docs/request-tracking-and-conversations.md` on
lineage breaks after returning to a session.

## Decisions (accepted with "implement the plan", 2026-11-29)

| # | Decision |
|---|----------|
| Q1 | Two actions; both accept any ended, not archived session. |
| Q2 | Switch asks for confirmation in the dashboard, not in the CLI. |
| Q3 | Reopen is refused while a session is active. |
| Q4 | `reopenable_session_id` is removed rather than kept for compatibility. |
| Q5 | `session reopen` without an id does not skip past an archived last session. |
