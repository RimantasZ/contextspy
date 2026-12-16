"""Reconstruct observed orchestration from session blocks, including replayed history."""
import json
import re
from collections import Counter, defaultdict
from dataclasses import dataclass

from sqlalchemy import Row, func, select
from sqlalchemy.orm import Session

from contextspy.analysis.stream_hint import extract_stream_hint
from contextspy.db.models import BlockContent, BlockRecord as B, Request as R, Session as Capture

ACTIONS = {
    "spawn_agent": "Spawn", "agent": "Delegate", "task": "Delegate",
    "wait_agent": "Wait", "wait_agents": "Wait", "wait": "Wait", "wait_for_agent": "Wait",
    "send_input": "Send input", "send_message": "Message", "followup_task": "Follow up",
    "close_agent": "Close", "resume_agent": "Resume", "interrupt_agent": "Interrupt",
}
PAGE_SIZE = 30


def _object(content):
    try:
        value = json.loads(content or "{}")
    except (ValueError, RecursionError):
        return {}
    return value if isinstance(value, dict) else {}


def _text(*values):
    return next((v for v in values if isinstance(v, str) and v.strip()), "")


@dataclass
class _Event:
    call: Row
    result: Row | None
    action: str
    agent: str
    targets: set[str]
    name: str


def _events(db: Session, session_id: str) -> list[_Event]:
    # Select metadata first. Fetch text only once per distinct call/result, never
    # pulling ordinary tool output or full request bodies into memory.
    scope = select(B.id, B.position, B.tool_name, B.tool_call_id, B.content_hash, B.request_id,
                   R.session_seq, R.stream_hint_source, R.stream_hint_digest).join(
        R, R.id == B.request_id
    # Codex sends copies of calls with synthetic results for review before execution.
    ).where(R.session_id == session_id, R.model.is_distinct_from("codex-auto-review")).order_by(R.session_seq, B.direction, B.position, B.id)
    calls = {}
    for row in db.execute(scope.where(B.block_type == "tool_call",
                                      func.lower(B.tool_name).in_(ACTIONS.keys()))):
        calls.setdefault(row.tool_call_id or row.id, row)
    if not calls:
        return []
    results = {}
    call_ids = [key for key in calls if isinstance(key, str)]
    for i in range(0, len(call_ids), 500):
        matches = scope.where(B.block_type == "tool_result", B.tool_call_id.in_(call_ids[i:i+500]))
        for row in db.execute(matches):
            results.setdefault(row.tool_call_id, row)
    # Archived blocks may share hashes with content retained for other sessions.
    archived = db.scalar(select(Capture.archived_at).where(Capture.id == session_id))
    hashes = [] if archived else list({
        r.content_hash for r in (*calls.values(), *results.values()) if r.content_hash
    })
    contents = {}
    for i in range(0, len(hashes), 500):
        contents.update(db.execute(select(BlockContent.hash, func.substr(BlockContent.content, 1, 65536))
                                   .where(BlockContent.hash.in_(hashes[i:i+500]))).all())
    events = []
    for key, call in calls.items():
        result = results.get(key)
        args = _object(contents.get(call.content_hash))
        output = _object(contents.get(result.content_hash)) if result else {}
        action = ACTIONS[call.tool_name.lower()]
        agent = _text(output.get("agent_id"), output.get("agentId"), output.get("task_name"))
        targets = args.get("ids") or args.get("targets") or args.get("agent_ids")
        if not isinstance(targets, list):
            targets = [targets, args.get("id"), args.get("agent_id"), args.get("target"), args.get("target_id")]
        status = output.get("status")
        if isinstance(status, dict):
            targets = targets + list(status)
        if action == "Wait":
            if output.get("timed_out") is True:
                action = "Wait timed out"
            elif output.get("timed_out") is False:
                action = "Wait completed"
            elif not result:
                action = "Wait · no result"
        name = _text(output.get("nickname"), args.get("task_name"), args.get("name"),
                     args.get("subagent_type"), args.get("description"), args.get("agent_type"))
        events.append(_Event(call, result, action, agent, {t for t in targets if isinstance(t, str)}, name))
    return events


