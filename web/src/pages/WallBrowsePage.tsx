import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import { ProblemThumbnail } from '../components/ProblemThumbnail.tsx';
import type { AuthUser, ProblemMode, ProblemSummary, WallDetailResponse } from '../types.ts';

interface WallBrowsePageProps {
  user: AuthUser | null;
  wallData: WallDetailResponse | null;
  onOpenAuth: () => void;
}

const numFmt = new Intl.NumberFormat('id-ID');
const VIEW_STORAGE_KEY = 'kmpanjat_browse_view';

type BrowseViewMode = 'list' | 'card';
type SortMode = 'newest' | 'sends' | 'grade_asc' | 'grade_desc';

function loadInitialViewMode(): BrowseViewMode {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'card' ? 'card' : 'list';
  } catch {
    return 'list';
  }
}

function StatusPill({ status }: { status: ProblemSummary['my_status'] }) {
  if (!status) return null;
  if (status === 'flashed') return <span className="tag-pill status-pill-flash">Flash</span>;
  if (status === 'sent') return <span className="tag-pill status-pill-send">Send</span>;
  return <span className="tag-pill status-pill-try">Try</span>;
}

function WatchlistButton({
  active,
  disabled = false,
  onClick,
  className = '',
}: {
  active: boolean;
  disabled?: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`watchlist-icon-btn ${active ? 'active' : ''} ${className}`}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      aria-label={active ? 'Hapus dari Watchlist' : 'Simpan ke Watchlist'}
      title={active ? 'Hapus dari Watchlist' : 'Simpan ke Watchlist'}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill={active ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m12 3.6 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
      </svg>
    </button>
  );
}

