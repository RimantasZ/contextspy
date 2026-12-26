# Copyright 2026 Rimantas Zukaitis
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
"""Pure roll-up of the tool tree: tool -> source -> invocation -> result (plans/archive/tool-tree.md).

The DB layer (``db/tool_tree_service.py``) aggregates *leaf rows* in SQL: definitions per
``(tool, hash)``, calls per ``(tool, source, hash)`` and results per ``(call hash, hash)``. This module
builds the tree bottom-up from them: leaves first, then each parent sums its children. Every node keeps a
parent pointer, so the path from a leaf to the root (what a deep link must expand) is O(depth).

Nothing here needs block content or a database, so it is unit-testable on its own and works for archived
sessions. Tokens are *visible* tokens. ``total_tokens`` is the carried-over cost: tokens summed over every
occurrence (a block resent in N requests counts N times), the same meaning as on the Hot spots page.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterable

from contextspy.analysis.sources import mcp_key

SORTS = ("occurrences", "size", "total")
UNKNOWN_HASH = "?"          # content without identity (hidden or empty): one bucket per tool
UNKNOWN_TOOL = "(unknown)"  # results whose call and tool name are both missing

KIND_TOOL = "tool"
KIND_SOURCE = "source"
KIND_DEFINITIONS = "definitions"
KIND_DEFINITION = "definition"
KIND_NOCALLS = "nocalls"
KIND_UNLINKED = "unlinked"
KIND_INVOCATION = "invocation"
KIND_RESULT = "result"


@dataclass(frozen=True)
class Leaf:
    """One aggregated group of identical blocks (same hash) in the scope."""
    tool: str
    hash: str
    occurrences: int
    requests: int
    total_tokens: int
    size_tokens: int
    first_pos: int
    latest_key: int          # packed (scope position, block id) of the latest occurrence
    source_key: str | None = None
    call_hash: str | None = None  # results only: hash of the call they answer (None = no call in the request)


@dataclass
class Node:
    key: str
    kind: str
    label: str
    parent: str | None
    tool: str
    size_tokens: int | None = None
    occurrences: int = 0
    requests: int | None = None
    total_tokens: int = 0
    first_pos: int | None = None
    latest_key: int | None = None
    source_key: str | None = None
    hash: str | None = None
    unused: bool = False
    hidden: bool = False                 # a source level that is not rendered (single baseline source)
    head: list[str] = field(default_factory=list)       # structural children, always first
    sortable: list[str] = field(default_factory=list)   # children ordered by the chosen sort

    @property
    def child_count(self) -> int:
        return len(self.head) + len(self.sortable)


def baseline_source_key(tool: str) -> str:
    return mcp_key(tool) or f"tool:{tool}"


def definition_key(tool: str, hash_: str) -> str:
    return f"def:{tool}|{hash_}"


def invocation_key(tool: str, call_hash: str) -> str:
    return f"inv:{tool}|{call_hash}"


def result_key(tool: str, call_hash: str, hash_: str) -> str:
    return f"res:{tool}|{call_hash}|{hash_}"


def unlinked_result_key(tool: str, hash_: str) -> str:
    return f"ures:{tool}|{hash_}"


def source_node_key(tool: str, source_key: str) -> str:
    return f"src:{tool}|{source_key}"


def _merge_latest(node: Node, latest_key: int | None, first_pos: int | None) -> None:
    if latest_key is not None and (node.latest_key is None or latest_key > node.latest_key):
        node.latest_key = latest_key
    if first_pos is not None and (node.first_pos is None or first_pos < node.first_pos):
        node.first_pos = first_pos


def sort_key(node: Node, sort: str) -> tuple:
    """Ordering used at every level; ties fall back to the other metric and then the key."""
    if sort == "size":
        size = node.size_tokens if node.size_tokens is not None else node.total_tokens
        return (-size, -node.total_tokens, node.key)
    if sort == "total":
        return (-node.total_tokens, -node.occurrences, node.key)
    return (-node.occurrences, -node.total_tokens, node.key)


def short_hash(hash_: str) -> str:
    return hash_ if hash_ == UNKNOWN_HASH else hash_[:7]


class ToolTree:
    """The built tree. ``nodes`` is keyed by node key; ``roots`` are the tool node keys (unsorted)."""

    def __init__(self) -> None:
        self.nodes: dict[str, Node] = {}
        self.roots: list[str] = []

    def ordered_children(self, key: str | None, sort: str) -> list[Node]:
        """Children of a node (``None`` = the tools): structural ones first, then the rest by ``sort``."""
        if key is None:
            return sorted((self.nodes[k] for k in self.roots), key=lambda n: sort_key(n, sort))
        node = self.nodes[key]
        return [self.nodes[k] for k in node.head] + sorted(
            (self.nodes[k] for k in node.sortable), key=lambda n: sort_key(n, sort),
        )

    def path_to(self, key: str) -> list[str]:
        """Keys from the tool down to ``key`` (inclusive); hidden source levels are left out."""
        path: list[str] = []
        current: str | None = key
        while current is not None:
            node = self.nodes[current]
            if not node.hidden:
                path.append(current)
            current = node.parent
        path.reverse()
        return path

    def unused_summary(self) -> dict:
        unused = [self.nodes[k] for k in self.roots if self.nodes[k].unused]
        return {"tools": len(unused), "tokens": sum(n.total_tokens for n in unused)}


def build_tree(
    definitions: Iterable[Leaf], calls: Iterable[Leaf], results: Iterable[Leaf], *, show_sources: bool = True,
) -> ToolTree:
    """Roll the leaf groups up into the tree (see the module docstring and plans/archive/tool-tree.md).

    ``show_sources=False`` hides the source level everywhere: every tool lists its invocations directly (the node keys
    and the totals do not change)."""
    tree = ToolTree()
    nodes = tree.nodes

    def tool_node(tool: str) -> Node:
        key = f"tool:{tool}"
        node = nodes.get(key)
        if node is None:
            node = nodes[key] = Node(key, KIND_TOOL, tool, None, tool, source_key=baseline_source_key(tool))
            tree.roots.append(key)
        return node

    def attach(child: Node, parent: Node, *, head: bool = False) -> None:
        nodes[child.key] = child
        child.parent = parent.key
        (parent.head if head else parent.sortable).append(child.key)

    def add_up(parent: Node, child: Node) -> None:
        parent.total_tokens += child.total_tokens
        _merge_latest(parent, child.latest_key, child.first_pos)

    # -- definitions: one node per distinct version; a single version is the "Definition" node itself
    by_tool_defs: dict[str, list[Leaf]] = {}
    for leaf in definitions:
        by_tool_defs.setdefault(leaf.tool, []).append(leaf)
    for tool, leaves in by_tool_defs.items():
        root = tool_node(tool)
        def_nodes = [
            Node(definition_key(tool, leaf.hash), KIND_DEFINITION, f"Definition · {short_hash(leaf.hash)}", None, tool,
                 size_tokens=leaf.size_tokens, occurrences=leaf.occurrences, requests=leaf.requests,
                 total_tokens=leaf.total_tokens, first_pos=leaf.first_pos, latest_key=leaf.latest_key,
                 source_key=baseline_source_key(tool), hash=leaf.hash)
            for leaf in sorted(leaves, key=lambda leaf: leaf.hash)
        ]
        if len(def_nodes) == 1:
            def_nodes[0].label = "Definition"
            attach(def_nodes[0], root, head=True)
            add_up(root, def_nodes[0])
        else:
            group = Node(f"defs:{tool}", KIND_DEFINITIONS, f"Definition ({len(def_nodes)} versions)", None, tool,
                         source_key=baseline_source_key(tool))
            attach(group, root, head=True)
            for node in def_nodes:
                attach(node, group)
                group.occurrences += node.occurrences
                add_up(group, node)
            add_up(root, group)

    # -- calls: one invocation per (tool, call hash); the same call text issued twice is one invocation
    invocations: dict[str, Node] = {}
    source_votes: dict[str, dict[str, int]] = {}
    for leaf in calls:
        tool_node(leaf.tool)
        key = invocation_key(leaf.tool, leaf.hash)
        node = invocations.get(key)
        if node is None:
            node = invocations[key] = Node(
                key, KIND_INVOCATION, f"call · {short_hash(leaf.hash)}", None, leaf.tool, requests=0, hash=leaf.hash,
            )
        node.occurrences += leaf.occurrences
        node.requests = (node.requests or 0) + leaf.requests
        node.total_tokens += leaf.total_tokens
        node.size_tokens = max(node.size_tokens or 0, leaf.size_tokens)
        _merge_latest(node, leaf.latest_key, leaf.first_pos)
        votes = source_votes.setdefault(key, {})
        source = leaf.source_key or baseline_source_key(leaf.tool)
        votes[source] = votes.get(source, 0) + leaf.occurrences
    for key, node in invocations.items():
        votes = source_votes[key]
        node.source_key = max(votes, key=lambda s: (votes[s], s))

    # -- results: linked ones hang under their invocation, the rest under "Unlinked results"
    unlinked_groups: dict[str, Node] = {}
    for leaf in results:
        tool = leaf.tool
        parent = invocations.get(invocation_key(tool, leaf.call_hash)) if leaf.call_hash is not None else None
        if parent is not None:
            node = Node(result_key(tool, leaf.call_hash, leaf.hash), KIND_RESULT, f"result · {short_hash(leaf.hash)}",
                        None, tool, size_tokens=leaf.size_tokens, occurrences=leaf.occurrences, requests=leaf.requests,
                        total_tokens=leaf.total_tokens, first_pos=leaf.first_pos, latest_key=leaf.latest_key,
                        source_key=parent.source_key, hash=leaf.hash)
            attach(node, parent)
            parent.total_tokens += node.total_tokens  # not add_up: the invocation's "latest" stays the call itself
            continue
        root = tool_node(tool)
        group = unlinked_groups.get(tool)
        if group is None:
            group = unlinked_groups[tool] = Node(f"unlinked:{tool}", KIND_UNLINKED, "Unlinked results", None, tool)
            attach(group, root, head=True)
        node = Node(unlinked_result_key(tool, leaf.hash), KIND_RESULT, f"result · {short_hash(leaf.hash)}",
                    None, tool, size_tokens=leaf.size_tokens, occurrences=leaf.occurrences, requests=leaf.requests,
                    total_tokens=leaf.total_tokens, first_pos=leaf.first_pos, latest_key=leaf.latest_key,
                    source_key=baseline_source_key(tool), hash=leaf.hash)
        attach(node, group)
        group.occurrences += node.occurrences
        add_up(group, node)

    # -- sources: the invocations of one tool grouped by source key (the level is hidden for one baseline source)
    by_tool_inv: dict[str, dict[str, list[Node]]] = {}
    for node in invocations.values():
        by_tool_inv.setdefault(node.tool, {}).setdefault(node.source_key or "", []).append(node)
    for tool, per_source in by_tool_inv.items():
        root = tool_node(tool)
        hide = not show_sources or (len(per_source) == 1 and next(iter(per_source)) == baseline_source_key(tool))
        for source, members in per_source.items():
            src = Node(source_node_key(tool, source), KIND_SOURCE, source, root.key, tool, source_key=source, hidden=hide)
            nodes[src.key] = src
            for node in members:
                nodes[node.key] = node
                node.parent = src.key
                src.sortable.append(node.key)
                src.occurrences += node.occurrences
                add_up(src, node)
            root.sortable.extend(src.sortable if hide else [src.key])
            root.occurrences += src.occurrences
            add_up(root, src)

    # unlinked results add to their tool's total but are not calls
    for tool, group in unlinked_groups.items():
        add_up(tool_node(tool), group)

    # -- tools that are carried but never called: say so explicitly
    for key in tree.roots:
        node = nodes[key]
        defs = [nodes[k] for k in node.head if nodes[k].kind in (KIND_DEFINITION, KIND_DEFINITIONS)]
        if defs and not node.sortable:
            node.unused = True
            attach(Node(f"nocalls:{node.tool}", KIND_NOCALLS, "No calls in this scope", None, node.tool,
                        total_tokens=sum(d.total_tokens for d in defs)), node, head=True)
    return tree