def _transfers(db, session_id, events):
    """Match Codex task envelopes by full path, counting each delivery once."""
    paths = Counter(e.agent for e in events if e.action in ("Spawn", "Delegate") and e.agent)
    unique = {path for path, count in paths.items() if count == 1}
    starts, replies, owners = {}, [], {}
    if not unique:
        return starts, replies, owners

    # Request histories carry earlier envelopes forward, including into forks.
    # Inspect only the headers, never return message contents to the graph.
    messages = (
        select(B.id, B.request_id, B.position, B.token_count, B.content_hash,
               R.session_seq, R.tokens_total_input, func.substr(BlockContent.content, 1, 1024).label("header"))
        .join(R, R.id == B.request_id)
        .join(BlockContent, BlockContent.hash == B.content_hash)
        .where(R.session_id == session_id, R.model.is_distinct_from("codex-auto-review"),
               B.direction == "input", B.block_type == "assistant_message",
               BlockContent.content.startswith("Message Type: "))
        .order_by(R.session_seq, B.position, B.id)
    )
    seen = set()
    for row in db.execute(messages):
        match = re.match(r"Message Type: (NEW_TASK|FINAL_ANSWER|MESSAGE)\r?\nTask name: ([^\r\n]+)\r?\nSender: ([^\r\n]+)\r?\nPayload:", row.header)
        if not match:
            continue
        kind, recipient, sender = match.groups()
        if recipient in unique or recipient == "/root":
            owners[row.request_id] = recipient
        if row.content_hash in seen:
            continue
        seen.add(row.content_hash)
        if kind == "NEW_TASK" and recipient in unique:
            starts.setdefault(recipient, row)
        elif sender in unique and sender.rpartition("/")[0] == recipient:
            replies.append((sender, row))
    return starts, replies, owners


def _shared_tokens(db, call, child):
    """Count matching parent blocks before NEW_TASK, with multiplicity bounded by the parent."""
    parent = Counter(db.scalars(select(B.content_hash).where(
        B.request_id == call.request_id, B.content_hash.is_not(None),
        (B.direction == "input") | (B.position <= call.position),
    )))
    prefix = select(B.content_hash, B.token_count).where(
        B.request_id == child.request_id, B.direction == "input", B.position < child.position,
    )
    shared = 0
    for digest, tokens in db.execute(prefix):
        if parent[digest] > 0:
            shared += tokens
            parent[digest] -= 1
    return shared


def _call_register(db, session_id, events, starts, replies):
    """One row per captured invocation, independent of graph pages and replayed history."""
    results = defaultdict(list)
    for event in events:
        if event.result:
            results[event.result.request_id].append(event)
    delivered = {reply.request_id: reply for _, reply in replies}
    launched = {row.request_id: row for row in starts.values()}

    # Only output calls were issued by this request. Input calls are replayed history.
    tools = defaultdict(list)
    emitted = (select(B.request_id, B.id, B.tool_name).join(R, R.id == B.request_id)
               .where(R.session_id == session_id, B.direction == "output", B.block_type == "tool_call")
               .order_by(B.request_id, B.position, B.id))
    for tool in db.execute(emitted):
        tools[tool.request_id].append(tool)

    usage = (select(R.id, R.session_seq, R.model, R.purpose, R.provider_input_tokens,
                    R.cache_read_tokens, R.provider_output_tokens)
             .where(R.session_id == session_id).order_by(R.session_seq, R.timestamp, R.id))
    rows = []
    for rid, seq, model, purpose, inputs, cached, outputs in db.execute(usage):
        actions = []
        timeout = False
        received_wait = False
        block_id = None
        if model == "codex-auto-review":
            actions.append("Auto-review")
        if rid in launched:
            actions.append("Start subagent")
            block_id = launched[rid].id
        for event in results[rid]:
            if event.action.startswith("Wait"):
                received_wait = True
                if event.action == "Wait timed out":
                    actions.append("Timeout")
                    timeout = True
                elif rid not in delivered:
                    actions.append("Wait completed" if event.action == "Wait completed" else "Receive wait result")
            else:
                actions.append(f"{event.action} result")
            block_id = block_id or event.result.id
        if rid in delivered:
            actions.append("Receive reply")
            block_id = delivered[rid].id
        for tool in tools[rid]:
            name = tool.tool_name or "Tool call"
            action = ACTIONS.get(name.lower(), name)
            if action == "Wait":
                action = "Wait again" if received_wait else "Start waiting"
            actions.append(action)
            block_id = block_id or tool.id
        if not actions:
            actions.append(purpose.replace("_", " ").capitalize() if purpose and purpose != "unknown"
                           else "Model request")
        uncached = inputs - cached if inputs is not None and cached is not None and inputs >= cached else None
        rows.append(dict(request_id=rid, block_id=block_id, seq=seq, model=model,
                         action=" → ".join(actions), timed_out=timeout, input_tokens=inputs,
                         cached_tokens=cached, uncached_tokens=uncached, output_tokens=outputs))
    return rows


