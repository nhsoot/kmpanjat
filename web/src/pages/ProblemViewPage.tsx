import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import { PanelSwitcher } from '../components/PanelSwitcher.tsx';
import {
  WallCanvas,
  type CanvasHoldItem,
  type CanvasHoldSelection,
} from '../components/WallCanvas.tsx';
import { HOLD_ROLE_LABELS } from '../lib/holdRoles.ts';
import type { AttemptOutcome, AuthUser, ProblemDetail, WallHold } from '../types.ts';

interface ProblemViewPageProps {
  user: AuthUser | null;
  onOpenAuth: () => void;
}

const numFmt = new Intl.NumberFormat('id-ID');

export function ProblemViewPage({ user, onOpenAuth }: ProblemViewPageProps) {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const problemId = Number(id);
  const fromBrowse = Boolean(
    location.state &&
      typeof location.state === 'object' &&
      (location.state as { fromBrowse?: unknown }).fromBrowse === true
  );

  const [problem, setProblem] = useState<ProblemDetail | null>(null);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<number | null>(null);
  const [snapshotHolds, setSnapshotHolds] = useState<WallHold[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [pickingFellHold, setPickingFellHold] = useState(false);
  const [fellHoldId, setFellHoldId] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [faBanner, setFaBanner] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [flashConflict, setFlashConflict] = useState(false);
  const [watchlistBusy, setWatchlistBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const loadProblem = useCallback(async () => {
    if (!Number.isInteger(problemId) || problemId <= 0) {
      setError('ID jalur tidak valid');
      setLoading(false);
      return;
    }
    try {
      const res = await api.getProblem(problemId);
      setProblem(res.problem);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal memuat jalur');
    } finally {
      setLoading(false);
    }
  }, [problemId]);

  useEffect(() => {
    setSelectedSnapshotId(null);
  }, [problemId]);

  useEffect(() => {
    setConfirmArchive(false);
    setPickingFellHold(false);
    setFellHoldId(null);
    setFeedback(null);
    setFaBanner(false);
    setFlashConflict(false);
    setLoading(true);
    void loadProblem();
  }, [loadProblem, user?.id]);

  const usedSnapshots = useMemo(
    () => (problem ? (problem.snapshots?.length ? problem.snapshots : [problem.snapshot]) : []),
    [problem]
  );

  const defaultSnapshotId = useMemo(() => {
    if (!problem) return null;
    return (
      problem.holds.find((h) => h.role === 'start')?.snapshot_id ??
      problem.snapshot_id ??
      usedSnapshots[0]?.id ??
      null
    );
  }, [problem, usedSnapshots]);

  const currentSnapshot = useMemo(
    () =>
      usedSnapshots.find((s) => s.id === (selectedSnapshotId ?? defaultSnapshotId)) ??
      usedSnapshots[0] ??
      problem?.snapshot ??
      null,
    [usedSnapshots, selectedSnapshotId, defaultSnapshotId, problem]
  );

  useEffect(() => {
    setSnapshotHolds([]);
    if (!currentSnapshot) {
      return;
    }
    let cancelled = false;
    api
      .getSnapshotHolds(currentSnapshot.id)
      .then((res) => {
        if (!cancelled) setSnapshotHolds(res.holds);
      })
      .catch(() => {
        if (!cancelled) setSnapshotHolds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [currentSnapshot?.id]);

  const canvasHolds: CanvasHoldItem[] = useMemo(() => {
    if (!problem || !currentSnapshot) return [];
    const panelSnapHolds = snapshotHolds.filter((h) => h.snapshot_id === currentSnapshot.id);
    if (panelSnapHolds.length > 0) {
      return panelSnapHolds.map((h) => ({
        id: h.id,
        x: h.x,
        y: h.y,
        radius: h.radius,
        rx: h.rx ?? null,
        ry: h.ry ?? null,
        status: h.status,
      }));
    }
    return problem.holds
      .filter((h) => !h.snapshot_id || h.snapshot_id === currentSnapshot.id)
      .map((h) => ({
        id: h.hold_id,
        x: h.x,
        y: h.y,
        radius: h.radius,
        rx: h.rx ?? null,
        ry: h.ry ?? null,
        status: h.status,
      }));
  }, [problem, currentSnapshot, snapshotHolds]);

  const selectedHolds = useMemo(() => {
    const map = new Map<number, CanvasHoldSelection>();
    if (!problem) return map;
    for (const h of problem.holds) {
      if (!currentSnapshot || !h.snapshot_id || h.snapshot_id === currentSnapshot.id) {
        map.set(h.hold_id, { role: h.role, step_order: h.step_order });
      }
    }
    return map;
  }, [problem, currentSnapshot]);

  async function submitAttempt(outcome: AttemptOutcome) {
    if (!problem) return;
    if (!user) {
      onOpenAuth();
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    setFaBanner(false);
    setFlashConflict(false);
    try {
      const res = await api.logAttempt(problem.id, {
        outcome,
        fell_hold_id: outcome === 'try' ? fellHoldId : null,
        note,
      });
      setNote('');
      setFellHoldId(null);
      setPickingFellHold(false);
      if (res.claimed_fa || res.is_fa) {
        setFaBanner(true);
      } else {
        setFeedback(
          outcome === 'flash'
            ? 'Mantap! Flash tercatat.'
            : outcome === 'send'
              ? 'Send tercatat!'
              : 'Try tercatat. Gas lagi!'
        );
      }
      await loadProblem();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.status === 409) {
          setFlashConflict(true);
        }
      } else {
        setError('Gagal mencatat percobaan');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleWatchlist() {
    if (!problem) return;
    if (!user) {
      onOpenAuth();
      return;
    }
    const next = !problem.in_watchlist;
    setWatchlistBusy(true);
    setFeedback(null);
    try {
      if (next) await api.addWatchlist(problem.id);
      else await api.removeWatchlist(problem.id);
      setProblem((prev) => (prev ? { ...prev, in_watchlist: next } : prev));
      setFeedback(next ? 'Disimpan ke Watchlist.' : 'Dihapus dari Watchlist.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal memperbarui Watchlist');
    } finally {
      setWatchlistBusy(false);
    }
  }

  async function confirmAndArchive() {
    await toggleArchive();
    setConfirmArchive(false);
  }

  async function toggleArchive() {
    if (!problem || archiving) return;
    const nextStatus = problem.status === 'active' ? 'archived' : 'active';
    setArchiving(true);
    try {
      await api.patchProblem(problem.id, { status: nextStatus });
      await loadProblem();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal ubah status jalur');
    } finally {
      setArchiving(false);
    }
  }

  if (loading) return <div className="card muted">Memuat detail jalur...</div>;
  if (!problem || !currentSnapshot) {
    return (
      <div className="stack">
        <div className="error-box">{error ?? 'Jalur tidak ditemukan'}</div>
        <div>
          <Link to="/w/xwasi" className="btn btn-sm">
            ← Kembali ke Daftar Jalur
          </Link>
        </div>
      </div>
    );
  }

  const canFlash = !problem.my_attempts || problem.my_attempts.count === 0;
  const canManage = user && (user.id === problem.setter.id || user.role === 'admin');

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            const histIdx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
            if (fromBrowse && histIdx > 0) navigate(-1);
            else navigate('/w/xwasi');
          }}
        >
          ← Jalur
        </button>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="grade-pill" style={{ color: problem.grade.color }}>
            <span className="grade-dot" style={{ background: problem.grade.color }} />
            {problem.grade.label}
          </span>
          <span className="tag-pill tag-mode">
            {problem.mode === 'addon' ? 'Add-On Berurut' : 'Normal'}
          </span>
          {problem.fa_user ? (
            <span className="tag-pill tag-fa-done" title={`FA: ${problem.fa_user.nickname}`}>
              FA: {problem.fa_user.nickname}
            </span>
          ) : (
            <span className="tag-pill tag-fa-open">FA Terbuka</span>
          )}
          {problem.status === 'archived' && <span className="tag-pill tag-warn">Diarsipkan</span>}
        </div>
      </div>

      <div className="detail-layout">
        <div className="detail-canvas-col">
          <div className="card stack" style={{ padding: 8, gap: 6 }}>
            <PanelSwitcher
              snapshots={usedSnapshots}
              activeId={currentSnapshot.id}
              ariaLabel="Papan Jalur"
              onSelect={setSelectedSnapshotId}
              renderLabel={(snap) => {
                const snapHolds = problem.holds.filter((h) => h.snapshot_id === snap.id);
                const cnt = snap.hold_count ?? snapHolds.length;
                const hasStartOnSnap = snapHolds.some((h) => h.role === 'start');
                const hasTopOnSnap = snapHolds.some((h) => h.role === 'top');
                return (
                  <>
                    {hasStartOnSnap && (
                      <span className="grade-dot" style={{ background: '#22c55e' }} title="Start" />
                    )}
                    {hasTopOnSnap && (
                      <span className="grade-dot" style={{ background: '#ef4444' }} title="Top" />
                    )}
                    {snap.panel_label} ({cnt})
                  </>
                );
              }}
            />
            <WallCanvas
              imageUrl={currentSnapshot.image_url}
              width={currentSnapshot.width}
              height={currentSnapshot.height}
              holds={canvasHolds}
              selectedHolds={selectedHolds}
              dimUnselected={true}
              highlightHoldId={fellHoldId}
              showLegend={true}
              onSwipePanel={
                usedSnapshots.length > 1
                  ? (dir) => {
                      const idx = usedSnapshots.findIndex((s) => s.id === currentSnapshot.id);
                      if (idx < 0) return;
                      const nextIdx = dir === 'next' ? idx + 1 : idx - 1;
                      const target = usedSnapshots[nextIdx];
                      if (target) setSelectedSnapshotId(target.id);
                    }
                  : undefined
              }
              onHoldClick={
                pickingFellHold
                  ? (hid) => {
                      setFellHoldId((prev) => (prev === hid ? null : hid));
                    }
                  : undefined
              }
            />

            {usedSnapshots.length > 1 && (
              <span className="muted swipe-hint" style={{ fontSize: '0.72rem', textAlign: 'center' }}>
                ‹ Geser kiri/kanan pada foto (saat 1.0x) untuk ganti papan ›
              </span>
            )}
          </div>
        </div>

        <div className="detail-side-col stack">
          <div className="stack" style={{ gap: 2, paddingInline: 2 }}>
            <strong className="problem-title">{problem.name}</strong>
            <span className="muted wrap-text tabular-nums" style={{ fontSize: '0.8rem' }}>
              Setter: {problem.setter.nickname} • {numFmt.format(problem.send_count)} send •{' '}
              {numFmt.format(problem.try_count)} try
            </span>
          </div>

          {problem.mode === 'addon' && (
            <div className="card stack" style={{ gap: 6 }}>
              <strong style={{ fontSize: '0.86rem' }}>Urutan Hold (Add-On)</strong>
              <div className="row-wrap">
                {problem.holds.map((h) => (
                  <span key={h.hold_id} className="badge">
                    #{h.step_order} ({HOLD_ROLE_LABELS[h.role]}
                    {usedSnapshots.length > 1 && h.panel_label ? ` • ${h.panel_label}` : ''})
                  </span>
                ))}
              </div>
            </div>
          )}

      {(problem.missing_hold_count > 0 || problem.is_snapshot_outdated) && (
        <div className="warn-box stack">
          <span>
            ⚠{' '}
            {problem.missing_hold_count > 0
              ? `${problem.missing_hold_count} hold pada jalur ini sudah dilepas atau berubah.`
              : 'Jalur ini dibuat pada foto wall versi lama.'}
          </span>
          <Link to={`/w/xwasi/create?remix=${problem.id}`} className="btn btn-primary btn-sm">
            Remix ke Hold Baru
          </Link>
        </div>
      )}

      {(problem.description || problem.parent_problem) && (
        <div className="card stack" style={{ gap: 6 }}>
          {problem.description && (
            <p className="wrap-text" style={{ margin: 0 }}>
              {problem.description}
            </p>
          )}
          {problem.parent_problem && (
            <div className="muted wrap-text">
              Remix dari:{' '}
              <Link
                to={`/w/xwasi/p/${problem.parent_problem.id}`}
                style={{ color: 'var(--primary)' }}
              >
                {problem.parent_problem.name}
              </Link>
            </div>
          )}
        </div>
      )}

      {faBanner && (
        <div className="ok-box">
          <strong>FIRST ASCENT!</strong> Kamu orang pertama yang menaklukkan jalur ini!
        </div>
      )}
      {feedback && <div className="ok-box">{feedback}</div>}
      {error && (
        <div className="error-box stack">
          <span>{error}</span>
          {flashConflict && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={submitting}
              onClick={() => void submitAttempt('send')}
            >
              Log sebagai Send aja!
            </button>
          )}
        </div>
      )}

      <div className="card stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong>Catat Percobaan</strong>
          {problem.my_attempts && problem.my_attempts.count > 0 && (
            <span className="muted">Percobaan kamu: {problem.my_attempts.count}x</span>
          )}
        </div>

        {!user ? (
          <button type="button" className="btn btn-primary" onClick={onOpenAuth}>
            Masuk untuk Catat Try / Send / Flash
          </button>
        ) : (
          <>
            <div className="row">
              <button
                type="button"
                className={`btn ${pickingFellHold ? 'btn-primary' : ''}`}
                style={{ flex: 1 }}
                disabled={submitting}
                onClick={() => {
                  if (!pickingFellHold) {
                    setPickingFellHold(true);
                  } else {
                    void submitAttempt('try');
                  }
                }}
              >
                {pickingFellHold ? 'Simpan Try' : 'Try'}
              </button>
              <button
                type="button"
                className="btn btn-send"
                style={{ flex: 1 }}
                disabled={submitting}
                onClick={() => void submitAttempt('send')}
              >
                Send
              </button>
              <button
                type="button"
                className={`btn ${canFlash ? 'btn-flash' : ''}`}
                style={{ flex: 1 }}
                disabled={submitting || !canFlash}
                onClick={() => void submitAttempt('flash')}
              >
                Flash
              </button>
            </div>

            {pickingFellHold && (
              <div className="row" style={{ alignItems: 'flex-start', gap: 8 }}>
                <div className="muted" style={{ flex: 1 }}>
                  Tap hold di foto wall untuk menandai di mana kamu jatuh (opsional).{' '}
                  {fellHoldId ? `Hold #${fellHoldId} dipilih.` : 'Belum pilih hold jatuh.'}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={submitting}
                  onClick={() => {
                    setPickingFellHold(false);
                    setFellHoldId(null);
                  }}
                >
                  Batal
                </button>
              </div>
            )}

            <input
              className="input"
              placeholder="Catatan singkat (maks 200 karakter, opsional)..."
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
            />
          </>
        )}
      </div>

      <div className="row-wrap">
        <Link to={`/w/xwasi/create?remix=${problem.id}`} className="btn" style={{ flex: 1 }}>
          Remix Jalur Ini
        </Link>
        <button
          type="button"
          className={`btn ${problem.in_watchlist ? 'btn-watchlist-active' : ''}`}
          style={{ flex: 1 }}
          disabled={watchlistBusy}
          onClick={() => void handleToggleWatchlist()}
        >
          {problem.in_watchlist ? '★ Tersimpan' : '☆ Watchlist'}
        </button>
      </div>

      {canManage &&
        (confirmArchive && problem.status === 'active' ? (
          <div className="warn-box stack">
            <span>Arsipkan jalur ini? Jalur tidak akan tampil di daftar aktif.</span>
            <div className="row" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={archiving}
                onClick={() => void confirmAndArchive()}
              >
                Ya, Arsipkan
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={archiving}
                onClick={() => setConfirmArchive(false)}
              >
                Batal
              </button>
            </div>
          </div>
        ) : (
          <div className="row-wrap">
            <Link
              to={`/w/xwasi/p/${problem.id}/edit`}
              state={{ fromProblem: true }}
              className="btn"
              style={{ flex: 1 }}
            >
              Edit Jalur
            </Link>
            <button
              type="button"
              className="btn btn-danger"
              disabled={archiving}
              onClick={() =>
                problem.status === 'active' ? setConfirmArchive(true) : void toggleArchive()
              }
            >
              {problem.status === 'active' ? 'Arsipkan' : 'Aktifkan Lagi'}
            </button>
          </div>
        ))}

      {problem.remixes.length > 0 && (
        <div className="card stack">
          <strong>Remix dari Jalur Ini</strong>
          {problem.remixes.map((r) => (
            <Link key={r.id} to={`/w/xwasi/p/${r.id}`} style={{ color: 'var(--primary)' }}>
              {r.name}
            </Link>
          ))}
        </div>
      )}
        </div>
      </div>
    </div>
  );
}
