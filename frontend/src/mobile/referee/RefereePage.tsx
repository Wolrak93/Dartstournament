import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  getMatch,
  getMatchState,
  getPlayers,
  refereeBullThrow,
  refereeRecordVisit,
  refereeStartMatch,
  refereeUndoVisit,
  releaseReferee,
  sendPendingBullThrow,
  sendPendingDarts,
} from '../../api/client'
import type {
  MatchRead,
  MatchStateResponse,
  PendingBullThrow,
  PendingDart,
} from '../../api/types'
import { useCameraEntry } from '../../camera/useCameraEntry'
import { useOpenLeg } from '../../camera/useOpenLeg'
import { useWebSocket } from '../../hooks/useWebSocket'
import { toVisitRequest, type DartField } from '../../utils/dartFields'
import { getStoredPlayerId } from '../mobileAuth'
import BullThrowStep from './BullThrowStep'
import DartEntry from './DartEntry'
import { RefereeFooter, RefereeLoading, RoleLost } from './RefereeParts'
import { teamIds, teamName, type PlayerMap } from './teams'
import { usePendingEntry } from './usePendingEntry'
import { useRefereeAction } from './useRefereeAction'
import './RefereePage.css'

interface MatchData {
  match: MatchRead
  state: MatchStateResponse
  players: PlayerMap
}

export default function RefereePage() {
  const matchId = Number(useParams<{ matchId: string }>().matchId)
  const { lastEvent } = useWebSocket('match', matchId)

  const [data, setData] = useState<MatchData | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [isLegDone, setIsLegDone] = useState(false)
  const startedLoads = useRef(0)
  const shownLoad = useRef(0)

  // Events and own actions both load. An older answer never replaces a newer one, but
  // it counts while the newer one is missing: the entry must not go on with old data.
  const load = useCallback(async (): Promise<MatchStateResponse> => {
    startedLoads.current += 1
    const ownLoad = startedLoads.current
    const [match, state, players] = await Promise.all([
      getMatch(matchId),
      getMatchState(matchId),
      getPlayers(),
    ])
    if (ownLoad > shownLoad.current) {
      shownLoad.current = ownLoad
      setData({ match, state, players: new Map(players.map((p) => [p.id, p])) })
      setLoadFailed(false)
    }
    return state
  }, [matchId])

  // Events only signal a change; the server is the single source of truth.
  useEffect(() => {
    load().catch(() => setLoadFailed(true))
  }, [load, lastEvent])

  const { busy, errorText, run, leave } = useRefereeAction(data?.state ?? null, load)

  const send = useCallback(
    (knownVisits: number, darts: PendingDart[]) => sendPendingDarts(matchId, knownVisits, darts),
    [matchId],
  )
  const sendDarts = usePendingEntry(send, data?.state.total_visits ?? 0)

  const isEntering =
    data !== null &&
    data.state.referee_id === getStoredPlayerId() &&
    data.state.status === 'in_progress' &&
    !isLegDone
  const camera = useCameraEntry(
    useOpenLeg(
      isEntering
        ? {
            game: `match:${data.match.id}`,
            leg: data.state.current_leg,
            visit: data.state.total_visits,
          }
        : null,
      busy,
    ),
  )

  const sendSelection = useCallback(
    (_knownVisits: number, selection: PendingBullThrow) =>
      sendPendingBullThrow(matchId, selection),
    [matchId],
  )
  const showSelection = usePendingEntry(sendSelection, 0)

  if (data === null) {
    return (
      <RefereeLoading
        error={loadFailed ? 'Das Match konnte nicht geladen werden.' : null}
        onRetry={() => void load().catch(() => setLoadFailed(true))}
      />
    )
  }

  const { match, state, players } = data

  if (state.referee_id !== getStoredPlayerId()) {
    return <RoleLost refereeName={state.referee_name} />
  }

  const confirm = async (darts: DartField[]) => {
    const playerId = state.current_player_id
    if (playerId === null) return
    const next = await run(() =>
      refereeRecordVisit(matchId, toVisitRequest(darts, playerId, state.total_visits)),
    )
    if (next?.status === 'in_progress' && next.current_leg > state.current_leg) {
      setIsLegDone(true)
    }
  }

  const undo = async () => {
    const next = await run(() => refereeUndoVisit(matchId, state.total_visits))
    if (next !== null) setIsLegDone(false)
  }

  const startNextLeg = () => {
    setIsLegDone(false)
    // An empty visit closes the result of the leg on the laptop.
    sendDarts([])
  }

  const release = () => void leave(() => releaseReferee(matchId))

  const renderStep = () => {
    if (state.status === 'finished') {
      const winners = teamIds(match).find(
        (ids) => match.winner_id !== null && ids.includes(match.winner_id),
      )
      return (
        <section className="referee-step">
          <p className="referee-question">Spiel beendet!</p>
          <p className="referee-result">{`Sieger: ${teamName(players, winners ?? [])}`}</p>
          <button
            type="button"
            className="referee-primary"
            onClick={release}
            disabled={busy}
          >
            Fertig
          </button>
        </section>
      )
    }
    if (state.status !== 'in_progress') {
      return (
        <BullThrowStep
          match={match}
          state={state}
          players={players}
          busy={busy}
          onSelectionChange={showSelection}
          onRecord={(result) => void run(() => refereeBullThrow(matchId, result))}
          onStart={() => void run(() => refereeStartMatch(matchId))}
        />
      )
    }
    if (isLegDone) {
      return (
        <section className="referee-step">
          <p className="referee-result">{`Leg ${state.current_leg - 1} ist beendet.`}</p>
          <p className="referee-question">{`Stand ${state.legs_p1} : ${state.legs_p2}`}</p>
          <button type="button" className="referee-primary" onClick={startNextLeg}>
            {`Leg ${state.current_leg} starten`}
          </button>
        </section>
      )
    }
    return (
      <DartEntry
        key={state.total_visits}
        match={match}
        state={state}
        players={players}
        busy={busy}
        camera={camera}
        onDartsChange={(darts) =>
          sendDarts(darts.map(({ label, value }) => ({ label, value })))
        }
        onConfirm={(darts) => void confirm(darts)}
      />
    )
  }

  return (
    <div className="referee-page">
      {errorText !== null && (
        <p className="referee-error" role="alert">
          {errorText}
        </p>
      )}
      {renderStep()}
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
