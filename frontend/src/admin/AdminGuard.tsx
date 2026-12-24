import { useEffect, useState } from 'react'
import { Outlet } from 'react-router-dom'
import { getAdminStatus } from '../api/client'
import { onAdminLock } from './adminAuth'
import AdminPinPage from './AdminPinPage'
import './admin.css'

type LockState = 'loading' | 'setup' | 'locked' | 'open'

/** Shows the start page and its subpages only after the admin PIN has been entered. */
export default function AdminGuard() {
  const [state, setState] = useState<LockState>('loading')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    getAdminStatus()
      .then(({ configured, unlocked }) => {
        if (!active) return
        if (unlocked) setState('open')
        else setState(configured ? 'locked' : 'setup')
      })
      .catch((err: Error) => {
        if (active) setError(err.message)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => onAdminLock(() => setState('locked')), [])

  if (state === 'open') {
    return (
      <div className="admin-page">
        <Outlet />
      </div>
    )
  }
  if (error !== null) {
    return (
      <main className="admin-page admin-pin">
        <h1>Backsberger Open</h1>
        <p className="admin-error" role="alert">
          Der Server ist nicht erreichbar: {error}
        </p>
        <button type="button" className="admin-btn" onClick={() => window.location.reload()}>
          Neu laden
        </button>
      </main>
    )
  }
  if (state === 'loading') return <main className="admin-page" />
  return <AdminPinPage isSetup={state === 'setup'} onUnlock={() => setState('open')} />
}
