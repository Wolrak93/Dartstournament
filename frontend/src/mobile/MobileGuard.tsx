import { useEffect, useState } from 'react'
import { Navigate, Outlet } from 'react-router-dom'
import { isLoggedIn, onLoginExpired } from './mobileAuth'

/** Shows the pages of the phone only with a login, also if it expires on an open page. */
export default function MobileGuard() {
  const [expired, setExpired] = useState(false)

  useEffect(() => onLoginExpired(() => setExpired(true)), [])

  if (expired || !isLoggedIn()) {
    return <Navigate to="/mobile/login" replace />
  }
  return <Outlet />
}