def _thread_owners(db, session_id, events, owners):
    """Use explicit task paths and provider links. Never assign by model name alone."""
    links = db.execute(select(
        R.id, R.provider, R.provider_response_id, R.predecessor_response_id,
        R.stream_hint_source, R.stream_hint_digest, R.model,
    ).where(R.session_id == session_id).order_by(R.session_seq, R.id)).all()
    hints = {}
    for event in events:
        if event.action in ("Spawn", "Delegate") and event.agent:
            hint = extract_stream_hint(agent="codex", endpoint="/responses",
                                       request={"prompt_cache_key": event.agent})
            if hint[0]:
                hints[hint] = event.agent
            if event.agent.startswith("/root/"):
                parent = event.agent.rpartition("/")[0]
                owners.setdefault(event.call.request_id, parent)
                owners.setdefault(event.result.request_id, parent)

    responses = defaultdict(list)
    for row in links:
        if row.provider_response_id:
            responses[row.provider, row.provider_response_id].append(row.id)
        hint = (row.stream_hint_source, row.stream_hint_digest)
        if hint in hints:
            owners.setdefault(row.id, hints[hint])
        if row.model == "codex-auto-review":
            owners[row.id] = "review"
    previous = {}
    children = Counter()
    for row in links:
        matches = responses.get((row.provider, row.predecessor_response_id), [])
        if len(matches) == 1 and owners.get(row.id) != "review" and owners.get(matches[0]) != "review":
            previous[row.id] = matches[0]
            children[matches[0]] += 1
    # Carry ownership along continuations. Backfill setup calls only on unique chains.
    for rid, parent in previous.items():
        if parent in owners:
            owners.setdefault(rid, owners[parent])
    for rid, parent in reversed(previous.items()):
        if rid in owners and children[parent] == 1:
            owners.setdefault(parent, owners[rid])
    return owners


def _all_calls(db, session_id, page, events, starts, replies, owners, calls):
    owners = _thread_owners(db, session_id, events, owners)
    start = page * PAGE_SIZE
    visible = calls[start:start + PAGE_SIZE]
    by_id = {row["request_id"]: row for row in visible}
    labels = {"/root": "Main thread", "review": "Auto-review", None: "Unassigned"}
    transfers = defaultdict(list)
    locations = {}
    number = 0
    for event in events:
        rid = event.call.request_id
        if event.action in ("Spawn", "Delegate"):
            number += 1
            path = event.agent or f"unconfirmed-{event.call.id}"
            labels[path] = f"Agent {number}" + (f" · {event.name}" if event.name else "")
            if rid in by_id:
                child = starts.get(path)
                tokens = {}
                if child and (child.session_seq or 0) > (event.call.session_seq or 0):
                    tokens["shared_tokens"] = _shared_tokens(db, event.call, child)
                transfers[rid].append((path, tokens))
        elif rid in by_id and not event.action.startswith("Wait"):
            for path in sorted(event.targets & labels.keys()):
                transfers[rid].append((path, {}))
    for sender, reply in replies:
        if reply.request_id in by_id:
            transfers[reply.request_id].append((sender, {"returned_tokens": reply.token_count}))

    for row in visible:
        rid = row["request_id"]
        # A partial capture can include a nested path without its parent's spawn.
        if owners.get(rid) not in labels:
            owners.pop(rid, None)
        locations.setdefault(owners.get(rid), row)
    for rid, links in transfers.items():
        for path, _ in links:
            locations.setdefault(path, by_id[rid])

    nodes, edges, sequence = [], [], []

    def add(row, label, kind, **extra):
        nodes.append(dict(label=label, kind=kind, request_id=row["request_id"],
                          block_id=row["block_id"], seq=row["seq"], **extra))
        return len(nodes) - 1

    # Keep participant positions stable as new calls arrive.
    order = ["/root", *[p for p in labels if p not in ("/root", "review", None)], "review", None]
    participants = {}
    for path in order:
        if path in locations:
            kind = "thread" if path in ("/root", "review", None) else "agent"
            participants[path] = add(locations[path], labels[path][:64], kind)
    tails = participants.copy()
    for row in visible:
        rid = row["request_id"]
        owner = owners.get(rid)
        actor = participants[owner]
        current = add(row, f'{row["action"][:48]} · {row["seq"] or "?"}', "event",
                      usage=dict(input=row["input_tokens"], output=row["output_tokens"]))
        edges.append(dict(source=tails[owner], target=current, dotted=False))
        tails[owner] = current
        # Multiple transfers can share a single invocation. Display its usage
        # only once, on its own lane, followed by the individual arrows.
        if len(transfers[rid]) != 1:
            sequence.append(dict(source=actor, target=actor, event=current))
        for path, tokens in transfers[rid]:
            peer = participants[path]
            if len(transfers[rid]) > 1:
                tokens = {**tokens, "transfer_only": True}
            if "returned_tokens" in tokens:
                edges.append(dict(source=tails[path], target=current, dotted=True, **tokens))
                sequence.append(dict(source=peer, target=actor, event=current, **tokens))
            else:
                edges.append(dict(source=current, target=peer, dotted=True, **tokens))
                sequence.append(dict(source=actor, target=peer, event=current, **tokens))
    return dict(nodes=nodes, edges=edges, sequence=sequence, calls=calls,
                total=len(calls), page_size=PAGE_SIZE)


