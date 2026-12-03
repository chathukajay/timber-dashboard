/**
 * Commit graph layout (the lanes you see in GitLens / `git log --graph`).
 * Input: commits with their parent ids. Output: one row per commit with the lane (column) it sits in
 * and the lines to draw in that row. Pure functions, no GitHub calls.
 */
export interface GraphCommit {
  sha: string;
  parents: string[];
  /** First line of the commit message. */
  message: string;
  /** GitHub login when known, otherwise the name from the commit. */
  author: string;
  avatar: string | null;
  /** ISO date. */
  date: string;
  url: string;
}

export interface GraphRow {
  commit: GraphCommit;
  /** The lane this commit sits in (0 = leftmost). */
  col: number;
  /** Merge commit (two or more parents inside the graph). */
  isMerge: boolean;
  /** Branch names whose tip is this commit. */
  heads: string[];
  /** Vertical line through the row for these lanes. */
  through: number[];
  /** Lines coming from the top into this commit, from these lanes. */
  fromTop: number[];
  /** Does a line continue below the commit in its own lane? */
  toBottom: boolean;
  /** Lines leaving this commit down to other lanes (second parent of a merge, new branch lanes). */
  toOther: number[];
  /** Number of lanes in use around this row (for the width). */
  width: number;
}

export interface GraphLayout {
  rows: GraphRow[];
  lanes: number;
}

export function layoutGraph(all: GraphCommit[], headsBySha: Map<string, string[]>, limit = 150): GraphLayout {
  // Newest first, keep only the latest `limit` commits.
  const picked = [...all].sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
  const inSet = new Map(picked.map((c) => [c.sha, c]));

  // Order so that children always come before their parents (dates can be skewed).
  const childCount = new Map<string, number>();
  for (const c of picked) {
    for (const p of c.parents) if (inSet.has(p)) childCount.set(p, (childCount.get(p) ?? 0) + 1);
  }
  const ready = picked.filter((c) => !childCount.get(c.sha));
  const ordered: GraphCommit[] = [];
  while (ready.length) {
    ready.sort((a, b) => b.date.localeCompare(a.date));
    const c = ready.shift()!;
    ordered.push(c);
    for (const p of c.parents) {
      if (!inSet.has(p)) continue;
      const left = (childCount.get(p) ?? 1) - 1;
      childCount.set(p, left);
      if (left === 0) ready.push(inSet.get(p)!);
    }
  }

  const lanes: (string | null)[] = [];
  const firstFree = () => {
    const i = lanes.indexOf(null);
    if (i >= 0) return i;
    lanes.push(null);
    return lanes.length - 1;
  };

  const rows: GraphRow[] = [];
  let maxLanes = 1;

  for (const c of ordered) {
    const before = lanes.slice();
    const waiting = before.map((s, i) => (s === c.sha ? i : -1)).filter((i) => i >= 0);
    const col = waiting.length ? waiting[0] : firstFree();
    const fromTop = waiting;

    const parents = c.parents.filter((p) => inSet.has(p));
    const toOther: number[] = [];
    let toBottom = false;
    // The lanes that converge here still hold this commit's id while the parents get their lanes,
    // so a freed lane is never reused in the same row (that would draw an "X").
    lanes[col] = parents.length ? parents[0] : null;
    if (parents.length) {
      toBottom = true;
      for (const p of parents.slice(1)) {
        const existing = lanes.indexOf(p);
        if (existing >= 0) toOther.push(existing);
        else {
          const slot = firstFree();
          lanes[slot] = p;
          toOther.push(slot);
        }
      }
    }
    for (const w of waiting.slice(1)) lanes[w] = null;

    // Lanes that just pass by this row.
    const through = before.map((s, i) => (s !== null && s !== c.sha && i !== col ? i : -1)).filter((i) => i >= 0);

    const width = Math.max(before.length, lanes.length, col + 1);
    maxLanes = Math.max(maxLanes, width);
    rows.push({
      commit: c,
      col,
      isMerge: parents.length > 1 || c.parents.length > 1,
      heads: headsBySha.get(c.sha) ?? [],
      through,
      fromTop,
      toBottom,
      toOther,
      width,
    });
  }

  return { rows, lanes: maxLanes };
}
