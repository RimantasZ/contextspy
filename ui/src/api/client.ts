// Copyright 2026 Rimantas Zukaitis
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
// API base URL — works both in dev (proxied by Vite) and prod (same origin)
const BASE = '/api'

/** Encode a value used as a URL path segment so route params cannot alter the API path (e.g. `../`). */
function seg(value: string | number): string {
  return encodeURIComponent(String(value))
}

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  })
  if (!res.ok) {
    const err = await res.text()
    throw new Error(`API error ${res.status}: ${err}`)
  }
  return res.json() as Promise<T>
}

// ---- Types ----------------------------------------------------------------

export interface Session {
  id: string
  name: string
  started_at: string
  ended_at: string | null
  is_active: boolean
  /** Lifecycle state; `archived` is one-way (raw payloads and block text removed). */
  status: 'active' | 'ended' | 'archived'
  archived_at: string | null
}

export interface ArchiveResult {
  session: Session
  /** True when the session was already archived; the purge ran again and only removed stragglers. */
  already_archived: boolean
  freed: { requests: number; request_body_bytes: number; content_rows: number; content_bytes: number }
  space: {
    auto_vacuum: 'incremental' | 'none'
    reclaimed_bytes: number
    free_bytes_remaining: number
    note: string | null
  }
}

/** Request-local refinements of `purpose`; every key is optional and new keys may appear. */
export interface PurposeDetail {
  has_user_text?: boolean
  trailing_tool_results?: string[]
  response?: { kind: 'tool_calls' | 'mixed' | 'final_text' | 'empty'; tool_calls?: string[] }
  [key: string]: unknown
}

export interface Request {
  id: string
  session_id: string | null
  timestamp: string
  started_at: string | null
  completed_at: string
  started_at_source: 'observed' | 'estimated' | 'completion_fallback'
  provider: string
  model: string | null
  agent: string | null
  endpoint: string
  duration_ms: number | null
  ttft_ms: number | null
  speed: RequestSpeed
  status_code: number | null
  transport: string
  response_transport: string
  response_reconstructed: boolean
  response_complete: boolean
  capture_error: Record<string, unknown> | null
  provider_response_id: string | null
  predecessor_response_id: string | null
  invocation_outcome: 'completed' | 'failed' | 'incomplete' | 'unknown'
  context_fidelity: 'complete' | 'partial' | 'opaque'
  context_notes: string[]
  tokens_system_prompt: number
  tokens_tool_definitions: number
  tokens_tool_results: number
  tokens_file_contents: number
  tokens_conversation_history: number
  tokens_current_user_message: number
  tokens_assistant_prefill: number
  tokens_uncategorized: number
  tokens_total_input: number
  tokens_total_output: number
  tokens_output_text: number
  tokens_output_thinking: number
  provider_input_tokens: number | null
  provider_output_tokens: number | null
  provider_reasoning_tokens: number | null
  cache_read_tokens: number | null
  cache_creation_tokens: number | null
  usage_extra: Record<string, unknown> | null
  session_seq: number | null
  tokenizer: string
  /** Inferred main purpose (user_turn, tool_continuation, compaction, housekeeping, unknown); null = not classified. */
  purpose: string | null
  purpose_detail: PurposeDetail | null
  classifier_version: number | null
  /** Why stored payloads may be missing; only on the detail response. */
  content_state?: 'retained' | 'archived' | 'not_retained'
  /** When the owning session was archived (detail response only). */
  session_archived_at?: string | null
  context_accounting: {
    visible_input_tokens: number
    provider_input_tokens: number | null
    cached_input_tokens: number | null
    cache_write_tokens: number | null
    unattributed_difference: number | null
    visible_coverage_pct: number | null
    cached_share_pct: number | null
  }
  raw_request_body?: string | null
  raw_response_body?: string | null
  canonical_request_body?: string | null
  canonical_response_body?: string | null
  request_body?: string | null
  response_body?: string | null
  response_events?: unknown[] | null
}

interface TokenWindowSegment {
  text: string
  start: number
  end: number
  token_count: number
}

export interface TokenWindowResponse {
  segments: TokenWindowSegment[]
  window_start: number
  window_end: number
  total_length: number
  truncated_before: boolean
  truncated_after: boolean
  tokenizer: string
}

interface CategoryStats {
  tokens: number
  pct: number
}

export interface LatencyStats {
  avg_ms: number | null
  p50_ms: number | null
  p95_ms: number | null
  p99_ms: number | null
  min_ms: number | null
  max_ms: number | null
}

