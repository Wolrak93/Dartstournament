import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ApiError } from '../api/ApiError'
import { getCameraPictures, setCameraMode } from '../api/client'
import type { CameraMode, CameraPicture, CameraStatus } from '../api/types'
import { errorText } from '../mobile/errorText'
import AlignStep from './AlignStep'
import CalibrationStep from './CalibrationStep'
import { currentError, STATE_TEXTS, type Camera } from './cameraStatus'
import ChooseStep from './ChooseStep'
import { usePolling } from './usePolling'

const LIVE_INTERVAL = 400
// While the user clicks, the request only keeps the setup alive.
const KEEP_ALIVE_INTERVAL = 3000
// The backend ends a setup without a request for this time, e.g. if the laptop slept.
const SETUP_TIME = 15_000

const INTERRUPTED = 'Die Einrichtung wurde unterbrochen. Bitte beginne neu.'
/** Answers of the backend if the setup is no longer running. */
const INTERRUPTED_CODES = ['no_setup', 'calibration_incomplete']

// One after the other: otherwise "off" could overtake "choose", and the cameras stay on.
let lastModeRequest: Promise<unknown> = Promise.resolve()

function requestMode(...args: Parameters<typeof setCameraMode>): Promise<CameraStatus> {
  const request = lastModeRequest.then(() => setCameraMode(...args))
  lastModeRequest = request.catch(() => undefined)
  return request
}

interface CameraSetupProps {
  status: CameraStatus | null
  onStatus: (status: CameraStatus) => void
  onBack: () => void
  onSaved: () => void
}

/** Choose, align and calibrate the three cameras. Leaving it ends the setup. */
export default function CameraSetup({ status, onStatus, onBack, onSaved }: CameraSetupProps) {
  const [step, setStep] = useState<'choose' | 'align' | 'calibrate'>('choose')
  // A new object requests the mode again.
  const [mode, setMode] = useState<{ name: CameraMode; indexes?: number[] }>({ name: 'choose' })
  const [chosen, setChosen] = useState<Camera[]>([])
  const [pictures, setPictures] = useState<CameraPicture[]>([])
  const [highest, setHighest] = useState<Record<number, number>>({})
  const [error, setError] = useState<string | null>(null)
  // The setup cannot go on, only begin again.
  const [failure, setFailure] = useState<string | null>(null)
  const hasStarted = useRef(false)
  const lastContact = useRef<number | null>(null)

  const handleMode = useEffectEvent(onStatus)

  useEffect(() => {
    let active = true
    // StrictMode runs this twice; opening the cameras twice would take a long time.
    const timer = window.setTimeout(() => {
      hasStarted.current = true
      lastContact.current = Date.now()
      requestMode(mode.name, mode.indexes)
        .then((next) => {
          if (active) handleMode(next)
        })
        .catch((err: unknown) => {
          if (active) setFailure(`Die Kameras konnten nicht starten: ${errorText(err)}`)
        })
    })
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [mode])

  useEffect(
    () => () => {
      // If this fails, the backend ends the setup by itself.
      if (hasStarted.current) requestMode('off').catch(() => undefined)
    },
    [],
  )

  const loadError = usePolling(
    getCameraPictures,
    step === 'calibrate' ? KEEP_ALIVE_INTERVAL : LIVE_INTERVAL,
    (next) => {
      const now = Date.now()
      if (lastContact.current !== null && now - lastContact.current > SETUP_TIME) {
        setFailure(INTERRUPTED)
      }
      lastContact.current = now
      setPictures(next)
      setHighest((prev) => {
        const values = { ...prev }
        for (const { index, sharpness } of next) {
          values[index] = Math.max(sharpness, values[index] ?? 0)
        }
        return values
      })
    },
  )

  /** null removes the last error. */
  const showError = (err: unknown) => {
    if (err instanceof ApiError && INTERRUPTED_CODES.includes(err.code ?? '')) {
      setFailure(INTERRUPTED)
    } else {
      setError(err === null ? null : errorText(err))
    }
  }

  const start = (nextStep: 'choose' | 'align', indexes?: number[]) => {
    setStep(nextStep)
    setMode({ name: nextStep, indexes })
    setPictures([])
    setHighest({})
    setError(null)
    setFailure(null)
  }

  const problem = failure ?? (status?.state === 'stopped' ? `${STATE_TEXTS.stopped}.` : null)
  if (problem !== null) {
    return (
      <main className="cameras-screen">
        <h1>Kameras einrichten</h1>
        <p className="admin-error" role="alert">
          {problem}
        </p>
        <div className="cameras-actions">
          <button type="button" className="admin-btn" onClick={() => start('choose')}>
            Neu beginnen
          </button>
          <button type="button" className="admin-btn admin-btn--quiet" onClick={onBack}>
            Zurück
          </button>
        </div>
      </main>
    )
  }

  const errors = new Set([
    currentError(status),
    error,
    loadError && `Die Bilder konnten nicht geladen werden: ${loadError}`,
  ])
  const alerts = [...errors].map(
    (text) =>
      text !== null && (
        <p key={text} className="admin-error" role="alert">
          {text}
        </p>
      ),
  )

  if (step === 'choose') {
    return (
      <ChooseStep
        pictures={pictures}
        chosen={chosen}
        onChoose={setChosen}
        alerts={alerts}
        onBack={onBack}
        onNext={(cameras) => {
          setChosen(cameras)
          start(
            'align',
            cameras.map(({ index }) => index),
          )
        }}
      />
    )
  }
  if (step === 'align') {
    return (
      <AlignStep
        pictures={pictures}
        cameras={chosen}
        highest={highest}
        alerts={alerts}
        onError={showError}
        onBack={() => start('choose')}
        onNext={() => {
          setError(null)
          setStep('calibrate')
        }}
      />
    )
  }
  return (
    <CalibrationStep
      names={chosen.map(({ name }) => name)}
      alerts={alerts}
      onError={showError}
      onBack={() => start('align', mode.indexes)}
      onSaved={onSaved}
    />
  )
}
