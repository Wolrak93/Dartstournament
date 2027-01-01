import type { ReactNode } from 'react'
import type { CameraPicture } from '../api/types'
import type { Camera } from './cameraStatus'

const CAMERAS = 3

interface ChooseStepProps {
  pictures: CameraPicture[]
  /** In the order of the choice */
  chosen: Camera[]
  onChoose: (cameras: Camera[]) => void
  alerts: ReactNode
  onBack: () => void
  onNext: (cameras: Camera[]) => void
}

/** First step of the setup: tap the pictures of the three cameras at the board. */
export default function ChooseStep({
  pictures,
  chosen,
  onChoose,
  alerts,
  onBack,
  onNext,
}: ChooseStepProps) {
  // Without cameras that were unplugged after they had been chosen
  const selected = chosen.filter(({ index }) => pictures.some((p) => p.index === index))

  const toggle = (camera: Camera) => {
    if (selected.some(({ index }) => index === camera.index)) {
      onChoose(selected.filter(({ index }) => index !== camera.index))
    } else if (selected.length < CAMERAS) {
      onChoose([...selected, camera])
    }
  }

  const columns = Math.max(2, Math.ceil(Math.sqrt(pictures.length)))

  return (
    <main className="cam-setup">
      <div className="cam-view">
        {pictures.length === 0 ? (
          <p>Noch kein Bild. Sind die Kameras angeschlossen?</p>
        ) : (
          <div className={`cam-stage cam-stage--${columns}`}>
            {pictures.map(({ index, name, jpeg }) => {
              const position = selected.findIndex((camera) => camera.index === index)
              return (
                <button
                  key={index}
                  type="button"
                  className="cam-tile"
                  aria-pressed={position >= 0}
                  onClick={() => toggle({ index, name })}
                >
                  <img src={`data:image/jpeg;base64,${jpeg}`} alt="" />
                  <span className="cam-name">{name}</span>
                  {position >= 0 && <span className="cam-badge">{position + 1}</span>}
                </button>
              )
            })}
          </div>
        )}
      </div>
      <aside className="cam-panel">
        <p className="cam-step">Schritt 1 von 3</p>
        <h1>Kameras auswählen</h1>
        <p className="cam-instruction">Tippe auf die drei Bilder der Kameras am Dartboard.</p>
        <p>{`${selected.length} von ${CAMERAS} ausgewählt`}</p>
        {alerts}
        <div className="cam-nav">
          <button type="button" className="admin-btn admin-btn--quiet" onClick={onBack}>
            Zurück
          </button>
          <button
            type="button"
            className="admin-btn"
            disabled={selected.length !== CAMERAS}
            onClick={() => onNext(selected)}
          >
            Weiter
          </button>
        </div>
      </aside>
    </main>
  )
}