interface SessionTiming {
  first_request_at: string | null
  last_request_at: string | null
  elapsed_ms: number | null
  active_duration_ms: number | null
}

export interface CacheStats {
  /** Mean of each request's own (cache_read + cache_creation) / provider_input_tokens, as a %. */
  avg_pct: number | null
  /** Token-weighted: sum(cache_read + cache_creation) / sum(provider_input_tokens) across the session, as a %. */
  overall_pct: number | null
  /** Requests whose provider reported cache usage at all (others are excluded, not counted as 0%). */
  reporting_request_count: number
}

export interface Stats {
  request_count: number
  tokens_total_input: number
  tokens_total_output: number
  /** Output split: generated text vs. reasoning. Both roll up into tokens_total_output. */
  tokens_output_text: number
  tokens_output_thinking: number
  /** Provider-reported prompt-cache usage, aggregated across the requests (see CacheStats). */
  cache: CacheStats
  by_category: Record<string, CategoryStats>
  by_provider: Record<string, number>
  by_agent: Record<string, number>
  by_model: Record<string, number>
  latency: LatencyStats
  by_status: Record<string, number>
  /** Count of requests with status_code >= 400. */
  error_count: number
  unknown_status_count: number
  session_timing: SessionTiming
}

export interface TimelineBucket {
  bucket: string
  request_count: number
  tokens_total_input: number
}

export interface TrendMetric {
  id: string
  label: string
  unit: 'tokens' | 'percent' | 'ms' | 'count' | 'tps'
  /** 'composition' metrics are a stacked breakdown into `parts` instead of a single number. */
  kind: 'scalar' | 'composition'
  parts: Array<{ id: string; label: string }>
  /** True when the value is our own token estimate rather than a provider-reported figure. */
  estimated: boolean
  /** Shown when no plotted point has a value for this metric. */
  empty_hint: string | null
}

export interface TrendPoint {
  request_id: string
  session_seq: number | null
  /** 1-based position in the session; Request-axis fallback when session_seq is null. */
  ordinal: number
  time: string
  context_fidelity: string
  purpose: string | null
  values: Record<string, number | null>
  /** Per composition metric id: tokens per part. */
  parts: Record<string, Record<string, number>>
}

export interface TrendSeries {
  key: string
  label: string
  auxiliary: boolean
  request_count: number
  points: TrendPoint[]
}

/** Session aggregate of one speed kind over the requests that met the quality rules. */
export interface SpeedSummary {
  qualified: number
  total: number
  /** sum(tokens) / sum(time), not the mean of per-request rates */
  weighted_tps: number | null
  median_tps: number | null
  /** qualified requests whose timing was reported by the server rather than inferred */
  reported: number
}

/** One request's speed estimate; `reason` says why `tps` is null. */
export interface RequestSpeedValue {
  tps: number | null
  tokens: number | null
  ms: number | null
  reason: string | null
}

export interface RequestSpeed {
  source: 'reported' | 'inferred' | 'unknown'
  prefill: RequestSpeedValue
  decode: RequestSpeedValue
}

export interface SessionTrend {
  session_id: string
  speed: { prefill: SpeedSummary; decode: SpeedSummary }
  metrics: TrendMetric[]
  series: TrendSeries[]
}

export interface SessionSummaryEntry {
  type: 'session' | 'gap'
  session_id: string | null
  name: string | null
  started_at: string
  ended_at: string | null
  /** null while active (no ended_at yet). */
  duration_ms: number | null
  is_active: boolean
  /** Absent on gap entries (periods without a session). */
  status?: Session['status']
  archived_at?: string | null
  request_count: number
  tokens_in: number
  tokens_out: number
  tokens_system_prompt: number
  tokens_tool_definitions: number
  tokens_tool_results: number
  tokens_file_contents: number
  tokens_conversation_history: number
  tokens_current_user_message: number
  tokens_assistant_prefill: number
  tokens_uncategorized: number
}

export interface ToolStat {
  tool_name: string
  definition_tokens: number
  result_tokens: number
}

/** One image, file, audio or video part of a block (`attrs.media`). */
export interface MediaItem {
  kind: 'image' | 'document' | 'audio' | 'video' | 'file'
  tokens: number
  /** `published`: the model's documented rule; `rough`: no rule for the model; `unavailable`: not estimated. */
  method: 'published' | 'rough' | 'unavailable'
  mime?: string
  name?: string
  detail?: string
  width?: number
  height?: number
  bytes?: number
  digest?: string
}

