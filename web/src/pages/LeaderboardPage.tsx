import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import type { FeedItem, LeaderboardEntry } from '../types.ts';

export function LeaderboardPage() {
  const [tab, setTab] = useState<'board' | 'feed'>('board');
  const [period, setPeriod] = useState<'week' | 'month' | 'all'>('week');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([api.getLeaderboard('xwasi', period), api.getFeed('xwasi', 30)])
      .then(([lbRes, feedRes]) => {
        if (!active) return;
        setEntries(lbRes.leaderboard);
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
          <div className="row-wrap">
            <button
              type="button"
              className={`chip ${period === 'week' ? 'active' : ''}`}
              onClick={() => setPeriod('week')}
            >
              Minggu Ini
            </button>
            <button
              type="button"
              className={`chip ${period === 'month' ? 'active' : ''}`}
              onClick={() => setPeriod('month')}
            >
              Bulan Ini
            </button>
            <button
              type="button"
              className={`chip ${period === 'all' ? 'active' : ''}`}
              onClick={() => setPeriod('all')}
            >
              Semua Waktu
            </button>
          </div>

          {loading ? (
            <div className="card muted">Memuat peringkat...</div>
          ) : entries.length === 0 ? (
            <div className="card muted">Belum ada aktivitas di periode ini.</div>
          ) : (
            <div className="stack">
              {entries.map((row, idx) => (
                <div
                  key={row.user_id}
                  className="card row"
                  style={{ justifyContent: 'space-between' }}
                >
                  <div className="row">
                    <span className="badge" style={{ minWidth: 34, justifyContent: 'center' }}>
                      #{idx + 1}
                    </span>
                    <div className="stack" style={{ gap: 2 }}>
                      <strong>{row.nickname}</strong>
                      <span className="muted" style={{ fontSize: '0.78rem' }}>
                        Flash {row.flashes} • FA {row.fa_count} • Set {row.problems_set}
                      </span>
                    </div>
                  </div>
                  <div className="badge" style={{ borderColor: 'var(--primary)', color: 'var(--primary)' }}>
                    {row.sends} send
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
          {feed.map((item) => (
            <Link
              key={item.id}
              to={`/problems/${item.problem_id}`}
              className="card stack"
              style={{ textDecoration: 'none', color: 'inherit', gap: 6 }}
            >
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong>{item.nickname}</strong>
                <div className="row">
                  {item.is_fa && (
                    <span className="badge" style={{ borderColor: '#22c55e', color: '#86efac' }}>
                      FA
                    </span>
                  )}
                  <span className="badge">{item.outcome.toUpperCase()}</span>
                </div>
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span>{item.problem_name}</span>
                <span
                  className="badge"
                  style={{ borderColor: item.grade_color, color: item.grade_color }}
                >
                  {item.grade_label}
                </span>
              </div>
              {item.note && <span className="muted">“{item.note}”</span>}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
