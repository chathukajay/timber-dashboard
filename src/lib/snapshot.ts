/**
 * Builds everything the page shows for one repository from the GitHub API:
 * branches, pull requests, the latest check on main, and one row per FR in the task plan.
 */
import plan from '../../data/plan.json';
import overrides from '../../data/overrides.json';

import { branchKind, daysSince, frsIn } from './fr';
import { layoutGraph, type GraphCommit, type GraphLayout } from './graph';
import { GitHubError, gh, ghList, hasToken, rate } from './github';

// ---------------------------------------------------------------- GitHub shapes (only what we read)
interface ApiBranch {
  name: string;
  commit: { sha: string };
}
interface ApiPull {
  number: number;
  title: string;
  state: 'open' | 'closed';
  draft: boolean;
  merged_at: string | null;
  created_at: string;
  updated_at: string;
  html_url: string;
  user: { login: string } | null;
  head: { ref: string; repo: { full_name: string } | null };
  base: { ref: string };
}
interface ApiPullDetail {
  mergeable: boolean | null;
  mergeable_state: string;
  changed_files: number;
  additions: number;
  deletions: number;
}
interface ApiCommit {
  sha: string;
  html_url: string;
  parents: { sha: string }[];
  author: { login: string; avatar_url: string } | null;
  commit: {
    message: string;
    committer: { date: string } | null;
    author: { name: string; date: string } | null;
  };
}
interface ApiCompare {
  ahead_by: number;
  behind_by: number;
  commits: ApiCommit[];
}

function toGraphCommit(c: ApiCommit): GraphCommit {
  return {
    sha: c.sha,
    parents: c.parents.map((p) => p.sha),
    message: c.commit.message.split(/\r?\n/)[0],
    author: c.author?.login ?? c.commit.author?.name ?? 'unknown',
    avatar: c.author?.avatar_url ? `${c.author.avatar_url}${c.author.avatar_url.includes('?') ? '&' : '?'}s=40` : null,
    date: c.commit.committer?.date ?? c.commit.author?.date ?? new Date(0).toISOString(),
    url: c.html_url,
  };
}
interface ApiRuns {
  workflow_runs: { name: string; status: string; conclusion: string | null; html_url: string; updated_at: string }[];
}
interface ApiRepo {
  default_branch: string;
  html_url: string;
  pushed_at: string;
  private: boolean;
}

// ---------------------------------------------------------------- what the page uses
export type FrStatus = 'merged' | 'pr-open' | 'branch' | 'not-started';

export interface PullRow {
  number: number;
  title: string;
  author: string;
  url: string;
  branch: string;
  state: 'open' | 'merged' | 'closed';
  draft: boolean;
  frs: string[];
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  /** Only known for open PRs when the API budget allows. */
  conflict: boolean | null;
  mergeState: string | null;
}

export interface BranchRow {
  name: string;
  kind: ReturnType<typeof branchKind>;
  frs: string[];
  url: string;
  aheadBy: number | null;
  behindBy: number | null;
  lastCommit: string | null;
  staleDays: number | null;
  pr: { number: number; state: PullRow['state'] } | null;
}

export interface FrRow {
  fr: string;
  task: string;
  owner: string;
  due: string;
  overdue: boolean;
  status: FrStatus;
  note: string | null;
  branches: string[];
  pulls: { number: number; state: PullRow['state']; url: string }[];
  lastActivity: string | null;
}

export interface Snapshot {
  repo: string;
  url: string;
  isPrivate: boolean;
  defaultBranch: string;
  fetchedAt: string;
  main: { name: string; state: string; url: string; at: string } | null;
  frs: FrRow[];
  pulls: PullRow[];
  branches: BranchRow[];
  limited: boolean;
  graph: GraphLayout;
  /** Open branches whose commits could not be drawn (API budget). */
  graphSkipped: number;
}

const staleLimit = () => Number(process.env.STALE_DAYS) || 7;

/** Spend at most this many extra API calls on details (branch compare, PR status). */
const budget = () => (hasToken() ? 80 : 10);