export interface RequestBlock {
  id: number
  direction: 'input' | 'output'
  position: number
  message_index: number | null
  block_type: string
  category: string | null
  content: string | null
  content_purged: boolean
  token_count: number
  tool_name: string | null
  tool_call_id: string | null
  attrs: Record<string, unknown>
  /** What produced the block, e.g. `tool:Read`, `mcp:github/create_issue`, `bash:git`; null before classification. */
  source_key: string | null
  /** Kind of work the source represents (read, search, edit, vcs, test, command, web, orchestration, mcp, other). */
  activity: string | null
  /** Typed path into the canonical request/response JSON this block came from; null when unknown. */
  json_path: (string | number)[] | null
  /** The file a read/edit tool call (and its result) targets; null when unknown or not a file tool. */
  file_path: string | null
  linked_call_id: number | null
  linked_definition_id: number | null
  linked_previous_message_id: number | null
  /** Earliest session_seq (within the same session) this block's content was
   *  first seen at; null with no session, or no content to hash (e.g. structural blocks). */
  first_seen_session_seq: number | null
}

export type OccurrenceScope = 'conversation' | 'session'

/** A maximal run of consecutive requests (positions in the scope's order) that contain the block. */
export interface OccurrenceRun {
  from_position: number
  to_position: number
  from_seq: number | null
  to_seq: number | null
  request_count: number
  occurrence_count: number
}

export interface OccurrenceEntry {
  request_id: string
  /** The block's own row id in that request, so the request can be opened with it selected. */
  block_id: number
  position: number
  session_seq: number | null
  conversation_code: string | null
  token_count: number
  context_fidelity: string
  is_current: boolean
}

export interface BlockOccurrences {
  /** The scope actually used; differs from `requested_scope` when `scope_note` is set. */
  scope: OccurrenceScope | 'request'
  requested_scope: OccurrenceScope
  scope_note: 'no_session' | 'auxiliary_request' | 'conversation_unavailable' | null
  identity: {
    kind: 'content_hash' | 'none'
    block_type: string
    tool_name: string | null
    source_key: string | null
    activity: string | null
  }
  ranges: OccurrenceRun[]
  requests_sample: OccurrenceEntry[]
  totals: {
    occurrence_count: number
    request_count: number
    tokens_per_occurrence: number | null
    total_visible_tokens: number
    first_seen_session_seq: number | null
    last_seen_session_seq: number | null
    in_latest_request_of_scope: boolean
    scope_request_count: number
    fidelity_counts: Record<string, number>
  }
}

// ---- Hot spots ------------------------------------------------------------

export type HotspotGroup = 'block' | 'source' | 'file'
export type HotspotSort = 'total_tokens' | 'occurrences' | 'size'
export type HotspotInContext = 'all' | 'current' | 'dropped'

export interface HotspotParams {
  group?: HotspotGroup
  /** `auto`: the whole session when it has one conversation, else the latest conversation. */
  scope?: OccurrenceScope | 'auto'
  conversation?: string | null
  sort?: HotspotSort
  category?: string | null
  block_type?: string | null
  source?: string | null
  in_context?: HotspotInContext
  /** Only blocks that occur at least this many times (0 or 1: all). */
  min_occurrences?: number
  limit?: number
  offset?: number
}

/** A representative occurrence: the latest one, so a click can open its request with the block selected. */
export interface HotspotOccurrence {
  request_id: string | null
  block_id: number
  session_seq: number | null
}

interface HotspotRowBase {
  key: string
  occurrence_count: number
  request_count: number
  total_tokens: number
  /** Share of the scope's visible tokens, 0-100. */
  share_pct: number
}

export interface BlockHotspotRow extends HotspotRowBase {
  block_type: string | null
  /** Only when the same content occurs under several block types. */
  block_types?: string[]
  category: string | null
  tool_name: string | null
  source_key: string | null
  activity: string | null
  file_path: string | null
  label: string | null
  /** First characters of the content; null once the content is purged or archived. */
  preview: string | null
  content_purged: boolean
  /** Null when the occurrences disagree on size. */
  tokens_per_occurrence: number | null
  first_seen_session_seq: number | null
  last_seen_session_seq: number | null
  in_latest_request: boolean
  /** More than one run means the block left the context and came back. */
  run_count: number
  latest: HotspotOccurrence
}

export interface SourceHotspotRow extends HotspotRowBase {
  source_key: string
  activity: string | null
  distinct_blocks: number
  largest: HotspotOccurrence & { token_count: number; label: string | null }
}

