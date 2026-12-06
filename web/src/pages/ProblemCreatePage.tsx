import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import { PanelSwitcher } from '../components/PanelSwitcher.tsx';
import { WallCanvas, type CanvasHoldSelection } from '../components/WallCanvas.tsx';
import { HOLD_ROLE_LABELS } from '../lib/holdRoles.ts';
import type { AuthUser, HoldRole, ProblemMode, WallDetailResponse } from '../types.ts';

interface ProblemCreatePageProps {
  user: AuthUser | null;
  wallData: WallDetailResponse | null;
  defaultMode?: ProblemMode;
  onOpenAuth: () => void;
}

interface DraftHold {
  hold_id: number;
  role: HoldRole;
  step_order: number | null;
}

const ROLE_OPTIONS: Array<{ role: HoldRole; label: string; color: string }> = [
  { role: 'start', label: HOLD_ROLE_LABELS.start, color: '#22c55e' },
  { role: 'hand', label: HOLD_ROLE_LABELS.hand, color: '#38bdf8' },
  { role: 'foot', label: HOLD_ROLE_LABELS.foot, color: '#facc15' },
  { role: 'top', label: HOLD_ROLE_LABELS.top, color: '#ef4444' },
];

export function ProblemCreatePage({
  user,
  wallData,
  defaultMode = 'normal',
  onOpenAuth,
}: ProblemCreatePageProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const remixIdParam = searchParams.get('remix');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<ProblemMode>(defaultMode);
  const [gradeId, setGradeId] = useState<number | ''>('');
  const [parentProblemId, setParentProblemId] = useState<number | null>(null);
  const [remixSourceName, setRemixSourceName] = useState<string | null>(null);

  const [brushRole, setBrushRole] = useState<HoldRole | 'erase'>('start');
  const [draftHolds, setDraftHolds] = useState<DraftHold[]>([]);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<number | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const loadedRemixIdRef = useRef<number | null>(null);

  const activeSnapshots = useMemo(
    () =>
      wallData?.active_snapshots?.length
        ? wallData.active_snapshots
        : wallData?.active_snapshot
          ? [wallData.active_snapshot]
          : [],
    [wallData]
  );
  const wallHolds = wallData?.holds ?? [];
  const grades = wallData?.grades ?? [];
  const currentSnapshot =
    activeSnapshots.find((s) => s.id === selectedSnapshotId) ??
    activeSnapshots.find((s) => wallHolds.some((h) => h.snapshot_id === s.id)) ??
    activeSnapshots[0] ??
    null;

  useEffect(() => {
    if (gradeId === '' && grades.length > 0) {
      const def = grades.find((g) => g.is_default) ?? grades[0];
      if (def) setGradeId(def.id);
    }
  }, [gradeId, grades]);

  useEffect(() => {
    const rid = remixIdParam ? Number(remixIdParam) : 0;
    if (!Number.isInteger(rid) || rid <= 0) return;
    if (wallHolds.length === 0 || loadedRemixIdRef.current === rid) return;

    loadedRemixIdRef.current = rid;
    const activeIds = new Set(wallHolds.map((h) => h.id));
    api
      .getProblem(rid)
      .then((res) => {
        const orig = res.problem;
        const suffix = ' (Remix)';
        const remixName = orig.name.endsWith(suffix)
          ? orig.name.slice(0, 80)
          : `${orig.name.slice(0, 80 - suffix.length)}${suffix}`;
        setName(remixName);
        setDescription(orig.description);
        setMode(orig.mode);
        setGradeId(orig.grade.id);
        setParentProblemId(orig.id);
        setRemixSourceName(orig.name);

        const copied = orig.holds
          .filter((h) => h.status === 'active' && activeIds.has(h.hold_id))
          .map((h, idx) => ({
            hold_id: h.hold_id,
            role: h.role,
            step_order: orig.mode === 'addon' ? (h.step_order ?? idx + 1) : null,
          }));
        setDraftHolds(copied);
      })
      .catch((err) => {
        loadedRemixIdRef.current = null;
        setError(err instanceof ApiError ? err.message : 'Gagal memuat jalur untuk di-remix');
      });
  }, [remixIdParam, wallHolds]);

  const selectionMap = useMemo(() => {
    const map = new Map<number, CanvasHoldSelection>();
    for (const h of draftHolds) {
      map.set(h.hold_id, { role: h.role, step_order: h.step_order });
    }
    return map;
  }, [draftHolds]);

  function handleModeSwitch(nextMode: ProblemMode) {
    setMode(nextMode);
    if (nextMode === 'addon') {
      setDraftHolds((prev) =>
        prev.map((h, idx) => ({ ...h, step_order: h.step_order ?? idx + 1 }))
      );
      if (brushRole === 'erase') setBrushRole('hand');
    } else {
      setDraftHolds((prev) => prev.map((h) => ({ ...h, step_order: null })));
    }
  }

  function handleHoldTap(holdId: number) {
    setError(null);
    setDraftHolds((prev) => {
      const existingIdx = prev.findIndex((h) => h.hold_id === holdId);

      if (mode === 'addon') {
        if (existingIdx >= 0) {
          const filtered = prev.filter((h) => h.hold_id !== holdId);
          return filtered.map((h, idx) => ({ ...h, step_order: idx + 1 }));
        }
        const effectiveRole: HoldRole =
          brushRole === 'erase' ? (prev.length === 0 ? 'start' : 'hand') : brushRole;
        return [
          ...prev,
          { hold_id: holdId, role: effectiveRole, step_order: prev.length + 1 },
        ];
      }

      if (brushRole === 'erase') {
        return prev.filter((h) => h.hold_id !== holdId);
      }

      if (existingIdx >= 0) {
        if (prev[existingIdx]!.role === brushRole) {
          return prev.filter((h) => h.hold_id !== holdId);
        }
        return prev.map((h) => (h.hold_id === holdId ? { ...h, role: brushRole } : h));
      }

      return [...prev, { hold_id: holdId, role: brushRole, step_order: null }];
    });
  }

  function handleUndo() {
    setDraftHolds((prev) => prev.slice(0, -1));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const res = await api.createProblem('xwasi', {
        name,
        description,
        grade_id: gradeId === '' ? undefined : gradeId,
        parent_problem_id: parentProblemId,
        mode,
        holds: draftHolds,
      });
      navigate(`/w/xwasi/p/${res.problem.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal menyimpan jalur');
    } finally {
      setSaving(false);
    }
  }

  if (!currentSnapshot || wallHolds.length === 0) {
    return (
      <div className="card stack">
        <strong>Wall Belum Siap</strong>
        <p className="muted" style={{ margin: 0 }}>
          Admin perlu mengunggah foto wall dan menandai hold sebelum pemanjat bisa membuat jalur.
        </p>
      </div>
    );
  }

  const currentPanelHolds = wallHolds.filter((h) => h.snapshot_id === currentSnapshot.id);
  const holdIdToSnapshotId = new Map(wallHolds.map((h) => [h.id, h.snapshot_id]));
  const countBySnapshot = new Map<number, number>();
  for (const d of draftHolds) {
    const sid = holdIdToSnapshotId.get(d.hold_id);
    if (sid !== undefined) {
      countBySnapshot.set(sid, (countBySnapshot.get(sid) ?? 0) + 1);
    }
  }

  const startCount = draftHolds.filter((h) => h.role === 'start').length;
  const topCount = draftHolds.filter((h) => h.role === 'top').length;

  return (
    <form onSubmit={handleSubmit} className="stack">
      {!user && (
        <div className="warn-box row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>Masuk dulu agar bisa menyimpan jalur.</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={onOpenAuth}>
            Masuk
          </button>
        </div>
      )}

      {remixSourceName && (
        <div className="ok-box">
          Remix dari jalur <strong>{remixSourceName}</strong> (hold aktif disalin)
        </div>
      )}

      <div className="create-layout">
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
              onClick={() => setDraftHolds([])}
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

      <div className="card stack create-canvas" style={{ padding: 8, gap: 6 }}>
        <PanelSwitcher
          snapshots={activeSnapshots}
          activeId={currentSnapshot.id}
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
          imageUrl={currentSnapshot.image_url}
          width={currentSnapshot.width}
          height={currentSnapshot.height}
          holds={currentPanelHolds}
          selectedHolds={selectionMap}
          headerLeft={
            <span className="muted" style={{ fontSize: '0.75rem' }}>
              Dipilih: {draftHolds.length} hold • S:{startCount} • T:{topCount}
            </span>
          }
          onSwipePanel={
            activeSnapshots.length > 1
              ? (dir) => {
                  const idx = activeSnapshots.findIndex((s) => s.id === currentSnapshot.id);
                  if (idx < 0) return;
                  const nextIdx = dir === 'next' ? idx + 1 : idx - 1;
                  const target = activeSnapshots[nextIdx];
                  if (target) setSelectedSnapshotId(target.id);
                }
              : undefined
          }
          onHoldClick={handleHoldTap}
        />

        {activeSnapshots.length > 1 && (
          <span className="muted swipe-hint" style={{ fontSize: '0.72rem', textAlign: 'center' }}>
            ‹ Geser kiri/kanan pada foto (saat 1.0x) untuk ganti papan ›
          </span>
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
            onChange={(e) => setGradeId(Number(e.target.value))}
          >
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

        {(startCount < 1 || topCount < 1) && (
          <span className="muted" style={{ fontSize: '0.78rem' }}>
            Pilih minimal 1 hold <strong>Start</strong> (hijau) dan 1 hold <strong>Top</strong>{' '}
            (merah) di foto wall sebelum menyimpan.
          </span>
        )}

        {error && <div className="error-box">{error}</div>}

        <button
          type="submit"
          className="btn btn-primary"
          disabled={saving || draftHolds.length < 2 || startCount < 1 || topCount < 1}
        >
          {saving ? 'Menyimpan...' : 'Simpan Jalur'}
        </button>
      </div>
      </div>
    </form>
  );
}
