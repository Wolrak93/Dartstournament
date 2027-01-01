import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  endRumbleRefereeRole,
  getPlayers,
  getRumbleState,
  openRumble,
  playerPhotoUrl,
  recordRumbleVisit,
  startRumble,
  undoRumbleVisit,
} from '../api/client'
import type {
  PendingDart,
  Player,
  RumblePlayer,
  RumbleState,
  RumbleVisitResult,
  SpecialEventItem,
} from '../api/types'
import CameraFieldSelector from '../camera/CameraFieldSelector'
import ElsewhereBar from '../camera/ElsewhereBar'
import { useCameraEntry } from '../camera/useCameraEntry'
import DartFieldSelector from '../components/DartFieldSelector'
import RefereeBar from '../components/RefereeBar'
import RumbleOverlay from '../components/RumbleOverlay'
import RumblePlayerList from '../components/RumblePlayerList'
import { SpecialEventPopup } from '../components/SpecialEventPopup'
import { useAudio } from '../hooks/useAudio'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import { currentCheckoutText, currentFinishText } from '../utils/checkout'
import { toVisitRequest, type DartField } from '../utils/dartFields'
import { neededText } from '../utils/rumble'
import './ScoreEntryScreen.css'
import './RumbleScreen.css'

const NO_DARTS = { total: 0, count: 0 }

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback
}

