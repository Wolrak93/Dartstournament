import type { CameraEntry, CameraState } from './useCameraEntry'
import './entry.css'

const TEXTS: Record<Exclude<CameraState, 'off' | 'elsewhere'>, string> = {
  ready: 'Kamera bereit',
  starting: 'Kamera startet ...',
  board_unknown: 'Board leeren, dann tippen',
  no_picture: 'Kamera ohne Bild – bitte von Hand eingeben',
  restless: 'Kamera sieht zu viel Bewegung – bitte von Hand eingeben',
  recalibrate: 'Kamera neu kalibrieren – bitte von Hand eingeben',
  stopped: 'Kamera ausgefallen – bitte von Hand eingeben',
}

/** Line at the entry; nothing while the cameras are off or used by another device. */
export default function CameraStatus({ camera }: { camera: CameraEntry }) {
  const { state, reportEmpty } = camera
  if (state === 'off' || state === 'elsewhere') return null
  return (
    <div className={`camera-status camera-status--${state}`}>
      <span role="status">{TEXTS[state]}</span>
      {(state === 'board_unknown' || state === 'ready') && (
        <button type="button" onClick={reportEmpty}>
          Board ist leer
        </button>
      )}
    </div>
  )
}
