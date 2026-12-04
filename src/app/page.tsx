import { AutoRefresh } from '@/components/AutoRefresh';
import { CommitGraph } from '@/components/CommitGraph';
import { FrTable } from '@/components/FrTable';
import { ago } from '@/lib/fr';
import { REFRESH_SECONDS, hasToken, rate } from '@/lib/github';
import { GitHubError, buildSnapshot, staleLimit, type BranchRow, type FrRow, type Snapshot } from '@/lib/snapshot';

// Rebuilt at most every 5 minutes; the browser also asks again every 5 minutes (AutoRefresh).
export const revalidate = 300; // must be a literal number (same as REFRESH_SECONDS)

const DEFAULT_REPOS = 'Timber-Management-System/timber-frontend,Timber-Management-System/timber-backend';

const repos = () =>
  (process.env.DASHBOARD_REPOS || DEFAULT_REPOS)
    .split(',')
    .map((r) => r.trim())
    .filter((r) => /^[\w.-]+\/[\w.-]+$/.test(r));

type Loaded = { repo: string; snap?: Snapshot; error?: string; missing?: boolean };

const percentMerged = (snap: Snapshot) =>
  snap.frs.length ? Math.round((snap.frs.filter((f) => f.status === 'merged').length / snap.frs.length) * 100) : 0;

async function load(repo: string): Promise<Loaded> {
  try {
    return { repo, snap: await buildSnapshot(repo) };
  } catch (e) {
    // A repository that is not created yet (or not visible to the token) is waiting, not broken.
    if (e instanceof GitHubError && e.status === 404) return { repo, missing: true };
    return { repo, error: e instanceof Error ? e.message : 'Could not load this repository' };
  }
}

