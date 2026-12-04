import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import {
  WallCanvas,
  type CanvasHoldItem,
  type CanvasHoldSelection,
} from '../components/WallCanvas.tsx';
import type { AttemptOutcome, AuthUser, ProblemDetail, WallHold } from '../types.ts';

interface ProblemViewPageProps {
  user: AuthUser | null;
  onOpenAuth: () => void;
}

export function ProblemViewPage({ user, onOpenAuth }: ProblemViewPageProps) {
  const { id } = useParams();
  const problemId = Number(id);

  const [problem, setProblem] = useState<ProblemDetail | null>(null);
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

  const loadProblem = useCallback(async () => {
    if (!Number.isInteger(problemId) || problemId <= 0) {
      setError('ID jalur tidak valid');
      setLoading(false);
      return;
    }
    try {
      const res = await api.getProblem(problemId);
      setProblem(res.problem);
      try {
        const holdsRes = await api.getSnapshotHolds(res.problem.snapshot_id);
        setSnapshotHolds(holdsRes.holds);
      } catch {
        setSnapshotHolds([]);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal memuat jalur');
    } finally {
      setLoading(false);
    }
  }, [problemId]);

  useEffect(() => {
    setLoading(true);
    void loadProblem();
  }, [loadProblem, user?.id]);

  const canvasHolds: CanvasHoldItem[] = useMemo(() => {
    if (!problem) return [];
    if (snapshotHolds.length > 0) {
      return snapshotHolds.map((h) => ({
        id: h.id,
        x: h.x,
        y: h.y,
        radius: h.radius,
        rx: h.rx ?? null,
        ry: h.ry ?? null,
        status: h.status,
      }));
    }
    return problem.holds.map((h) => ({
      id: h.hold_id,
      x: h.x,
      y: h.y,
      radius: h.radius,
      rx: h.rx ?? null,
      ry: h.ry ?? null,
      status: h.status,
    }));
  }, [problem, snapshotHolds]);

  const selectedHolds = useMemo(() => {
    const map = new Map<number, CanvasHoldSelection>();
    if (!problem) return map;
    for (const h of problem.holds) {
      map.set(h.hold_id, { role: h.role, step_order: h.step_order });
    }
    return map;
  }, [problem]);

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

  async function toggleArchive() {
    if (!problem) return;
    const nextStatus = problem.status === 'active' ? 'archived' : 'active';
    try {
      await api.patchProblem(problem.id, { status: nextStatus });
      await loadProblem();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal ubah status jalur');
    }
  }

  if (loading) return <div className="card muted">Memuat detail jalur...</div>;
  if (!problem) return <div className="error-box">{error ?? 'Jalur tidak ditemukan'}</div>;

  const canFlash = !problem.my_attempts || problem.my_attempts.count === 0;
  const canManage = user && (user.id === problem.setter.id || user.role === 'admin');

  return (
    <div className="stack">
      <div className="card stack">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div className="stack" style={{ gap: 2 }}>
            <strong style={{ fontSize: '1.15rem' }}>{problem.name}</strong>
            <span className="muted">
              Setter: {problem.setter.nickname} • {problem.send_count} send • {problem.try_count}{' '}
              try
            </span>
          </div>
          <span
            className="badge"
            style={{ borderColor: problem.grade.color, color: problem.grade.color }}
          >
            {problem.grade.label}
          </span>
        </div>

        <div className="row-wrap">
          <span className="badge">{problem.mode === 'addon' ? 'Add-On Berurut' : 'Normal'}</span>
          {problem.fa_user ? (
            <span className="badge" style={{ borderColor: '#22c55e', color: '#86efac' }}>
              FA: {problem.fa_user.nickname}
            </span>
          ) : (
            <span className="badge" style={{ borderColor: '#facc15', color: '#fef08a' }}>
              FA Masih Terbuka
            </span>
          )}
          {problem.status === 'archived' && (
            <span className="badge" style={{ borderColor: '#ef4444', color: '#fecaca' }}>
              Diarsipkan
            </span>
          )}
        </div>

        {problem.description && <p style={{ margin: 0 }}>{problem.description}</p>}

        {problem.parent_problem && (
          <div className="muted">
            Remix dari:{' '}
            <Link to={`/w/xwasi/p/${problem.parent_problem.id}`} style={{ color: 'var(--primary)' }}>
              {problem.parent_problem.name}
            </Link>
          </div>
        )}
      </div>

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

      <div className="card stack">
        <WallCanvas
          imageUrl={problem.snapshot.image_url}
          width={problem.snapshot.width}
          height={problem.snapshot.height}
          holds={canvasHolds}
          selectedHolds={selectedHolds}
          dimUnselected={true}
          highlightHoldId={fellHoldId}
          onHoldClick={
            pickingFellHold
              ? (hid) => {
                  setFellHoldId((prev) => (prev === hid ? null : hid));
                }
              : undefined
          }
        />

        <div className="row-wrap muted" style={{ fontSize: '0.78rem' }}>
          <span style={{ color: 'var(--start)' }}>● Start</span>
          <span style={{ color: 'var(--hand)' }}>● Hand</span>
          <span style={{ color: 'var(--foot)' }}>● Foot</span>
          <span style={{ color: 'var(--top)' }}>● Top</span>
        </div>

        {problem.mode === 'addon' && (
          <div className="row-wrap">
            {problem.holds.map((h) => (
              <span key={h.hold_id} className="badge">
                #{h.step_order} ({h.role})
              </span>
            ))}
          </div>
        )}
      </div>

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
                className="btn btn-primary"
                style={{ flex: 1 }}
                disabled={submitting}
                onClick={() => void submitAttempt('send')}
              >
                Send
              </button>
              <button
                type="button"
                className="btn"
                style={{
                  flex: 1,
                  borderColor: canFlash ? '#22c55e' : undefined,
                  color: canFlash ? '#86efac' : undefined,
                }}
                disabled={submitting || !canFlash}
                onClick={() => void submitAttempt('flash')}
              >
                Flash
              </button>
            </div>

            {pickingFellHold && (
              <div className="muted">
                Tap hold di foto wall untuk menandai di mana kamu jatuh (opsional).{' '}
                {fellHoldId ? `Hold #${fellHoldId} dipilih.` : 'Belum pilih hold jatuh.'}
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
        {canManage && (
          <button type="button" className="btn btn-danger" onClick={() => void toggleArchive()}>
            {problem.status === 'active' ? 'Arsipkan' : 'Aktifkan Lagi'}
          </button>
        )}
      </div>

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
  );
}
