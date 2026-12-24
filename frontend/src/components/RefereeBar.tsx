import { useState } from 'react'
import { endRefereeRole } from '../api/client'
import './RefereeBar.css'

interface RefereeBarProps {
  matchId: number
  refereeName: string
  onReleased: () => void
}

/** Shown on the main screen while a referee enters the match on the phone. */
export default function RefereeBar({ matchId, refereeName, onReleased }: RefereeBarProps) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const takeOver = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await endRefereeRole(matchId)
      onReleased()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="referee-bar">
      <span>{`Schiedsrichter: ${refereeName}`}</span>
      <button type="button" onClick={() => void takeOver()} disabled={busy}>
        Eingabe übernehmen
      </button>
      {failed && <span role="alert">Das hat nicht geklappt. Bitte noch einmal versuchen.</span>}
    </div>
  )
}
