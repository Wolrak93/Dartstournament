import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  getMatch,
  getMatchState,
  getPlayers,
  refereeBullThrow,
  refereeRecordVisit,
  refereeStartMatch,
  refereeUndoVisit,
  releaseReferee,
} from '../../api/client'
import type { MatchRead, MatchStateResponse } from '../../api/types'
import { useWebSocket } from '../../hooks/useWebSocket'
import { toVisitRequest, type DartField } from '../../utils/dartFields'
import { errorText } from '../errorText'
import { getStoredPlayerId } from '../mobileAuth'
import BullThrowStep from './BullThrowStep'
import DartEntry from './DartEntry'
import { teamIds, teamName, type PlayerMap } from './teams'
import { usePendingDarts } from './usePendingDarts'
import './RefereePage.css'

interface MatchData {
  match: MatchRead
  state: MatchStateResponse
  players: PlayerMap
}

interface PageError {
  text: string
  /** Set if the answer got lost: the state in which the action was sent. */
  sentIn: MatchStateResponse | null
}

const hasProgressed = (before: MatchStateResponse, after: MatchStateResponse) =>
  after.total_visits !== before.total_visits || after.status !== before.status

export default function RefereePage() {
  const matchId = Number(useParams<{ matchId: string }>().matchId)
  const navigate = useNavigate()
  const { lastEvent } = useWebSocket('match', matchId)

  const [data, setData] = useState<MatchData | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [error, setError] = useState<PageError | null>(null)
  const [busy, setBusy] = useState(false)
  const [isLegDone, setIsLegDone] = useState(false)
  const [isLeaving, setIsLeaving] = useState(false)
  const busyRef = useRef(false)
  const latestLoad = useRef(0)

  // Only the newest answer counts, because events and own actions both load.
  const load = useCallback(async (): Promise<MatchStateResponse> => {
    latestLoad.current += 1
    const ownLoad = latestLoad.current
    const [match, state, players] = await Promise.all([
      getMatch(matchId),
      getMatchState(matchId),
      getPlayers(),
    ])
    if (ownLoad === latestLoad.current) {
      setData({ match, state, players: new Map(players.map((p) => [p.id, p])) })
      setLoadFailed(false)
    }
    return state
  }, [matchId])

  // Events only signal a change; the server is the single source of truth.
  useEffect(() => {
    load().catch(() => setLoadFailed(true))
  }, [load, lastEvent])

  const sendDarts = usePendingDarts(matchId, data?.state.total_visits ?? 0)

  if (data === null) {
    return loadFailed ? (
      <div className="mobile-error" role="alert">
        <p>Das Match konnte nicht geladen werden.</p>
        <button type="button" onClick={() => void load().catch(() => setLoadFailed(true))}>
          Erneut versuchen
        </button>
      </div>
    ) : (
      <p className="mobile-hint">Lädt…</p>
    )
  }

  const { match, state, players } = data

  if (state.referee_id !== getStoredPlayerId()) {
    return (
      <div className="referee-step">
        <p className="referee-result">
          {state.referee_name !== null
            ? `${state.referee_name} ist jetzt Schiedsrichter.`
            : 'Du bist nicht mehr Schiedsrichter.'}
        </p>
        <Link to="/mobile/spiele" className="referee-link">
          Zu den Spielen
        </Link>
      </div>
    )
  }

  const showError = (err: unknown) =>
    setError({ text: errorText(err), sentIn: err instanceof TypeError ? state : null })

  // Once the match has moved on, "try again" would lead to a second entry.
  const visibleError =
    error !== null && (error.sentIn === null || !hasProgressed(error.sentIn, state))
      ? error.text
      : null

  /** Runs one action at a time and returns the new state, or null if it failed. */
  const run = async (action: () => Promise<void>): Promise<MatchStateResponse | null> => {
    if (busyRef.current) return null
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
      return await load()
    } catch (err) {
      const next = await load().catch(() => null)
      // The answer got lost, but the server has saved the action.
      if (err instanceof TypeError && next !== null && hasProgressed(state, next)) {
        return next
      }
      showError(err)
      return null
    } finally {
      busyRef.current = false
      setBusy(false)
    }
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

  const leave = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await releaseReferee(matchId)
      navigate('/mobile/spiele')
    } catch (err) {
      showError(err)
      busyRef.current = false
      setBusy(false)
      load().catch(() => undefined)
    }
  }

  const undoButton = state.total_visits > 0 && (
    <button type="button" onClick={() => void undo()} disabled={busy}>
      ↩ Letzten Wurf korrigieren
    </button>
  )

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
            onClick={() => void leave()}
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
        onDartsChange={(darts) =>
          sendDarts(darts.map(({ label, value }) => ({ label, value })))
        }
        onConfirm={(darts) => void confirm(darts)}
      />
    )
  }

  return (
    <div className="referee-page">
      {visibleError !== null && (
        <p className="referee-error" role="alert">
          {visibleError}
        </p>
      )}
      {renderStep()}
      <div className="referee-footer">
        {isLeaving ? (
          <>
            <button type="button" onClick={() => setIsLeaving(false)}>
              Abbrechen
            </button>
            <button type="button" onClick={() => void leave()} disabled={busy}>
              Ja, abgeben
            </button>
          </>
        ) : (
          <>
            {undoButton}
            {state.status !== 'finished' && (
              <button type="button" onClick={() => setIsLeaving(true)}>
                Schiedsrichter abgeben
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
