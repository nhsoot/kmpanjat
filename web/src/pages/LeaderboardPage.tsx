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

const numFmt = new Intl.NumberFormat('id-ID');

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
      <div className="row leaderboard-mobile-tabs">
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

      <div className="leaderboard-layout">
        <section className="lb-panel stack" data-active={tab === 'board'}>
          <div className="stat-grid">
            <div className="stat-tile">
              <div className="stat-label">Pemanjat Aktif</div>
              <div className="stat-val">
                {loading && !board ? '…' : numFmt.format(board?.score.length ?? 0)}
              </div>
            </div>
            <div className="stat-tile">
              <div className="stat-label">Skor Tertinggi</div>
              <div className="stat-val" style={{ color: 'var(--primary)' }}>
                {loading && !board
                  ? '…'
                  : board?.score[0]
                    ? `${numFmt.format(board.score[0].score)} pts`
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
                    <div className="row min-w-0" style={{ gap: 10, flex: 1 }}>
                      <span className={`rank-num ${idx < 3 ? 'top' : ''}`}>{idx + 1}</span>
                      <div className="stack min-w-0" style={{ gap: 2 }}>
                        <strong className="wrap-text">{row.nickname}</strong>
                        <span className="muted tabular-nums" style={{ fontSize: '0.78rem' }}>
                          {numFmt.format(row.sends)} send • {numFmt.format(row.flashes)} flash
                        </span>
                      </div>
                    </div>
                    <div
                      className="badge"
                      style={{ borderColor: 'var(--primary)', color: 'var(--primary)' }}
                    >
                      {numFmt.format(row.score)} pts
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
                    <div className="row min-w-0" style={{ gap: 10, flex: 1 }}>
                      <span className={`rank-num ${idx < 3 ? 'top' : ''}`}>{idx + 1}</span>
                      <strong className="wrap-text">{row.nickname}</strong>
                    </div>
                    <div className="tag-pill tag-fa-done tabular-nums">
                      {numFmt.format(row.fa_count)} FA
                    </div>
                  </div>
                ))}

              {subTab === 'volume' &&
                board?.volume.map((row, idx) => (
                  <div
                    key={row.user_id}
                    className="card row"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <div className="row min-w-0" style={{ gap: 10, flex: 1 }}>
                      <span className={`rank-num ${idx < 3 ? 'top' : ''}`}>{idx + 1}</span>
                      <strong className="wrap-text">{row.nickname}</strong>
                    </div>
                    <div
                      className="badge"
                      style={{ borderColor: 'var(--send-blue)', color: 'var(--send-blue)' }}
                    >
                      {numFmt.format(row.sends)} send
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
                    <div className="row min-w-0" style={{ gap: 10, flex: 1 }}>
                      <span className={`rank-num ${idx < 3 ? 'top' : ''}`}>{idx + 1}</span>
                      <div className="stack min-w-0" style={{ gap: 2 }}>
                        <strong className="wrap-text">{row.nickname}</strong>
                        <span className="muted tabular-nums" style={{ fontSize: '0.78rem' }}>
                          {numFmt.format(row.problems_set)} jalur dicoba
                        </span>
                      </div>
                    </div>
                    <div
                      className="badge"
                      style={{ borderColor: 'var(--warning)', color: '#fef08a' }}
                    >
                      {numFmt.format(row.unique_climbers)} pemanjat
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>

        <section className="lb-panel stack" data-active={tab === 'feed'}>
          <strong className="desktop-only-heading" style={{ fontSize: '0.98rem' }}>
            Aktivitas Terbaru
          </strong>
          {loading ? (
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
                      <strong className="wrap-text">{item.nickname}</strong>
                      <div className="row" style={{ gap: 5, flexShrink: 0 }}>
                        {item.is_fa && <span className="tag-pill tag-fa-done">FA</span>}
                        <span className="tag-pill tag-mode" style={outcomeStyle}>
                          {item.outcome.toUpperCase()}
                        </span>
                      </div>
                    </div>
                    <div className="route-card-foot">
                      <span className="wrap-text" style={{ color: 'var(--text)', fontWeight: 600, flex: 1 }}>
                        {item.problem_name}
                      </span>
                      <span className="grade-pill" style={{ color: item.grade_color, flexShrink: 0 }}>
                        <span className="grade-dot" style={{ background: item.grade_color }} />
                        {item.grade_label}
                      </span>
                    </div>
                    {item.note && (
                      <span className="muted wrap-text" style={{ fontSize: '0.78rem' }}>
                        “{item.note}”
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
