import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import type { FeedItem, LeaderboardResponse } from '../types.ts';

type BoardSubTab = 'score' | 'fa' | 'volume' | 'setter';

const SUB_TABS: Array<{ id: BoardSubTab; label: string }> = [
  { id: 'score', label: 'Skor' },
  { id: 'fa', label: 'FA Hunter' },
  { id: 'volume', label: 'Volume' },
  { id: 'setter', label: 'Top Setter' },
];

export function LeaderboardPage() {
  const [tab, setTab] = useState<'board' | 'feed'>('board');
  const [period, setPeriod] = useState<'month' | 'all'>('month');
  const [subTab, setSubTab] = useState<BoardSubTab>('score');
  const [board, setBoard] = useState<LeaderboardResponse | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([api.getLeaderboard('xwasi', period), api.getFeed('xwasi', 30)])
      .then(([lbRes, feedRes]) => {
        if (!active) return;
        setBoard(lbRes);
        setFeed(feedRes.feed);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Gagal memuat data papan');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [period]);

  const rows = board ? board[subTab] : [];

  return (
    <div className="stack">
      <div className="row">
        <button
          type="button"
          className={`chip ${tab === 'board' ? 'active' : ''}`}
          onClick={() => setTab('board')}
        >
          Peringkat
        </button>
        <button
          type="button"
          className={`chip ${tab === 'feed' ? 'active' : ''}`}
          onClick={() => setTab('feed')}
        >
          Aktivitas Terbaru
        </button>
      </div>

      {error && <div className="error-box">{error}</div>}

      {tab === 'board' ? (
        <>
          <div className="stat-grid">
            <div className="stat-tile">
              <div className="stat-label">Pemanjat Aktif</div>
              <div className="stat-val">{loading && !board ? '…' : (board?.score.length ?? 0)}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">Skor Tertinggi</div>
              <div className="stat-val" style={{ color: 'var(--primary)' }}>
                {loading && !board
                  ? '…'
                  : board?.score[0]
                    ? `${board.score[0].score} pts`
                    : '0 pts'}
              </div>
            </div>
          </div>

          <div className="filter-strip">
            <button
              type="button"
              className={`chip ${period === 'month' ? 'active' : ''}`}
              onClick={() => setPeriod('month')}
            >
              Bulan Ini {board?.period === 'month' ? `(${board.month})` : ''}
            </button>
            <button
              type="button"
              className={`chip ${period === 'all' ? 'active' : ''}`}
              onClick={() => setPeriod('all')}
            >
              All-Time
            </button>
          </div>

          <div className="filter-strip">
            {SUB_TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`chip ${subTab === item.id ? 'active' : ''}`}
                onClick={() => setSubTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="card muted">Memuat peringkat...</div>
          ) : rows.length === 0 ? (
            <div className="card muted">Belum ada aktivitas di periode ini.</div>
          ) : (
            <div className="stack">
              {subTab === 'score' &&
                board?.score.map((row, idx) => (
                  <div
                    key={row.user_id}
                    className="card row"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <div className="row" style={{ gap: 10 }}>
                      <span className={`rank-num ${idx < 3 ? 'top' : ''}`}>{idx + 1}</span>
                      <div className="stack" style={{ gap: 2 }}>
                        <strong>{row.nickname}</strong>
                        <span className="muted" style={{ fontSize: '0.78rem' }}>
                          {row.sends} send • {row.flashes} flash
                        </span>
                      </div>
                    </div>
                    <div
                      className="badge"
                      style={{ borderColor: 'var(--primary)', color: 'var(--primary)' }}
                    >
                      {row.score} pts
                    </div>
                  </div>
                ))}

              {subTab === 'fa' &&
                board?.fa.map((row, idx) => (
                  <div
                    key={row.user_id}
                    className="card row"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <div className="row" style={{ gap: 10 }}>
                      <span className={`rank-num ${idx < 3 ? 'top' : ''}`}>{idx + 1}</span>
                      <strong>{row.nickname}</strong>
                    </div>
                    <div className="tag-pill tag-fa-done">{row.fa_count} FA</div>
                  </div>
                ))}

              {subTab === 'volume' &&
                board?.volume.map((row, idx) => (
                  <div
                    key={row.user_id}
                    className="card row"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <div className="row" style={{ gap: 10 }}>
                      <span className={`rank-num ${idx < 3 ? 'top' : ''}`}>{idx + 1}</span>
                      <strong>{row.nickname}</strong>
                    </div>
                    <div
                      className="badge"
                      style={{ borderColor: 'var(--send-blue)', color: 'var(--send-blue)' }}
                    >
                      {row.sends} send
                    </div>
                  </div>
                ))}

              {subTab === 'setter' &&
                board?.setter.map((row, idx) => (
                  <div
                    key={row.user_id}
                    className="card row"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <div className="row" style={{ gap: 10 }}>
                      <span className={`rank-num ${idx < 3 ? 'top' : ''}`}>{idx + 1}</span>
                      <div className="stack" style={{ gap: 2 }}>
                        <strong>{row.nickname}</strong>
                        <span className="muted" style={{ fontSize: '0.78rem' }}>
                          {row.problems_set} jalur dicoba
                        </span>
                      </div>
                    </div>
                    <div
                      className="badge"
                      style={{ borderColor: 'var(--warning)', color: '#fef08a' }}
                    >
                      {row.unique_climbers} pemanjat
                    </div>
                  </div>
                ))}
            </div>
          )}
        </>
      ) : loading ? (
        <div className="card muted">Memuat aktivitas...</div>
      ) : feed.length === 0 ? (
        <div className="card muted">Belum ada percobaan tercatat.</div>
      ) : (
        <div className="stack">
          {feed.map((item) => {
            const outcomeStyle =
              item.outcome === 'flash'
                ? { background: 'var(--warning)', color: '#030503' }
                : item.outcome === 'send'
                  ? { background: 'var(--send-blue)', color: '#030503' }
                  : undefined;
            return (
              <Link key={item.id} to={`/w/xwasi/p/${item.problem_id}`} className="route-card">
                <div className="route-card-head">
                  <strong>{item.nickname}</strong>
                  <div className="row" style={{ gap: 5 }}>
                    {item.is_fa && <span className="tag-pill tag-fa-done">FA</span>}
                    <span className="tag-pill tag-mode" style={outcomeStyle}>
                      {item.outcome.toUpperCase()}
                    </span>
                  </div>
                </div>
                <div className="route-card-foot">
                  <span style={{ color: 'var(--text)', fontWeight: 600 }}>{item.problem_name}</span>
                  <span className="grade-pill" style={{ color: item.grade_color }}>
                    <span className="grade-dot" style={{ background: item.grade_color }} />
                    {item.grade_label}
                  </span>
                </div>
                {item.note && (
                  <span className="muted" style={{ fontSize: '0.78rem' }}>
                    “{item.note}”
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
