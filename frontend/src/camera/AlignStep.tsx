import { useEffect, useRef, useState, type ReactNode } from 'react'
import { lockCameraExposure } from '../api/client'
import type { CameraPicture } from '../api/types'
import type { Camera } from './cameraStatus'

interface AlignStepProps {
  pictures: CameraPicture[]
  cameras: Camera[]
  /** Highest sharpness so far by the index of the camera */
  highest: Record<number, number>
  alerts: ReactNode
  /** null removes the last error. */
  onError: (error: unknown) => void
  onBack: () => void
  onNext: () => void
}

/** Second step of the setup: turn and focus the cameras, then fix the exposure. */
export default function AlignStep({
  pictures,
  cameras,
  highest,
  alerts,
  onError,
  onBack,
  onNext,
}: AlignStepProps) {
  const [isExposureFixed, setIsExposureFixed] = useState(false)
  const [busy, setBusy] = useState(false)
  const isMounted = useRef(false)

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])

  // The last picture of the webcam from the first step can still arrive now.
  const views = cameras.map((camera) => ({
    ...camera,
    picture: pictures.find(({ index }) => index === camera.index),
  }))
  const hasAllPictures = views.every(({ picture }) => picture !== undefined)

  const fixExposure = async () => {
    setBusy(true)
    onError(null)
    try {
      await lockCameraExposure()
      setIsExposureFixed(true)
    } catch (err) {
      if (isMounted.current) onError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="cam-setup">
      <div className="cam-view">
        <div className="cam-stage cam-stage--2">
          {views.map(({ index, name, picture }, position) => (
            <figure key={index} className="cam-tile">
              {picture === undefined ? (
                <p>Kein Bild</p>
              ) : (
                <img src={`data:image/jpeg;base64,${picture.jpeg}`} alt="" />
              )}
              <figcaption className="cam-name">{`${position + 1} · ${name}`}</figcaption>
            </figure>
          ))}
          {/* Large, because the user stands at the board and turns the lens. */}
          <ol className="cam-sharpness">
            {views.map(({ index, picture }, position) => (
              <li key={index}>
                <span>{position + 1}</span>
                <span>
                  Schärfe <strong>{picture ? Math.round(picture.sharpness) : '–'}</strong>
                </span>
                <span>{`Höchster Wert ${Math.round(highest[index] ?? 0)}`}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <aside className="cam-panel">
        <p className="cam-step">Schritt 2 von 3</p>
        <h1>Ausrichten</h1>
        <p className="cam-instruction">
          Jede Kamera muss das ganze Board zeigen. Stelle die Schärfe so ein, dass der Wert
          möglichst hoch ist.
        </p>
        <p>Schalte den Lichtring ein, bevor du die Belichtung festlegst.</p>
        <button
          type="button"
          className={`admin-btn${isExposureFixed ? ' admin-btn--quiet' : ''}`}
          disabled={busy || isExposureFixed || !hasAllPictures}
          onClick={fixExposure}
        >
          Belichtung festlegen
        </button>
        {isExposureFixed && <p className="cam-done">Die Belichtung ist festgelegt.</p>}
        <p>Danach dürfen sich die Kameras nicht mehr bewegen.</p>
        {alerts}
        <p className="cam-before-nav">Für den nächsten Schritt muss das Board leer sein.</p>
        <div className="cam-nav">
          <button
            type="button"
            className="admin-btn admin-btn--quiet"
            disabled={busy}
            onClick={onBack}
          >
            Zurück
          </button>
          <button
            type="button"
            className="admin-btn"
            disabled={busy || !isExposureFixed}
            onClick={onNext}
          >
            Weiter
          </button>
        </div>
      </aside>
    </main>
  )
}
