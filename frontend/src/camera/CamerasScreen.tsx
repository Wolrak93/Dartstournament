import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getCameraStatus, reportBoardEmpty, setCameraEnabled } from '../api/client'
import type { CameraState, CameraStatus } from '../api/types'
import { errorText } from '../mobile/errorText'
import CameraSetup from './CameraSetup'
import { detectionError, STATE_TEXTS } from './statusTexts'
import { usePolling } from './usePolling'
import './cameras.css'

const STATUS_INTERVAL = 1000

/** In the other states there is no picture that could show the empty board. */
const STATES_WITH_BOARD: CameraState[] = ['ready', 'board_unknown', 'restless']

export default function CamerasScreen() {
  const navigate = useNavigate()
  const [status, setStatus] = useState<CameraStatus | null>(null)
  const [isSettingUp, setIsSettingUp] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  // Counts the answers to actions: a status requested before the last one is outdated.
  const actions = useRef(0)

  const showStatus = (next: CameraStatus) => {
    actions.current += 1
    setStatus(next)
  }

  const loadError = usePolling(
    async () => {
      const before = actions.current
      const next = await getCameraStatus()
      return before === actions.current ? next : null
    },
    STATUS_INTERVAL,
    (next) => {
      if (next !== null) setStatus(next)
    },
  )

  const run = async (action: () => Promise<CameraStatus>) => {
    setBusy(true)
    setActionError(null)
    try {
      showStatus(await action())
    } catch (err) {
      setActionError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  if (isSettingUp) {
    return (
      <CameraSetup
        status={status}
        onStatus={showStatus}
        onBack={() => setIsSettingUp(false)}
        onSaved={() => {
          setIsSettingUp(false)
          void run(() => setCameraEnabled(true))
        }}
      />
    )
  }

  const cameraError = status && detectionError(status)
  // Switched on, but the detection cannot start; the error tells why.
  const isUnusable = status !== null && status.enabled && status.state === 'off'
  const needsSetup =
    status !== null && (!status.calibrated || status.state === 'recalibrate' || isUnusable)
  const hasUnsureDart = status?.darts.some(({ sure }) => !sure)

  return (
    <main className="cameras-screen">
      <button type="button" className="cameras-back" onClick={() => navigate('/')}>
        ← Zurück zur Übersicht
      </button>
      <h1>Kameras</h1>

      {loadError !== null && (
        <p className="admin-error" role="alert">
          Der Zustand der Kameras konnte nicht geladen werden: {loadError}
        </p>
      )}
      {actionError !== null && (
        <p className="admin-error" role="alert">
          {actionError}
        </p>
      )}

      {status !== null && (
        <>
          {!isUnusable && (
            <p className={`cameras-state cameras-state--${status.state}`} role="status">
              {STATE_TEXTS[status.state]}
            </p>
          )}
          {status.state === 'recalibrate' && (
            <p>Ist der Lichtring an und die Sicht frei? Sonst bitte die Kameras neu einrichten.</p>
          )}
          {cameraError !== null && (
            <p className="admin-error" role="alert">
              {cameraError}
            </p>
          )}

          <div className="cameras-actions">
            <label className="cameras-switch">
              <input
                type="checkbox"
                role="switch"
                checked={status.enabled}
                disabled={busy || !status.calibrated}
                onChange={(event) => {
                  const { checked } = event.target
                  void run(() => setCameraEnabled(checked))
                }}
              />
              Kameras einschalten
            </label>
            <button
              type="button"
              className={`admin-btn${status.state === 'board_unknown' ? '' : ' admin-btn--quiet'}`}
              disabled={busy || !STATES_WITH_BOARD.includes(status.state)}
              onClick={() => run(reportBoardEmpty)}
            >
              Board ist leer
            </button>
            <button
              type="button"
              className={`admin-btn${needsSetup ? '' : ' admin-btn--quiet'}`}
              disabled={busy}
              onClick={() => {
                setActionError(null)
                setIsSettingUp(true)
              }}
            >
              Kameras einrichten
            </button>
          </div>
          {!status.calibrated && (
            <p className="cameras-hint">Die Kameras müssen zuerst eingerichtet werden.</p>
          )}

          {status.cameras.length > 0 && (
            <ul className="cameras-list" aria-label="Kameras">
              {status.cameras.map(({ index, name, number, ok }) => (
                <li key={index}>
                  <strong>{number === null ? name : `${number} · ${name}`}</strong>
                  <span className={ok ? 'cameras-ok' : 'cameras-missing'}>
                    {ok ? 'Bild da' : 'kein Bild'}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {status.enabled && (
            <section>
              <h2>Darts im Board</h2>
              {status.darts.length === 0 ? (
                <p className="cameras-hint">Kein Dart erkannt.</p>
              ) : (
                <ol className="cameras-darts" aria-label="Darts im Board">
                  {status.darts.map(({ field, sure }, position) => (
                    <li key={position} className={sure ? undefined : 'cameras-dart--unsure'}>
                      {sure ? field : `${field} ?`}
                    </li>
                  ))}
                </ol>
              )}
              {hasUnsureDart && <p className="cameras-hint">Gelb mit „?“: nicht sicher erkannt.</p>}
            </section>
          )}
        </>
      )}
    </main>
  )
}
