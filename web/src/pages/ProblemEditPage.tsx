import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import { PanelSwitcher } from '../components/PanelSwitcher.tsx';
import { WallCanvas, type CanvasHoldItem, type CanvasHoldSelection } from '../components/WallCanvas.tsx';
import { HOLD_ROLE_LABELS } from '../lib/holdRoles.ts';
import {
  applyDraftHoldTap,
  buildDraftFromProblemHolds,
  switchDraftMode,
  type DraftBrushRole,
  type DraftHold,
} from '../lib/problemDraft.ts';
import type { AuthUser, HoldRole, ProblemDetail, ProblemMode, WallDetailResponse } from '../types.ts';

interface ProblemEditPageProps {
  user: AuthUser | null;
  wallData: WallDetailResponse | null;
  onOpenAuth: () => void;
}

const ROLE_OPTIONS: Array<{ role: HoldRole; label: string; color: string }> = [
  { role: 'start', label: HOLD_ROLE_LABELS.start, color: '#22c55e' },
  { role: 'hand', label: HOLD_ROLE_LABELS.hand, color: '#38bdf8' },
  { role: 'foot', label: HOLD_ROLE_LABELS.foot, color: '#facc15' },
  { role: 'top', label: HOLD_ROLE_LABELS.top, color: '#ef4444' },
];

