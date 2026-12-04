import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import type { ProblemMode, ProblemSummary, WallDetailResponse } from '../types.ts';

interface WallBrowsePageProps {
  wallData: WallDetailResponse | null;
}

export function WallBrowsePage({ wallData }: WallBrowsePageProps) {
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState('');
  const [gradeId, setGradeId] = useState<number | ''>('');
  const [mode, setMode] = useState<ProblemMode | ''>('');
  const [unclaimedFa, setUnclaimedFa] = useState(false);
  const [sort, setSort] = useState<'newest' | 'sends' | 'grade_asc' | 'grade_desc'>('newest');

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listProblems('xwasi', {
        grade_id: gradeId === '' ? undefined : gradeId,
        mode,
        unclaimed_fa: unclaimedFa,
        q,
        sort,
      })
      .then((res) => {
        if (active) {
          setProblems(res.problems);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : 'Gagal memuat daftar jalur');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [gradeId, mode, unclaimedFa, q, sort]);

  return (
    <div className="stack">
      <div className="card stack">
        <input
          type="search"
          className="input"
          placeholder="Cari nama jalur atau setter..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />

        <div className="row-wrap">
          <select
            className="select"
            style={{ flex: 1, minWidth: 130 }}
            value={gradeId}
            onChange={(e) => setGradeId(e.target.value ? Number(e.target.value) : '')}
          >
            <option value="">Semua Grade</option>
            {(wallData?.grades ?? []).map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>

          <select
            className="select"
            style={{ flex: 1, minWidth: 120 }}
            value={sort}
            onChange={(e) =>
              setSort(e.target.value as 'newest' | 'sends' | 'grade_asc' | 'grade_desc')
            }
          >
            <option value="newest">Terbaru</option>
            <option value="sends">Paling Banyak Send</option>
            <option value="grade_asc">Termudah</option>
            <option value="grade_desc">Tersulit</option>
          </select>
        </div>

        <div className="row-wrap">
          <button
            type="button"
            className={`chip ${mode === '' ? 'active' : ''}`}
            onClick={() => setMode('')}
          >
            Semua Mode
          </button>
          <button
            type="button"
            className={`chip ${mode === 'normal' ? 'active' : ''}`}
            onClick={() => setMode(mode === 'normal' ? '' : 'normal')}
          >
            Normal
          </button>
          <button
            type="button"
            className={`chip ${mode === 'addon' ? 'active' : ''}`}
            onClick={() => setMode(mode === 'addon' ? '' : 'addon')}
          >
            Add-On
          </button>
          <button
            type="button"
            className={`chip ${unclaimedFa ? 'active' : ''}`}
            onClick={() => setUnclaimedFa((v) => !v)}
          >
            Belum FA
          </button>
        </div>
      </div>

      {error && <div className="error-box">{error}</div>}

      {loading ? (
        <div className="card muted">Memuat jalur...</div>
      ) : problems.length === 0 ? (
        <div className="card stack">
          <span className="muted">Belum ada jalur yang cocok dengan filter ini.</span>
          <Link to="/w/xwasi/create" className="btn btn-primary">
            Buat Jalur Pertama
          </Link>
        </div>
      ) : (
        <div className="stack">
          {problems.map((p) => (
            <Link
              key={p.id}
              to={`/w/xwasi/p/${p.id}`}
              className="card stack"
              style={{ textDecoration: 'none', color: 'inherit', gap: 6 }}
            >
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <strong style={{ fontSize: '1rem' }}>{p.name}</strong>
                <span
                  className="badge"
                  style={{
                    borderColor: p.grade.color,
                    color: p.grade.color,
                  }}
                >
                  {p.grade.label}
                </span>
              </div>

              <div className="row-wrap">
                <span className="muted">Setter: {p.setter.nickname}</span>
                <span className="badge">{p.send_count} send</span>
                {p.mode === 'addon' && <span className="badge">Add-On</span>}
                {p.fa_user ? (
                  <span className="badge" style={{ borderColor: '#22c55e', color: '#86efac' }}>
                    FA: {p.fa_user.nickname}
                  </span>
                ) : (
                  <span className="badge" style={{ borderColor: '#facc15', color: '#fef08a' }}>
                    FA Terbuka
                  </span>
                )}
                {p.missing_hold_count > 0 && (
                  <span className="badge" style={{ borderColor: '#ef4444', color: '#fecaca' }}>
                    ⚠ {p.missing_hold_count} hold berubah
                  </span>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
