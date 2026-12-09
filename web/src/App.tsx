import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BrowserRouter,
  Link,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { api } from './api.ts';
import type { AuthUser, WallDetailResponse } from './types.ts';
import { AuthModal } from './components/AuthModal.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { WallBrowsePage } from './pages/WallBrowsePage.tsx';
import { ProblemCreatePage } from './pages/ProblemCreatePage.tsx';
import { ProblemEditPage } from './pages/ProblemEditPage.tsx';
import { ProblemViewPage } from './pages/ProblemViewPage.tsx';
import { LeaderboardPage } from './pages/LeaderboardPage.tsx';

function stripAuthModalState(state: unknown): Record<string, unknown> | null {
  if (!state || typeof state !== 'object') return null;
  const copy = { ...(state as Record<string, unknown>) };
  delete copy.authModal;
  return Object.keys(copy).length > 0 ? copy : null;
}

function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [wallData, setWallData] = useState<WallDetailResponse | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const closingKeyRef = useRef<string | null>(null);

  const isAuthModalState = Boolean(
    location.state &&
      typeof location.state === 'object' &&
      (location.state as { authModal?: unknown }).authModal === true
  );
  const authOpen = isAuthModalState && !user;

  useEffect(() => {
    closingKeyRef.current = null;
  }, [location.key]);

  const openAuth = useCallback(() => {
    if (isAuthModalState) return;
    const prevState =
      location.state && typeof location.state === 'object'
        ? (location.state as Record<string, unknown>)
        : {};
    navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      { state: { ...prevState, authModal: true } }
    );
  }, [
    isAuthModalState,
    location.pathname,
    location.search,
    location.hash,
    location.state,
    navigate,
  ]);

  const closeAuth = useCallback(() => {
    if (!isAuthModalState) return;
    if (closingKeyRef.current === location.key) return;
    closingKeyRef.current = location.key;
    const histIdx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (histIdx > 0) {
      navigate(-1);
    } else {
      navigate(
        { pathname: location.pathname, search: location.search, hash: location.hash },
        { replace: true, state: stripAuthModalState(location.state) }
      );
    }
  }, [
    isAuthModalState,
    location.key,
    location.pathname,
    location.search,
    location.hash,
    location.state,
    navigate,
  ]);

  const refreshWall = useCallback(async () => {
    try {
      const data = await api.getWall('xwasi');
      setWallData(data);
    } catch {
      // handled in pages
    }
  }, []);

  useEffect(() => {
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null));
    void refreshWall();
  }, [refreshWall]);

  useEffect(() => {
    setConfirmLogout(false);
  }, [user?.id]);

  async function handleLogout() {
    setConfirmLogout(false);
    await api.logout().catch(() => {});
    setUser(null);
  }

  return (
    <div className="app-shell">
        <header className="app-header">
          <Link to="/w/xwasi" className="brand-wrap">
            <span className="live-dot" aria-hidden="true" />
            <div className="brand">
              <span className="brand-title">{wallData?.wall.name ?? 'Boulder XWASI'}</span>
              <span className="brand-sub">
                {wallData?.active_snapshots && wallData.active_snapshots.length > 1
                  ? `${wallData.active_snapshots.length} papan • ${wallData.holds.length} hold`
                  : wallData?.active_snapshot
                    ? `Snapshot v${wallData.active_snapshot.version} • ${wallData.holds.length} hold`
                    : 'Belum ada foto wall'}
              </span>
            </div>
          </Link>

          <nav className="desktop-nav" aria-label="Navigasi desktop">
            <NavLink
              to="/w/xwasi"
              end
              className={({ isActive }) => `desktop-nav-item ${isActive ? 'active' : ''}`}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="6" cy="19" r="2.5" />
                <circle cx="18" cy="5" r="2.5" />
                <circle cx="15" cy="14" r="2" />
                <path d="M8.2 17.6 13.4 15M16 12.1 17.4 7.4" />
              </svg>
              <span>Jalur</span>
            </NavLink>
            <NavLink
              to="/w/xwasi/create"
              className={({ isActive }) => `desktop-nav-item ${isActive ? 'active' : ''}`}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="4" />
                <path d="M12 8v8M8 12h8" />
              </svg>
              <span>Buat</span>
            </NavLink>
            <NavLink
              to="/w/xwasi/leaderboard"
              className={({ isActive }) => `desktop-nav-item ${isActive ? 'active' : ''}`}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 20h16" />
                <rect x="6" y="11" width="3" height="6" rx="1" />
                <rect x="10.5" y="6" width="3" height="11" rx="1" />
                <rect x="15" y="13" width="3" height="4" rx="1" />
              </svg>
              <span>Leaderboard</span>
            </NavLink>
            {user?.role === 'admin' && (
              <NavLink
                to="/w/xwasi/admin"
                className={({ isActive }) => `desktop-nav-item ${isActive ? 'active' : ''}`}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
                </svg>
                <span>Admin</span>
              </NavLink>
            )}
          </nav>

          <div className="row">
            {user ? (
              confirmLogout ? (
                <div className="logout-confirm row" role="group" aria-label="Konfirmasi keluar">
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => {
                      setConfirmLogout(false);
                      void handleLogout();
                    }}
                  >
                    Keluar
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setConfirmLogout(false)}
                  >
                    Batal
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="user-pill"
                  onClick={() => setConfirmLogout(true)}
                  title="Klik untuk keluar"
                >
                  <span className="user-pill-dot" aria-hidden="true" />
                  <span className="user-pill-name">{user.nickname}</span>
                  <span style={{ color: 'var(--muted-foreground)', fontSize: '0.72rem', flexShrink: 0 }}>
                    Keluar
                  </span>
                </button>
              )
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={openAuth}
              >
                Masuk
              </button>
            )}
          </div>
        </header>

        <main className="app-main">
          <Routes>
            <Route path="/" element={<Navigate to="/w/xwasi" replace />} />
            <Route
              path="/w/:slug"
              element={
                <WallBrowsePage
                  user={user}
                  wallData={wallData}
                  onOpenAuth={openAuth}
                />
              }
            />
            <Route
              path="/w/:slug/create"
              element={
                <ProblemCreatePage
                  key="create"
                  user={user}
                  wallData={wallData}
                  onOpenAuth={openAuth}
                />
              }
            />
            <Route
              path="/w/:slug/addon"
              element={
                <ProblemCreatePage
                  key="addon"
                  user={user}
                  wallData={wallData}
                  defaultMode="addon"
                  onOpenAuth={openAuth}
                />
              }
            />
            <Route
              path="/w/:slug/p/:id"
              element={<ProblemViewPage user={user} onOpenAuth={openAuth} />}
            />
            <Route
              path="/w/:slug/p/:id/edit"
              element={<ProblemEditPage user={user} wallData={wallData} onOpenAuth={openAuth} />}
            />
            <Route path="/w/:slug/leaderboard" element={<LeaderboardPage />} />
            <Route
              path="/w/:slug/admin"
              element={
                <AdminPage
                  user={user}
                  wallData={wallData}
                  onWallUpdated={refreshWall}
                  onOpenAuth={openAuth}
                />
              }
            />

            {/* Legacy aliases */}
            <Route
              path="/create"
              element={
                <ProblemCreatePage
                  user={user}
                  wallData={wallData}
                  onOpenAuth={openAuth}
                />
              }
            />
            <Route
              path="/problems/:id"
              element={<ProblemViewPage user={user} onOpenAuth={openAuth} />}
            />
            <Route
              path="/problems/:id/edit"
              element={<ProblemEditPage user={user} wallData={wallData} onOpenAuth={openAuth} />}
            />
            <Route path="/leaderboard" element={<LeaderboardPage />} />
            <Route
              path="/admin"
              element={
                <AdminPage
                  user={user}
                  wallData={wallData}
                  onWallUpdated={refreshWall}
                  onOpenAuth={openAuth}
                />
              }
            />
            <Route path="*" element={<Navigate to="/w/xwasi" replace />} />
          </Routes>
        </main>

        <nav className="bottom-nav" aria-label="Navigasi utama">
          <NavLink
            to="/w/xwasi"
            end
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="6" cy="19" r="2.5" />
              <circle cx="18" cy="5" r="2.5" />
              <circle cx="15" cy="14" r="2" />
              <path d="M8.2 17.6 13.4 15M16 12.1 17.4 7.4" />
            </svg>
            <span>Jalur</span>
          </NavLink>
          <NavLink
            to="/w/xwasi/create"
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="4" />
              <path d="M12 8v8M8 12h8" />
            </svg>
            <span>Buat</span>
          </NavLink>
          <NavLink
            to="/w/xwasi/leaderboard"
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 20h16" />
              <rect x="6" y="11" width="3" height="6" rx="1" />
              <rect x="10.5" y="6" width="3" height="11" rx="1" />
              <rect x="15" y="13" width="3" height="4" rx="1" />
            </svg>
            <span>Leaderboard</span>
          </NavLink>
          {user?.role === 'admin' && (
            <NavLink
              to="/w/xwasi/admin"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
              </svg>
              <span>Admin</span>
            </NavLink>
          )}
        </nav>

        <AuthModal
          open={authOpen}
          onClose={closeAuth}
          onSuccess={(u) => setUser(u)}
        />
      </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  );
}
