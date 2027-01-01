import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ApiError } from '../api/ApiError'
import { getCameraPictures, setCameraMode } from '../api/client'
import type { CameraMode, CameraPicture, CameraStatus } from '../api/types'
import { errorText } from '../mobile/errorText'
import AlignStep from './AlignStep'
import CalibrationStep from './CalibrationStep'
import { currentError, STATE_TEXTS, type Camera } from './statusTexts'
import ChooseStep from './ChooseStep'
import { usePolling } from './usePolling'

const LIVE_INTERVAL = 400
// While the user clicks, the request only keeps the setup alive.
const KEEP_ALIVE_INTERVAL = 3000
// The backend ends a setup without a request for this time, e.g. if the laptop slept.
const SETUP_TIME = 15_000
// So long a camera may have no picture, e.g. because it is being opened
const PICTURE_TIME = 5000
// If there is no picture at all after this time, there is no camera.
const SEARCH_TIME = 10_000

const INTERRUPTED = 'Die Einrichtung wurde unterbrochen. Bitte beginne neu.'
/** Answers of the backend if the setup is no longer running. */
const INTERRUPTED_CODES = ['no_setup', 'calibration_incomplete']
const isInterruption = (err: unknown) =>
  err instanceof ApiError && INTERRUPTED_CODES.includes(err.code ?? '')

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
  // Cameras without a picture for some time
  const [missing, setMissing] = useState<Camera[]>([])
  const [isSearching, setIsSearching] = useState(true)
  // Before the answer, the status belongs to what the cameras did before.
  const [isModeAnswered, setIsModeAnswered] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The setup cannot go on, only begin again.
  const [failure, setFailure] = useState<string | null>(null)
  const hasStarted = useRef(false)
  const lastContact = useRef<number | null>(null)
  const modeAnswered = useRef<number | null>(null)
  const missingSince = useRef<Record<number, number>>({})

  const handleMode = useEffectEvent(onStatus)

  useEffect(() => {
    let active = true
    // StrictMode runs this twice; opening the cameras twice would take a long time.
    const timer = window.setTimeout(() => {
      hasStarted.current = true
      lastContact.current = Date.now()
      requestMode(mode.name, mode.indexes)
        .then((next) => {
          if (!active) return
          modeAnswered.current = Date.now()
          setIsModeAnswered(true)
          handleMode(next)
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

  const loadPictures = async () => {
    const answered = modeAnswered.current
    try {
      return await getCameraPictures()
    } catch (err) {
      if (!isInterruption(err)) throw err
      // Otherwise the request was sent before this setup began.
      const wasRunning = answered !== null && answered === modeAnswered.current
      // The last step tells it itself: saving ends the setup, too.
      if (wasRunning && step !== 'calibrate') setFailure(INTERRUPTED)
      return []
    }
  }

  const loadError = usePolling(
    loadPictures,
    step === 'calibrate' ? KEEP_ALIVE_INTERVAL : LIVE_INTERVAL,
    (next) => {
      const now = Date.now()
      if (lastContact.current !== null && now - lastContact.current > SETUP_TIME) {
        setFailure(INTERRUPTED)
      }
      lastContact.current = now
      setPictures(next)
      const answered = modeAnswered.current
      const isOpen =
        !isSearching || (answered !== null && (next.length > 0 || now - answered >= SEARCH_TIME))
      if (isOpen) setIsSearching(false)
      // While the cameras are being opened, the status can still be the one from before.
      const without = (isOpen && status !== null ? status.cameras : []).filter(
        (camera) => !camera.ok && next.every(({ index }) => index !== camera.index),
      )
      const since = missingSince.current
      missingSince.current = Object.fromEntries(
        without.map(({ index }) => [index, since[index] ?? now]),
      )
      setMissing(without.filter(({ index }) => now - missingSince.current[index] >= PICTURE_TIME))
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
    if (isInterruption(err)) {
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
    setMissing([])
    missingSince.current = {}
    setIsSearching(true)
    setIsModeAnswered(false)
    modeAnswered.current = null
    setError(null)
    setFailure(null)
  }

  const hasStopped = isModeAnswered && status?.state === 'stopped'
  const problem = failure ?? (hasStopped ? `${STATE_TEXTS.stopped}.` : null)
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

  // Without any camera, there is no other place that could tell why.
  const searchError = isModeAnswered && status?.cameras.length === 0 ? status.error : null
  const errors = new Set([
    currentError(status),
    searchError,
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
        missing={missing}
        isSearching={isSearching}
        chosen={chosen}
        onChoose={setChosen}
        alerts={alerts}
        onSearch={() => {
          setChosen([])
          start('choose')
        }}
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
