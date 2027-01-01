import type { ReactNode } from 'react'
import type { CameraPicture } from '../api/types'
import type { Camera } from './cameraStatus'

const CAMERAS = 3

interface ChooseStepProps {
  pictures: CameraPicture[]
  /** Cameras without a picture for some time */
  missing: Camera[]
  /** The cameras are being opened. */
  isSearching: boolean
  /** In the order of the choice */
  chosen: Camera[]
  onChoose: (cameras: Camera[]) => void
  alerts: ReactNode
  onSearch: () => void
  onBack: () => void
  onNext: (cameras: Camera[]) => void
}

/** First step of the setup: tap the pictures of the three cameras at the board. */
export default function ChooseStep({
  pictures,
  missing,
  isSearching,
  chosen,
  onChoose,
  alerts,
  onSearch,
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

  const tiles = pictures.length + missing.length
  const columns = Math.max(2, Math.ceil(Math.sqrt(tiles)))

  return (
    <main className="cam-setup">
      <div className="cam-view">
        {tiles === 0 ? (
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
            {missing.map(({ index, name }) => (
              <figure key={index} className="cam-tile">
                <p className="cam-no-picture">Kein Bild – benutzt sie ein anderes Programm?</p>
                <figcaption className="cam-name">{name}</figcaption>
              </figure>
            ))}
          </div>
        )}
      </div>
      <aside className="cam-panel">
        <p className="cam-step">Schritt 1 von 3</p>
        <h1>Kameras auswählen</h1>
        <p className="cam-instruction">Tippe auf die drei Bilder der Kameras am Dartboard.</p>
        <p>{`${selected.length} von ${CAMERAS} ausgewählt`}</p>
        <button
          type="button"
          className="admin-btn admin-btn--quiet"
          disabled={isSearching}
          onClick={onSearch}
        >
          Kameras neu suchen
        </button>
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
