# TimberTrack progress dashboard

A small Next.js app that shows, for the TimberTrack project, which **FRs** have a branch, a pull request or are
merged, who owns each one, which **pull requests** are open (and whether they have merge conflicts), which
**branches** are stale or far behind `main`, and a per-person summary. It reads the free **GitHub REST API**
on the server and refreshes every 5 minutes. No database.

## How it works

- `src/lib/github.ts` calls the GitHub API from the server only (the token never reaches the browser). Responses
  are cached for 5 minutes, so any number of visitors costs one set of API calls per 5 minutes.
- `src/lib/snapshot.ts` turns branches + pull requests into one row per FR. An FR is matched by its number in
  the **branch name** or the **PR title** (`feature/fr-28-quality-grading`, `feat(fr-44-fr-45): …`).
- `data/plan.json` is the task plan (FR, task, owner, due date). Edit it when the plan changes.
- `data/overrides.json` adds a note to an FR that has no commits yet, for example "done, waiting to be pushed".
- The page is rebuilt at most every 5 minutes, and an open browser tab asks again every 5 minutes.

FR status:

| Status      | Meaning                                               |
| ----------- | ----------------------------------------------------- |
| Merged      | a merged pull request mentions this FR                |
| PR open     | an open pull request mentions this FR                 |
| Branch only | a branch exists (or a closed PR), but nothing is open |
| Not started | no branch and no pull request mentions this FR        |

"Overdue" means the due date has passed and the FR is not merged yet.

## Run it locally

```bash
npm ci
cp .env.example .env.local      # then fill in GITHUB_TOKEN (optional but recommended)
npm run dev                     # http://localhost:3000
```

Before pushing: `npm run lint`, `npm run typecheck`, `npm run build`.

## Settings (environment variables)

| Name              | What                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------- |
| `DASHBOARD_REPOS` | Repos to track, comma separated, e.g. `Timber-Management-System/timber-frontend`        |
| `GITHUB_TOKEN`    | Read-only token. Without it GitHub allows only 60 requests/hour and details are skipped |
| `STALE_DAYS`      | Days without a commit before a branch is "stale" (default 7)                            |

Create the token at GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens**.
For a public repo choose "Public repositories (read-only)". For a private repo give it only that repo with
**Contents**, **Pull requests** and **Actions** set to _Read-only_. Use the shortest expiry you can.

## Deploy to Vercel

1. Create an empty GitHub repo, then push this folder to it (`git remote add origin …`, `git push -u origin main`).
2. In Vercel: **Add New → Project →** import the repo. The Next.js settings are detected automatically.
3. In **Settings → Environment Variables** add `GITHUB_TOKEN` (and `DASHBOARD_REPOS` if not the default). Redeploy.
4. Optional: turn on Vercel **Deployment Protection** (or a password) so only the team can open the page.

The page asks search engines not to index it (`robots` meta), but that is not access control: the team names in
`data/plan.json` are visible to anyone who can open the page. Protect the deployment if the repo or page is public.

## Security

Same rules as the main repo: `.npmrc` keeps `ignore-scripts=true`, versions are saved exactly, GitHub Actions are
pinned to commit SHAs, and the "Repo safety scan" workflow checks every pull request. Don't commit `.env*` files.
Dependabot only opens security-fix pull requests for npm packages.