def session_graph(db: Session, session_id: str, page: int, scope: str = "orchestration"):
    events = _events(db, session_id)
    starts, replies, owners = _transfers(db, session_id, events)
    calls = _call_register(db, session_id, events, starts, replies)
    if scope == "all":
        return _all_calls(db, session_id, page, events, starts, replies, owners, calls)
    nodes, edges = [], []
    waits = {}
    branches = {}
    participants = {}
    parents = {}
    sequence = []
    agents, streams, tails = {}, {}, {}
    start = page * PAGE_SIZE

    def node(label, kind, row):
        index = len(nodes)
        nodes.append(dict(label=label[:64], kind=kind, request_id=row.request_id,
                          block_id=row.id, seq=row.session_seq))
        return index

    def edge(source, target, dotted=False, **transfer):
        edges.append(dict(source=source, target=target, dotted=dotted, **transfer))

    def message(source, target, event, **tokens):
        sequence.append(dict(source=source, target=target, event=event, **tokens))

    agent_number = 0
    for i, event in enumerate(events[:start + PAGE_SIZE]):
        call, result, action = event.call, event.result, event.action
        spawning = action in ("Spawn", "Delegate")
        if i >= start:
            # Cache affinity can suggest a child stream, never proof of ownership.
            owner = streams.get((call.stream_hint_source, call.stream_hint_digest))
            if owner not in tails:
                tails[owner] = participants[owner] = node(owner or "Main thread", "thread", call)
            actor = participants[owner]
            current = node(f"{action} · {call.session_seq or '?'}", "event", call)
            edge(tails[owner], current)
            tails[owner] = current
            if not spawning:
                targets = sorted(event.targets & agents.keys())
                if not targets or action.startswith("Wait"):
                    message(actor, actor, current)
                for target in targets:
                    label, origin = agents[target]
                    if label not in tails:
                        tails[label] = participants[label] = node(label, "agent", origin)
                    if not action.startswith("Wait"):
                        message(actor, participants[label], current)
                    edge(tails[label], current, True)
            if result and action.startswith("Wait"):
                waits[result.request_id] = (current, actor)
            if result:
                nodes[current]["result"] = dict(request_id=result.request_id, block_id=result.id,
                                                seq=result.session_seq)
        if spawning:
            agent_number += 1
            label = f"Agent {agent_number}" + (f" · {event.name}" if event.name else "")
            if i >= start:
                child = starts.get(event.agent)
                if child and (child.session_seq or 0) > (call.session_seq or 0):
                    tails[label] = node(label, "agent", child)
                    nodes[tails[label]]["input_tokens"] = child.tokens_total_input
                    shared = _shared_tokens(db, call, child)
                    edge(current, tails[label], True, shared_tokens=shared)
                    message(actor, tails[label], current, shared_tokens=shared)
                else:
                    tails[label] = node(label if result else label + " · unconfirmed", "agent", result or call)
                    edge(current, tails[label], True)
                    message(actor, tails[label], current)
                participants[label] = branches[event.agent] = tails[label]
                parents[event.agent] = actor
            if event.agent:
                agents[event.agent] = (label, result)
                hint = extract_stream_hint(agent="codex", endpoint="/responses",
                                           request={"prompt_cache_key": event.agent})
                if hint[0]:
                    streams[hint] = label
    for sender, reply in replies:
        if sender not in agents:
            continue
        label, origin = agents[sender]
        if (reply.session_seq or 0) < (origin.session_seq or 0):
            continue
        wait = waits.get(reply.request_id)
        if sender not in branches:
            if wait is None:
                continue
            if label not in participants:
                participants[label] = node(label, "agent", origin)
            branches[sender] = participants[label]
            parents[sender] = wait[1]
        target = node(f"Reply · {reply.session_seq}", "event", reply)
        if wait is not None:
            edge(wait[0], target)
        edge(branches[sender], target, True, returned_tokens=reply.token_count)
        message(branches[sender], parents[sender], target, returned_tokens=reply.token_count)
    # A reply can arrive in the input of the request that emits the next call.
    sequence.sort(key=lambda item: (nodes[item["event"]]["seq"] or 0, "returned_tokens" not in item))
    return dict(nodes=nodes, edges=edges, sequence=sequence, total=len(events), page_size=PAGE_SIZE,
                calls=calls)
