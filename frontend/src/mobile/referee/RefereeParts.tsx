import { useState } from 'react'
import { Link } from 'react-router-dom'

export function RefereeLoading({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  if (error === null) return <p className="mobile-hint">Lädt…</p>
  return (
    <div className="mobile-error" role="alert">
      <p>{error}</p>
      <button type="button" onClick={onRetry}>
        Erneut versuchen
      </button>
    </div>
  )
}

/** Shown when somebody else, or the laptop, has taken over. */
export function RoleLost({ refereeName }: { refereeName: string | null }) {
  return (
    <div className="referee-step">
      <p className="referee-result">
        {refereeName !== null
          ? `${refereeName} ist jetzt Schiedsrichter.`
          : 'Du bist nicht mehr Schiedsrichter.'}
      </p>
      <Link to="/mobile/spiele" className="referee-link">
        Zu den Spielen
      </Link>
    </div>
  )
}

interface RefereeFooterProps {
  canUndo: boolean
  onUndo: () => void
  canLeave: boolean
  onLeave: () => void
  leaveText?: string
  busy: boolean
}

/** Correction and, after a confirmation, giving the role back. */
export function RefereeFooter({
  canUndo,
  onUndo,
  canLeave,
  onLeave,
  leaveText = 'Schiedsrichter abgeben',
  busy,
}: RefereeFooterProps) {
  const [isLeaving, setIsLeaving] = useState(false)
  return (
    <div className="referee-footer">
      {isLeaving ? (
        <>
          <button type="button" onClick={() => setIsLeaving(false)}>
            Abbrechen
          </button>
          <button type="button" onClick={onLeave} disabled={busy}>
            Ja, abgeben
          </button>
        </>
      ) : (
        <>
          {canUndo && (
            <button type="button" onClick={onUndo} disabled={busy}>
              ↩ Letzten Wurf korrigieren
            </button>
          )}
          {canLeave && (
            <button type="button" onClick={() => setIsLeaving(true)}>
              {leaveText}
            </button>
          )}
        </>
      )}
    </div>
  )
}
