/**
 * Commit graph: lanes, merge lines, author avatars, branch labels and times.
 * A server component (no client JavaScript): each row draws its own small SVG, and all rows use the
 * same lane positions, so the lines join up from one row to the next.
 */
import { ago } from '@/lib/fr';
import type { GraphLayout, GraphRow } from '@/lib/graph';

import styles from './CommitGraph.module.css';

const ROW = 34;
const MID = ROW / 2;
const LANE = 16;
const PAD = 12;
const RADIUS = 9;
const COLORS = 8;

const x = (lane: number) => PAD + lane * LANE;
const stroke = (lane: number) => `var(--g${(lane % COLORS) + 1})`;

function initials(name: string) {
  return (
    name
      .replace(/[^a-z0-9]/gi, '')
      .slice(0, 2)
      .toUpperCase() || '?'
  );
}

/** "feat(fr-28): quality grading (#45)" → title and PR number. */
function splitPr(message: string): { title: string; pr: string | null } {
  const m = message.match(/^(.*?)\s*\(#(\d+)\)\s*$/);
  return m ? { title: m[1], pr: m[2] } : { title: message, pr: null };
}

function Lines({ row, index, width }: { row: GraphRow; index: number; width: number }) {
  const { col } = row;
  const c = stroke(col);
  const clip = `clip-${index}`;
  const merge = row.isMerge;
  return (
    <svg width={width} height={ROW} viewBox={`0 0 ${width} ${ROW}`} className={styles.svg} aria-hidden="true">
      {/* lanes that just pass this row */}
      {row.through.map((j) => (
        <line key={`t${j}`} x1={x(j)} y1={0} x2={x(j)} y2={ROW} stroke={stroke(j)} strokeWidth={2} />
      ))}
      {/* lines arriving from above */}
      {row.fromTop.map((j) =>
        j === col ? (
          <line key={`f${j}`} x1={x(j)} y1={0} x2={x(j)} y2={MID} stroke={stroke(j)} strokeWidth={2} />
        ) : (
          <path
            key={`f${j}`}
            d={`M ${x(j)} 0 C ${x(j)} ${MID * 0.9} ${x(col)} ${MID * 0.3} ${x(col)} ${MID}`}
            fill="none"
            stroke={stroke(j)}
            strokeWidth={2}
          />
        ),
      )}
      {/* line continuing down in the same lane */}
      {row.toBottom && <line x1={x(col)} y1={MID} x2={x(col)} y2={ROW} stroke={c} strokeWidth={2} />}
      {/* lines leaving to other lanes (the second parent of a merge) */}
      {row.toOther.map((j) => (
        <path
          key={`o${j}`}
          d={`M ${x(col)} ${MID} C ${x(col)} ${MID + (ROW - MID) * 0.7} ${x(j)} ${MID + (ROW - MID) * 0.2} ${x(j)} ${ROW}`}
          fill="none"
          stroke={stroke(j)}
          strokeWidth={2}
        />
      ))}

      {/* the commit itself: a small dot for merges, the author's avatar otherwise */}
      {merge || !row.commit.avatar ? (
        <>
          <circle cx={x(col)} cy={MID} r={merge ? 5 : RADIUS} fill={c} stroke="var(--surface)" strokeWidth={2} />
          {!merge && (
            <text
              x={x(col)}
              y={MID + 3}
              textAnchor="middle"
              fontSize="8"
              fontWeight="700"
              fill="#fff"
              style={{ pointerEvents: 'none' }}
            >
              {initials(row.commit.author)}
            </text>
          )}
        </>
      ) : (
        <>
          <defs>
            <clipPath id={clip}>
              <circle cx={x(col)} cy={MID} r={RADIUS - 1} />
            </clipPath>
          </defs>
          <circle cx={x(col)} cy={MID} r={RADIUS} fill={c} />
          <image
            href={row.commit.avatar}
            x={x(col) - (RADIUS - 1)}
            y={MID - (RADIUS - 1)}
            width={(RADIUS - 1) * 2}
            height={(RADIUS - 1) * 2}
            clipPath={`url(#${clip})`}
            preserveAspectRatio="xMidYMid slice"
          />
        </>
      )}
    </svg>
  );
}

export function CommitGraph({
  graph,
  now,
  mainBranch,
  skipped,
}: {
  graph: GraphLayout;
  now: number;
  mainBranch: string;
  skipped: number;
}) {
  const width = PAD * 2 + Math.max(0, graph.lanes - 1) * LANE;

  if (graph.rows.length === 0) {
    return (
      <div className="card" style={{ padding: 16 }}>
        <span className="muted">No commits to draw (the GitHub API budget may be used up).</span>
      </div>
    );
  }

  return (
    <div className="card">
      <div className={styles.scroll} role="list" aria-label="Commit graph, newest first">
        {graph.rows.map((row, i) => {
          const { title, pr } = splitPr(row.commit.message);
          const color = stroke(row.col);
          return (
            <div key={row.commit.sha} className={styles.row} role="listitem">
              <Lines row={row} index={i} width={width} />
              <div className={styles.body}>
                {row.heads.map((h) => (
                  <span
                    key={h}
                    className={`${styles.pill} ${h === mainBranch ? styles.main : ''}`}
                    style={{ borderColor: color, color: h === mainBranch ? undefined : color }}
                    title={h}
                  >
                    <span aria-hidden="true">⎇</span> {h}
                  </span>
                ))}
                <a
                  href={row.commit.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${styles.msg} ${row.isMerge ? styles.dim : ''}`}
                  title={`${row.commit.message}\n${row.commit.sha.slice(0, 7)} · ${row.commit.author}`}
                >
                  {title}
                </a>
                {pr && <span className={`${styles.pr} mono`}>#{pr}</span>}
              </div>
              <span className={styles.author}>{row.commit.author}</span>
              <time className={styles.time} dateTime={row.commit.date}>
                {ago(row.commit.date, now)}
              </time>
            </div>
          );
        })}
      </div>
      <p className="muted" style={{ margin: 0, padding: '8px 16px', borderTop: '1px solid var(--border)' }}>
        Latest {graph.rows.length} commits: <code>{mainBranch}</code> plus the work on each open branch. Small dots are
        merge commits.
        {skipped > 0 &&
          ` ${skipped} open ${skipped === 1 ? 'branch is' : 'branches are'} not drawn (GitHub API budget).`}
      </p>
    </div>
  );
}