export function WallBrowsePage({ user, wallData, onOpenAuth }: WallBrowsePageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<BrowseViewMode>(loadInitialViewMode);
  const [refreshKey, setRefreshKey] = useState(0);
  const [pendingWatchlistIds, setPendingWatchlistIds] = useState<Set<number>>(() => new Set());
  const pendingWatchlistRef = useRef<Set<number>>(new Set());
  const prevUserIdRef = useRef<number | null>(user?.id ?? null);
  const searchRef = useRef<HTMLInputElement>(null);

  const q = searchParams.get('q') ?? '';
  const gradeParam = Number(searchParams.get('grade'));
  const gradeId: number | '' = Number.isInteger(gradeParam) && gradeParam > 0 ? gradeParam : '';
  const modeParam = searchParams.get('mode');
  const mode: ProblemMode | '' = modeParam === 'normal' || modeParam === 'addon' ? modeParam : '';
  const unclaimedFa = searchParams.get('fa') === '1';
  const watchlistOnly = searchParams.get('watchlist') === '1';
  const unsentOnly = searchParams.get('unsent') === '1';
  const sortParam = searchParams.get('sort');
  const sort: SortMode =
    sortParam === 'sends' || sortParam === 'grade_asc' || sortParam === 'grade_desc'
      ? sortParam
      : 'newest';

  const [searchInput, setSearchInput] = useState(q);

  const updateParam = useCallback(
    (key: string, value: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value === null || value === '') next.delete(key);
          else next.set(key, value);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  function updateViewMode(next: BrowseViewMode) {
    setViewMode(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // ignore storage failure in private mode
    }
  }

  // Sync the input only when the URL query changes from outside while the box is idle.
  useEffect(() => {
    if (document.activeElement === searchRef.current) return;
    setSearchInput(q);
  }, [q]);

  // Debounce typing into the URL so every keystroke does not refetch.
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === q) return;
    const timer = setTimeout(() => updateParam('q', trimmed || null), 250);
    return () => clearTimeout(timer);
  }, [searchInput, q, updateParam]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listProblems('xwasi', {
        grade_id: gradeId === '' ? undefined : gradeId,
        mode,
        unclaimed_fa: unclaimedFa,
        watchlist: watchlistOnly,
        unsent: unsentOnly,
        q,
        sort,
      })
      .then((res) => {
        if (active) {
          setProblems(res.problems);
          setError(null);
          setHasLoaded(true);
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
  }, [gradeId, mode, unclaimedFa, watchlistOnly, unsentOnly, q, sort, user?.id, refreshKey]);

  // Clear personal-only URL filters when the user actively logs out (not on initial auth hydration).
  useEffect(() => {
    const prevId = prevUserIdRef.current;
    const currId = user?.id ?? null;
    prevUserIdRef.current = currId;
    if (prevId !== null && currId === null && (watchlistOnly || unsentOnly)) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('watchlist');
          next.delete('unsent');
          return next;
        },
        { replace: true }
      );
    }
  }, [user?.id, watchlistOnly, unsentOnly, setSearchParams]);

  async function toggleWatchlist(e: MouseEvent<HTMLButtonElement>, problem: ProblemSummary) {
    e.stopPropagation();
    if (!user) {
      onOpenAuth();
      return;
    }
    if (pendingWatchlistRef.current.has(problem.id)) return;
    pendingWatchlistRef.current.add(problem.id);
    setPendingWatchlistIds(new Set(pendingWatchlistRef.current));

    const next = !problem.in_watchlist;
    setProblems((prev) => {
      if (next) return prev.map((p) => (p.id === problem.id ? { ...p, in_watchlist: true } : p));
      const updated = prev.map((p) =>
        p.id === problem.id ? { ...p, in_watchlist: false } : p
      );
      return watchlistOnly ? updated.filter((p) => p.id !== problem.id) : updated;
    });
    try {
      if (next) await api.addWatchlist(problem.id);
      else await api.removeWatchlist(problem.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal memperbarui Watchlist');
      setRefreshKey((k) => k + 1);
    } finally {
      pendingWatchlistRef.current.delete(problem.id);
      setPendingWatchlistIds(new Set(pendingWatchlistRef.current));
    }
  }

  const hasActiveFilters = Boolean(
    q || gradeId !== '' || mode !== '' || unclaimedFa || watchlistOnly || unsentOnly
  );

  function resetFilters() {
    setSearchInput('');
    setSearchParams({}, { replace: true });
  }

  return (
    <div className="stack">
      <div className="browse-toolbar">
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
            ref={searchRef}
            type="search"
            className="input search-input"
            placeholder="Cari nama jalur atau setter..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>

        <div className="filter-strip">
          <select
            className="filter-select"
            aria-label="Filter Grade"
            value={gradeId}
            onChange={(e) => updateParam('grade', e.target.value || null)}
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
            onChange={(e) => updateParam('mode', e.target.value || null)}
          >
            <option value="">Mode: Semua</option>
            <option value="normal">Normal</option>
            <option value="addon">Add-On</option>
          </select>

          <select
            className="filter-select"
            aria-label="Urutkan"
            value={sort}
            onChange={(e) => {
              const value = e.target.value as SortMode;
              updateParam('sort', value === 'newest' ? null : value);
            }}
          >
            <option value="newest">Terbaru</option>
            <option value="sends">Terbanyak Send</option>
            <option value="grade_asc">Termudah</option>
            <option value="grade_desc">Tersulit</option>
          </select>

          <button
            type="button"
            className={`chip ${unclaimedFa ? 'active' : ''}`}
            aria-pressed={unclaimedFa}
            onClick={() => updateParam('fa', unclaimedFa ? null : '1')}
          >
            Belum FA
          </button>

          <button
            type="button"
            className={`chip ${watchlistOnly ? 'active' : ''}`}
            aria-pressed={watchlistOnly}
            onClick={() => {
              if (watchlistOnly) {
                updateParam('watchlist', null);
                return;
              }
              if (!user) {
                onOpenAuth();
                return;
              }
              updateParam('watchlist', '1');
            }}
          >
            ★ Watchlist
          </button>

          {(user || unsentOnly) && (
            <button
              type="button"
              className={`chip ${unsentOnly ? 'active' : ''}`}
              aria-pressed={unsentOnly}
              onClick={() => {
                if (unsentOnly) {
                  updateParam('unsent', null);
                  return;
                }
                if (!user) {
                  onOpenAuth();
                  return;
                }
                updateParam('unsent', '1');
              }}
            >
              Belum Send
            </button>
          )}
        </div>
      </div>

      <div className="row" style={{ justifyContent: 'space-between', paddingInline: 2 }}>
        <strong style={{ fontSize: '0.98rem' }}>Jalur</strong>
        <div className="row" style={{ gap: 8 }}>
          <span className="muted tabular-nums" style={{ fontSize: '0.78rem' }}>
            {loading ? 'Memuat...' : `${numFmt.format(problems.length)} jalur`}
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

      {!hasLoaded && loading ? (
        <div className="card muted">Memuat jalur...</div>
      ) : problems.length === 0 ? (
        <div className="card stack">
          {watchlistOnly && !user ? (
            <>
              <span className="muted">Masuk untuk melihat watchlist jalur kamu.</span>
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={onOpenAuth}>
                  Masuk
                </button>
                <button type="button" className="btn" onClick={resetFilters}>
                  Reset Filter
                </button>
              </div>
            </>
          ) : hasActiveFilters ? (
            <>
              <span className="muted">Tidak ada jalur yang cocok dengan filter ini.</span>
              <button type="button" className="btn btn-primary" onClick={resetFilters}>
                Reset Filter
              </button>
            </>
          ) : (
            <>
              <span className="muted">Belum ada jalur di wall ini.</span>
              <Link to="/w/xwasi/create" className="btn btn-primary">
                Buat Jalur Pertama
              </Link>
            </>
          )}
        </div>
      ) : viewMode === 'card' ? (
        <div className="route-grid">
          {problems.map((p) => (
            <article key={p.id} className="route-visual-card">
              <ProblemThumbnail preview={p.preview} variant="card" hidePanelBadge />
              <Link
                to={`/w/xwasi/p/${p.id}`}
                state={{ fromBrowse: true }}
                className="route-visual-overlay-link"
                aria-label={p.name}
              />
              <div className="route-visual-top">
                <div className="row" style={{ gap: 4, flexWrap: 'wrap', minWidth: 0 }}>
                  {p.mode === 'addon' && <span className="tag-pill tag-mode">Add-On</span>}
                  {p.preview && p.preview.panel_count > 1 && (
                    <span className="tag-pill tag-mode">{p.preview.panel_count}P</span>
                  )}
                  <StatusPill status={p.my_status} />
                  {p.missing_hold_count > 0 ? (
                    <span className="tag-pill tag-warn">⚠ {numFmt.format(p.missing_hold_count)}</span>
                  ) : (
                    p.is_snapshot_outdated && <span className="tag-pill tag-warn">Foto lama</span>
                  )}
                </div>
                <div className="route-visual-actions">
                  <span className="route-visual-send tabular-nums">
                    {numFmt.format(p.send_count)} send
                  </span>
                  <WatchlistButton
                    active={Boolean(p.in_watchlist)}
                    disabled={pendingWatchlistIds.has(p.id)}
                    onClick={(e) => void toggleWatchlist(e, p)}
                  />
                </div>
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
            </article>
          ))}
        </div>
      ) : (
        <div className="route-list">
          {problems.map((p) => (
            <article key={p.id} className="route-card">
              <div className="route-card-row">
                <ProblemThumbnail preview={p.preview} />
                <div className="route-card-body">
                  <div className="route-card-head" style={{ flexWrap: 'wrap' }}>
                    <Link
                      to={`/w/xwasi/p/${p.id}`}
                      state={{ fromBrowse: true }}
                      className="route-card-title route-stretched-link"
                      title={p.name}
                    >
                      {p.name}
                    </Link>
                    <div className="row" style={{ gap: 5, flexShrink: 0 }}>
                      {p.mode === 'addon' && <span className="tag-pill tag-mode">Add-On</span>}
                      <StatusPill status={p.my_status} />
                      {p.fa_user ? (
                        <span className="tag-pill tag-fa-done" title={`FA: ${p.fa_user.nickname}`}>
                          FA: {p.fa_user.nickname}
                        </span>
                      ) : (
                        <span className="tag-pill tag-fa-open">FA Terbuka</span>
                      )}
                      <WatchlistButton
                        active={Boolean(p.in_watchlist)}
                        disabled={pendingWatchlistIds.has(p.id)}
                        onClick={(e) => void toggleWatchlist(e, p)}
                      />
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
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
