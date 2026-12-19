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
import { useState, useRef, useEffect } from 'react';
import { AgentGraph } from '../components/AgentGraph';
import type { ReactNode } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useSession, useSessionLineage, useSessionConversations, useStatsSession, useTimeline, useSessionTrend, useRequests, useEndSession, useToolStats, useRenameSession } from '../api/hooks';
import { TokenDonut } from '../components/TokenDonut';
import { TimeSeriesChart } from '../components/TimeSeriesChart';
import { SessionTrendChart } from '../components/SessionTrendChart';
import { RequestTable } from '../components/RequestTable';
import type { SortKey } from '../components/RequestTable';
import { ToolBreakdownSection } from '../components/ToolBreakdown';
import { OutputSplit } from '../components/OutputSplit';
import { CacheSplit } from '../components/CacheSplit';
import { DeleteSessionModal } from '../components/DeleteSessionModal';
import { ArchiveSessionModal } from '../components/ArchiveSessionModal';
import { ResumeSessionButton } from '../components/ResumeSessionButton';
import { formatDateTime } from '../lib/format';
import { SessionLineage } from '../components/SessionLineage';
import { SessionConversationSequences } from '../components/SessionConversationSequences';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { HotSpots, HOTSPOT_URL_PARAMS } from '../components/hotspots/HotSpots';
import { ToolsView, TOOL_TREE_URL_PARAMS } from '../components/toolTree/ToolsView';
import type jsPDF from 'jspdf';


function fmtTime(ts: string | null | undefined): string {
  if (!ts) return '—';
  const s = ts.endsWith('Z') || ts.includes('+') ? ts : ts + 'Z';
  return new Date(s).toLocaleString(undefined, { hour12: false });
}

function fmtMs(ms: number | null | undefined): string {
  if (ms == null) return '—';
  if (ms < 1000) return `${ms}ms`;
  const totalS = Math.floor(ms / 1000);
  if (totalS < 60) return `${totalS}s`;
  const m = Math.floor(totalS / 60);
  const s = totalS % 60;
  if (m < 60) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm > 0 ? `${h}h ${rm}m` : `${h}h`;
}

type Bucket = 'minute' | 'hour' | 'day';

