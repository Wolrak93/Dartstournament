import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  getRumbleState,
  refereeRecordRumbleVisit,
  refereeStartRumble,
  refereeUndoRumbleVisit,
  releaseRumbleReferee,
  sendRumblePendingDarts,
} from '../../api/client'
import type { PendingDart, RumblePlayer, RumbleState } from '../../api/types'
import { useCameraEntry } from '../../camera/useCameraEntry'
import { useWebSocket } from '../../hooks/useWebSocket'
import { currentCheckoutText, currentFinishText } from '../../utils/checkout'
import { toVisitRequest, type DartField } from '../../utils/dartFields'
import { neededText, remainingText, visitsLeftText } from '../../utils/rumble'
import { getStoredPlayerId } from '../mobileAuth'
import DartPad, { type PendingScore } from './DartPad'
import { RefereeFooter, RefereeLoading, RoleLost } from './RefereeParts'
import { usePendingEntry } from './usePendingEntry'
import { useRefereeAction } from './useRefereeAction'
import './RefereePage.css'

interface TaskProps {
  state: RumbleState
  player: RumblePlayer
  pending: PendingScore
}

/** Who is throwing, and what for. */
function Task({ state, player, pending }: TaskProps) {
  const needed = `${state.hurdle + 1}+`
  const isFinishing = player.remaining !== null
  const setupScore = pending.count > 0 ? `${pending.total} geworfen` : needed
  const checkout =
    player.remaining !== null ? currentCheckoutText(state, player.remaining, pending) : null
  const finish =
    player.remaining !== null ? currentFinishText(state, player.remaining, pending) : null

  return (
    <>
      <div className="referee-scores" role="group" aria-label="Spielstand">
        <div className="referee-score referee-score--active">
          <span className="referee-score-name">{player.name}</span>
          <span className="referee-score-points">
            {player.remaining !== null
              ? remainingText(player.remaining, pending.total)
              : setupScore}
          </span>
        </div>
        <div className="referee-score">
          <span className="referee-score-name">{isFinishing ? 'Finish' : 'Hürde'}</span>
          <span className="referee-score-points">{player.target ?? state.hurdle}</span>
        </div>
      </div>
      <p className="referee-throw">
        {isFinishing ? (
          <>
            <strong>{player.name}</strong>
            {` · ${visitsLeftText(player.visits_left)}`}
            {checkout !== null && ` · ${checkout}`}
          </>
        ) : (
          <strong>
            {pending.count > 0
              ? `${player.name} · ${neededText(state.hurdle, pending.total)}`
              : `${player.name} braucht ${needed}`}
          </strong>
        )}
      </p>
      {/* Always there, so that the buttons do not move */}
      <p className="referee-throw referee-finish">{finish ?? '\u00A0'}</p>
    </>
  )
}

/** Players who are out in the new state, but were still in before. */
function newlyOut(before: RumbleState, after: RumbleState): string[] {
  const alreadyOut = new Set(
    before.players.filter((p) => p.out_position !== null).map((p) => p.player_id),
  )
  return after.players
    .filter((p) => p.out_position !== null && !alreadyOut.has(p.player_id))
    .map((p) => p.name)
}