export async function buildSnapshot(repo: string): Promise<Snapshot> {
  const now = Date.now();
  const info = (await gh<ApiRepo>(`/repos/${repo}`)).data;
  const main = info.default_branch;

  const [branchesApi, pullsApi, runs, mainCommits] = await Promise.all([
    ghList<ApiBranch>(`/repos/${repo}/branches`, 3),
    ghList<ApiPull>(`/repos/${repo}/pulls?state=all&sort=updated&direction=desc`, 4),
    gh<ApiRuns>(`/repos/${repo}/actions/runs?branch=${encodeURIComponent(main)}&per_page=15`)
      .then((r) => r.data.workflow_runs)
      .catch(() => []),
    gh<ApiCommit[]>(`/repos/${repo}/commits?sha=${encodeURIComponent(main)}&per_page=100`)
      .then((r) => r.data)
      .catch(() => [] as ApiCommit[]),
  ]);

  // Everything the commit graph draws: the latest commits on main plus the commits each open branch has on top.
  const graphCommits = new Map<string, GraphCommit>();
  for (const c of mainCommits) graphCommits.set(c.sha, toGraphCommit(c));
  const drawn = new Set<string>();

  let limited = false;
  let spent = 0;
  const canSpend = () => {
    if (spent >= budget() || (rate.remaining !== null && rate.remaining < 8)) {
      limited = true;
      return false;
    }
    spent++;
    return true;
  };

  // ---- pull requests (only those into the main branch)
  const pulls: PullRow[] = pullsApi
    .filter((p) => p.base.ref === main)
    .map((p) => ({
      number: p.number,
      title: p.title,
      author: p.user?.login ?? 'unknown',
      url: p.html_url,
      branch: p.head.ref,
      state: p.merged_at ? 'merged' : p.state === 'open' ? 'open' : 'closed',
      draft: p.draft,
      frs: [...new Set([...frsIn(p.head.ref), ...frsIn(p.title)])],
      createdAt: p.created_at,
      updatedAt: p.updated_at,
      mergedAt: p.merged_at,
      conflict: null,
      mergeState: null,
    }));

  // Open PRs: do they have merge conflicts? (one call each)
  await Promise.all(
    pulls
      .filter((p) => p.state === 'open')
      .map(async (p) => {
        if (!canSpend()) return;
        try {
          const d = (await gh<ApiPullDetail>(`/repos/${repo}/pulls/${p.number}`)).data;
          p.mergeState = d.mergeable_state;
          p.conflict = d.mergeable_state === 'dirty' ? true : d.mergeable === null ? null : false;
        } catch {
          /* leave unknown */
        }
      }),
  );

  // ---- branches
  const prByBranch = new Map<string, PullRow>();
  for (const p of pulls) {
    const current = prByBranch.get(p.branch);
    // an open PR beats a merged one, which beats a closed one
    const rank = (x: PullRow) => (x.state === 'open' ? 3 : x.state === 'merged' ? 2 : 1);
    if (!current || rank(p) > rank(current)) prByBranch.set(p.branch, p);
  }

  const branches: BranchRow[] = branchesApi
    .filter((b) => b.name !== main)
    .map((b) => {
      const pr = prByBranch.get(b.name) ?? null;
      return {
        name: b.name,
        kind: branchKind(b.name),
        frs: frsIn(b.name),
        url: `${info.html_url}/tree/${encodeURIComponent(b.name).replace(/%2F/g, '/')}`,
        aheadBy: null,
        behindBy: null,
        lastCommit: null,
        staleDays: null,
        pr: pr ? { number: pr.number, state: pr.state } : null,
      };
    });

  // Branches that still have work in them: ahead/behind main and the date of the last commit.
  const needsDetail = branches
    .filter((b) => b.pr?.state !== 'merged')
    .sort((a, b) => Number(b.pr?.state === 'open') - Number(a.pr?.state === 'open'));
  await Promise.all(
    needsDetail.map(async (b) => {
      if (!canSpend()) return;
      try {
        const c = (
          await gh<ApiCompare>(`/repos/${repo}/compare/${encodeURIComponent(main)}...${encodeURIComponent(b.name)}`)
        ).data;
        b.aheadBy = c.ahead_by;
        b.behindBy = c.behind_by;
        for (const commit of c.commits) graphCommits.set(commit.sha, toGraphCommit(commit));
        drawn.add(b.name);
        const last = c.commits[c.commits.length - 1]?.commit;
        b.lastCommit = last?.committer?.date ?? last?.author?.date ?? null;
        b.staleDays = daysSince(b.lastCommit, now);
      } catch {
        /* leave unknown */
      }
    }),
  );

  // ---- one row per FR in the plan
  const frs: FrRow[] = plan.map((item) => {
    const ownPulls = pulls.filter((p) => p.frs.includes(item.fr));
    const ownBranches = branches.filter((b) => b.frs.includes(item.fr));
    let status: FrStatus = 'not-started';
    if (ownPulls.some((p) => p.state === 'merged')) status = 'merged';
    else if (ownPulls.some((p) => p.state === 'open')) status = 'pr-open';
    else if (ownBranches.length > 0 || ownPulls.length > 0) status = 'branch';
    const dates = [
      ...ownPulls.map((p) => p.updatedAt),
      ...ownBranches.map((b) => b.lastCommit).filter((d): d is string => Boolean(d)),
    ].sort();
    const note = (overrides as Record<string, { note: string }>)[item.fr]?.note ?? null;
    return {
      ...item,
      overdue: status !== 'merged' && new Date(`${item.due}T23:59:59`).getTime() < now,
      status,
      note: status === 'not-started' ? note : null,
      branches: ownBranches.map((b) => b.name),
      pulls: ownPulls.map((p) => ({ number: p.number, state: p.state, url: p.url })),
      lastActivity: dates[dates.length - 1] ?? null,
    };
  });

  // Branch tips, so the graph can label them.
  const headsBySha = new Map<string, string[]>();
  for (const b of branchesApi) {
    if (b.name !== main && !drawn.has(b.name)) continue;
    headsBySha.set(b.commit.sha, [...(headsBySha.get(b.commit.sha) ?? []), b.name]);
  }
  const graph = layoutGraph([...graphCommits.values()], headsBySha);
  const graphSkipped = needsDetail.filter((b) => !drawn.has(b.name)).length;

  // The check people care about is CI or the safety scan, not bot runs such as Dependabot.
  const isCheck = (r: { name: string }) => /^(CI|Repo safety scan)$/.test(r.name);
  const latest = runs.find((r) => isCheck(r) && r.status === 'completed') ?? runs.find((r) => isCheck(r)) ?? runs[0];

  return {
    repo,
    url: info.html_url,
    isPrivate: info.private,
    defaultBranch: main,
    fetchedAt: new Date(now).toISOString(),
    main: latest
      ? { name: latest.name, state: latest.conclusion ?? latest.status, url: latest.html_url, at: latest.updated_at }
      : null,
    frs,
    pulls,
    branches,
    limited,
    graph,
    graphSkipped,
  };
}

export { GitHubError, staleLimit };
