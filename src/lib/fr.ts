/** Helpers that connect branch names and pull request titles to FR numbers. */

/** "feature/fr-44-fr-45-sales" → ["FR-44", "FR-45"]. Also finds "FR-10 and FR-11" in a title. */
export function frsIn(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\bfr[-_ ]?(\d{1,2})(?:\s*(?:-|and|&|,|\/)\s*(?:fr[-_ ]?)?(\d{1,2})(?!\d))?/gi)) {
    for (const n of [m[1], m[2]]) {
      if (n) found.add(`FR-${n.padStart(2, '0')}`);
    }
  }
  return [...found];
}

/** "feature/fr-28-quality-grading" → "feature". Branches without a slash are "other". */
export function branchKind(name: string): 'feature' | 'fix' | 'docs' | 'chore' | 'dependabot' | 'other' {
  const head = name.split('/')[0].toLowerCase();
  if (head === 'feature' || head === 'feat') return 'feature';
  if (head === 'fix' || head === 'hotfix') return 'fix';
  if (head === 'docs' || head === 'chore' || head === 'dependabot') return head;
  return 'other';
}

export function daysSince(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.floor((now - new Date(iso).getTime()) / 86_400_000);
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '–';
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}
