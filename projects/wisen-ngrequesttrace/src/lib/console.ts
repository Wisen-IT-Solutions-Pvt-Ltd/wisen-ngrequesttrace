import type { Resolved } from './config';
import type { DiagnosticSeverity, RequestDiagnostic, RequestTrace, RequestTraceReporter, RequestWaterfall } from './models';

const PREFIX = '[RequestTrace]';
const RANK: Record<DiagnosticSeverity, number> = { info: 0, warning: 1, error: 2 };

function detailLines(d: RequestDiagnostic): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(d.details ?? {})) {
    if (Array.isArray(v)) {
      if (v.length) out.push(`${k}:`, ...v.map((x: string) => `  - ${x}`));
    } else out.push(`${k}: ${String(v)}`);
  }
  return out;
}

/** Plain-text form of a diagnostic, as printed by the console reporter. */
export function formatDiagnostic(d: RequestDiagnostic): string {
  return [
    `${PREFIX} ${d.severity.toUpperCase()} — ${d.code} ${d.title}`,
    ...(d.endpoint ? ['', d.endpoint] : []),
    '',
    d.message,
    ...detailLines(d),
    `Confidence: ${d.confidence}`,
    ...(d.suggestions.length ? ['', 'Suggestions:', ...d.suggestions.map((s) => `- ${s}`)] : []),
    ...(d.traceIds.length ? [`Traces: ${d.traceIds.join(', ')}`] : []),
  ].join('\n');
}

/** Plain-text form of a trace. */
export function formatTrace(t: RequestTrace): string {
  const s = t.source;
  const lines = [`${PREFIX} ${t.method} ${t.url}`, '', `Status: ${t.status.toUpperCase()}`];
  if (t.responseStatus !== undefined) lines.push(`HTTP: ${t.responseStatus}`);
  if (t.status === 'error') lines.push(`Error: ${t.error.kind}${t.error.status !== undefined ? ` (${t.error.status}${t.error.statusText ? ` ${t.error.statusText}` : ''})` : ''}`);
  lines.push(t.status === 'pending' ? `Elapsed: ${Math.round(t.elapsedMs)} ms` : `Duration: ${t.durationMs} ms`);
  if (t.attempt > 1) lines.push(`Attempt: ${t.attempt}${t.retryEvidence ? ` (${t.retryEvidence})` : ''}`);
  lines.push('');
  if (s) {
    const labels: [string, string | undefined][] = [
      ['Component', s.component], ['Service', s.service], ['Method', s.method], ['Operation', s.operation],
      ['Feature', s.feature], ['Correlation', s.correlationId],
    ];
    for (const [k, v] of labels) if (v) lines.push(`${k}: ${v}`);
    if (s.tags?.length) lines.push(`Tags: ${s.tags.join(', ')}`);
  } else lines.push('Source: Unknown');
  lines.push('', `Diagnostics: ${t.diagnostics.length ? t.diagnostics.map((d) => `${d.code} ${d.title}`).join('; ') : 'None'}`);
  return lines.join('\n');
}

/** Text waterfall, for example `GET /api/config   0ms ─── 120ms`. */
export function formatWaterfall(w: RequestWaterfall, width = 40): string {
  const span = Math.max(w.spanMs, 1);
  const pad = Math.min(60, Math.max(0, ...w.entries.map((e) => e.endpoint.length)));
  return w.entries
    .map((e) => {
      const from = Math.round((e.startMs / span) * width);
      const to = e.endMs === undefined ? width : Math.max(from + 1, Math.round((e.endMs / span) * width));
      const label = e.endpoint.length > pad ? `${e.endpoint.slice(0, pad - 1)}…` : e.endpoint.padEnd(pad);
      const end = e.endMs === undefined ? 'pending' : `${Math.round(e.endMs)}ms`;
      return `${label}  ${' '.repeat(from)}${Math.round(e.startMs)}ms ${'─'.repeat(Math.max(1, to - from))} ${end}`;
    })
    .join('\n');
}

/** The built-in console reporter. Never throws. */
export function consoleReporter(c: Resolved['console']): RequestTraceReporter {
  const out = (severity: DiagnosticSeverity | 'log', title: string, body: string, json: unknown) => {
    const method = severity === 'error' ? 'error' : severity === 'warning' ? 'warn' : 'log';
    if (c.format === 'json') console[method](JSON.stringify(json));
    else if (c.format === 'plain') console[method](`${title}\n${body}`);
    else {
      console[c.collapsed ? 'groupCollapsed' : 'group'](title);
      console[method](body);
      console.groupEnd();
    }
  };
  const split = (text: string): [string, string] => {
    const i = text.indexOf('\n');
    return [text.slice(0, i), text.slice(i + 1).trimStart()];
  };
  return {
    report(t) {
      if (!c.logTraces && !(c.errorsOnly && t.status === 'error')) return;
      if (c.errorsOnly && t.status !== 'error') return;
      if (t.status === 'cancelled' && !c.logCancelled) return;
      const [title, body] = split(formatTrace(t));
      out(t.status === 'error' ? 'error' : 'log', title, body, t);
    },
    diagnostic(d) {
      if (c.codes ? !c.codes.includes(d.code) : RANK[d.severity] < RANK[c.errorsOnly ? 'error' : c.level]) return;
      if (d.code === 'NRT004' && !c.logCancelled) return;
      const [title, body] = split(formatDiagnostic(d));
      out(d.severity, title, body, d);
    },
  };
}