export interface FileHotspotRow extends HotspotRowBase {
  file_path: string
  distinct_versions: number
  /** Visible tokens of the tool results that read the file. */
  result_tokens: number
  /** Visible tokens of the tool calls that wrote or edited it. */
  call_tokens: number
  first_seen_session_seq: number | null
  last_seen_session_seq: number | null
  in_latest_request: boolean
  latest: HotspotOccurrence
}

export interface HotspotInputTotals {
  request_count: number
  /** Sum of the input tokens of every request. */
  input_tokens_total: number
  /** Input tokens of the last request: the current context size. */
  latest_input_tokens: number
}

interface HotspotsResponseBase {
  scope: OccurrenceScope
  requested_scope: OccurrenceScope | 'auto'
  scope_note: 'conversation_unavailable' | 'auxiliary_request' | null
  sort: HotspotSort
  conversations: { key: string; code: string | null; request_count: number; selected: boolean }[]
  /** Input tokens of the whole session and of the selected conversation (null when the scope is the whole session); unaffected by the filters. */
  input_totals: { session: HotspotInputTotals; conversation: HotspotInputTotals | null }
  summary: {
    scope_request_count: number
    visible_tokens_total: number
    occurrences_total: number
    fidelity_counts: Record<string, number>
    /** Blocks without a content hash (hidden or empty); null outside the block grouping. */
    unidentifiable: { blocks: number; tokens: number } | null
    returned_tokens: number
    returned_share_pct: number
  }
  total_rows: number
  has_more: boolean
}

export type SessionHotspots =
  | (HotspotsResponseBase & { group: 'block'; rows: BlockHotspotRow[] })
  | (HotspotsResponseBase & { group: 'source'; rows: SourceHotspotRow[] })
  | (HotspotsResponseBase & { group: 'file'; rows: FileHotspotRow[] })

/** Mirrors `SORTS` in contextspy/analysis/tool_tree.py (the API validates `sort` against it). */
export const TOOL_TREE_SORTS = ['occurrences', 'size', 'total'] as const
export type ToolTreeSort = (typeof TOOL_TREE_SORTS)[number]
export type ToolTreeScope = 'auto' | 'conversation' | 'session'
type ToolTreeKind =
  | 'tool' | 'source' | 'definitions' | 'definition' | 'nocalls' | 'unlinked' | 'invocation' | 'result'

interface ToolTreeOccurrence {
  request_id: string | null
  block_id: number
  session_seq: number | null
}

export interface ToolTreeRow {
  key: string
  kind: ToolTreeKind
  label: string
  tool_name: string
  source_key: string | null
  /** Tokens of one distinct block; null for groups (tool, source, ...). */
  size_tokens: number | null
  occurrence_count: number
  request_count: number | null
  /** Accumulated tokens over every occurrence (carried-over cost). */
  total_tokens: number
  share_pct: number
  child_count: number
  unused: boolean
  first_seen_session_seq: number | null
  last_seen_session_seq: number | null
  latest: ToolTreeOccurrence | null
  preview: string | null
  content_purged: boolean
}

/** One page of the children of a node (``parent`` null = the tools). */
export interface ToolTreePage {
  parent: string | null
  rows: ToolTreeRow[]
  total_rows: number
  has_more: boolean
  /** What the rows after this page add up to: the "other (k more)" row. */
  remaining: { count: number; total_tokens: number; occurrences: number }
}

type ToolTreeFocus =
  | { found: true; node: string; path: string[]; chain: ToolTreePage[] }
  | {
      found: false
      reason: 'block_not_found' | 'not_a_tool_block' | 'outside_scope' | 'not_in_tree'
      scope_hint?: { scope: 'conversation' | 'session'; conversation: string | null }
    }

export interface ToolTreeResponse extends Omit<ToolTreePage, 'parent'> {
  scope: 'conversation' | 'session'
  requested_scope: ToolTreeScope
  scope_note: 'conversation_unavailable' | 'auxiliary_request' | null
  sort: ToolTreeSort
  conversations: { key: string; code: string | null; request_count: number; selected: boolean }[]
  summary: {
    scope_request_count: number
    visible_tokens_total: number
    tool_tokens_total: number
    tool_count: number
    fidelity_counts: Record<string, number>
    unused: { tools: number; tokens: number }
  }
  focus: ToolTreeFocus | null
}

export interface ToolTreeParams {
  scope?: ToolTreeScope
  conversation?: string | null
  sort?: ToolTreeSort
  limit?: number
  focus_block?: number | null
  focus_node?: string | null
  unused_only?: boolean
  /** Show the source level (off: invocations sit directly under their tool). */
  sources?: boolean
}