/** Entry of the Rumble by the referee on the phone. */
export default function RumbleRefereePage() {
  const rumbleId = Number(useParams<{ rumbleId: string }>().rumbleId)
  const { lastEvent } = useWebSocket('rumble', rumbleId)

  const [state, setState] = useState<RumbleState | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  // Names of the last elimination, shown until the number of visits changes
  const [out, setOut] = useState<{ names: string[]; visits: number } | null>(null)
  const startedLoads = useRef(0)
  const shownLoad = useRef(0)

  // Events and own actions both load. An older answer never replaces a newer one, but
  // it counts while the newer one is missing: the entry must not go on with old data.
  const load = useCallback(async (): Promise<RumbleState> => {
    startedLoads.current += 1
    const ownLoad = startedLoads.current
    const next = await getRumbleState(rumbleId)
    if (ownLoad > shownLoad.current) {
      shownLoad.current = ownLoad
      setState(next)
      setLoadFailed(false)
    }
    return next
  }, [rumbleId])

  useEffect(() => {
    load().catch(() => setLoadFailed(true))
  }, [load, lastEvent])

  const { busy, errorText, run, leave } = useRefereeAction(state, load)

  const send = useCallback(
    (knownVisits: number, darts: PendingDart[]) =>
      sendRumblePendingDarts(rumbleId, knownVisits, darts),
    [rumbleId],
  )
  const sendDarts = usePendingEntry(send, state?.total_visits ?? 0)

  const camera = useCameraEntry(
    state?.status === 'in_progress' && state.referee_id === getStoredPlayerId()
      ? { game: `rumble:${state.rumble_id}`, leg: 1, visit: state.total_visits }
      : null,
  )

  if (state === null) {
    return (
      <RefereeLoading
        error={loadFailed ? 'Der Rumble konnte nicht geladen werden.' : null}
        onRetry={() => void load().catch(() => setLoadFailed(true))}
      />
    )
  }

  if (state.referee_id !== getStoredPlayerId()) {
    return <RoleLost refereeName={state.referee_name} />
  }

  const current = state.players.find((p) => p.player_id === state.current_player_id)
  const winner = state.players.find((p) => p.player_id === state.winner_id)

  const confirm = async (player: RumblePlayer, darts: DartField[]) => {
    const next = await run(() =>
      refereeRecordRumbleVisit(
        rumbleId,
        toVisitRequest(darts, player.player_id, state.total_visits),
      ),
    )
    if (next !== null) setOut({ names: newlyOut(state, next), visits: next.total_visits })
  }

  const undo = async () => {
    const next = await run(() => refereeUndoRumbleVisit(rumbleId, state.total_visits))
    if (next !== null) setOut(null)
  }

  const release = () => void leave(() => releaseRumbleReferee(rumbleId))

  return (
    <div className="referee-page">
      {errorText !== null && (
        <p className="referee-error" role="alert">
          {errorText}
        </p>
      )}

      {state.status === 'pending' && (
        <section className="referee-step">
          <p className="referee-question">Reihenfolge im Rumble</p>
          <ol className="referee-order" aria-label="Reihenfolge">
            {state.players.map((player) => (
              <li key={player.player_id}>{player.name}</li>
            ))}
          </ol>
          <button
            type="button"
            className="referee-primary"
            onClick={() => void run(() => refereeStartRumble(rumbleId))}
            disabled={busy}
          >
            Rumble starten
          </button>
        </section>
      )}

      {out !== null && out.names.length > 0 && out.visits === state.total_visits && (
        <p className="referee-out" role="status">
          {`Raus: ${out.names.join(', ')}`}
        </p>
      )}

      {state.status === 'in_progress' && current !== undefined && (
        <DartPad
          key={state.total_visits}
          busy={busy}
          camera={camera}
          canConfirm
          onDartsChange={(darts) =>
            sendDarts(darts.map(({ label, value }) => ({ label, value })))
          }
          onConfirm={(darts) => void confirm(current, darts)}
        >
          {(pending) => <Task state={state} player={current} pending={pending} />}
        </DartPad>
      )}

      {state.status === 'finished' && (
        <section className="referee-step">
          <p className="referee-question">Spiel beendet!</p>
          <p className="referee-result">{`Rumble-Sieger: ${winner?.name ?? '?'}`}</p>
          <button type="button" className="referee-primary" onClick={release} disabled={busy}>
            Fertig
          </button>
        </section>
      )}

      <RefereeFooter
        canUndo={state.total_visits > 0}
        onUndo={() => void undo()}
        canLeave={state.status !== 'finished'}
        onLeave={release}
        busy={busy}
      />
    </div>
  )
}
