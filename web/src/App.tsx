import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import { api } from './api.ts';
import type { AuthUser, WallDetailResponse } from './types.ts';
import { AuthModal } from './components/AuthModal.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { WallBrowsePage } from './pages/WallBrowsePage.tsx';
import { ProblemCreatePage } from './pages/ProblemCreatePage.tsx';
import { ProblemViewPage } from './pages/ProblemViewPage.tsx';
import { LeaderboardPage } from './pages/LeaderboardPage.tsx';

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [wallData, setWallData] = useState<WallDetailResponse | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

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

  async function handleLogout() {
    await api.logout().catch(() => {});
    setUser(null);
  }

  return (
    <BrowserRouter>
      <div className="app-shell">
        <header className="app-header">
          <div className="brand">
            <span className="brand-title">{wallData?.wall.name ?? 'Boulder XWASI'}</span>
            <span className="brand-sub">
              {wallData?.active_snapshot
                ? `Snapshot v${wallData.active_snapshot.version} • ${wallData.holds.length} hold`
                : 'Belum ada foto wall'}
            </span>
          </div>

          <div className="row">
            {user ? (
              <>
                <span className="badge">
                  {user.nickname}
                  {user.role === 'admin' ? ' (Admin)' : ''}
                </span>
                <button type="button" className="btn btn-sm" onClick={handleLogout}>
                  Keluar
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setAuthOpen(true)}
              >
                Masuk
              </button>
            )}
          </div>
        </header>

        <main className="app-main">
          <Routes>
            <Route path="/" element={<WallBrowsePage wallData={wallData} />} />
            <Route
              path="/create"
              element={
                <ProblemCreatePage
                  user={user}
                  wallData={wallData}
                  onOpenAuth={() => setAuthOpen(true)}
                />
              }
            />
            <Route
              path="/problems/:id"
              element={<ProblemViewPage user={user} onOpenAuth={() => setAuthOpen(true)} />}
            />
            <Route path="/leaderboard" element={<LeaderboardPage />} />
            <Route
              path="/admin"
              element={
                <AdminPage
                  user={user}
                  wallData={wallData}
                  onWallUpdated={refreshWall}
                  onOpenAuth={() => setAuthOpen(true)}
                />
              }
            />
          </Routes>
        </main>

        <nav className="bottom-nav">
          <NavLink to="/" end className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            Jalur
          </NavLink>
          <NavLink to="/create" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            Buat
          </NavLink>
          <NavLink
            to="/leaderboard"
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            Papan
          </NavLink>
          {user?.role === 'admin' && (
            <NavLink to="/admin" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              Admin
            </NavLink>
          )}
        </nav>

        <AuthModal
          open={authOpen}
          onClose={() => setAuthOpen(false)}
          onSuccess={(u) => setUser(u)}
        />
      </div>
    </BrowserRouter>
  );
}
