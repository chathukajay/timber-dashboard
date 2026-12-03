/**
 * Tiny GitHub REST client. It runs on the server only, so the token is never sent to the browser.
 * Every response is cached by Next.js for REFRESH_SECONDS, so many visitors cost one set of API calls.
 */
export const REFRESH_SECONDS = 300; // 5 minutes

const API = 'https://api.github.com';

/** What the last response said about the rate limit (60/hour without a token, 5,000/hour with one). */
export const rate: { remaining: number | null; limit: number | null; reset: number | null } = {
  remaining: null,
  limit: null,
  reset: null,
};

export const hasToken = () => Boolean(process.env.GITHUB_TOKEN);

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function headers(): HeadersInit {
  const h: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'timber-dashboard',
  };
  if (process.env.GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return h;
}

function remember(res: Response) {
  const remaining = res.headers.get('x-ratelimit-remaining');
  const limit = res.headers.get('x-ratelimit-limit');
  const reset = res.headers.get('x-ratelimit-reset');
  if (remaining !== null) rate.remaining = Number(remaining);
  if (limit !== null) rate.limit = Number(limit);
  if (reset !== null) rate.reset = Number(reset) * 1000;
}

export async function gh<T>(path: string): Promise<{ data: T; link: string | null }> {
  const res = await fetch(`${API}${path}`, { headers: headers(), next: { revalidate: REFRESH_SECONDS } });
  remember(res);
  if (!res.ok) {
    const limited = res.status === 403 || res.status === 429;
    throw new GitHubError(
      limited && rate.remaining === 0
        ? 'GitHub API rate limit reached'
        : `GitHub API ${res.status} for ${path.split('?')[0]}`,
      limited && rate.remaining === 0 ? 429 : res.status,
    );
  }
  return { data: (await res.json()) as T, link: res.headers.get('link') };
}

/** Follows "page=2, 3 …" up to maxPages pages of 100 items. */
export async function ghList<T>(path: string, maxPages = 3): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const { data, link } = await gh<T[]>(`${path}${sep}per_page=100&page=${page}`);
    out.push(...data);
    if (!link || !link.includes('rel="next"')) break;
  }
  return out;
}