export function ProblemEditPage({ user, wallData, onOpenAuth }: ProblemEditPageProps) {
  const { id } = useParams();
  const problemId = Number(id);
  const navigate = useNavigate();
  const location = useLocation();
  const fromProblem = Boolean(
    location.state &&
      typeof location.state === 'object' &&
      (location.state as { fromProblem?: unknown }).fromProblem === true
  );

  function goBackToProblem() {
    const histIdx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (fromProblem && histIdx > 0) {
      navigate(-1);
    } else {
      navigate(`/w/xwasi/p/${problemId}`, { replace: true });
    }
  }

  const [problem, setProblem] = useState<ProblemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [gradeId, setGradeId] = useState<number | ''>('');
  const [mode, setMode] = useState<ProblemMode>('normal');
  const [brushRole, setBrushRole] = useState<DraftBrushRole>('start');
  const [draftHolds, setDraftHolds] = useState<DraftHold[]>([]);
  const [droppedHoldCount, setDroppedHoldCount] = useState(0);
  const [holdsDirty, setHoldsDirty] = useState(false);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeSnapshots = useMemo(
    () =>
      wallData?.active_snapshots?.length
        ? wallData.active_snapshots
        : wallData?.active_snapshot
          ? [wallData.active_snapshot]
          : [],
    [wallData]
  );
  const wallHolds = useMemo(() => wallData?.holds ?? [], [wallData]);
  const grades = useMemo(() => wallData?.grades ?? [], [wallData]);

  useEffect(() => {
    if (!Number.isInteger(problemId) || problemId <= 0) {
      setProblem(null);
      setLoadError('ID jalur tidak valid');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setProblem(null);
    setLoadError(null);
    setError(null);
    setSelectedSnapshotId(null);
    setDraftHolds([]);
    setDroppedHoldCount(0);
    setBrushRole('start');
    setHoldsDirty(false);
    api
      .getProblem(problemId)
      .then((res) => {
        if (cancelled) return;
        const p = res.problem;
        setProblem(p);
        setName(p.name);
        setDescription(p.description);
        setGradeId(p.grade.id);
        setMode(p.mode);
        setHoldsDirty(false);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof ApiError ? err.message : 'Gagal memuat jalur');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [problemId]);

  const holdsLocked = problem ? (problem.holds_locked ?? problem.send_count > 0) : false;

  // Hydrate editable draft holds once both problem and active wall holds are loaded
  useEffect(() => {
    if (!problem || !wallData || holdsLocked || holdsDirty) return;
    const activeIds = new Set(wallHolds.map((h) => h.id));
    const { draftHolds: copied, droppedCount } = buildDraftFromProblemHolds(
      problem.holds,
      problem.mode,
      activeIds
    );
    setDraftHolds(copied);
    setDroppedHoldCount(droppedCount);
    if (selectedSnapshotId === null) {
      const hasPrimary = activeSnapshots.some((s) => s.id === problem.snapshot_id);
      setSelectedSnapshotId(hasPrimary ? problem.snapshot_id : (activeSnapshots[0]?.id ?? null));
    }
  }, [problem, wallData, holdsLocked, holdsDirty, wallHolds, activeSnapshots, selectedSnapshotId]);

  // Default panel when locked (uses problem's own snapshots)
  const lockedSnapshots = useMemo(() => {
    if (!problem) return [];
    return problem.snapshots?.length ? problem.snapshots : [problem.snapshot];
  }, [problem]);

  useEffect(() => {
    if (!problem || !holdsLocked) return;
    if (selectedSnapshotId === null || !lockedSnapshots.some((s) => s.id === selectedSnapshotId)) {
      setSelectedSnapshotId(lockedSnapshots[0]?.id ?? null);
    }
  }, [problem, holdsLocked, lockedSnapshots, selectedSnapshotId]);

  const selectionMap = useMemo(() => {
    const map = new Map<number, CanvasHoldSelection>();
    if (holdsLocked && problem) {
      for (const h of problem.holds) {
        map.set(h.hold_id, { role: h.role, step_order: h.step_order });
      }
      return map;
    }
    for (const h of draftHolds) {
      map.set(h.hold_id, { role: h.role, step_order: h.step_order });
    }
    return map;
  }, [holdsLocked, problem, draftHolds]);

  const currentEditableSnapshot = useMemo(
    () =>
      activeSnapshots.find((s) => s.id === selectedSnapshotId) ??
      activeSnapshots.find((s) => wallHolds.some((h) => h.snapshot_id === s.id)) ??
      activeSnapshots[0] ??
      null,
    [activeSnapshots, selectedSnapshotId, wallHolds]
  );

  const currentLockedSnapshot = useMemo(
    () => lockedSnapshots.find((s) => s.id === selectedSnapshotId) ?? lockedSnapshots[0] ?? null,
    [lockedSnapshots, selectedSnapshotId]
  );

  function handleModeSwitch(nextMode: ProblemMode) {
    if (holdsLocked || nextMode === mode) return;
    setMode(nextMode);
    setDraftHolds((prev) => switchDraftMode(prev, nextMode));
    setHoldsDirty(true);
    if (nextMode === 'addon' && brushRole === 'erase') {
      setBrushRole('hand');
    }
  }

  function handleHoldTap(holdId: number) {
    if (holdsLocked) return;
    setError(null);
    setHoldsDirty(true);
    setDraftHolds((prev) => applyDraftHoldTap(prev, holdId, mode, brushRole));
  }

  function handleUndo() {
    if (holdsLocked) return;
    setHoldsDirty(true);
    setDraftHolds((prev) => prev.slice(0, -1));
  }

  function handleResetHolds() {
    if (holdsLocked) return;
    setHoldsDirty(true);
    setDraftHolds([]);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!problem) return;
    if (!user) {
      onOpenAuth();
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const payload: Parameters<typeof api.patchProblem>[1] = {
        name,
        description,
        grade_id: gradeId === '' ? undefined : gradeId,
      };
      if (!holdsLocked && holdsDirty) {
        payload.mode = mode;
        payload.holds = draftHolds;
      }
      await api.patchProblem(problem.id, payload);
      goBackToProblem();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal menyimpan perubahan');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="card muted">Memuat editor jalur...</div>;

  if (loadError || !problem) {
    return (
      <div className="stack">
        <div className="error-box">{loadError ?? 'Jalur tidak ditemukan'}</div>
        <div>
          <Link to="/w/xwasi" className="btn btn-sm">
            ← Kembali ke Daftar Jalur
          </Link>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="card stack">
        <strong>Masuk Dulu</strong>
        <p className="muted" style={{ margin: 0 }}>
          Kamu perlu masuk sebagai pembuat jalur atau admin untuk mengedit jalur ini.
        </p>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={onOpenAuth}>
            Masuk
          </button>
          <button type="button" className="btn btn-sm" onClick={goBackToProblem}>
            ← Kembali ke Jalur
          </button>
        </div>
      </div>
    );
  }

  const canManage = user.id === problem.setter.id || user.role === 'admin';
  if (!canManage) {
    return (
      <div className="stack">
        <div className="error-box">
          Hanya pembuat jalur ({problem.setter.nickname}) atau admin yang bisa mengedit jalur ini.
        </div>
        <div className="row-wrap">
          <button type="button" className="btn btn-sm" onClick={goBackToProblem}>
            ← Kembali ke Jalur
          </button>
          <Link to={`/w/xwasi/create?remix=${problem.id}`} replace className="btn btn-primary btn-sm">
            Remix Jalur Ini
          </Link>
        </div>
      </div>
    );
  }

  const startCount = draftHolds.filter((h) => h.role === 'start').length;
  const topCount = draftHolds.filter((h) => h.role === 'top').length;
  const holdsInvalid = !holdsLocked && holdsDirty && (draftHolds.length < 2 || startCount < 1 || topCount < 1);

  const holdIdToSnapshotId = new Map(wallHolds.map((h) => [h.id, h.snapshot_id]));
  const countBySnapshot = new Map<number, number>();
  for (const d of draftHolds) {
    const sid = holdIdToSnapshotId.get(d.hold_id);
    if (sid !== undefined) {
      countBySnapshot.set(sid, (countBySnapshot.get(sid) ?? 0) + 1);
    }
  }

  const lockedCanvasHolds: CanvasHoldItem[] = currentLockedSnapshot
    ? problem.holds
        .filter((h) => (h.snapshot_id ?? problem.snapshot.id) === currentLockedSnapshot.id)
        .map((h) => ({
          id: h.hold_id,
          x: h.x,
          y: h.y,
          radius: h.radius,
          rx: h.rx ?? null,
          ry: h.ry ?? null,
          status: h.status,
        }))
    : [];

  const currentPanelHolds = currentEditableSnapshot
    ? wallHolds.filter((h) => h.snapshot_id === currentEditableSnapshot.id)
    : [];

  return (
    <form onSubmit={handleSubmit} className="stack">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" className="btn btn-sm" onClick={goBackToProblem}>
          ← Kembali ke Jalur
        </button>
        <span className="muted" style={{ fontSize: '0.82rem' }}>
          Edit Jalur #{problem.id}
        </span>
      </div>

      {holdsLocked && (
        <div className="warn-box stack" style={{ gap: 8 }}>
          <span>
            <strong>Hold &amp; mode terkunci</strong> karena jalur ini sudah pernah di-send/flash (
            {problem.send_count} pemanjat). Kamu tetap bisa mengubah nama, grade, dan catatan. Untuk
            mengubah susunan hold tanpa merusak rekor lama, gunakan <strong>Remix</strong>.
          </span>
          <div>
            <Link to={`/w/xwasi/create?remix=${problem.id}`} replace className="btn btn-primary btn-sm">
              Remix Jalur Ini
            </Link>
          </div>
        </div>
      )}

      {!holdsLocked && droppedHoldCount > 0 && (
        <div className="warn-box">
          {droppedHoldCount} hold lama sudah dilepas/tidak aktif dan tidak disalin ke draft editor.
          Jika hanya ingin ubah nama/grade/catatan, langsung klik <strong>Simpan Perubahan</strong>.
        </div>
      )}

      <div className="create-layout">
        {!holdsLocked && (
          <div className="sticky-brush-bar create-brush">
            <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
              <div className="row" style={{ gap: 6, minWidth: 0 }}>
                <button
                  type="button"
                  className={`chip ${mode === 'normal' ? 'active' : ''}`}
                  onClick={() => handleModeSwitch('normal')}
                >
                  Normal
                </button>
                <button
                  type="button"
                  className={`chip ${mode === 'addon' ? 'active' : ''}`}
                  onClick={() => handleModeSwitch('addon')}
                >
                  Add-On
                </button>
              </div>
              <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleUndo}
                  disabled={draftHolds.length === 0}
                >
                  Undo
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleResetHolds}
                  disabled={draftHolds.length === 0}
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="filter-strip">
              {ROLE_OPTIONS.map((opt) => (
                <button
                  key={opt.role}
                  type="button"
                  className={`chip ${brushRole === opt.role ? 'active' : ''}`}
                  style={
                    brushRole === opt.role
                      ? { background: opt.color, borderColor: opt.color, color: '#030503' }
                      : { borderColor: opt.color, color: 'var(--text)' }
                  }
                  onClick={() => setBrushRole(opt.role)}
                >
                  <span
                    className="grade-dot"
                    style={{ background: brushRole === opt.role ? '#030503' : opt.color }}
                  />
                  {opt.label}
                </button>
              ))}
              {mode === 'normal' && (
                <button
                  type="button"
                  className={`chip ${brushRole === 'erase' ? 'active' : ''}`}
                  onClick={() => setBrushRole('erase')}
                >
                  Hapus
                </button>
              )}
            </div>
          </div>
        )}

        <div className="card stack create-canvas" style={{ padding: 8, gap: 6 }}>
          {holdsLocked && currentLockedSnapshot ? (
            <>
              {lockedSnapshots.length > 1 && (
                <PanelSwitcher
                  snapshots={lockedSnapshots}
                  activeId={currentLockedSnapshot.id}
                  ariaLabel="Papan Jalur"
                  onSelect={setSelectedSnapshotId}
                  renderLabel={(snap) => snap.panel_label}
                />
              )}
              <WallCanvas
                imageUrl={currentLockedSnapshot.image_url}
                width={currentLockedSnapshot.width}
                height={currentLockedSnapshot.height}
                holds={lockedCanvasHolds}
                selectedHolds={selectionMap}
                dimUnselected={false}
                headerLeft={
                  <span className="muted" style={{ fontSize: '0.75rem' }}>
                    Pratinjau terkunci ({problem.holds.length} hold)
                  </span>
                }
              />
            </>
          ) : currentEditableSnapshot ? (
            <>
              <PanelSwitcher
                snapshots={activeSnapshots}
                activeId={currentEditableSnapshot.id}
                ariaLabel="Pilih Papan Wall"
                onSelect={setSelectedSnapshotId}
                renderLabel={(snap) => {
                  const cnt = countBySnapshot.get(snap.id) ?? 0;
                  return (
                    <>
                      {snap.panel_label}
                      {cnt > 0 ? ` (${cnt})` : ''}
                    </>
                  );
                }}
              />
              <WallCanvas
                imageUrl={currentEditableSnapshot.image_url}
                width={currentEditableSnapshot.width}
                height={currentEditableSnapshot.height}
                holds={currentPanelHolds}
                selectedHolds={selectionMap}
                headerLeft={
                  <span className="muted" style={{ fontSize: '0.75rem' }}>
                    Dipilih: {draftHolds.length} hold • S:{startCount} • T:{topCount}
                    {holdsDirty ? ' • diubah' : ''}
                  </span>
                }
                onSwipePanel={
                  activeSnapshots.length > 1
                    ? (dir) => {
                        const idx = activeSnapshots.findIndex(
                          (s) => s.id === currentEditableSnapshot.id
                        );
                        if (idx < 0) return;
                        const nextIdx = dir === 'next' ? idx + 1 : idx - 1;
                        const target = activeSnapshots[nextIdx];
                        if (target) setSelectedSnapshotId(target.id);
                      }
                    : undefined
                }
                onHoldClick={handleHoldTap}
              />
            </>
          ) : (
            <span className="muted">Tidak ada foto papan aktif untuk mengedit hold.</span>
          )}
        </div>

        <div className="card stack create-form" style={{ marginBottom: 8 }}>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted">Nama Jalur</span>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Mis. Crimp Pagi"
              required
              maxLength={80}
            />
          </label>

          <label className="stack" style={{ gap: 4 }}>
            <span className="muted">Grade</span>
            <select
              className="select"
              value={gradeId}
              onChange={(e) => setGradeId(e.target.value === '' ? '' : Number(e.target.value))}
            >
              {!grades.some((g) => g.id === problem.grade.id) && (
                <option value={problem.grade.id}>{problem.grade.label}</option>
              )}
              {grades.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>

          <label className="stack" style={{ gap: 4 }}>
            <span className="muted">Catatan / Beta (opsional)</span>
            <textarea
              className="textarea"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Heel hook di kiri, lalu dyno ke top..."
              maxLength={500}
            />
          </label>

          {holdsInvalid && (
            <span className="muted" style={{ fontSize: '0.78rem' }}>
              Pilih minimal 1 hold <strong>Start</strong> (hijau) dan 1 hold <strong>Top</strong>{' '}
              (merah) sebelum menyimpan perubahan hold.
            </span>
          )}

          {error && <div className="error-box">{error}</div>}

          <div className="row" style={{ gap: 8 }}>
            <button
              type="submit"
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={saving || holdsInvalid}
            >
              {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
            <button type="button" className="btn" onClick={goBackToProblem}>
              Batal
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}
