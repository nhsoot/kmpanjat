import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api.ts';
import type { AuthUser } from '../types.ts';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (user: AuthUser) => void;
}

export function AuthModal({ open, onClose, onSuccess }: AuthModalProps) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [nickname, setNickname] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        tab === 'login'
          ? await api.login(nickname, pin)
          : await api.register(nickname, pin);
      onSuccess(res.user);
      setPin('');
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Gagal terhubung ke server');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card stack"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong id="auth-modal-title">
            {tab === 'login' ? 'Masuk Pemanjat' : 'Daftar Pemanjat Baru'}
          </strong>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Tutup
          </button>
        </div>

        <div className="row">
          <button
            type="button"
            className={`chip ${tab === 'login' ? 'active' : ''}`}
            onClick={() => {
              setTab('login');
              setError(null);
            }}
          >
            Masuk
          </button>
          <button
            type="button"
            className={`chip ${tab === 'register' ? 'active' : ''}`}
            onClick={() => {
              setTab('register');
              setError(null);
            }}
          >
            Daftar Baru
          </button>
        </div>

        <form onSubmit={handleSubmit} className="stack">
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted">Nickname (2–24 karakter)</span>
            <input
              className="input"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="Contoh: Nafis"
              autoFocus
              required
              minLength={2}
              maxLength={24}
            />
          </label>

          <label className="stack" style={{ gap: 4 }}>
            <span className="muted">PIN (4–6 Digit)</span>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              pattern="\d{4,6}"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="••••••"
              required
            />
          </label>

          {error && <div className="error-box">{error}</div>}

          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Memproses...' : tab === 'login' ? 'Masuk' : 'Daftar & Masuk'}
          </button>
        </form>
      </div>
    </div>
  );
}
