import type { CameraInfo, CameraState, CameraStatus } from '../api/types'

/** One of the chosen cameras */
export type Camera = Pick<CameraInfo, 'index' | 'name'>

export const STATE_TEXTS: Record<CameraState, string> = {
  off: 'Kameras ausgeschaltet',
  starting: 'Kameras starten ...',
  board_unknown: 'Board leeren, dann „Board ist leer“ tippen',
  ready: 'Kameras bereit',
  no_picture: 'Eine Kamera hat kein Bild',
  restless: 'Zu viel Bewegung im Bild',
  recalibrate: 'Bitte neu kalibrieren',
  stopped: 'Kamera-Programm ausgefallen',
}

/** The error of a camera, as long as there is one without a picture. */
export function currentError(status: CameraStatus | null): string | null {
  return status?.cameras.some(({ ok }) => !ok) ? status.error : null
}

/** Why the detection does not run. The backend also keeps errors that are solved. */
export function detectionError(status: CameraStatus): string | null {
  const isMissing = status.state === 'no_picture' || (status.enabled && status.state === 'off')
  return isMissing ? status.error : currentError(status)
}
