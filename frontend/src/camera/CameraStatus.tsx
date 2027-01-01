import { useRef, useState } from 'react'
import type { CameraEntry, CameraState } from './useCameraEntry'
import { DOUBLE_TAP_MS } from './useCameraSlots'
import './entry.css'

const TEXTS: Record<Exclude<CameraState, 'off'>, string> = {
  ready: 'Kamera bereit',
  starting: 'Kamera startet ...',
  board_unknown: 'Board leeren, dann tippen',
  no_picture: 'Kamera ohne Bild – bitte von Hand eingeben',
  restless: 'Kamera sieht zu viel Bewegung – bitte von Hand eingeben',
  recalibrate: 'Kamera neu kalibrieren – bitte von Hand eingeben',
  stopped: 'Kamera ausgefallen – bitte von Hand eingeben',
  elsewhere: 'Kamera wird an einem anderen Gerät benutzt',
}

interface CameraStatusProps {
  camera: CameraEntry
  /** Whether darts of the cameras are in the slots of this visit */
  hasCameraDarts?: boolean
}

/** Line at the entry; nothing while the cameras are off. */
export default function CameraStatus({ camera, hasCameraDarts = false }: CameraStatusProps) {
  const { state, isConnected, reportEmpty, takeOver } = camera
  // The state in which "Board ist leer" was tapped and has to be confirmed
  const [askedIn, setAskedIn] = useState<CameraState | null>(null)
  if (askedIn !== null && (askedIn !== state || !isConnected)) setAskedIn(null)
  const askedAt = useRef(0)

  // Darts in the board would become part of the empty one and never be recognised
  const tapEmpty = () => {
    if (state === 'board_unknown' && !hasCameraDarts) {
      reportEmpty()
      return
    }
    askedAt.current = performance.now()
    setAskedIn(state)
  }
  const confirmEmpty = () => {
    // The second tap of a double tap is no answer
    if (performance.now() - askedAt.current < DOUBLE_TAP_MS) return
    setAskedIn(null)
    reportEmpty()
  }

  if (state === 'off') return null
  if (!isConnected) {
    return (
      <div className="camera-status">
        <span role="status">Keine Verbindung zur Kamera – bitte von Hand eingeben</span>
      </div>
    )
  }
  const isAsking = askedIn !== null
  return (
    <div
      className={`camera-status camera-status--${state}${isAsking ? ' camera-status--asking' : ''}`}
    >
      <span role="status">{isAsking ? 'Board wirklich leer?' : TEXTS[state]}</span>
      {isAsking && (
        <div className="camera-status-buttons">
          <button type="button" onClick={confirmEmpty}>
            Ja
          </button>
          <button type="button" onClick={() => setAskedIn(null)}>
            Nein
          </button>
        </div>
      )}
      {!isAsking && (state === 'board_unknown' || state === 'ready') && (
        <button type="button" onClick={tapEmpty}>
          Board ist leer
        </button>
      )}
      {state === 'elsewhere' && (
        <button type="button" onClick={takeOver}>
          Hier benutzen
        </button>
      )}
    </div>
  )
}
