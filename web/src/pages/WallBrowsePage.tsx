import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import { ProblemThumbnail } from '../components/ProblemThumbnail.tsx';
import type { ProblemMode, ProblemSummary, WallDetailResponse } from '../types.ts';

interface WallBrowsePageProps {
  wallData: WallDetailResponse | null;
}

const numFmt = new Intl.NumberFormat('id-ID');
const VIEW_STORAGE_KEY = 'kmpanjat_browse_view';

type BrowseViewMode = 'list' | 'card';

function loadInitialViewMode(): BrowseViewMode {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'card' ? 'card' : 'list';
  } catch {
    return 'list';
  }
}

export function WallBrowsePage({ wallData }: WallBrowsePageProps) {
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<BrowseViewMode>(loadInitialViewMode);

  const [q, setQ] = useState('');
  const [gradeId, setGradeId] = useState<number | ''>('');
  const [mode, setMode] = useState<ProblemMode | ''>('');
  const [unclaimedFa, setUnclaimedFa] = useState(false);
  const [sort, setSort] = useState<'newest' | 'sends' | 'grade_asc' | 'grade_desc'>('newest');

  function updateViewMode(next: BrowseViewMode) {
    setViewMode(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // ignore storage failure in private mode
    }
  }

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
      <div className="stack" style={{ gap: 8 }}>
        <div className="search-wrap">
          <svg
            className="search-icon"
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            type="search"
            className="input search-input"
            placeholder="Cari nama jalur atau setter..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        <div className="filter-strip">
          <select
            className="filter-select"
            aria-label="Filter Grade"
            value={gradeId}
            onChange={(e) => setGradeId(e.target.value ? Number(e.target.value) : '')}
          >
            <option value="">Grade: Semua</option>
            {(wallData?.grades ?? []).map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>

          <select
            className="filter-select"
            aria-label="Filter Mode"
            value={mode}
            onChange={(e) => setMode(e.target.value as ProblemMode | '')}
          >
            <option value="">Mode: Semua</option>
            <option value="normal">Normal</option>
            <option value="addon">Add-On</option>
          </select>

          <select
            className="filter-select"
            aria-label="Urutkan"
            value={sort}
            onChange={(e) =>
              setSort(e.target.value as 'newest' | 'sends' | 'grade_asc' | 'grade_desc')
            }
          >
            <option value="newest">Terbaru</option>
            <option value="sends">Terbanyak Send</option>
            <option value="grade_asc">Termudah</option>
            <option value="grade_desc">Tersulit</option>
          </select>

          <button
            type="button"
            className={`chip ${unclaimedFa ? 'active' : ''}`}
            onClick={() => setUnclaimedFa((v) => !v)}
          >
            Belum FA
          </button>
        </div>
      </div>

      <div className="row" style={{ justifyContent: 'space-between', paddingInline: 2 }}>
        <strong style={{ fontSize: '0.98rem' }}>Jalur</strong>
        <div className="row" style={{ gap: 8 }}>
          <span className="muted tabular-nums" style={{ fontSize: '0.78rem' }}>
            {loading ? '...' : `${numFmt.format(problems.length)} jalur`}
          </span>
          <div className="view-toggle" role="group" aria-label="Tampilan daftar jalur">
            <button
              type="button"
              className={`view-toggle-btn ${viewMode === 'list' ? 'active' : ''}`}
              onClick={() => updateViewMode('list')}
              aria-pressed={viewMode === 'list'}
              title="Tampilan List"
              aria-label="Tampilan List"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
              </svg>
            </button>
            <button
              type="button"
              className={`view-toggle-btn ${viewMode === 'card' ? 'active' : ''}`}
              onClick={() => updateViewMode('card')}
              aria-pressed={viewMode === 'card'}
              title="Tampilan Card"
              aria-label="Tampilan Card"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
                <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
                <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
                <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
              </svg>
            </button>
          </div>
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
      ) : viewMode === 'card' ? (
        <div className="route-grid">
          {problems.map((p) => (
            <Link key={p.id} to={`/w/xwasi/p/${p.id}`} className="route-visual-card">
              <ProblemThumbnail preview={p.preview} variant="card" hidePanelBadge />
              <div className="route-visual-top">
                <div className="row" style={{ gap: 4, flexWrap: 'wrap', minWidth: 0 }}>
                  {p.mode === 'addon' && <span className="tag-pill tag-mode">Add-On</span>}
                  {p.preview && p.preview.panel_count > 1 && (
                    <span className="tag-pill tag-mode">{p.preview.panel_count}P</span>
                  )}
                  {p.missing_hold_count > 0 ? (
                    <span className="tag-pill tag-warn">⚠ {numFmt.format(p.missing_hold_count)}</span>
                  ) : (
                    p.is_snapshot_outdated && <span className="tag-pill tag-warn">Foto lama</span>
                  )}
                </div>
                <span className="route-visual-send tabular-nums">
                  {numFmt.format(p.send_count)} send
                </span>
              </div>
              <div className="route-visual-scrim">
                <span className="route-visual-title" title={p.name}>
                  {p.name}
                </span>
                <div className="route-visual-meta">
                  <span className="grade-pill min-w-0" style={{ color: p.grade.color, flex: 1 }}>
                    <span className="grade-dot" style={{ background: p.grade.color }} />
                    <span className="route-setter-name">{p.grade.label}</span>
                  </span>
                  {p.fa_user ? (
                    <span
                      className="route-visual-fa tag-fa-done"
                      title={`FA: ${p.fa_user.nickname}`}
                    >
                      FA
                    </span>
                  ) : (
                    <span className="route-visual-fa tag-fa-open">FA?</span>
                  )}
                </div>
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <div className="stack">
          {problems.map((p) => (
            <Link key={p.id} to={`/w/xwasi/p/${p.id}`} className="route-card">
              <div className="route-card-row">
                <ProblemThumbnail preview={p.preview} />
                <div className="route-card-body">
                  <div className="route-card-head" style={{ flexWrap: 'wrap' }}>
                    <span className="route-card-title" title={p.name}>
                      {p.name}
                    </span>
                    <div className="row" style={{ gap: 5, flexShrink: 0 }}>
                      {p.mode === 'addon' && <span className="tag-pill tag-mode">Add-On</span>}
                      {p.fa_user ? (
                        <span className="tag-pill tag-fa-done" title={`FA: ${p.fa_user.nickname}`}>
                          FA: {p.fa_user.nickname}
                        </span>
                      ) : (
                        <span className="tag-pill tag-fa-open">FA Terbuka</span>
                      )}
                    </div>
                  </div>

                  <div className="route-card-foot">
                    <div className="route-foot-meta">
                      <span className="grade-pill" style={{ color: p.grade.color, flexShrink: 0 }}>
                        <span className="grade-dot" style={{ background: p.grade.color }} />
                        {p.grade.label}
                      </span>
                      <span className="route-setter-name" title={p.setter.nickname}>
                        • {p.setter.nickname}
                      </span>
                    </div>
                    <div className="row tabular-nums" style={{ gap: 6, flexShrink: 0 }}>
                      {p.missing_hold_count > 0 ? (
                        <span className="tag-pill tag-warn">
                          ⚠ {numFmt.format(p.missing_hold_count)} hold
                        </span>
                      ) : (
                        p.is_snapshot_outdated && <span className="tag-pill tag-warn">Foto lama</span>
                      )}
                      <span style={{ fontWeight: 600, color: 'var(--text)' }}>
                        {numFmt.format(p.send_count)} Send
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