export interface OccurrenceRequests {
  scope: OccurrenceScope | 'request'
  requests: OccurrenceEntry[]
  has_more: boolean
}

interface LineageDeltaBucket {
  blocks: number
  tokens: number
  by_category: Record<string, { blocks: number; tokens: number }>
  by_block_type: Record<string, { blocks: number; tokens: number }>
}

interface LineageDeltaSummary {
  persisted: LineageDeltaBucket
  promoted: LineageDeltaBucket
  added: LineageDeltaBucket
  removed: LineageDeltaBucket
  replaced: {
    blocks: number
    tokens_before: number
    tokens_after: number
  }
}

export interface LineageNode {
  request_id: string
  session_id: string | null
  session_seq: number | null
  started_at: string
  started_at_source: 'observed' | 'estimated' | 'completion_fallback'
  completed_at: string
  duration_ms: number | null
  provider: string
  agent: string | null
  model: string | null
  endpoint: string
  context_fidelity: 'complete' | 'partial' | 'opaque'
  tokens_total_input: number
  tokens_total_output: number
  provider_response_id: string | null
  predecessor_response_id: string | null
  external: boolean
  /** "C<n>" / "AUX" as on conversation request cards; null for requests outside the session. */
  conversation_code?: string | null
  /** Neighbouring requests in the same conversation (session order); not proven parent/child links. */
  conversation_previous_request_id?: string | null
  conversation_next_request_id?: string | null
  parent_state: 'exact' | 'inferred' | 'ambiguous' | 'root' | 'unresolved_exact' | 'unavailable' | 'external'
  lineage_key: string
  lineage_number: number
  depth: number
  branch: number
  is_fork: boolean
  conversation_fork_status: 'none' | 'confirmed' | 'unconfirmed_graph_branch'
  parent_request_id: string | null
  conversation_membership: Array<{ key: string; state: 'confirmed' | 'unassigned' | 'provisional_unassigned' }>
}

export interface LineageEdge {
  source_request_id: string
  target_request_id: string
  relation_type: 'context_continuation' | 'delegation' | 'contribution'
  certainty: 'exact' | 'inferred' | 'suggested'
  confidence: number | null
  evidence_source: 'provider' | 'agent' | 'tool' | 'context_diff'
  evidence: {
    reason_codes?: string[]
    predecessor_response_id?: string
    candidate_margin?: number
    retained_weight?: number
    promoted_weight?: number
    child_coverage?: number
  }
  delta: { summary: LineageDeltaSummary } | null
  external_source: boolean
}

export interface LineageGraph {
  capture: Session
  session?: Session
  analysis_version: string
  nodes: LineageNode[]
  edges: LineageEdge[]
  conversation_count: number
  confirmed_parallel_streams: number
  lineage_fragment_count: number
  diagnostic_path_count?: number
  lineage_paths: Array<{
    key: string
    request_ids: string[]
    leaf_request_id: string
    root_request_id: string
    root_session_seq: number | null
    leaf_session_seq: number | null
    request_count: number
    last_activity: string
    start_parent_state: LineageNode['parent_state']
  }>
  conversations: Array<{
    key: string
    label: string
    evidence: 'default' | 'fork' | 'parallel_chains' | 'stream_affinity' | 'independent_agent_stream' | 'distinct_stream_hint' | 'sustained_chain' | 'unresolved_stream'
    fork_parent_request_id: string | null
    request_ids: string[]
    confirmed_request_ids: string[]
  }>
  auxiliary?: {
    key: string
    label: 'Auxiliary requests'
    evidence: 'auxiliary'
    fork_parent_request_id: null
    request_ids: string[]
    confirmed_request_ids: string[]
  } | null
  auxiliary_request_count?: number
  stream_bridges: Record<string, {
    prior_request_id: string
    evidence: 'context_affinity' | 'compaction_affinity'
    parent_edge: false
  }>
  unresolved_predecessors: Array<{
    request_id: string
    provider: string
    predecessor_response_id: string
    reason?: string
  }>
  ambiguous_candidates: Array<{
    request_id: string
    reason?: string
    candidates: Array<{
      request_id: string
      confidence: number
      evidence: LineageEdge['evidence']
    }>
  }>
}

export interface ContextDiffResponse {
  parent_request_id: string
  child_request_id: string
  /** Child input block ids not already present in the parent (computed server-side). */
  new_child_block_ids: number[]
  delta: {
    summary: LineageDeltaSummary
    persisted: Array<{ parent_block_id: number; child_block_id: number }>
    promoted: Array<{ parent_block_id: number; child_block_id: number }>
    added: number[]
    removed: number[]
    replaced: Array<{ parent_block_id: number; child_block_id: number; slot: string }>
    unavailable_parent_blocks: number[]
    unavailable_child_blocks: number[]
  }
}

