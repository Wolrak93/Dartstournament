import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { errorText } from './errorText'
import { getStoredPlayerId } from './mobileAuth'

interface RefereeLineProps {
  refereeId: number | null
  refereeName: string | null
  /** Whether the logged-in person could take the role now. */
  canReferee: boolean
  label?: string
  /** Text of the button, by default depending on whether there is a referee. */
  claimText?: string
  entryPath: string
  onClaim: () => Promise<void>
  /** Called if the role could not be taken, because the list is outdated then. */
  onOutdated: () => void
}

/** Shows the referee of a game and lets players volunteer. */
export default function RefereeLine({
  refereeId,
  refereeName,
  canReferee,
  label = 'Schiedsrichter',
  claimText = refereeId === null ? 'Ich bin Schiedsrichter' : 'Übernehmen',
  entryPath,
  onClaim,
  onOutdated,
}: RefereeLineProps) {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const isOwn = refereeId !== null && refereeId === getStoredPlayerId()

  const claim = async () => {
    setBusy(true)
    setError(null)
    try {
      await onClaim()
      navigate(entryPath)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
      onOutdated()
    }
  }

  if (refereeName === null && !canReferee && error === null) return null

  return (
    <div className="referee-line">
      {refereeName !== null && <span>{`${label}: ${refereeName}`}</span>}
      {isOwn && <Link to={entryPath}>Zur Eingabe</Link>}
      {canReferee && (
        <button type="button" onClick={() => void claim()} disabled={busy}>
          {claimText}
        </button>
      )}
      {error !== null && (
        <p className="referee-line-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