function ProgressBar({
  label,
  percent,
  detail,
  state,
}: {
  label: string;
  percent: number;
  detail: string;
  state?: 'waiting';
}) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
        <span>{label}</span>
        <span className="muted">{detail}</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}% - ${detail}`}
        style={{ height: 12, borderRadius: 999, background: 'var(--border, #d0d5dd)', overflow: 'hidden' }}
      >
        <div
          style={{
            width: `${percent}%`,
            height: '100%',
            borderRadius: 999,
            background:
              state === 'waiting'
                ? 'var(--warn-fg, #b54708)'
                : percent === 100
                  ? 'var(--ok-fg, #067647)'
                  : 'var(--info-fg, #175cd3)',
            transition: 'width 0.4s ease',
          }}
        />
      </div>
    </div>
  );
}

function OverallProgress({ results }: { results: Loaded[] }) {
  const parts = results.map((r) => ({
    repo: r.repo,
    name: r.repo.split('/')[1],
    percent: r.snap ? percentMerged(r.snap) : 0,
    detail: r.snap
      ? `${r.snap.frs.filter((f) => f.status === 'merged').length} of ${r.snap.frs.length} FRs merged`
      : r.missing
        ? 'repository not created yet'
        : 'could not load',
    waiting: !r.snap,
  }));
  const overall = parts.length ? Math.round(parts.reduce((sum, p) => sum + p.percent, 0) / parts.length) : 0;
  return (
    <section className="card" style={{ padding: 16, marginTop: 16, display: 'grid', gap: 14 }}>
      <ProgressBar
        label="Overall progress"
        percent={overall}
        detail={`${overall}% - all repositories, UI and backend (a repo that does not exist yet counts as 0%)`}
      />
      {parts.map((p) => (
        <ProgressBar
          key={p.repo}
          label={p.name}
          percent={p.percent}
          detail={`${p.percent}% - ${p.detail}`}
          state={p.waiting ? 'waiting' : undefined}
        />
      ))}
    </section>
  );
}

function Kpi({ label, value, tone, hint }: { label: string; value: number | string; tone?: string; hint?: string }) {
  return (
    <div className="card" style={{ padding: '14px 16px' }}>
      <div className="muted" style={{ fontSize: '0.85rem' }}>
        {label}
      </div>
      <div
        style={{ fontSize: '1.9rem', fontWeight: 700, lineHeight: 1.2 }}
        className={tone ? `badge-text-${tone}` : ''}
      >
        {value}
      </div>
      {hint && (
        <div className="muted" style={{ fontSize: '0.8rem' }}>
          {hint}
        </div>
      )}
    </div>
  );
}

function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section style={{ marginTop: 32 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 12px', marginBottom: 10 }}>
        <h2 style={{ fontSize: '1.25rem' }}>{title}</h2>
        {note && <span className="muted">{note}</span>}
      </div>
      {children}
    </section>
  );
}

function branchNeedsAttention(b: BranchRow, stale: number) {
  return (b.staleDays !== null && b.staleDays >= stale) || (b.behindBy ?? 0) >= 20;
}

function People({ frs }: { frs: FrRow[] }) {
  const byOwner = new Map<string, FrRow[]>();
  for (const f of frs) byOwner.set(f.owner, [...(byOwner.get(f.owner) ?? []), f]);
  const rows = [...byOwner.entries()]
    .map(([owner, list]) => ({
      owner,
      total: list.length,
      merged: list.filter((f) => f.status === 'merged').length,
      inReview: list.filter((f) => f.status === 'pr-open').length,
      branch: list.filter((f) => f.status === 'branch').length,
      none: list.filter((f) => f.status === 'not-started').length,
      overdue: list.filter((f) => f.overdue).length,
    }))
    .sort((a, b) => b.overdue - a.overdue || a.merged - b.merged || a.owner.localeCompare(b.owner));

  return (
    <div className="card tableWrap">
      <table>
        <thead>
          <tr>
            <th scope="col">Owner</th>
            <th scope="col">FRs</th>
            <th scope="col">Merged</th>
            <th scope="col">PR open</th>
            <th scope="col">Branch only</th>
            <th scope="col">Not started</th>
            <th scope="col">Overdue</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.owner}>
              <td>{r.owner}</td>
              <td>{r.total}</td>
              <td>
                <span className={`badge ${r.merged === r.total ? 'ok' : 'neutral'}`}>
                  {r.merged}/{r.total}
                </span>
              </td>
              <td>{r.inReview || '–'}</td>
              <td>{r.branch || '–'}</td>
              <td>{r.none ? <span className="badge crit">{r.none}</span> : '–'}</td>
              <td>{r.overdue ? <span className="badge crit">{r.overdue}</span> : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RepoView({ snap }: { snap: Snapshot }) {
  const now = Date.parse(snap.fetchedAt);
  const stale = staleLimit();
  const count = (s: FrRow['status']) => snap.frs.filter((f) => f.status === s).length;
  const openPulls = snap.pulls.filter((p) => p.state === 'open');
  const conflicts = openPulls.filter((p) => p.conflict).length;
  const open = snap.branches.filter((b) => b.pr?.state !== 'merged');
  const attention = open.filter((b) => branchNeedsAttention(b, stale));
  const overdue = snap.frs.filter((f) => f.overdue).length;
  const pct = Math.round((count('merged') / snap.frs.length) * 100);

  const pulls = [...openPulls, ...snap.pulls.filter((p) => p.state === 'merged').slice(0, 12)];
  const sortedBranches = [...open].sort(
    (a, b) => (b.lastCommit ?? '').localeCompare(a.lastCommit ?? '') || a.name.localeCompare(b.name),
  );

  return (
    <>
      <div
        style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', marginTop: 16 }}
      >
        <Kpi label="FRs merged" value={`${count('merged')} / ${snap.frs.length}`} hint={`${pct}% done`} />
        <Kpi label="PR open" value={count('pr-open')} hint="waiting for review" />
        <Kpi label="Branch only" value={count('branch')} hint="pushed, no PR yet" />
        <Kpi label="Not started" value={count('not-started')} hint="no branch or PR" />
        <Kpi label="Overdue" value={overdue} hint="past the due date, not merged" />
        <Kpi label="PRs with conflicts" value={conflicts} hint={`${openPulls.length} open PRs`} />
        <Kpi label="Needs attention" value={attention.length} hint={`stale ${stale}+ days or far behind main`} />
      </div>

      <Section title="Commit graph" note="Who committed what, and how the branches join main. Newest first.">
        <CommitGraph graph={snap.graph} now={now} mainBranch={snap.defaultBranch} skipped={snap.graphSkipped} />
      </Section>

      <Section
        title="FR progress"
        note="One row per FR in the task plan. Matched by FR number in the branch or PR name."
      >
        <FrTable rows={snap.frs} repoUrl={snap.url} now={snap.fetchedAt} />
      </Section>

      <Section title="Pull requests" note="Open first, then the latest merged.">
        <div className="card tableWrap">
          <table>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Title</th>
                <th scope="col">Author</th>
                <th scope="col">Status</th>
                <th scope="col">Updated</th>
              </tr>
            </thead>
            <tbody>
              {pulls.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No pull requests yet.
                  </td>
                </tr>
              )}
              {pulls.map((p) => (
                <tr key={p.number}>
                  <td>
                    <a href={p.url} target="_blank" rel="noopener noreferrer">
                      #{p.number}
                    </a>
                  </td>
                  <td>
                    {p.title}
                    <div className="mono muted">{p.branch}</div>
                  </td>
                  <td>{p.author}</td>
                  <td>
                    {p.state === 'merged' ? (
                      <span className="badge ok">Merged</span>
                    ) : (
                      <>
                        <span className={`badge ${p.draft ? 'neutral' : 'info'}`}>{p.draft ? 'Draft' : 'Open'}</span>{' '}
                        {p.conflict && <span className="badge crit">Conflicts</span>}
                        {p.mergeState === 'behind' && <span className="badge warn">Behind main</span>}
                      </>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{ago(p.mergedAt ?? p.updatedAt, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Branches" note="Branches that are not merged yet. Merged branches are hidden.">
        <div className="card tableWrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Branch</th>
                <th scope="col">Type</th>
                <th scope="col">FR</th>
                <th scope="col">Ahead / behind main</th>
                <th scope="col">Last commit</th>
                <th scope="col">PR</th>
              </tr>
            </thead>
            <tbody>
              {sortedBranches.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    No open branches.
                  </td>
                </tr>
              )}
              {sortedBranches.map((b) => (
                <tr key={b.name}>
                  <td className="mono">
                    <a href={b.url} target="_blank" rel="noopener noreferrer">
                      {b.name}
                    </a>
                  </td>
                  <td>
                    <span className={`badge ${b.kind === 'feature' ? 'ok' : b.kind === 'fix' ? 'warn' : 'neutral'}`}>
                      {b.kind}
                    </span>
                  </td>
                  <td className="mono">{b.frs.join(', ') || '–'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {b.aheadBy === null ? (
                      <span className="muted">not loaded</span>
                    ) : (
                      <>
                        +{b.aheadBy} / −{b.behindBy}
                        {(b.behindBy ?? 0) >= 20 && (
                          <>
                            {' '}
                            <span className="badge warn">far behind</span>
                          </>
                        )}
                      </>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {ago(b.lastCommit, now)}{' '}
                    {b.staleDays !== null && b.staleDays >= stale && <span className="badge warn">stale</span>}
                  </td>
                  <td>
                    {b.pr ? (
                      <span className={`badge ${b.pr.state === 'open' ? 'info' : 'neutral'}`}>
                        #{b.pr.number} {b.pr.state}
                      </span>
                    ) : (
                      <span className="muted">no PR</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="People" note="From the task plan. Sorted with the most overdue first.">
        <People frs={snap.frs} />
      </Section>
    </>
  );
}

export default async function Page() {
  const results = await Promise.all(repos().map(load));
  const updated = new Date();

  return (
    <main className="wrap">
      <AutoRefresh seconds={REFRESH_SECONDS} />
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '6px 16px' }}>
        <h1 style={{ fontSize: '1.7rem' }}>TimberTrack progress</h1>
        <span className="muted">
          Updated{' '}
          {updated.toLocaleString('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' })} (Sri
          Lanka time). Refreshes every 5 minutes.
        </span>
      </header>

      {!hasToken() && (
        <p
          className="card"
          style={{ padding: 12, marginTop: 16, background: 'var(--warn-bg)', color: 'var(--warn-fg)' }}
        >
          No <code>GITHUB_TOKEN</code> is set, so GitHub only allows 60 requests per hour and some details (conflicts,
          last commit dates) may be missing. Add a read-only token in the hosting settings.
        </p>
      )}
      {rate.remaining !== null && rate.remaining < 10 && (
        <p
          className="card"
          style={{ padding: 12, marginTop: 16, background: 'var(--crit-bg)', color: 'var(--crit-fg)' }}
        >
          GitHub API budget is almost used up ({rate.remaining} left
          {rate.reset ? `, resets ${new Date(rate.reset).toLocaleTimeString('en-GB')}` : ''}).
        </p>
      )}

      <OverallProgress results={results} />

      {results.map((r) => (
        <div key={r.repo} style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: '1.3rem' }}>
            <a href={`https://github.com/${r.repo}`} target="_blank" rel="noopener noreferrer">
              {r.repo}
            </a>
            {r.snap && (
              <>
                {' '}
                {r.snap.main && (
                  <a
                    href={r.snap.main.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`badge ${r.snap.main.state === 'success' ? 'ok' : r.snap.main.state === 'failure' ? 'crit' : 'warn'}`}
                    style={{ textDecoration: 'none', verticalAlign: 'middle' }}
                  >
                    {r.snap.defaultBranch}: {r.snap.main.name} {r.snap.main.state}
                  </a>
                )}
              </>
            )}
          </h2>
          {r.missing && (
            <p className="muted" style={{ marginTop: 8 }}>
              This repository does not exist yet. Its progress will appear here automatically once it is created.
            </p>
          )}
          {r.error && (
            <p
              className="card"
              style={{ padding: 12, marginTop: 12, background: 'var(--crit-bg)', color: 'var(--crit-fg)' }}
            >
              {r.error}. Try again in a few minutes.
            </p>
          )}
          {r.snap?.limited && (
            <p className="muted" style={{ marginTop: 8 }}>
              Some branch and PR details were skipped to stay inside the GitHub API limit.
            </p>
          )}
          {r.snap && <RepoView snap={r.snap} />}
        </div>
      ))}
    </main>
  );
}
