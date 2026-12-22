import { Link, Outlet, useLocation } from 'react-router-dom'
import './MobileLayout.css'

export default function MobileLayout() {
  const { pathname } = useLocation()
  const path = pathname.replace(/\/+$/, '')
  // The login screen brings its own centered title.
  const showHeader = path !== '/mobile/login'

  return (
    <div className="mobile-layout">
      {showHeader && (
        <header className="mobile-header">
          <h1 className="mobile-title">
            <span aria-hidden="true">🎯</span> Backsberger Open
          </h1>
          {path !== '/mobile' && (
            <Link to="/mobile" className="mobile-home-link">
              ← Home
            </Link>
          )}
        </header>
      )}
      <main className="mobile-content">
        <Outlet />
      </main>
    </div>
  )
}
