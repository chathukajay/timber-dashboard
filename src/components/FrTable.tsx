'use client';

/** The FR progress table with a search box and filters. Receives plain data from the server page. */
import { useMemo, useState } from 'react';

import type { FrRow, FrStatus } from '@/lib/snapshot';

const STATUS_LABEL: Record<FrStatus, { text: string; tone: string }> = {
  merged: { text: 'Merged', tone: 'ok' },
  'pr-open': { text: 'PR open', tone: 'info' },
  branch: { text: 'Branch only', tone: 'warn' },
  'not-started': { text: 'Not started', tone: 'crit' },
};

const dueFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function FrTable({ rows, repoUrl, now }: { rows: FrRow[]; repoUrl: string; now: string }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | FrStatus | 'overdue'>('all');

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (status === 'overdue' ? !r.overdue : status !== 'all' && r.status !== status) return false;
      return !q || `${r.fr} ${r.task} ${r.owner} ${r.branches.join(' ')}`.toLowerCase().includes(q);
    });
  }, [rows, query, status]);

  return (
    <div className="card">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, padding: 16 }}>
        <label style={{ flex: '1 1 240px' }}>
          <span className="visually-hidden">Search FR, task, owner or branch</span>
          <input
            type="search"
            placeholder="Search FR, task, owner or branch…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{
              width: '100%',
              padding: '8px 12px',
              border: '1px solid var(--border)',
              borderRadius: 8,
              background: 'var(--surface)',
              color: 'var(--text)',
              font: 'inherit',
            }}
          />
        </label>
        <label>
          <span className="visually-hidden">Filter by status</span>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
            style={{
              padding: '8px 12px',
              border: '1px solid var(--border)',
              borderRadius: 8,
              background: 'var(--surface)',
              color: 'var(--text)',
              font: 'inherit',
            }}
          >
            <option value="all">All statuses</option>
            <option value="overdue">Overdue</option>
            <option value="not-started">Not started</option>
            <option value="branch">Branch only</option>
            <option value="pr-open">PR open</option>
            <option value="merged">Merged</option>
          </select>
        </label>
      </div>

      <div className="tableWrap">
        <table>
          <thead>
            <tr>
              <th scope="col">FR</th>
              <th scope="col">Task</th>
              <th scope="col">Owner</th>
              <th scope="col">Due</th>
              <th scope="col">Status</th>
              <th scope="col">Branch / PR</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  No FRs match.
                </td>
              </tr>
            )}
            {shown.map((r) => {
              const s = STATUS_LABEL[r.status];
              return (
                <tr key={r.fr}>
                  <td className="mono">{r.fr}</td>
                  <td>{r.task}</td>
                  <td>{r.owner}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {dueFormat.format(new Date(`${r.due}T00:00:00Z`))}{' '}
                    {r.overdue && <span className="badge crit">overdue</span>}
                  </td>
                  <td>
                    <span className={`badge ${s.tone}`}>{s.text}</span>
                    {r.note && (
                      <div className="muted" style={{ marginTop: 4 }}>
                        {r.note}
                      </div>
                    )}
                  </td>
                  <td>
                    {r.pulls.slice(0, 3).map((p) => (
                      <div key={p.number}>
                        <a href={p.url} target="_blank" rel="noopener noreferrer">
                          #{p.number}
                        </a>{' '}
                        <span className="muted">{p.state}</span>
                      </div>
                    ))}
                    {r.branches.slice(0, 3).map((b) => (
                      <div key={b} className="mono">
                        <a href={`${repoUrl}/tree/${b}`} target="_blank" rel="noopener noreferrer">
                          {b}
                        </a>
                      </div>
                    ))}
                    {r.pulls.length > 3 && <div className="muted">+{r.pulls.length - 3} more PRs</div>}
                    {r.branches.length > 3 && <div className="muted">+{r.branches.length - 3} more branches</div>}
                    {r.pulls.length === 0 && r.branches.length === 0 && <span className="muted">–</span>}
                    {r.lastActivity && (
                      <div className="muted">
                        last activity{' '}
                        {Math.max(
                          0,
                          Math.floor((new Date(now).getTime() - new Date(r.lastActivity).getTime()) / 86_400_000),
                        )}
                        d ago
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
