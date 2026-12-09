import { useEffect, useMemo, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { api, ApiError } from '../api.ts';
import { PanelSwitcher } from '../components/PanelSwitcher.tsx';
import { WallCanvas } from '../components/WallCanvas.tsx';
import {
  acceptedOnly,
  rejectedCount,
  restoreAll,
  scaleHoldSize,
  toggleRejected,
  type StagedDraft,
} from '../lib/stagedHolds.ts';
import type { AuthUser, Grade, WallDetailResponse, WallHold, WallSnapshot } from '../types.ts';

interface AdminPageProps {
  user: AuthUser | null;
  wallData: WallDetailResponse | null;
  onWallUpdated: () => Promise<void>;
  onOpenAuth: () => void;
}

type EditingSnapshotDraft = Omit<WallSnapshot, 'panel_order'> & { panel_order: string };
type EditingGradeDraft = Omit<Grade, 'rank_order'> & { rank_order: string };

export function AdminPage({ user, wallData, onWallUpdated, onOpenAuth }: AdminPageProps) {
  const [note, setNote] = useState('');
  const [panelLabel, setPanelLabel] = useState('Papan 1');
  const [panelOrder, setPanelOrder] = useState('1');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [editingSnap, setEditingSnap] = useState<EditingSnapshotDraft | null>(null);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<number | null>(null);

  const [snapshotHolds, setSnapshotHolds] = useState<WallHold[]>([]);
  const [stagedBySnapshot, setStagedBySnapshot] = useState<Record<number, StagedDraft[]>>({});
  const [savingStaged, setSavingStaged] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [resettingHolds, setResettingHolds] = useState(false);
  const [confirmResetHolds, setConfirmResetHolds] = useState(false);
  const [toolMode, setToolMode] = useState<'add' | 'edit' | 'reject' | 'toggle'>('add');
  const [defaultRadius, setDefaultRadius] = useState(0.028);
  const [activeStagedIndex, setActiveStagedIndex] = useState<number | null>(null);
  const [selectedHoldId, setSelectedHoldId] = useState<number | null>(null);
  const [pendingRadius, setPendingRadius] = useState<number>(0.028);
  const [confirmDeleteHoldId, setConfirmDeleteHoldId] = useState<number | null>(null);
  const [deletingHold, setDeletingHold] = useState(false);

  const [newGradeLabel, setNewGradeLabel] = useState('');
  const [newGradeColor, setNewGradeColor] = useState('#a855f7');
  const [newGradeRank, setNewGradeRank] = useState('6');

  const [editingGrade, setEditingGrade] = useState<EditingGradeDraft | null>(null);
  const [adminTab, setAdminTab] = useState<'holds' | 'wall' | 'grades' | 'qr'>('holds');
  const [qrSvg, setQrSvg] = useState<string>('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const wallUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/w/xwasi` : '/w/xwasi';

  useEffect(() => {
    QRCode.toString(wallUrl, {
      type: 'svg',
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((svg) => setQrSvg(svg))
      .catch(() => setQrSvg(''));
  }, [wallUrl]);

  const activeSnapshots = useMemo(
    () =>
      wallData?.active_snapshots?.length
        ? wallData.active_snapshots
        : wallData?.active_snapshot
          ? [wallData.active_snapshot]
          : [],
    [wallData]
  );

  const currentSnapshot =
    activeSnapshots.find((s) => s.id === selectedSnapshotId) ?? activeSnapshots[0] ?? null;
  const currentSnapshotId = currentSnapshot?.id ?? null;
  const stagedHolds = useMemo(
    () => (currentSnapshotId != null ? (stagedBySnapshot[currentSnapshotId] ?? []) : []),
    [stagedBySnapshot, currentSnapshotId]
  );
  const stagedRejected = rejectedCount(stagedHolds);
  const stagedAcceptedCount = stagedHolds.length - stagedRejected;
  const selectedStagedDraft =
    activeStagedIndex != null ? (stagedHolds[activeStagedIndex] ?? null) : null;
  const liveAddRadius =
    selectedStagedDraft && !selectedStagedDraft.rejected
      ? selectedStagedDraft.radius
      : defaultRadius;
  const normalizedUploadLabel = (panelLabel.trim() || 'Papan 1').toLowerCase();
  const conflictingActiveSnapshot = activeSnapshots.find(
    (s) => (s.panel_label || 'Papan 1').trim().toLowerCase() === normalizedUploadLabel
  );

  function updateStaged(snapshotId: number | null, fn: (prev: StagedDraft[]) => StagedDraft[]) {
    if (snapshotId == null) return;
    setStagedBySnapshot((all) => {
      const next = fn(all[snapshotId] ?? []);
      const { [snapshotId]: _old, ...rest } = all;
      return next.length > 0 ? { ...rest, [snapshotId]: next } : rest;
    });
  }
  function setStagedHolds(fn: StagedDraft[] | ((prev: StagedDraft[]) => StagedDraft[])) {
    updateStaged(currentSnapshotId, typeof fn === 'function' ? fn : () => fn);
  }

  useEffect(() => {
    setSnapshotHolds([]);
    if (!currentSnapshotId) {
      return;
    }
    let cancelled = false;
    api
      .getSnapshotHolds(currentSnapshotId)
      .then((res) => {
        if (!cancelled) setSnapshotHolds(res.holds);
      })
      .catch((err) => {
        if (!cancelled && err instanceof ApiError) setErrorMsg(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [currentSnapshotId]);

  const selectedHold = snapshotHolds.find((h) => h.id === selectedHoldId) ?? null;

  useEffect(() => {
    if (selectedHold) {
      setPendingRadius(selectedHold.radius);
    }
  }, [selectedHold?.id, selectedHold?.radius]);

  useEffect(() => {
    if (stagedHolds.length === 0 && toolMode === 'reject') {
      setToolMode('edit');
    } else if (stagedHolds.length > 0 && toolMode === 'toggle') {
      setToolMode('reject');
    }
  }, [stagedHolds.length, toolMode]);

  useEffect(() => {
    setConfirmDeleteHoldId(null);
  }, [selectedHoldId, currentSnapshotId]);

  if (!user || user.role !== 'admin') {
    return (
      <div className="card stack">
        <strong>Akses Khusus Admin</strong>
        <p className="muted" style={{ margin: 0 }}>
          Panel ini dipakai untuk mengunggah foto wall, menandai posisi hold, dan mengatur grade custom.
        </p>
        {!user && (
          <button type="button" className="btn btn-primary" onClick={onOpenAuth}>
            Masuk sebagai Admin
          </button>
        )}
      </div>
    );
  }

  async function handleUploadSnapshot(e: FormEvent) {
    e.preventDefault();
    if (!selectedFile) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const parsedOrder = Number.parseInt(panelOrder.trim(), 10);
    if (!Number.isInteger(parsedOrder) || parsedOrder < 1 || parsedOrder > 99) {
      setErrorMsg('Urutan papan harus angka 1–99.');
      return;
    }
    setUploading(true);
    try {
      const res = await api.uploadSnapshot(
        'xwasi',
        selectedFile,
        note,
        panelLabel,
        parsedOrder
      );
      setNote('');
      setSelectedFile(null);
      setSnapshotHolds([]);
      setStagedHolds([]);
      setActiveStagedIndex(null);
      setSelectedHoldId(null);
      setSelectedSnapshotId(res.snapshot.id);
      await onWallUpdated();
      setStatusMsg(
        `Foto ${res.snapshot.panel_label} (v${res.snapshot.version}) tersimpan dan diaktifkan.`
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal unggah foto');
    } finally {
      setUploading(false);
    }
  }

  async function handleSaveSnapshotMeta(e: FormEvent) {
    e.preventDefault();
    if (!editingSnap) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const parsedOrder = Number.parseInt(editingSnap.panel_order.trim(), 10);
    if (!Number.isInteger(parsedOrder) || parsedOrder < 1 || parsedOrder > 99) {
      setErrorMsg('Urutan papan harus angka 1–99.');
      return;
    }
    try {
      await api.patchSnapshot(editingSnap.id, {
        panel_label: editingSnap.panel_label,
        panel_order: parsedOrder,
        note: editingSnap.note,
      });
      setEditingSnap(null);
      await onWallUpdated();
      setStatusMsg('Label & urutan panel diperbarui.');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal memperbarui panel');
    }
  }

  async function handleToggleSnapshotActive(snap: WallSnapshot) {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await api.patchSnapshot(snap.id, { is_active: !snap.is_active });
      await onWallUpdated();
      setStatusMsg(
        `Panel ${snap.panel_label} (v${snap.version}) ${!snap.is_active ? 'diaktifkan' : 'dinonaktifkan'}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal ubah status panel');
    }
  }

  function handleCanvasBackgroundClick(coords: { x: number; y: number }) {
    if (!currentSnapshot || toolMode !== 'add') return;
    setErrorMsg(null);
    setSelectedHoldId(null);
    const nextIdx = stagedHolds.length;
    setStagedHolds((prev) => [...prev, { x: coords.x, y: coords.y, radius: defaultRadius }]);
    setActiveStagedIndex(nextIdx);
  }

  function handleRadiusSliderChange(nextRadius: number) {
    if (toolMode === 'add') {
      setDefaultRadius(nextRadius);
    }
    if (activeStagedIndex == null || !selectedStagedDraft) return;
    setStagedHolds((prev) =>
      prev.map((h, i) => (i === activeStagedIndex ? { ...h, ...scaleHoldSize(h, nextRadius) } : h))
    );
  }

  function handleStagedHoldClick(index: number) {
    if (toolMode === 'reject') {
      const target = stagedHolds[index];
      setStagedHolds((prev) => toggleRejected(prev, index));
      if (target && !target.rejected && activeStagedIndex === index) {
        setActiveStagedIndex(null);
      }
      return;
    }
    if (toolMode === 'edit') {
      setSelectedHoldId(null);
      setActiveStagedIndex(index);
    }
  }

  function handleActiveStagedMove(index: number, coords: { x: number; y: number }) {
    setStagedHolds((prev) =>
      prev.map((h, i) => (i === index ? { ...h, x: coords.x, y: coords.y } : h))
    );
  }

  async function handleAutoDetectHolds() {
    if (!currentSnapshot || detecting) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setDetecting(true);
    try {
      const detectSnapId = currentSnapshot.id;
      const res = await api.detectSnapshotHolds(detectSnapId);
      if (res.candidates.length === 0) {
        setToolMode('add');
        setStatusMsg(
          res.skipped_existing > 0
            ? `Semua ${res.skipped_existing} hold yang terdeteksi sudah ada di katalog.`
            : 'Tidak ada hold baru terdeteksi.'
        );
      } else {
        updateStaged(detectSnapId, (prev) => [...prev, ...res.candidates]);
        setActiveStagedIndex(null);
        setToolMode('edit');
        const skipNote =
          res.skipped_existing > 0 ? ` (${res.skipped_existing} sudah ada, dilewati)` : '';
        setStatusMsg(
          `Auto-deteksi menemukan ${res.candidates.length} kandidat hold${skipNote}. Mode Edit aktif: tap lingkaran untuk geser/ubah ukuran/tolak, pakai "Tolak Cepat" untuk 1-tap tolak, atau "+ Tambah" untuk tambah hold manual di area volume.`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal auto-deteksi hold');
    } finally {
      setDetecting(false);
    }
  }

  async function handleSaveStagedHolds() {
    if (!currentSnapshot || stagedAcceptedCount === 0) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setSavingStaged(true);
    try {
      const res = await api.addSnapshotHolds(currentSnapshot.id, acceptedOnly(stagedHolds));
      setSnapshotHolds((prev) => [...prev, ...res.holds]);
      setStagedHolds([]);
      setActiveStagedIndex(null);
      await onWallUpdated();
      setStatusMsg(`${res.holds.length} hold baru tersimpan.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal menyimpan hold baru');
    } finally {
      setSavingStaged(false);
    }
  }

  async function handleHoldClick(holdId: number) {
    setSelectedHoldId(holdId);
    setActiveStagedIndex(null);
    if (toolMode !== 'toggle') return;
    const target = snapshotHolds.find((h) => h.id === holdId);
    if (!target) return;
    const nextStatus = target.status === 'active' ? 'removed' : 'active';
    try {
      const res = await api.patchHold(holdId, { status: nextStatus });
      setSnapshotHolds((prev) => prev.map((h) => (h.id === holdId ? res.hold : h)));
      await onWallUpdated();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal ubah status hold');
    }
  }

  function handleSavedHoldMove(holdId: number, coords: { x: number; y: number }) {
    setSnapshotHolds((prev) =>
      prev.map((h) => (h.id === holdId ? { ...h, x: coords.x, y: coords.y } : h))
    );
  }

  async function handleSavedHoldMoveEnd(holdId: number, coords: { x: number; y: number }) {
    setErrorMsg(null);
    try {
      const res = await api.patchHold(holdId, { x: coords.x, y: coords.y });
      setSnapshotHolds((prev) => prev.map((h) => (h.id === holdId ? res.hold : h)));
      await onWallUpdated();
      setStatusMsg('Posisi hold disimpan.');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal memindahkan hold');
      if (currentSnapshotId) {
        const fresh = await api.getSnapshotHolds(currentSnapshotId).catch(() => null);
        if (fresh) setSnapshotHolds(fresh.holds);
      }
    }
  }

  async function handleDeleteSelectedHold() {
    if (!selectedHold || deletingHold) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setDeletingHold(true);
    try {
      await api.deleteHold(selectedHold.id);
      setSnapshotHolds((prev) => prev.filter((h) => h.id !== selectedHold.id));
      setSelectedHoldId(null);
      setConfirmDeleteHoldId(null);
      await onWallUpdated();
      setStatusMsg('Hold dihapus dari katalog.');
    } catch (err) {
      setConfirmDeleteHoldId(null);
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal menghapus hold');
    } finally {
      setDeletingHold(false);
    }
  }

  function commitSelectedHoldRadius() {
    if (!selectedHold) return;
    if (Math.abs(pendingRadius - selectedHold.radius) <= 0.0001) return;
    const next = scaleHoldSize(selectedHold, pendingRadius);
    void handleSelectedHoldPatch({
      radius: next.radius,
      rx: next.rx ?? null,
      ry: next.ry ?? null,
    });
  }

  async function handleSelectedHoldPatch(patch: {
    radius?: number;
    rx?: number | null;
    ry?: number | null;
    status?: 'active' | 'removed';
  }) {
    if (!selectedHold) return;
    setErrorMsg(null);
    try {
      const res = await api.patchHold(selectedHold.id, patch);
      setSnapshotHolds((prev) => prev.map((h) => (h.id === selectedHold.id ? res.hold : h)));
      await onWallUpdated();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal memperbarui hold');
    }
  }

  async function handleResetSnapshotHolds() {
    if (!currentSnapshot || resettingHolds) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setResettingHolds(true);
    try {
      const res = await api.deleteSnapshotHolds(currentSnapshot.id);
      setSnapshotHolds([]);
      setSelectedHoldId(null);
      setConfirmResetHolds(false);
      await onWallUpdated();
      setStatusMsg(`${res.deleted} hold dihapus. Sekarang bisa jalankan Auto-Deteksi Hold ulang.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal mereset hold');
    } finally {
      setResettingHolds(false);
    }
  }

  async function handleCreateGrade(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const parsedRank = Number.parseInt(newGradeRank.trim(), 10);
    if (!Number.isInteger(parsedRank) || parsedRank < 0 || parsedRank > 1000) {
      setErrorMsg('Urutan grade harus angka 0–1000.');
      return;
    }
    try {
      await api.createGrade('xwasi', {
        label: newGradeLabel,
        color: newGradeColor,
        rank_order: parsedRank,
      });
      setNewGradeLabel('');
      await onWallUpdated();
      setStatusMsg('Grade baru ditambahkan.');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal tambah grade');
    }
  }

  async function handleSaveEditingGrade(e: FormEvent) {
    e.preventDefault();
    if (!editingGrade) return;
    setErrorMsg(null);
    const parsedRank = Number.parseInt(editingGrade.rank_order.trim(), 10);
    if (!Number.isInteger(parsedRank) || parsedRank < 0 || parsedRank > 1000) {
      setErrorMsg('Urutan grade harus angka 0–1000.');
      return;
    }
    try {
      await api.patchGrade(editingGrade.id, {
        label: editingGrade.label,
        color: editingGrade.color,
        rank_order: parsedRank,
      });
      setEditingGrade(null);
      await onWallUpdated();
      setStatusMsg('Grade diperbarui.');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal ubah grade');
    }
  }

  async function handleDeleteGrade(gradeId: number) {
    setErrorMsg(null);
    try {
      await api.deleteGrade(gradeId);
      await onWallUpdated();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal hapus grade');
    }
  }

  const activeHoldCount = snapshotHolds.filter((h) => h.status === 'active').length;
  const removedHoldCount = snapshotHolds.filter((h) => h.status === 'removed').length;
  const gradesCount = wallData?.grades.length ?? 0;
  const snapshotLabel =
    activeSnapshots.length > 1
      ? `${activeSnapshots.length} Papan`
      : currentSnapshot
        ? `v${currentSnapshot.version}`
        : '—';

  return (
    <div className="stack">
      <div className="stat-grid admin-stat-grid">
        <div className="stat-tile">
          <div className="stat-label">Hold Aktif</div>
          <div className="stat-val" style={{ color: 'var(--primary)' }}>
            {activeHoldCount}
          </div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Hold Dilepas</div>
          <div className="stat-val">{removedHoldCount}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Snapshot</div>
          <div className="stat-val">{snapshotLabel}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-label">Jumlah Grade</div>
          <div className="stat-val">{gradesCount}</div>
        </div>
      </div>

      <div className="admin-tabs" role="tablist" aria-label="Menu Admin">
        <button
          type="button"
          role="tab"
          aria-selected={adminTab === 'holds'}
          className={`admin-tab-btn ${adminTab === 'holds' ? 'active' : ''}`}
          onClick={() => {
            setAdminTab('holds');
            setConfirmResetHolds(false);
          }}
        >
          Hold
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={adminTab === 'wall'}
          className={`admin-tab-btn ${adminTab === 'wall' ? 'active' : ''}`}
          onClick={() => setAdminTab('wall')}
        >
          Foto
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={adminTab === 'grades'}
          className={`admin-tab-btn ${adminTab === 'grades' ? 'active' : ''}`}
          onClick={() => setAdminTab('grades')}
        >
          Grade
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={adminTab === 'qr'}
          className={`admin-tab-btn ${adminTab === 'qr' ? 'active' : ''}`}
          onClick={() => setAdminTab('qr')}
        >
          QR
        </button>
      </div>

      {errorMsg && <div className="error-box">{errorMsg}</div>}
      {statusMsg && <div className="ok-box">{statusMsg}</div>}

      {adminTab === 'wall' && (
        <div className="admin-split">
          <section className="card stack">
            <strong>Foto Papan Wall (Unggah / Update Panel)</strong>
            <form onSubmit={handleUploadSnapshot} className="stack">
            <div className="row-wrap">
              {[
                { label: 'Papan 1', order: 1 },
                { label: 'Papan 2', order: 2 },
                { label: 'Papan 3', order: 3 },
                { label: 'Corner', order: 4 },
                { label: 'Overhang', order: 5 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className={`chip ${panelLabel === preset.label ? 'active' : ''}`}
                  onClick={() => {
                    setPanelLabel(preset.label);
                    setPanelOrder(String(preset.order));
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="row">
              <input
                type="text"
                className="input"
                placeholder="Nama Papan (mis. Papan 1, Corner)"
                value={panelLabel}
                onChange={(e) => setPanelLabel(e.target.value)}
                maxLength={40}
                required
              />
              <input
                type="number"
                inputMode="numeric"
                className="input"
                style={{ width: 88 }}
                min={1}
                max={99}
                placeholder="1"
                value={panelOrder}
                onChange={(e) => setPanelOrder(e.target.value)}
                title="Urutan tab papan"
                required
              />
            </div>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="input"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              required
            />
            <input
              type="text"
              className="input"
              placeholder="Catatan snapshot (opsional, mis. Reset Des 2026)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
            />
            {conflictingActiveSnapshot && (
              <div className="warn-box" style={{ fontSize: '0.8rem' }}>
                Panel <strong>{conflictingActiveSnapshot.panel_label}</strong> sudah punya foto aktif
                (v{conflictingActiveSnapshot.version}). Mengunggah dengan nama ini akan menonaktifkan
                foto lama tersebut — pilih nama lain (mis. <strong>Papan 2</strong>) jika ini foto papan berbeda.
              </div>
            )}
            <button type="submit" className="btn btn-primary" disabled={uploading || !selectedFile}>
              {uploading ? 'Mengunggah...' : `Unggah Foto ${panelLabel || 'Papan'}`}
            </button>
          </form>
          </section>

          <section className="card stack">
            <strong>Daftar Foto Papan (Snapshot)</strong>
            {(wallData?.snapshots ?? []).length === 0 ? (
              <span className="muted">Belum ada foto papan yang diunggah.</span>
            ) : (
              <div className="stack">
                {(wallData?.snapshots ?? []).map((snap) => (
                  <div
                    key={snap.id}
                    className="row"
                    style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
                  >
                    <div className="row min-w-0" style={{ gap: 10, flex: '1 1 200px' }}>
                      <img
                        src={snap.image_url}
                        alt={snap.panel_label || `Snapshot v${snap.version}`}
                        loading="lazy"
                        decoding="async"
                        className="admin-snap-thumb"
                      />
                      <div className="row-wrap min-w-0">
                        <strong>{snap.panel_label || 'Papan 1'}</strong>
                        <span className="badge">v{snap.version}</span>
                        <span className="muted">Urutan #{snap.panel_order ?? 1}</span>
                        {snap.is_active ? (
                          <span className="badge" style={{ color: 'var(--primary)' }}>
                            Aktif
                          </span>
                        ) : (
                          <span className="badge">Nonaktif</span>
                        )}
                        {snap.note && <span className="muted wrap-text">({snap.note})</span>}
                      </div>
                    </div>
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          setEditingSnap({ ...snap, panel_order: String(snap.panel_order ?? 1) })
                        }
                      >
                        Edit Label
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${snap.is_active ? 'btn-danger' : 'btn-primary'}`}
                        onClick={() => void handleToggleSnapshotActive(snap)}
                      >
                        {snap.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {editingSnap && (
              <form
                onSubmit={handleSaveSnapshotMeta}
                className="card stack"
                style={{ background: 'var(--surface-input)' }}
              >
                <strong>Edit Panel Snapshot v{editingSnap.version}</strong>
                <div className="row">
                  <input
                    className="input"
                    placeholder="Nama Papan"
                    value={editingSnap.panel_label}
                    onChange={(e) =>
                      setEditingSnap({ ...editingSnap, panel_label: e.target.value })
                    }
                    maxLength={40}
                    required
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    className="input"
                    style={{ width: 88 }}
                    min={1}
                    max={99}
                    placeholder="1"
                    value={editingSnap.panel_order}
                    onChange={(e) =>
                      setEditingSnap({ ...editingSnap, panel_order: e.target.value })
                    }
                    required
                  />
                </div>
                <input
                  className="input"
                  placeholder="Catatan snapshot"
                  value={editingSnap.note}
                  onChange={(e) => setEditingSnap({ ...editingSnap, note: e.target.value })}
                  maxLength={200}
                />
                <div className="row">
                  <button type="submit" className="btn btn-primary btn-sm">
                    Simpan Panel
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setEditingSnap(null)}
                  >
                    Batal
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}

      {adminTab === 'holds' && (
        <section className="card stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>
              Kalibrasi Hold {currentSnapshot ? `— ${currentSnapshot.panel_label}` : ''}
            </strong>
            <span className="muted">
              {snapshotHolds.filter((h) => h.status === 'active').length} aktif /{' '}
              {snapshotHolds.filter((h) => h.status === 'removed').length} dilepas
            </span>
          </div>

          <PanelSwitcher
            snapshots={activeSnapshots}
            activeId={currentSnapshot?.id ?? 0}
            ariaLabel="Pilih Papan Kalibrasi"
            onSelect={(id) => {
              setSelectedSnapshotId(id);
              setSnapshotHolds([]);
              setSelectedHoldId(null);
              setActiveStagedIndex(null);
              setConfirmResetHolds(false);
            }}
            renderLabel={(snap) => `${snap.panel_label} (v${snap.version})`}
          />

        {!currentSnapshot ? (
          <p className="muted" style={{ margin: 0 }}>
            Unggah foto wall dulu sebelum menandai hold.
          </p>
        ) : (
          <div className="admin-holds-layout">
            <div className="admin-holds-actions stack">
              <div className="row-wrap">
                <button
                  type="button"
                  className={`chip ${toolMode === 'add' ? 'active' : ''}`}
                  onClick={() => {
                    setToolMode('add');
                    setSelectedHoldId(null);
                  }}
                >
                  + Tambah
                </button>
                <button
                  type="button"
                  className={`chip ${toolMode === 'edit' ? 'active' : ''}`}
                  onClick={() => setToolMode('edit')}
                >
                  Edit
                </button>
                {stagedHolds.length > 0 && (
                  <button
                    type="button"
                    className={`chip ${toolMode === 'reject' ? 'active' : ''}`}
                    onClick={() => {
                      setToolMode('reject');
                      setSelectedHoldId(null);
                    }}
                  >
                    Tolak Cepat
                  </button>
                )}
                {stagedHolds.length === 0 && (
                  <button
                    type="button"
                    className={`chip ${toolMode === 'toggle' ? 'active' : ''}`}
                    onClick={() => {
                      setToolMode('toggle');
                      setActiveStagedIndex(null);
                    }}
                  >
                    Toggle Dilepas
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handleAutoDetectHolds()}
                  disabled={detecting || savingStaged || resettingHolds}
                >
                  {detecting ? 'Mendeteksi (~15 dtk)...' : 'Auto-Deteksi Hold'}
                </button>
                {snapshotHolds.length > 0 && !confirmResetHolds && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => setConfirmResetHolds(true)}
                    disabled={detecting || savingStaged || resettingHolds}
                  >
                    Reset Hold
                  </button>
                )}
              </div>

              {confirmResetHolds && snapshotHolds.length > 0 && (
                <div className="warn-box row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <span>Hapus semua {snapshotHolds.length} hold di snapshot ini?</span>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => void handleResetSnapshotHolds()}
                      disabled={resettingHolds}
                    >
                      {resettingHolds ? 'Menghapus...' : 'Ya, Hapus Semua'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setConfirmResetHolds(false)}
                      disabled={resettingHolds}
                    >
                      Batal
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="admin-holds-canvas">
              <WallCanvas
                imageUrl={currentSnapshot.image_url}
                width={currentSnapshot.width}
                height={currentSnapshot.height}
                holds={snapshotHolds}
                stagedHolds={stagedHolds}
                activeStagedIndex={
                  toolMode === 'add' || toolMode === 'edit' ? activeStagedIndex : null
                }
                onActiveStagedMove={
                  toolMode === 'add' || toolMode === 'edit' ? handleActiveStagedMove : undefined
                }
                highlightHoldId={selectedHoldId}
                onBackgroundClick={toolMode === 'add' ? handleCanvasBackgroundClick : undefined}
                onHoldClick={
                  toolMode === 'edit' || toolMode === 'toggle' ? handleHoldClick : undefined
                }
                onStagedHoldClick={
                  toolMode === 'edit' || toolMode === 'reject' ? handleStagedHoldClick : undefined
                }
                draggableHoldId={toolMode === 'edit' ? selectedHoldId : null}
                onHoldMove={toolMode === 'edit' ? handleSavedHoldMove : undefined}
                onHoldMoveEnd={toolMode === 'edit' ? handleSavedHoldMoveEnd : undefined}
                includeRejectedStagedClicks={toolMode === 'edit' || toolMode === 'reject'}
                onSwipePanel={
                  activeSnapshots.length > 1
                    ? (dir) => {
                        const idx = activeSnapshots.findIndex((s) => s.id === currentSnapshot.id);
                        if (idx < 0) return;
                        const target = activeSnapshots[dir === 'next' ? idx + 1 : idx - 1];
                        if (target) {
                          setSelectedSnapshotId(target.id);
                          setSnapshotHolds([]);
                          setSelectedHoldId(null);
                          setActiveStagedIndex(null);
                          setConfirmResetHolds(false);
                        }
                      }
                    : undefined
                }
              />
            </div>

            <div className="admin-holds-inspector stack">
              <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
                {toolMode === 'add' &&
                  'Mode Tambah: tap foto untuk menaruh hold baru. Drag hold draft untuk geser, atur ukuran lewat slider.'}
                {toolMode === 'edit' &&
                  (selectedStagedDraft
                    ? 'Mode Edit: draft terpilih. Drag untuk geser, ubah ukuran di bawah, atau tandai tolak.'
                    : selectedHold
                      ? 'Mode Edit: hold tersimpan terpilih. Drag untuk pindah, ubah ukuran/status/hapus di kartu bawah.'
                      : 'Mode Edit: tap hold untuk memilih — hold kecil di atas volume besar ikut terpilih. Drag hold terpilih untuk menggeser.')}
                {toolMode === 'reject' &&
                  'Mode Tolak Cepat: tap sekali untuk menolak atau memulihkan kandidat.'}
                {toolMode === 'toggle' &&
                  'Mode Toggle: tap hold untuk menandai dilepas / aktif kembali.'}
              </p>

              {toolMode === 'add' && !selectedStagedDraft && (
                <label className="stack" style={{ gap: 4 }}>
                  <span className="muted tabular-nums">
                    Radius Hold Default: {liveAddRadius.toFixed(3)}
                  </span>
                  <input
                    type="range"
                    min={0.01}
                    max={0.14}
                    step={0.002}
                    value={liveAddRadius}
                    onChange={(e) => handleRadiusSliderChange(Number(e.target.value))}
                  />
                </label>
              )}

              {selectedStagedDraft && (toolMode === 'add' || toolMode === 'edit') && (
                <div className="card stack" style={{ background: 'var(--surface-input)' }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className={selectedStagedDraft.rejected ? 'muted' : undefined}>
                      Draft #{activeStagedIndex! + 1}
                      {selectedStagedDraft.rejected ? ' (Ditolak)' : ''}
                    </span>
                    <span className="muted tabular-nums">
                      x {selectedStagedDraft.x.toFixed(3)} · y {selectedStagedDraft.y.toFixed(3)}
                    </span>
                  </div>
                  {!selectedStagedDraft.rejected && (
                    <label className="stack" style={{ gap: 4 }}>
                      <span className="muted tabular-nums">
                        Ukuran Draft ({selectedStagedDraft.radius.toFixed(3)})
                      </span>
                      <input
                        type="range"
                        min={0.01}
                        max={0.14}
                        step={0.002}
                        value={selectedStagedDraft.radius}
                        onChange={(e) => handleRadiusSliderChange(Number(e.target.value))}
                      />
                    </label>
                  )}
                  <div className="row-wrap">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        const idx = activeStagedIndex!;
                        setStagedHolds((prev) => toggleRejected(prev, idx));
                      }}
                    >
                      {selectedStagedDraft.rejected ? 'Pulihkan Draft' : 'Tolak Draft'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setActiveStagedIndex(null)}
                    >
                      Tutup
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => {
                        const idx = activeStagedIndex!;
                        setStagedHolds((prev) => prev.filter((_, i) => i !== idx));
                        setActiveStagedIndex(null);
                      }}
                    >
                      Buang Draft
                    </button>
                  </div>
                </div>
              )}

              {stagedHolds.length > 0 && (
                <div className="warn-box stack" style={{ gap: 8 }}>
                  <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <span>
                      <strong>{stagedAcceptedCount} hold draft</strong>
                      {stagedRejected > 0 && <> · {stagedRejected} ditolak</>} — tap lingkaran
                      untuk pilih (mode Edit), drag untuk geser, atau pakai &quot;Tolak Cepat&quot;
                      untuk 1-tap tolak.
                    </span>
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setStagedHolds((prev) => prev.slice(0, -1));
                          setActiveStagedIndex((prevIdx) => {
                            if (prevIdx == null) return null;
                            const nextLen = stagedHolds.length - 1;
                            return nextLen > 0 && prevIdx >= nextLen ? nextLen - 1 : prevIdx;
                          });
                        }}
                        disabled={savingStaged}
                      >
                        Undo
                      </button>
                      {stagedRejected > 0 && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setStagedHolds((prev) => restoreAll(prev))}
                          disabled={savingStaged}
                        >
                          Pulihkan semua
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setStagedHolds([]);
                          setActiveStagedIndex(null);
                        }}
                        disabled={savingStaged}
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleSaveStagedHolds()}
                        disabled={savingStaged || stagedAcceptedCount === 0}
                      >
                        {savingStaged ? 'Menyimpan...' : `Simpan Hold Baru (${stagedAcceptedCount})`}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {selectedHold && (
                <div className="card stack" style={{ background: 'var(--surface-input)' }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span>
                      Hold #{selectedHold.id} ({selectedHold.status})
                    </span>
                    <button
                      type="button"
                      className={`btn btn-sm ${
                        selectedHold.status === 'active' ? 'btn-danger' : 'btn-primary'
                      }`}
                      onClick={() =>
                        handleSelectedHoldPatch({
                          status: selectedHold.status === 'active' ? 'removed' : 'active',
                        })
                      }
                    >
                      {selectedHold.status === 'active' ? 'Tandai Dilepas' : 'Aktifkan Lagi'}
                    </button>
                  </div>
                  <span className="muted tabular-nums" style={{ fontSize: 12 }}>
                    x {selectedHold.x.toFixed(4)} · y {selectedHold.y.toFixed(4)}
                    {toolMode === 'edit' ? ' — drag hold di kanvas untuk memindahkan' : ''}
                  </span>
                  <label className="stack" style={{ gap: 4 }}>
                    <span className="muted">Ukuran Hold Terpilih ({pendingRadius.toFixed(3)})</span>
                    <input
                      type="range"
                      min={0.01}
                      max={0.14}
                      step={0.002}
                      value={pendingRadius}
                      onChange={(e) => setPendingRadius(Number(e.target.value))}
                      onPointerUp={commitSelectedHoldRadius}
                      onKeyUp={commitSelectedHoldRadius}
                    />
                  </label>
                  {confirmDeleteHoldId === selectedHold.id ? (
                    <div className="warn-box stack" style={{ gap: 8 }}>
                      <span>
                        Hapus hold #{selectedHold.id} dari katalog? Hold yang sudah dipakai rute
                        atau attempt akan ditolak server.
                      </span>
                      <div className="row">
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => void handleDeleteSelectedHold()}
                          disabled={deletingHold}
                        >
                          {deletingHold ? 'Menghapus...' : 'Ya, Hapus'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setConfirmDeleteHoldId(null)}
                          disabled={deletingHold}
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setConfirmDeleteHoldId(selectedHold.id)}
                    >
                      Hapus Hold...
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
        </section>
      )}

      {adminTab === 'grades' && (
        <div className="admin-split">
          <section className="card stack">
            <strong>Grade Custom Wall</strong>
            <div className="stack">
              {(wallData?.grades ?? []).map((g) => (
                <div key={g.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <div className="row">
                    <span
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: 999,
                        background: g.color,
                        display: 'inline-block',
                      }}
                    />
                    <span>
                      #{g.rank_order} {g.label}
                    </span>
                    {g.is_default && <span className="badge">Default</span>}
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setEditingGrade({ ...g, rank_order: String(g.rank_order) })}
                    >
                      Edit
                    </button>
                    {!g.is_default && (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => void handleDeleteGrade(g.id)}
                      >
                        Hapus
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="card stack">
            {editingGrade && (
              <form onSubmit={handleSaveEditingGrade} className="card stack" style={{ background: 'var(--surface-input)' }}>
                <strong>Edit Grade</strong>
                <input
                  className="input"
                  value={editingGrade.label}
                  onChange={(e) => setEditingGrade({ ...editingGrade, label: e.target.value })}
                  maxLength={32}
                  required
                />
                <div className="row">
                  <input
                    type="color"
                    value={editingGrade.color}
                    onChange={(e) => setEditingGrade({ ...editingGrade, color: e.target.value })}
                    style={{ width: 52, height: 44, background: 'transparent', border: 'none' }}
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    className="input"
                    min={0}
                    max={1000}
                    value={editingGrade.rank_order}
                    onChange={(e) =>
                      setEditingGrade({ ...editingGrade, rank_order: e.target.value })
                    }
                    required
                  />
                </div>
                <div className="row">
                  <button type="submit" className="btn btn-primary btn-sm">
                    Simpan
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setEditingGrade(null)}
                  >
                    Batal
                  </button>
                </div>
              </form>
            )}

            <form onSubmit={handleCreateGrade} className="stack">
              <strong>Tambah Grade Baru</strong>
              <div className="row">
                <input
                  className="input"
                  placeholder="Label (mis. Gila Banget)"
                  value={newGradeLabel}
                  onChange={(e) => setNewGradeLabel(e.target.value)}
                  maxLength={32}
                  required
                />
                <input
                  type="color"
                  value={newGradeColor}
                  onChange={(e) => setNewGradeColor(e.target.value)}
                  style={{ width: 52, height: 44, background: 'transparent', border: 'none' }}
                />
                <input
                  type="number"
                  inputMode="numeric"
                  className="input"
                  style={{ width: 80 }}
                  value={newGradeRank}
                  onChange={(e) => setNewGradeRank(e.target.value)}
                  min={0}
                  max={1000}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary">
                Tambah Grade
              </button>
            </form>
          </section>
        </div>
      )}

      {adminTab === 'qr' && (
        <section className="card stack admin-qr-card">
          <strong>QR Code Wall (Cetak Tempel Wall)</strong>
        <span className="muted">
          Scan QR ini langsung membuka <code>{wallUrl}</code>
        </span>
        {qrSvg && (
          <div
            style={{
              width: 196,
              height: 196,
              padding: 8,
              borderRadius: 12,
              background: '#ffffff',
              alignSelf: 'center',
            }}
          >
            <img
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`}
              alt={`QR Code ${wallUrl}`}
              style={{ width: '100%', height: '100%', display: 'block' }}
            />
          </div>
        )}
        <div className="row">
          <button
            type="button"
            className="btn"
            style={{ flex: 1 }}
            disabled={!qrSvg}
            onClick={() => {
              const blob = new Blob([qrSvg], { type: 'image/svg+xml;charset=utf-8' });
              const href = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = href;
              a.download = 'kmpanjat-xwasi-qr.svg';
              a.click();
              URL.revokeObjectURL(href);
            }}
          >
            Download SVG
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1 }}
            onClick={() => {
              QRCode.toDataURL(wallUrl, {
                width: 640,
                margin: 2,
                color: { dark: '#0f172a', light: '#ffffff' },
              })
                .then((dataUrl) => {
                  const a = document.createElement('a');
                  a.href = dataUrl;
                  a.download = 'kmpanjat-xwasi-qr.png';
                  a.click();
                })
                .catch(() => setErrorMsg('Gagal membuat QR PNG'));
            }}
          >
            Download PNG
          </button>
        </div>
        </section>
      )}
    </div>
  );
}