export default function SessionDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get('view');
  const view: 'summary' | 'lineage' | 'hotspots' | 'tools' | 'graph' = viewParam === 'graph' || viewParam === 'lineage' || viewParam === 'hotspots' || viewParam === 'tools' ? viewParam : 'summary';
  const mode: 'conversations' | 'fragments' = searchParams.get('mode') === 'fragments' ? 'fragments' : 'conversations';
  const conversationKey = searchParams.get('conversation');
  const conversationLayout: 'sequence' | 'conversations' = conversationKey || searchParams.get('layout') === 'conversations' ? 'conversations' : 'sequence';
  const [bucket, setBucket] = useState<Bucket>('hour');
  const [renamingTitle, setRenamingTitle] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const renameTitleRef = useRef<HTMLInputElement>(null);

  const [reqSortKey, setReqSortKey] = useState<SortKey | null>(null);
  const [reqSortDir, setReqSortDir] = useState<'asc' | 'desc'>('asc');

  function handleReqSortChange(key: SortKey | null, dir: 'asc' | 'desc') {
    setReqSortKey(key);
    setReqSortDir(dir);
  }

  const session = useSession(id ?? '');
  const lineage = useSessionLineage(id ?? '', view === 'lineage' && mode === 'fragments');
  const conversations = useSessionConversations(id ?? '', view === 'lineage' && mode === 'conversations');
  const conversationCount = mode === 'fragments' ? lineage.data?.conversation_count : conversations.data?.conversation_count;
  const stats = useStatsSession(id ?? '');
  const timeline = useTimeline(id, bucket);
  // only the Summary view shows the chart, and it needs the (slow, on long sessions) conversation analysis
  const trend = useSessionTrend(view === 'summary' ? id : undefined);
  const trendMetric = searchParams.get('metric') ?? '';
  function setTrendMetric(value: string) {
    const next = new URLSearchParams(searchParams);
    next.set('metric', value);
    setSearchParams(next, { replace: true });
  }
  const requests = useRequests({ session_id: id, sort_by: reqSortKey ?? undefined, sort_dir: reqSortKey ? reqSortDir : undefined, limit: 500 });
  const toolStats = useToolStats(id);
  const endSession = useEndSession();
  const renameSession = useRenameSession();
  const [deletingSession, setDeletingSession] = useState(false);
  const [archivingSession, setArchivingSession] = useState(false);

  // focus input when rename mode activates
  useEffect(() => {
    if (renamingTitle) renameTitleRef.current?.select();
  }, [renamingTitle]);

  if (session.isLoading) return <div className="page-shell text-[var(--text-muted)]">Loading…</div>;
  if (!session.data) return <div className="page-shell text-[var(--danger)]">Session not found.</div>;

  const s = session.data.session;
  const st = stats.data;

  function startRename() {
    setRenameValue(s.name);
    setRenamingTitle(true);
  }

  function commitRename() {
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== s.name) {
      renameSession.mutate({ id: s.id, name: trimmed }, { onSuccess: () => setRenamingTitle(false), onError: () => setRenamingTitle(false) });
    } else {
      setRenamingTitle(false);
    }
  }

  async function exportPdf() {
    // Report generation is optional; keep its libraries out of the conversation screen's initial bundle.
    const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'), import('jspdf-autotable'),
    ]);
    const doc = new JsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    let y = 40;

    // ── Title ──────────────────────────────────────────────────────────
    doc.setFontSize(18);
    doc.setTextColor(30, 30, 30);
    doc.text(s.name, 40, y);
    y += 22;

    doc.setFontSize(9);
    doc.setTextColor(100, 100, 100);
    doc.text(s.ended_at ? '(closed)' : '(active)', 40, y);
    y += 20;

    // ── Timing ─────────────────────────────────────────────────────────
    doc.setFontSize(12);
    doc.setTextColor(30, 30, 30);
    doc.text('Timing', 40, y);
    y += 6;

    const timing = st?.session_timing;
    autoTable(doc, {
      startY: y,
      head: [['', '']],
      showHead: 'never',
      body: [
        ['Session opened', fmtTime(s.started_at)],
        ['Session closed', s.ended_at ? fmtTime(s.ended_at) : 'Active'],
        ['First request', fmtTime(timing?.first_request_at)],
        ['Last request', fmtTime(timing?.last_request_at)],
        ['Elapsed time', fmtMs(timing?.elapsed_ms)],
        ['Active duration', fmtMs(timing?.active_duration_ms)],
      ],
      theme: 'plain',
      styles: { fontSize: 9 },
      columnStyles: { 0: { textColor: [100, 100, 100], cellWidth: 120 }, 1: { textColor: [30, 30, 30] } },
      margin: { left: 40, right: 40 },
      tableWidth: pageW - 80,
    });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;

    // ── Summary stats ──────────────────────────────────────────────────
    doc.setFontSize(12);
    doc.setTextColor(30, 30, 30);
    doc.text('Summary', 40, y);
    y += 6;

    autoTable(doc, {
      startY: y,
      head: [['Metric', 'Value']],
      body: [
        ['Requests', String(st?.request_count ?? 0)],
        ['Context tokens', (st?.tokens_total_input ?? 0).toLocaleString()],
        ...(st && st.cache.avg_pct != null && st.cache.overall_pct != null
          ? [
              ['   avg cached (per request)', `${st.cache.avg_pct.toFixed(1)}%`],
              ['   overall cached (token-weighted)', `${st.cache.overall_pct.toFixed(1)}%`],
            ]
          : []),
        ['Generated tokens', (st?.tokens_total_output ?? 0).toLocaleString()],
        ...(st && st.tokens_output_thinking > 0
          ? [
              ['   of which output', st.tokens_output_text.toLocaleString()],
              ['   of which thinking', st.tokens_output_thinking.toLocaleString()],
            ]
          : []),
      ],
      theme: 'striped',
      headStyles: { fillColor: [55, 65, 81] },
      margin: { left: 40, right: 40 },
      tableWidth: pageW - 80,
    });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;

    // ── Token breakdown by category ────────────────────────────────────
    if (st && Object.keys(st.by_category).length > 0) {
      doc.setFontSize(12);
      doc.setTextColor(30, 30, 30);
      doc.text('Token breakdown by category', 40, y);
      y += 6;

      autoTable(doc, {
        startY: y,
        head: [['Category', 'Tokens', '%']],
        body: Object.entries(st.by_category).map(([k, v]) => [
          k.replace(/_/g, ' '),
          v.tokens.toLocaleString(),
          `${v.pct.toFixed(1)}%`,
        ]),
        theme: 'striped',
        headStyles: { fillColor: [55, 65, 81] },
        margin: { left: 40, right: 40 },
        tableWidth: pageW - 80,
      });
      y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;
    }

    // ── Tool usage ─────────────────────────────────────────────────────
    const tools = toolStats.data?.tools ?? [];
    if (tools.length > 0) {
      doc.setFontSize(12);
      doc.setTextColor(30, 30, 30);
      doc.text('Tool usage', 40, y);
      y += 6;

      const totalInput = st?.tokens_total_input ?? 0;
      autoTable(doc, {
        startY: y,
        head: [['Tool', 'Def tokens', 'Result tokens', '% context']],
        body: tools.map(t => {
          const combined = t.definition_tokens + t.result_tokens;
          const pct = totalInput > 0 ? `${((combined / totalInput) * 100).toFixed(1)}%` : '—';
          return [
            t.tool_name,
            t.definition_tokens.toLocaleString(),
            t.result_tokens > 0 ? t.result_tokens.toLocaleString() : '—',
            pct,
          ];
        }),
        theme: 'striped',
        headStyles: { fillColor: [55, 65, 81] },
        margin: { left: 40, right: 40 },
        tableWidth: pageW - 80,
      });
      y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;
    }

    // ── Requests ───────────────────────────────────────────────────────
    const reqs = requests.data?.requests ?? [];
    if (reqs.length > 0) {
      doc.setFontSize(12);
      doc.setTextColor(30, 30, 30);
      doc.text('Requests', 40, y);
      y += 6;

      // Only widen the table with the output split when the session actually
      // has reasoning — mirrors the Summary section above.
      const anyThinking = reqs.some(r => r.tokens_output_thinking > 0);

      const head = anyThinking
        ? ['Time', 'Provider', 'Model', 'Tokens in', 'Output', 'Thinking', 'Total out', 'Status']
        : ['Time', 'Provider', 'Model', 'Tokens in', 'Tokens out', 'Status'];

      const body = reqs.map(r => {
        const lead = [
          new Date(r.timestamp).toLocaleString(),
          r.provider,
          r.model ?? '—',
          r.tokens_total_input.toLocaleString(),
        ];
        const out = anyThinking
          ? [
              r.tokens_output_text.toLocaleString(),
              r.tokens_output_thinking > 0 ? r.tokens_output_thinking.toLocaleString() : '—',
              r.tokens_total_output.toLocaleString(),
            ]
          : [r.tokens_total_output.toLocaleString()];
        return [...lead, ...out, String(r.status_code ?? r.invocation_outcome)];
      });

      // Totals row, so the per-request numbers can be reconciled against the
      // Summary section without adding them up by hand.
      const sum = (pick: (r: (typeof reqs)[number]) => number) => reqs.reduce((a, r) => a + pick(r), 0);
      const footLead = ['Total', '', '', sum(r => r.tokens_total_input).toLocaleString()];
      const footOut = anyThinking
        ? [
            sum(r => r.tokens_output_text).toLocaleString(),
            sum(r => r.tokens_output_thinking).toLocaleString(),
            sum(r => r.tokens_total_output).toLocaleString(),
          ]
        : [sum(r => r.tokens_total_output).toLocaleString()];

      autoTable(doc, {
        startY: y,
        head: [head],
        body,
        foot: [[...footLead, ...footOut, '']],
        theme: 'striped',
        headStyles: { fillColor: [55, 65, 81] },
        footStyles: { fillColor: [229, 231, 235], textColor: [30, 30, 30], fontStyle: 'bold' },
        margin: { left: 40, right: 40 },
        tableWidth: pageW - 80,
        styles: { fontSize: 8 },
        columnStyles: anyThinking
          ? { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } }
          : { 3: { halign: 'right' }, 4: { halign: 'right' } },
      });
      y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;

      // The request list is capped at 500 rows while Summary covers the whole
      // session — say so rather than letting the two silently disagree.
      const totalReqs = st?.request_count ?? reqs.length;
      if (totalReqs > reqs.length) {
        doc.setFontSize(8);
        doc.setTextColor(120, 120, 120);
        doc.text(
          `Showing the ${reqs.length.toLocaleString()} most recent of ${totalReqs.toLocaleString()} requests; ` +
            'the Summary section above covers all of them.',
          40,
          y,
        );
      }
    }

    // ── Save ───────────────────────────────────────────────────────────
    const ts = new Date(s.started_at)
      .toISOString()
      .replace('T', ' ')
      .replace(/:/g, '-')
      .slice(0, 19);
    doc.save(`${s.name} - ${ts}.pdf`);
  }

  return (
    <div className="page-shell">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/sessions')} className="app-button-ghost text-sm">
            ← Sessions
          </button>
          <h1 className="text-xl font-bold text-[var(--text)]">
            {renamingTitle ? (
              <span className="flex items-center gap-1">
                <input
                  ref={renameTitleRef}
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenamingTitle(false); }}
                  aria-label="Session name"
                  className="app-field w-64 py-0.5 text-xl font-bold"
                />
                <button onClick={commitRename} className="app-button h-8 w-8 px-0 text-[var(--success)]" title="Save" aria-label="Save session name">✓</button>
                <button onClick={() => setRenamingTitle(false)} className="app-button h-8 w-8 px-0" title="Cancel" aria-label="Cancel rename">✕</button>
              </span>
            ) : (
              s.name
            )}
          </h1>
          {s.ended_at === null && (
            <span className="app-badge status-success gap-1">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--success)]" />
              Active
            </span>
          )}
          {s.status === 'archived' && (
            <span className="app-badge" title={s.archived_at ? `Archived ${formatDateTime(s.archived_at)}: raw payloads and block text were removed` : 'Raw payloads and block text were removed'}>
              Archived
            </span>
          )}
        </div>
        <div className="flex gap-2">
          {s.ended_at === null && (
            <button
              onClick={() => endSession.mutate(s.id)}
              disabled={endSession.isPending}
              className="app-button-danger"
            >
              End session
            </button>
          )}
          {s.status === 'ended' && <ResumeSessionButton sessionId={s.id} className="app-button" />}
          <button
            onClick={exportPdf}
            className="app-button-primary"
          >
            Export PDF
          </button>
          {s.status !== 'archived' && (
            <button
              onClick={() => setArchivingSession(true)}
              disabled={s.ended_at === null}
              title={s.ended_at === null ? 'End the session before archiving it' : 'Remove raw payloads and block text (cannot be undone)'}
              className="app-button"
            >
              Archive
            </button>
          )}
          <button
            onClick={startRename}
            className="app-button"
          >
            Rename
          </button>
          <button
            onClick={() => setDeletingSession(true)}
            className="app-button-danger-ghost"
          >
            Delete
          </button>
        </div>
      </div>

      <div className="flex overflow-x-auto sm:justify-end">
        <SegmentedControl
          label="Session view"
          value={view}
          options={[
            { value: 'summary', label: 'Summary' },
            { value: 'lineage', label: 'Conversations', count: conversationCount },
            { value: 'hotspots', label: 'Hot spots' },
            { value: 'tools', label: 'Tools' },
            { value: 'graph', label: 'Agent graph' },
          ]}
          onChange={(nextView) => {
            if ((nextView === 'hotspots' || nextView === 'tools') && view === nextView) return
            const next = new URLSearchParams(searchParams)
            for (const name of [...HOTSPOT_URL_PARAMS, ...TOOL_TREE_URL_PARAMS]) next.delete(name)  // each view starts from its own defaults
            if (nextView !== 'graph') next.delete('calls')
            if (nextView === 'lineage') next.set('view', 'lineage')
            else if (nextView === 'hotspots') { next.set('view', 'hotspots'); next.delete('mode'); next.delete('layout') }
            else if (nextView === 'tools' || nextView === 'graph') { next.set('view', nextView); next.delete('mode'); next.delete('layout') }
            else { next.delete('view'); next.delete('mode') }
            setSearchParams(next)
          }}
        />
      </div>

      {view === 'graph' ? (
        <AgentGraph key={s.id} sessionId={s.id} />
      ) : view === 'tools' ? (
        <ToolsView sessionId={s.id} />
      ) : view === 'hotspots' ? (
        <HotSpots sessionId={s.id} />
      ) : view === 'lineage' ? (
        <div className="min-w-0">
          <div className="mb-5 flex justify-end">
            <SegmentedControl
              label="Conversation display mode"
              value={mode}
              options={[{ value: 'conversations', label: 'Conversation sequences' }, { value: 'fragments', label: 'Lineage diagnostics' }]}
              onChange={(nextMode) => {
                const next = new URLSearchParams(searchParams)
                next.set('view', 'lineage')
                if (nextMode === 'fragments') next.set('mode', 'fragments')
                else next.delete('mode')
                setSearchParams(next)
              }}
            />
          </div>
          {mode === 'fragments' ? (
            lineage.isLoading ? <div className="py-12 text-center text-sm text-[var(--text-muted)]">Analyzing lineage…</div>
              : lineage.error || !lineage.data ? <div className="py-12 text-center text-sm text-[var(--danger)]">Lineage diagnostics could not be loaded.</div>
              : <SessionLineage graph={lineage.data} />
          ) : (
            conversations.isLoading ? <div className="py-12 text-center text-sm text-[var(--text-muted)]">Analyzing conversations…</div>
              : conversations.error || !conversations.data ? <div className="py-12 text-center text-sm text-[var(--danger)]">Conversations could not be loaded.</div>
              : <SessionConversationSequences data={conversations.data} initialGroupKey={conversationKey}
                  layout={conversationLayout} onLayoutChange={(nextLayout) => {
                    const next = new URLSearchParams(searchParams)
                    next.delete('conversation')
                    if (nextLayout === 'conversations') next.set('layout', 'conversations')
                    else next.delete('layout')
                    setSearchParams(next)
                  }} />
          )}
        </div>
      ) : (
        <>

      {/* Timing panel */}
      <div className="panel">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4 text-sm">
          <div>
            <p className="eyebrow mb-0.5">Session started</p>
            <p className="font-medium text-[var(--text)]">{fmtTime(s.started_at)}</p>
          </div>
          <div>
            <p className="eyebrow mb-0.5">Session closed</p>
            <p className="font-medium text-[var(--text)]">
              {s.ended_at ? fmtTime(s.ended_at) : <span className="text-[var(--success)]">Active</span>}
            </p>
          </div>
          <div>
            <p className="eyebrow mb-0.5">First request</p>
            <p className="font-medium text-[var(--text)]">{fmtTime(st?.session_timing?.first_request_at)}</p>
          </div>
          <div>
            <p className="eyebrow mb-0.5">Last request</p>
            <p className="font-medium text-[var(--text)]">{fmtTime(st?.session_timing?.last_request_at)}</p>
          </div>
          <div>
            <p className="eyebrow mb-0.5">Active duration</p>
            <p className="font-medium text-[var(--text)]">{fmtMs(st?.session_timing?.active_duration_ms)}</p>
          </div>
          <div>
            <p className="eyebrow mb-0.5">Elapsed time</p>
            <p className="font-medium text-[var(--text)]">{fmtMs(st?.session_timing?.elapsed_ms)}</p>
          </div>
        </div>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-3 gap-4">
        {([
          {
            label: 'Context tokens',
            value: st ? st.tokens_total_input.toLocaleString() : '—',
            sub: st && <CacheSplit cache={st.cache} />,
          },
          {
            label: 'Generated tokens',
            value: st ? st.tokens_total_output.toLocaleString() : '—',
            sub: st && <OutputSplit text={st.tokens_output_text} thinking={st.tokens_output_thinking} />,
          },
          { label: 'Requests', value: st?.request_count ?? '—' },
        ] as Array<{ label: string; value: string | number; sub?: ReactNode }>).map(({ label, value, sub }) => (
          <div key={label} className="panel">
            <p className="eyebrow mb-1">{label}</p>
            <p className="text-2xl font-semibold text-[var(--text)]">{value}</p>
            {sub && <p className="mt-0.5 text-xs text-[var(--text-muted)]">{sub}</p>}
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="panel">
          <TimeSeriesChart
            data={timeline.data?.timeline ?? []}
            bucket={bucket}
            onBucketChange={setBucket}
            loading={timeline.isLoading}
          />
        </div>
        <div className="panel">
          <SessionTrendChart
            data={trend.data}
            loading={trend.isLoading}
            metricId={trendMetric}
            onMetricChange={setTrendMetric}
            onPointClick={(requestId) => navigate(`/requests/${requestId}`)}
          />
        </div>
      </div>

      <div className="panel">
        <p className="section-title mb-3">Token composition</p>
        {st ? (
          <TokenDonut data={Object.fromEntries(Object.entries(st.by_category).map(([k, v]) => [k, v.tokens]))} />
        ) : (
          <div className="flex h-60 items-center justify-center text-sm text-[var(--text-muted)]">No data</div>
        )}
      </div>

      {/* Tool breakdown */}
      <ToolBreakdownSection tools={toolStats.data?.tools ?? []} totalInputTokens={st?.tokens_total_input} sessionId={s.id} />

      {/* Requests table */}
      <div className="panel">
        <p className="section-title mb-4">Requests in this session</p>
        <RequestTable
          requests={requests.data?.requests ?? []}
          sessions={[s]}
          onRowClick={(reqId) => navigate(`/requests/${reqId}`)}
          sortKey={reqSortKey}
          sortDir={reqSortDir}
          onSortChange={handleReqSortChange}
          showSession={false}
        />
      </div>
        </>
      )}

      {archivingSession && (
        <ArchiveSessionModal
          sessionId={s.id}
          sessionName={s.name}
          onClose={() => setArchivingSession(false)}
        />
      )}

      {deletingSession && (
        <DeleteSessionModal
          sessionId={s.id}
          sessionName={s.name}
          onClose={() => setDeletingSession(false)}
          onDeleted={() => navigate('/sessions')}
        />
      )}
    </div>
  );
}