/** The big number: the own rest in finish mode, otherwise the hurdle. */
function StageNumber({
  hurdle,
  current,
  pendingTotal,
}: {
  hurdle: number
  current: RumblePlayer | undefined
  pendingTotal: number
}) {
  let label = 'Hürde'
  let value = hurdle
  const isFinishing = current != null && current.remaining !== null
  if (isFinishing) {
    const left = current.remaining! - pendingTotal
    // After an overthrow, the rest from before the visit counts again.
    value = left < 0 ? current.remaining! : left
    if (left < 0) label = 'Überworfen'
    else label = left === current.target ? 'Finish' : `Rest von ${current.target}`
  }
  return (
    <div
      className={`rumble-number${isFinishing ? ' rumble-number--finish' : ''}`}
      aria-label={`${label} ${value}`}
      role="group"
    >
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

/** Main screen of the Rumble: hurdle, status of all players and the dart entry. */
export default function RumbleScreen() {
  const { rumbleId } = useParams<{ rumbleId: string }>()
  const navigate = useNavigate()
  const id = Number(rumbleId)

  const [state, setState] = useState<RumbleState | null>(null)
  const [players, setPlayers] = useState<Player[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Darts entered here, or on the referee's phone, but not confirmed yet
  const [ownDarts, setOwnDarts] = useState(NO_DARTS)
  const [phoneDarts, setPhoneDarts] = useState<PendingDart[]>([])

  // Special events come first, then the elimination of the same visit.
  const [eventQueue, setEventQueue] = useState<SpecialEventItem[]>([])
  const [eventPopupKey, setEventPopupKey] = useState(0)
  const [elimination, setElimination] = useState<{ ids: number[]; key: number } | null>(null)

  const { playScore, playBust, playWin, playGameOn, stop } = useAudio()

  // ---- loading ----

  // Events and own actions both load; an older answer never replaces a newer one.
  const loadCounter = useRef(0)
  const shownLoad = useRef(0)
  const shownVisits = useRef<number | null>(null)

  const show = useCallback((next: RumbleState, load: number) => {
    if (load <= shownLoad.current) return
    shownLoad.current = load
    // The entry starts empty again after every visit and every correction.
    if (next.total_visits !== shownVisits.current) setOwnDarts(NO_DARTS)
    shownVisits.current = next.total_visits
    setState(next)
  }, [])

  const reload = useCallback(async () => {
    loadCounter.current += 1
    const ownLoad = loadCounter.current
    show(await getRumbleState(id), ownLoad)
  }, [id, show])

  useEffect(() => {
    reload().catch((err: unknown) => setError(errorText(err, 'Fehler beim Laden')))
    getPlayers()
      .then(setPlayers)
      .catch(() => undefined) // only the photos are missing
  }, [reload])

  useEffect(() => {
    // If this fails, the Rumble can still be entered here.
    openRumble(id).catch(() => undefined)
  }, [id])

  const photos = useMemo(
    () =>
      new Map(
        players.flatMap((player) =>
          player.photo_path !== null
            ? [[player.id, playerPhotoUrl(player.photo_path)] as const]
            : [],
        ),
      ),
    [players],
  )

  // Once: when a running Rumble is opened, or when it starts.
  const gameOnPlayed = useRef(false)
  const announceStart = useEffectEvent(() => {
    if (gameOnPlayed.current) return
    gameOnPlayed.current = true
    playGameOn()
  })
  useEffect(() => {
    if (state?.status === 'in_progress') announceStart()
  }, [state?.status])

  // The song of the winner ends when a correction reopens the Rumble.
  const stopSong = useEffectEvent(() => stop())
  useEffect(() => {
    if (state?.status !== 'finished') return undefined
    return () => stopSong()
  }, [state?.status])

  // ---- results and WebSocket events ----

  function announceVisit(visit: RumbleVisitResult) {
    if (visit.is_checkout) {
      // Followed by the song of the winner after the last checkout
      const winningPlayer = players.find((player) => player.id === visit.winner_id)
      playWin(winningPlayer?.music_path ?? null)
    } else if (visit.is_bust) {
      playBust()
    } else {
      playScore(visit.total)
    }
    setEventQueue((prev) => [...prev, ...visit.special_events])
    // The winner gets an overlay of their own, which follows from the state.
    const isShown = visit.eliminated_ids.length > 0 && visit.winner_id === null
    setElimination((prev) =>
      isShown ? { ids: visit.eliminated_ids, key: (prev?.key ?? 0) + 1 } : null,
    )
  }

  function leave() {
    navigate('/bracket')
  }

  // A failed reload keeps the last known state; the next event loads again.
  async function handleEvent(event: WsEvent): Promise<void> {
    switch (event.type) {
      case 'rumble_visit': {
        const visit = event.data as RumbleVisitResult & { source: 'phone' | 'laptop' }
        setPhoneDarts([])
        // Own visits are announced with the answer to the request.
        if (visit.source === 'phone') announceVisit(visit)
        await reload()
        break
      }
      case 'darts_pending':
        setPhoneDarts((event.data as { darts: PendingDart[] }).darts)
        break
      case 'visit_undone':
        setPhoneDarts([])
        setElimination(null)
        await reload()
        break
      case 'referee_update': {
        const { referee_id: refereeId, released_by: releasedBy } = event.data as {
          referee_id: number | null
          released_by: 'phone' | 'laptop' | null
        }
        setPhoneDarts([])
        if (state?.status === 'finished' && refereeId === null && releasedBy === 'phone') {
          leave()
        } else {
          await reload()
        }
        break
      }
      // rumble_state is sent on every (re)connect as well, so missed events are caught up.
      case 'rumble_state':
      case 'checkout_update':
        await reload()
        break
      default:
    }
  }

  useWebSocket('rumble', id, (event) => {
    handleEvent(event).catch(() => undefined)
  })

  // Reset the own darts when the entry moves to the phone or back. Not with the event: it
  // can arrive after the camera darts of the new entry.
  const refereeId = state?.referee_id
  const [resetFor, setResetFor] = useState(refereeId)
  if (resetFor !== refereeId) {
    setResetFor(refereeId)
    setOwnDarts(NO_DARTS)
  }

  const camera = useCameraEntry(
    state?.status === 'in_progress' && state.referee_id === null
      ? { game: `rumble:${state.rumble_id}`, leg: 1, visit: state.total_visits }
      : null,
  )

  // ---- actions ----

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await reload()
    } catch (err) {
      setError(errorText(err, fallback))
      // The answer may have been lost although the server has saved the action.
      reload().catch(() => undefined)
    } finally {
      setBusy(false)
    }
  }

  const handleStart = () =>
    run(async () => {
      await startRumble(id)
    }, 'Der Rumble konnte nicht gestartet werden.')

  const handleConfirm = (current: RumbleState, playerId: number, darts: (DartField | null)[]) =>
    run(async () => {
      const visit = await recordRumbleVisit(
        id,
        toVisitRequest(darts, playerId, current.total_visits),
      )
      announceVisit(visit)
    }, 'Fehler beim Speichern')

  const handleUndo = (current: RumbleState) =>
    run(async () => {
      await undoRumbleVisit(id, current.total_visits)
      setElimination(null)
    }, 'Die Korrektur hat nicht geklappt.')

  // ---- render ----

  if (state === null) {
    return error !== null ? (
      <div className="score-loading score-error-page" role="alert">
        {error}
      </div>
    ) : (
      <div className="score-loading">Lade...</div>
    )
  }

  const hasReferee = state.referee_id !== null
  const pending = hasReferee
    ? { total: phoneDarts.reduce((sum, dart) => sum + dart.value, 0), count: phoneDarts.length }
    : ownDarts
  const isRunning = state.status === 'in_progress'
  const current = state.players.find((p) => p.player_id === state.current_player_id)
  const winner = state.players.find((p) => p.player_id === state.winner_id)
  const checkout =
    isRunning && current != null && current.remaining !== null
      ? currentCheckoutText(state, current.remaining, pending)
      : null
  const finish =
    isRunning && current != null && current.remaining !== null
      ? currentFinishText(state, current.remaining, pending)
      : null
  const popupsDone = eventQueue.length === 0

  const refereeBar = hasReferee && (
    <RefereeBar
      refereeName={state.referee_name ?? '—'}
      onTakeOver={() => endRumbleRefereeRole(id)}
      onReleased={() => {
        reload().catch(() => undefined)
      }}
    />
  )
  const undoButton = (className: string) =>
    state.total_visits > 0 &&
    !hasReferee && (
      <button
        type="button"
        className={className}
        onClick={() => void handleUndo(state)}
        disabled={busy}
      >
        ↩ Letzten Wurf korrigieren
      </button>
    )

  const renderEntry = (player: RumblePlayer) => {
    const props = {
      onConfirm: (darts: (DartField | null)[]) =>
        void handleConfirm(state, player.player_id, darts),
      onDartsChange: (total: number, count: number) => setOwnDarts({ total, count }),
      disabled: busy || !popupsDone,
    }
    return camera.isOn ? (
      <CameraFieldSelector key={state.total_visits} camera={camera} {...props} />
    ) : (
      <>
        <ElsewhereBar camera={camera} />
        <DartFieldSelector key={state.total_visits} clearOnConfirm={false} {...props} />
      </>
    )
  }

  return (
    <div className="score-screen rumble-screen">
      <div className="rumble-main">
        <RumblePlayerList state={state} photos={photos} pending={pending} />

        <div className="rumble-stage">
          <h1 className="rumble-title">Rumble</h1>
          <StageNumber hurdle={state.hurdle} current={current} pendingTotal={pending.total} />
          {isRunning && current != null && (
            <div className="rumble-thrower">
              <span className="rumble-thrower-name">{`${current.name} wirft`}</span>
              {current.remaining === null && (
                <>
                  <span
                    className={`rumble-needed${pending.total > state.hurdle ? ' rumble-needed--done' : ''}`}
                  >
                    {neededText(state.hurdle, pending.total)}
                  </span>
                  {pending.count > 0 && (
                    <span className="rumble-thrown">{`${pending.total} geworfen`}</span>
                  )}
                </>
              )}
              {checkout !== null && (
                <span className="score-checkout" aria-label="Checkout-Vorschlag" role="note">
                  {checkout}
                </span>
              )}
              {finish !== null && (
                <span className="score-finish" aria-label="Finish in dieser Aufnahme" role="note">
                  {finish}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {error !== null && (
        <p className="score-inline-error" role="alert">
          {error}
        </p>
      )}

      {state.status === 'pending' && (
        <div className="rumble-start">
          {refereeBar || (
            <button
              type="button"
              className="score-btn score-btn--primary"
              onClick={() => void handleStart()}
              disabled={busy}
            >
              Rumble starten
            </button>
          )}
          <button type="button" className="score-undo-btn" onClick={leave}>
            Zum Bracket
          </button>
        </div>
      )}

      {isRunning && refereeBar && (
        <div className="phone-entry">
          <ol className="phone-darts" aria-label="Darts vom Handy">
            {[0, 1, 2].map((index) => (
              <li key={index}>{phoneDarts[index]?.label ?? '—'}</li>
            ))}
          </ol>
          {refereeBar}
        </div>
      )}
      {isRunning && !hasReferee && current != null && (
        <>
          {renderEntry(current)}
          <div className="score-undo-bar">{undoButton('score-undo-btn')}</div>
        </>
      )}

      {elimination !== null && popupsDone && winner == null && (
        <RumbleOverlay
          key={elimination.key}
          title="Raus!"
          variant="out"
          players={state.players.filter((p) => elimination.ids.includes(p.player_id))}
          photos={photos}
          onTimeout={() => setElimination(null)}
        >
          <button
            type="button"
            className="score-btn score-btn--primary"
            onClick={() => setElimination(null)}
          >
            Weiter
          </button>
        </RumbleOverlay>
      )}

      {winner != null && popupsDone && (
        <RumbleOverlay
          title={`Rumble-Sieger: ${winner.name}`}
          variant="winner"
          players={[winner]}
          photos={photos}
        >
          <button type="button" className="score-btn score-btn--primary" onClick={leave}>
            Zum Bracket
          </button>
          {refereeBar || undoButton('score-btn score-btn--undo')}
          {error !== null && <p className="score-inline-error">{error}</p>}
        </RumbleOverlay>
      )}

      {eventQueue.length > 0 && (
        <SpecialEventPopup
          key={eventPopupKey}
          event={eventQueue[0]}
          onDone={() => {
            setEventQueue((prev) => prev.slice(1))
            setEventPopupKey((key) => key + 1)
          }}
        />
      )}
    </div>
  )
}