export interface ProxyStatus {
  running: boolean
  port: number
  cert_installed: boolean
  paused: boolean
}

// ---- Session API ----------------------------------------------------------

function queryString(params: object): string {
  const qs = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '' && value !== false) qs.set(name, String(value))
  }
  return qs.toString()
}

export const sessionsApi = {
  trend: (id: string) => apiFetch<SessionTrend>(`/sessions/${seg(id)}/trend`),
  list: () => apiFetch<{ sessions: Session[] }>('/sessions'),
  get: (id: string) => apiFetch<{ session: Session; stats: Stats }>(`/sessions/${seg(id)}`),
  create: (name: string) =>
    apiFetch<{ session: Session; warning: string | null }>('/sessions', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  end: (id: string) =>
    apiFetch<{ session: Session }>(`/sessions/${seg(id)}/end`, { method: 'POST' }),
  reopen: (id: string) =>
    apiFetch<{ session: Session; warning: string | null }>(`/sessions/${seg(id)}/reopen`, { method: 'POST' }),
  switch: (id: string, fromSessionId: string) =>
    apiFetch<{ session: Session; warning: string | null }>(`/sessions/${seg(id)}/switch`, {
      method: 'POST',
      body: JSON.stringify({ from_session_id: fromSessionId }),
    }),
  archive: (id: string) =>
    apiFetch<ArchiveResult>(`/sessions/${seg(id)}/archive`, { method: 'POST' }),
  hotspots: (id: string, params: HotspotParams) => {
    const qs = new URLSearchParams()
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') qs.set(name, String(value))
    }
    return apiFetch<SessionHotspots>(`/sessions/${seg(id)}/hotspots?${qs}`)
  },
  toolTree: (id: string, params: ToolTreeParams) =>
    apiFetch<ToolTreeResponse>(`/sessions/${seg(id)}/tool-tree?${queryString(params)}`),
  toolTreeChildren: (id: string, node: string, params: Omit<ToolTreeParams, 'focus_block' | 'focus_node' | 'unused_only'> & { offset?: number }) =>
    apiFetch<ToolTreePage>(`/sessions/${seg(id)}/tool-tree/children?${queryString({ ...params, node })}`),
  rename: (id: string, name: string) =>
    apiFetch<{ session: Session }>(`/sessions/${seg(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  delete: (id: string, deleteRequests = false) =>
    apiFetch<{ deleted: string }>(`/sessions/${seg(id)}?delete_requests=${deleteRequests}`, { method: 'DELETE' }),
  lineage: (id: string) => apiFetch<LineageGraph>(`/sessions/${seg(id)}/lineage`),
  lineageRevision: (id: string) => apiFetch<{ revision: string }>(`/sessions/${seg(id)}/lineage/revision`),
  conversations: (id: string, groupOffset = 0, revision?: string, groupKey?: string) => {
    const q = new URLSearchParams({ group_offset: String(groupOffset) })
    if (revision) q.set('revision', revision)
    if (groupKey) q.set('group_key', groupKey)
    return apiFetch<SessionConversationsData>(`/sessions/${seg(id)}/conversations?${q}`)
  },
  conversationRequests: (id: string, groupKey: string, revision: string, cursor?: string | null) => {
    const q = new URLSearchParams({ group_key: groupKey, revision, limit: '15' })
    if (cursor) q.set('cursor', cursor)
    return apiFetch<SessionConversationPage>(`/sessions/${seg(id)}/conversations/requests?${q}`)
  },
  sequence: (id: string, revision?: string, cursor?: string | null) => {
    const q = new URLSearchParams({ limit: '15' })
    if (revision) q.set('revision', revision)
    if (cursor) q.set('cursor', cursor)
    return apiFetch<SessionSequencePage>(`/sessions/${seg(id)}/sequence?${q}`)
  },
  requestContext: (id: string, requestId: string, revision?: string) => {
    const q = new URLSearchParams()
    if (revision) q.set('revision', revision)
    return apiFetch<{ session_id: string; revision: string; context_change: DashboardContextChange }>(
      `/sessions/${seg(id)}/sequence/${seg(requestId)}/context?${q}`,
    )
  },
}

// ---- Requests API ---------------------------------------------------------

export const requestsApi = {
  list: (params: { session_id?: string; provider?: string; agent?: string; model?: string; q?: string; status_category?: string; sort_by?: string; sort_dir?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams()
    if (params.session_id) qs.set('session_id', params.session_id)
    if (params.provider) qs.set('provider', params.provider)
    if (params.agent) qs.set('agent', params.agent)
    if (params.model) qs.set('model', params.model)
    if (params.q) qs.set('q', params.q)
    if (params.status_category) qs.set('status_category', params.status_category)
    if (params.limit != null) qs.set('limit', String(params.limit))
    if (params.offset != null) qs.set('offset', String(params.offset))
    if (params.sort_by != null) qs.set('sort_by', params.sort_by)
    if (params.sort_dir != null) qs.set('sort_dir', params.sort_dir)
    return apiFetch<{ requests: Request[] }>(`/requests?${qs}`)
  },
  get: (id: string) => apiFetch<{ request: Request }>(`/requests/${seg(id)}`),
  blocks: (id: string) =>
    apiFetch<{
      session_seq: number | null
      blocks: RequestBlock[]
      token_totals?: Record<'input' | 'output', Record<string, number>>
    }>(`/requests/${seg(id)}/blocks`),
  blockOccurrences: (id: string, blockId: number, scope: OccurrenceScope) =>
    apiFetch<BlockOccurrences>(`/requests/${seg(id)}/blocks/${seg(blockId)}/occurrences?scope=${seg(scope)}`),
  occurrenceRequests: (id: string, blockId: number, scope: OccurrenceScope, fromPosition: number, toPosition: number, limit = 100) =>
    apiFetch<OccurrenceRequests>(
      `/requests/${seg(id)}/blocks/${seg(blockId)}/occurrences/requests?scope=${seg(scope)}&from_position=${fromPosition}&to_position=${toPosition}&limit=${limit}`,
    ),
  contextDiff: (id: string, parentId: string) =>
    apiFetch<ContextDiffResponse>(`/requests/${seg(id)}/context-diff?parent_id=${encodeURIComponent(parentId)}`),
}

// ---- Stats API ------------------------------------------------------------

export interface DashboardActiveSession {
  id: string
  name: string
  started_at: string
  request_count: number
  tokens_total_input: number
  tokens_total_output: number
}

export interface DashboardRequestFlowItem {
  id: string
  conversation_code?: string
  session_seq: number | null
  timestamp: string
  model: string | null
  duration_ms: number | null
  status_code: number | null
  invocation_outcome: Request['invocation_outcome']
  tokens_total_input: number
  tokens_total_output: number
}

export type LineageRequestFlowItem = DashboardConversation['recent_segments'][number]['request_flow'][number]

export interface SessionSequencePage {
  session_id: string
  revision: string
  request_flow: LineageRequestFlowItem[]
  request_count: number
  next_cursor: string | null
  activity: DashboardActivityPoint[]
}

export interface DashboardActivityPoint {
  id: string
  session_seq: number | null
  timestamp: string
  tokens_total_input: number
  tokens_total_output: number
}

export interface DashboardBlockChange {
  block_type: string
  current_count: number
  previous_count: number
  delta: number
}

export interface DashboardContextChange {
  request_id: string
  session_seq: number | null
  tokens_total_input: number
  provider_input_tokens?: number | null
  parent_request_id: string | null
  parent_session_seq: number | null
  parent_state: LineageNode['parent_state']
  parent_confidence: number | null
  external_parent: boolean
  first_conversation: boolean
  token_delta: number | null
  comparison_fidelity: 'complete' | 'partial' | 'observed_only' | 'unavailable'
  block_changes: DashboardBlockChange[]
  opaque_changes?: number | null
}

export interface DashboardConversation {
  key: string
  label: string
  evidence: 'default' | 'fork' | 'parallel_chains' | 'stream_affinity' | 'independent_agent_stream' | 'distinct_stream_hint' | 'sustained_chain' | 'unresolved_stream' | 'auxiliary'
  fork_parent_request_id: string | null
  latest_request_id: string
  latest_session_seq: number | null
  latest_parent_state: LineageNode['parent_state']
  request_count: number
  unlinked_segment_count: number
  segment_count?: number
  recent_segments: Array<{
    key: string
    gap_reason: LineageNode['parent_state'] | 'fork_branch' | 'graph_branch_unconfirmed' | 'stream_resume_unlinked' | null
    bridge_request_id?: string
    bridge_evidence?: 'context_affinity' | 'compaction_affinity'
    first_request_id?: string
    first_session_seq?: number | null
    latest_session_seq?: number | null
    newest_request_id?: string
    request_count?: number
    segment_start_visible?: boolean
    request_flow: Array<DashboardRequestFlowItem & {
      parent_request_id: string | null
      parent_state: LineageNode['parent_state']
      certainty: LineageEdge['certainty'] | null
      confidence: number | null
      lineage_relation: LineageNode['parent_state'] | LineageEdge['certainty'] | 'context_affinity' | 'compaction_affinity'
      membership_state: 'confirmed' | 'unassigned' | 'provisional_unassigned'
      shared_history: boolean
      fork_status: LineageNode['conversation_fork_status']
    }>
  }>
  has_older_requests: boolean
  context_change: DashboardContextChange
}

export interface SessionConversation extends DashboardConversation {
  latest_activity: string
  unassigned_request_count: number
  segment_count: number
  next_request_cursor: string | null
  segment_index: Array<{
    key: string
    gap_reason: DashboardConversation['recent_segments'][number]['gap_reason'] | 'graph_branch_unconfirmed'
    first_request_id: string
    first_session_seq: number | null
    latest_session_seq: number | null
    newest_request_id: string
    request_count: number
    cursor_before: string | null
  }>
}

export interface SessionConversationsData {
  session_id: string
  revision: string
  conversation_count: number
  confirmed_parallel_streams: number
  lineage_fragment_count: number
  diagnostic_path_count?: number
  primary_key: string | null
  conversations: SessionConversation[]
  auxiliary?: SessionConversation | null
  auxiliary_request_count?: number
  next_group_offset: number | null
}

export interface SessionConversationPage {
  session_id: string
  revision: string
  group_key: string
  segments: SessionConversation['recent_segments']
  next_cursor: string | null
  continues_earlier: boolean
}

export interface DashboardLiveData {
  active_session: DashboardActiveSession | null
  request_flow: LineageRequestFlowItem[]
  sequence_next_cursor?: string | null
  sequence_revision?: string
  activity: DashboardActivityPoint[]
  context_change: DashboardContextChange | null
  conversations: DashboardConversation[]
  auxiliary?: DashboardConversation | null
  auxiliary_request_count?: number
  conversation_count: number
  confirmed_parallel_streams: number
  lineage_fragment_count: number
  diagnostic_path_count?: number
  has_more_conversations: boolean
  most_recent_conversation_key: string | null
}

export const statsApi = {
  overview: () => apiFetch<Stats>('/stats/overview'),
  dashboardLive: () => apiFetch<DashboardLiveData>('/stats/dashboard-live'),
  session: (id: string) => apiFetch<Stats>(`/stats/session/${seg(id)}`),
  timeline: (params: { session_id?: string; bucket?: string }) => {
    const q = new URLSearchParams()
    if (params.session_id) q.set('session_id', params.session_id)
    if (params.bucket) q.set('bucket', params.bucket)
    return apiFetch<{ timeline: TimelineBucket[] }>(`/stats/timeline?${q}`)
  },
  tools: (sessionId?: string, requestId?: string) => {
    const q = new URLSearchParams()
    if (sessionId) q.set('session_id', sessionId)
    if (requestId) q.set('request_id', requestId)
    return apiFetch<{ tools: ToolStat[] }>(`/stats/tools?${q}`)
  },
  sessionsSummary: () => apiFetch<{ entries: SessionSummaryEntry[] }>('/stats/sessions-summary'),
}

// ---- Proxy API ------------------------------------------------------------

export const proxyApi = {
  status: () => apiFetch<ProxyStatus>('/proxy/status'),
  start: () => apiFetch<{ status: string }>('/proxy/start', { method: 'POST' }),
  stop: () => apiFetch<{ status: string }>('/proxy/stop', { method: 'POST' }),
  pause: () => apiFetch<{ paused: boolean }>('/proxy/pause', { method: 'POST' }),
  resume: () => apiFetch<{ paused: boolean }>('/proxy/resume', { method: 'POST' }),
  installCert: () =>
    apiFetch<{ success: boolean; message: string }>('/proxy/install-cert', { method: 'POST' }),
}

// ---- Tokenize API ---------------------------------------------------------

export const tokenizeApi = {
  tokenize: (texts: string[]) =>
    apiFetch<{ results: string[][] }>('/tokenize', {
      method: 'POST',
      body: JSON.stringify({ texts }),
    }),
  window: (text: string, offset: number, signal?: AbortSignal) =>
    apiFetch<TokenWindowResponse>('/tokenize/window', {
      method: 'POST',
      body: JSON.stringify({ text, offset }),
      signal,
    }),
}
