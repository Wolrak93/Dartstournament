import { useState } from 'react'
import './RefereeBar.css'

interface RefereeBarProps {
  refereeName: string
  /** Ends the role of the referee on the server. */
  onTakeOver: () => Promise<void>
  onReleased: () => void
}

/** Shown on the main screen while a referee enters the game on the phone. */
export default function RefereeBar({ refereeName, onTakeOver, onReleased }: RefereeBarProps) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const takeOver = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await onTakeOver()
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
