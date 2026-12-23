import { useEffect, useState } from 'react'
import { getThrowProfile } from '../../api/client'
import type { ThrowProfile } from '../../api/types'
import ThrowProfileEditor from './ThrowProfileEditor'
import './ThrowProfileSection.css'

/** Loads the own throw profile and shows the editor on the profile page. */
export default function ThrowProfileSection() {
  // undefined: not loaded yet, null: no profile
  const [profile, setProfile] = useState<ThrowProfile | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    getThrowProfile()
      .then((loaded) => {
        if (cancelled) return
        setProfile(loaded)
        setFailed(false)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [attempt])

  return (
    <section>
      <h2 className="mobile-heading">Spielstärke-Profil</h2>
      {failed && (
        <div className="mobile-error" role="alert">
          <p>Spielstärke-Profil konnte nicht geladen werden.</p>
          <button type="button" onClick={() => setAttempt((count) => count + 1)}>
            Erneut versuchen
          </button>
        </div>
      )}
      {profile === undefined && !failed && <p className="mobile-hint">Lädt…</p>}
      {profile !== undefined && <ThrowProfileEditor saved={profile} onSaved={setProfile} />}
    </section>
  )
}
