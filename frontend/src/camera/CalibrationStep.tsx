import { useEffect, useEffectEvent, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { calibrateCamera, saveCameraCalibration, takeCameraSnapshot } from '../api/client'
import type { CameraCalibration, CameraPicture, CameraPoint } from '../api/types'

const WIDTH = 1280
const HEIGHT = 720
const WIRES = ['20 und 1', '6 und 10', '3 und 19', '11 und 14']
const MAX_DEVIATION = 0.8 // mm

type Task = 'snapshot' | 'calibrate' | 'save'

const TASK_TEXTS: Record<Task, string> = {
  snapshot: 'Bild wird aufgenommen ...',
  calibrate: 'Raster wird berechnet ...',
  save: 'Wird gespeichert ...',
}

const formatMillimetres = (value: number) =>
  value.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

interface CalibrationStepProps {
  /** Names of the chosen cameras */
  names: string[]
  alerts: ReactNode
  /** null removes the last error. */
  onError: (error: unknown) => void
  onBack: () => void
  onSaved: () => void
}

/** Third step of the setup: four clicks on the picture of each camera. */
export default function CalibrationStep({
  names,
  alerts,
  onError,
  onBack,
  onSaved,
}: CalibrationStepProps) {
  const [pictures, setPictures] = useState<CameraPicture[]>([])
  const [camera, setCamera] = useState(0)
  const [clicks, setClicks] = useState<CameraPoint[]>([])
  const [result, setResult] = useState<CameraCalibration | null>(null)
  const [task, setTask] = useState<Task | null>('snapshot')
  const isMounted = useRef(false)

  /** Returns null if the request failed or the step has been left. */
  async function run<T>(name: Task, request: () => Promise<T>): Promise<T | null> {
    setTask(name)
    onError(null)
    try {
      const answer = await request()
      return isMounted.current ? answer : null
    } catch (err) {
      if (isMounted.current) onError(err)
      return null
    } finally {
      setTask(null)
    }
  }

  const takeSnapshot = async () => {
    const next = await run('snapshot', takeCameraSnapshot)
    if (next === null) return
    setPictures(next)
    setClicks([])
  }

  const takeFirstSnapshot = useEffectEvent(takeSnapshot)
  useEffect(() => {
    isMounted.current = true
    // Only once, although StrictMode runs this twice
    const timer = window.setTimeout(() => void takeFirstSnapshot())
    return () => {
      isMounted.current = false
      window.clearTimeout(timer)
    }
  }, [])

  const handleClick = async (event: MouseEvent<HTMLImageElement>) => {
    // detail > 1: second click of a double click
    if (task !== null || result !== null || event.detail > 1) return
    // The image has no border and always the shape of the picture, see cameras.css.
    const shown = event.currentTarget.getBoundingClientRect()
    const next: CameraPoint[] = [
      ...clicks,
      [
        Math.round(((event.clientX - shown.left) / shown.width) * WIDTH),
        Math.round(((event.clientY - shown.top) / shown.height) * HEIGHT),
      ],
    ]
    setClicks(next)
    onError(null)
    if (next.length < WIRES.length) return
    const answer = await run('calibrate', () => calibrateCamera(camera, next))
    if (!isMounted.current) return
    if (answer !== null && answer.error === null) {
      setResult(answer)
      return
    }
    setClicks([])
    if (answer !== null) onError(new Error(answer.error ?? ''))
  }

  const clickAgain = () => {
    setResult(null)
    setClicks([])
    onError(null)
  }

  const accept = async () => {
    if (camera < names.length - 1) {
      setCamera(camera + 1)
      clickAgain()
    } else if ((await run('save', saveCameraCalibration)) !== null) {
      onSaved()
    }
  }

  const picture = result?.jpeg ?? pictures[camera]?.jpeg
  const deviation = result?.deviation ?? null
  const isInaccurate = deviation !== null && deviation > MAX_DEVIATION

  return (
    <main className="cam-setup">
      <div className="cam-view">
        {picture !== undefined && (
          <div className="cam-stage">
            <img
              className={result === null ? 'cam-snapshot' : undefined}
              src={`data:image/jpeg;base64,${picture}`}
              alt={`Bild der Kamera ${names[camera]}`}
              draggable={false}
              onClick={handleClick}
            />
            {result === null && (
              <svg className="cam-marks" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
                {clicks.map(([x, y], position) => (
                  <g key={position} transform={`translate(${x} ${y})`}>
                    {/* Open in the middle, so that the wire stays visible */}
                    <path d="M-22 0H-6M6 0H22M0 -22V-6M0 6V22" />
                    <text x="14" y="-14">
                      {position + 1}
                    </text>
                  </g>
                ))}
              </svg>
            )}
          </div>
        )}
      </div>
      <aside className="cam-panel">
        <p className="cam-step">Schritt 3 von 3</p>
        <h1>Einmessen</h1>
        <p>Das Board muss leer sein.</p>
        <p className="cam-camera">{`Kamera ${camera + 1} von ${names.length}: ${names[camera]}`}</p>
        {task !== null && <p role="status">{TASK_TEXTS[task]}</p>}
        {result === null && task === null && picture !== undefined && (
          <>
            <p className="cam-count">{`Klick ${clicks.length + 1} von ${WIRES.length}`}</p>
            <p className="cam-instruction" aria-live="polite">
              {`Klicke auf den Draht zwischen ${WIRES[clicks.length]}, am äußeren Rand des Doppelrings.`}
            </p>
          </>
        )}
        {alerts}
        {result === null ? (
          <>
            <button
              type="button"
              className="admin-btn admin-btn--quiet"
              disabled={task !== null || clicks.length === 0}
              onClick={() => setClicks(clicks.slice(0, -1))}
            >
              Letzter Klick zurück
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--quiet"
              disabled={task !== null}
              onClick={takeSnapshot}
            >
              Neues Bild
            </button>
          </>
        ) : (
          <>
            <p className="cam-instruction">Liegt das Raster genau auf den Drähten?</p>
            {deviation !== null && (
              <p className={`cam-deviation${isInaccurate ? ' cam-deviation--bad' : ''}`}>
                {`Abweichung: ${formatMillimetres(deviation)} mm`}
                {isInaccurate && ' – zu ungenau, bitte neu klicken'}
              </p>
            )}
            <button type="button" className="admin-btn" disabled={task !== null} onClick={accept}>
              Raster passt
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--quiet"
              disabled={task !== null}
              onClick={clickAgain}
            >
              Neu klicken
            </button>
          </>
        )}
        <div className="cam-nav">
          <button
            type="button"
            className="admin-btn admin-btn--quiet"
            disabled={task === 'save'}
            onClick={onBack}
          >
            Zurück
          </button>
        </div>
      </aside>
    </main>
  )
}
