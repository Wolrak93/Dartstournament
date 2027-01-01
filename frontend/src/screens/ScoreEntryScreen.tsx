import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  endRefereeRole,
  getMatch,
  getMatchState,
  getMatchVisits,
  getPlayers,
  recordVisit,
  undoLastVisit,
} from '../api/client'
import type {
  MatchRead,
  MatchStateResponse,
  PendingDart,
  Player,
  RoundType,
  SpecialEventItem,
  VisitHistoryItem,
  VisitResponse,
} from '../api/types'
import CameraFieldSelector from '../camera/CameraFieldSelector'
import ElsewhereBar from '../camera/ElsewhereBar'
import { useCameraEntry } from '../camera/useCameraEntry'
import { useOpenLeg } from '../camera/useOpenLeg'
import DartFieldSelector from '../components/DartFieldSelector'
import RefereeBar from '../components/RefereeBar'
import { SingleOutPopup } from '../components/SingleOutPopup'
import { SpecialEventPopup } from '../components/SpecialEventPopup'
import { useAudio } from '../hooks/useAudio'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import { currentCheckoutText, currentFinishText } from '../utils/checkout'
import { toVisitRequest, type DartField } from '../utils/dartFields'
import './ScoreEntryScreen.css'

// ---------------------------------------------------------------------------
// Single-out thresholds per round type
// ---------------------------------------------------------------------------

const SINGLE_OUT_VISIT: Record<string, number> = {
  vorrunde: 15,
  ko: 25,
  lightning: 1,
}

function roundLabel(roundType: RoundType, roundNumber: number): string {
  switch (roundType) {
    case 'vorrunde':
      return `Vorrunde — Runde ${String(roundNumber)}`
    case 'ko':
      return 'KO-Runde'
    case 'lightning':
      return 'Nebenrunde'
    default:
      return `Runde ${String(roundNumber)}`
  }
}

function formatLegs(legs: number): string {
  return legs === 1 ? '1 Leg' : `${String(legs)} Legs`
}

function formatAvg(avg: number): string {
  return avg.toFixed(2)
}

/** Marks the announcement of Single-Out in the popup queue. */
const SINGLE_OUT = 'single_out'

/** Result of a visit, either from an own request or from the referee's phone. */
type VisitResult = Pick<
  VisitResponse,
  | 'player_id'
  | 'total'
  | 'is_bust'
  | 'leg_finished'
  | 'match_finished'
  | 'winner_id'
  | 'special_events'
>

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

export default function ScoreEntryScreen() {
  const { matchId } = useParams<{ matchId: string }>()
  const navigate = useNavigate()
  const id = matchId ? parseInt(matchId, 10) : 0

  // ---- data state ----
  const [match, setMatch] = useState<MatchRead | null>(null)
  const [matchState, setMatchState] = useState<MatchStateResponse | null>(null)
  const [playerMap, setPlayerMap] = useState<Map<number, Player>>(new Map())
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // ---- visit history ----
  const [visitHistory, setVisitHistory] = useState<VisitHistoryItem[]>([])
  const [undoing, setUndoing] = useState(false)

  // ---- submission state ----
  const [submitting, setSubmitting] = useState(false)

  // ---- pending darts (entered but not yet committed) ----
  const [pendingDartTotal, setPendingDartTotal] = useState(0)
  const [pendingDartCount, setPendingDartCount] = useState(0)
  // The same for darts entered on the referee's phone
  const [phoneDarts, setPhoneDarts] = useState<PendingDart[]>([])

  // ---- overlays ----
  const [matchFinished, setMatchFinished] = useState(false)
  const [winnerId, setWinnerId] = useState<number | null>(null)
  // Winner of the leg that just ended, until the referee starts the next leg.
  const [legWinnerId, setLegWinnerId] = useState<number | null>(null)

  // ---- popup queue (special events and the start of Single-Out) ----
  // popupKey increments on each dequeue so that the popup component remounts
  // for every new event, ensuring displayValue resets to 0 without a setState-in-effect.
  const [popupQueue, setPopupQueue] = useState<(SpecialEventItem | typeof SINGLE_OUT)[]>([])
  const [popupKey, setPopupKey] = useState(0)
  // True from the announcement until a correction or a new leg leads back to Double-Out
  const singleOutAnnounced = useRef(false)

  // ---- audio ----
  const { playScore, playBust, playWin, playGameOn, stop: stopAudio } = useAudio()
  const gameOnPlayedRef = useRef(false)

  // ---------------------------------------------------------------------------
  // Data loading
  // ---------------------------------------------------------------------------

  // Events and own actions both load; an older answer never replaces a newer one.
  const loadCounter = useRef(0)
  const shownLoad = useRef(0)

  const reload = useCallback((): Promise<MatchStateResponse> => {
    loadCounter.current += 1
    const ownLoad = loadCounter.current
    return Promise.all([getMatch(id), getMatchState(id), getMatchVisits(id)]).then(
      ([matchData, state, visits]) => {
        if (ownLoad > shownLoad.current) {
          shownLoad.current = ownLoad
          setMatch(matchData)
          setMatchState(state)
          setVisitHistory(visits)
          // The end of the match changes nothing: its last visit may still be corrected.
          if (state.status === 'in_progress') {
            if (state.single_out_mode && !singleOutAnnounced.current) {
              setPopupQueue((prev) => [...prev, SINGLE_OUT])
            }
            singleOutAnnounced.current = state.single_out_mode
          }
          if (state.status === 'finished' && matchData.winner_id != null) {
            setMatchFinished(true)
            setWinnerId(matchData.winner_id)
          }
        }
        return state
      },
    )
  }, [id])

  // Play game-on jingle once when the screen is opened (in_progress, not already finished)
  const onOpened = useEffectEvent((state: MatchStateResponse) => {
    if (state.status === 'in_progress' && !gameOnPlayedRef.current) {
      gameOnPlayedRef.current = true
      playGameOn()
    }
  })

  useEffect(() => {
    if (!id) return
    reload()
      .then((state) => onOpened(state))
      .catch((err: unknown) => {
        setLoadError(err instanceof Error ? err.message : 'Fehler beim Laden')
      })
    getPlayers()
      .then((list) => setPlayerMap(new Map(list.map((p) => [p.id, p]))))
      .catch(() => setError('Die Namen der Spieler konnten nicht geladen werden.'))
  }, [id, reload])

  // ---------------------------------------------------------------------------
  // Results and WebSocket events
  // ---------------------------------------------------------------------------

  /** Music of the winner, only at the end of a KO match. */
  function winnerSong(visit: VisitResult): string | null {
    if (!visit.match_finished || visit.winner_id === null || match?.round_type !== 'ko') return null
    return playerMap.get(visit.winner_id)?.music_path ?? null
  }

  function announceVisit(visit: VisitResult) {
    if (visit.leg_finished) {
      playWin(winnerSong(visit))
    } else if (visit.is_bust) {
      playBust()
    } else {
      playScore(visit.total)
    }
    if (visit.special_events.length > 0) {
      setPopupQueue((prev) => [...prev, ...visit.special_events])
    }
    if (visit.match_finished) {
      setMatchFinished(true)
      setWinnerId(visit.winner_id)
    }
  }

  function showNextPopup() {
    setPopupQueue((prev) => prev.slice(1))
    setPopupKey((k) => k + 1)
  }

  function reopenMatch() {
    // Every new connection leads here as well and must not cut off "Game on".
    if (matchFinished) stopAudio()
    setMatchFinished(false)
    setWinnerId(null)
  }

  // A failed reload keeps the last known state; the next event loads again.
  async function handleEvent(event: WsEvent): Promise<void> {
    switch (event.type) {
      case 'score_update': {
        const visit = event.data as VisitResult & { source: 'phone' | 'laptop' }
        setPhoneDarts([])
        // Own visits are announced with the answer to the request.
        if (visit.source === 'phone') announceVisit(visit)
        await reload()
        if (visit.source === 'phone' && visit.leg_finished && !visit.match_finished) {
          setLegWinnerId(visit.player_id)
        }
        break
      }
      case 'darts_pending':
        setPhoneDarts((event.data as { darts: PendingDart[] }).darts)
        // The referee has started the next leg.
        if (legWinnerId !== null) handleNextLeg()
        break
      case 'visit_undone':
        setPhoneDarts([])
        setLegWinnerId(null)
        reopenMatch()
        await reload()
        break
      case 'referee_update': {
        const { referee_id: refereeId, released_by: releasedBy } = event.data as {
          referee_id: number | null
          released_by: 'phone' | 'laptop' | null
        }
        setPhoneDarts([])
        if (matchFinished && refereeId === null && releasedBy === 'phone') {
          handleNextMatch()
        } else {
          await reload()
        }
        break
      }
      // Sent on every (re)connect as well, so that missed events are caught up.
      case 'match_state': {
        const state = await reload()
        if (state.status === 'in_progress') reopenMatch()
        break
      }
      // A player changed the throw profile; darts already entered are kept.
      case 'checkout_update':
      case 'match_finished':
        await reload()
        break
      default:
    }
  }

  useWebSocket('match', id, (event) => {
    handleEvent(event).catch(() => undefined)
  })

  // Reset pending darts when the active player changes or the entry moves to the phone.
  // Not in an effect: it would run after the one that reports the camera darts.
  const pendingOwner = `${matchState?.current_player_id} ${matchState?.referee_id}`
  const [resetFor, setResetFor] = useState(pendingOwner)
  if (resetFor !== pendingOwner) {
    setResetFor(pendingOwner)
    setPendingDartTotal(0)
    setPendingDartCount(0)
  }

  const isEntering =
    match !== null &&
    matchState !== null &&
    matchState.referee_id === null &&
    matchState.status === 'in_progress' &&
    !matchFinished &&
    legWinnerId === null
  const camera = useCameraEntry(
    useOpenLeg(
      isEntering
        ? {
            game: `match:${match.id}`,
            leg: matchState.current_leg,
            visit: matchState.total_visits,
          }
        : null,
      submitting || undoing,
    ),
  )

  // ---------------------------------------------------------------------------
  // Derived values
  // ---------------------------------------------------------------------------

  const team1Ids: number[] = match
    ? [match.player1_id, match.player3_id].filter((x): x is number => x != null)
    : []
  const team2Ids: number[] = match
    ? [match.player2_id, match.player4_id].filter((x): x is number => x != null)
    : []

  const activePlayerId: number | null = matchState?.current_player_id ?? null

  // With a referee on the phone, this screen only displays the match.
  const hasReferee = matchState?.referee_id != null
  const shownTotal = hasReferee
    ? phoneDarts.reduce((sum, dart) => sum + dart.value, 0)
    : pendingDartTotal
  const shownCount = hasReferee ? phoneDarts.length : pendingDartCount

  // Single-Out threshold
  const roundType = match?.round_type ?? 'vorrunde'
  const singleOutThreshold = SINGLE_OUT_VISIT[roundType] ?? 15

  // Use the server-authoritative flag for the active player's current single-out state.
  const showSingleOutBanner = !matchFinished && matchState != null && matchState.single_out_mode

  // Per-player visit count lookup
  function visitCountForPlayer(playerId: number): number {
    if (!matchState) return 0
    if (playerId === match?.player1_id) return matchState.visit_count_p1
    if (playerId === match?.player2_id) return matchState.visit_count_p2
    if (playerId === match?.player3_id) return matchState.visit_count_p3 ?? 0
    if (playerId === match?.player4_id) return matchState.visit_count_p4 ?? 0
    return 0
  }

  // Combined visit count for an entire team (sum of all members)
  function teamVisitCount(teamIds: number[]): number {
    return teamIds.reduce((sum, pid) => sum + visitCountForPlayer(pid), 0)
  }

  // True when a team's combined visits have reached the Single-Out threshold.
  // Backend uses visit_number > threshold (strict), so done >= threshold activates SO.
  function playerSingleOutActive(playerId: number): boolean {
    if (roundType === 'lightning') return true
    const teamIds = team1Ids.includes(playerId) ? team1Ids : team2Ids
    return teamVisitCount(teamIds) >= singleOutThreshold
  }

  // Header countdown badge for the active team when single-out is not yet active
  const activeTeamIds =
    activePlayerId != null
      ? team1Ids.includes(activePlayerId)
        ? team1Ids
        : team2Ids
      : []
  const activeTeamVisitsDone =
    activePlayerId != null ? teamVisitCount(activeTeamIds) : null
  const showSingleOutCountdown =
    !matchFinished &&
    matchState != null &&
    !matchState.single_out_mode &&
    roundType !== 'lightning' &&
    activePlayerId != null

  // Both suggestions follow the darts that are entered mid-visit. Without a text, the
  // lines keep their place.
  function renderSuggestions(isThrowing: boolean, remaining: number) {
    if (!matchState || matchFinished) return null
    const pending = { total: shownTotal, count: shownCount }
    const checkout = isThrowing ? currentCheckoutText(matchState, remaining, pending) : null
    const finish = isThrowing ? currentFinishText(matchState, remaining, pending) : null
    return (
      <div className="score-suggestions">
        <div
          className="score-checkout"
          style={{ visibility: checkout !== null ? 'visible' : 'hidden' }}
        >
          {checkout ?? '\u00A0'}
        </div>
        <div className="score-finish" style={{ visibility: finish !== null ? 'visible' : 'hidden' }}>
          {finish ?? '\u00A0'}
        </div>
      </div>
    )
  }

  // Per-player average lookup
  function playerAvg(playerId: number | null): number {
    if (!matchState || playerId == null) return 0
    if (playerId === match?.player1_id) return matchState.avg_p1
    if (playerId === match?.player2_id) return matchState.avg_p2
    if (playerId === match?.player3_id) return matchState.avg_p3 ?? 0
    if (playerId === match?.player4_id) return matchState.avg_p4 ?? 0
    return 0
  }

  // ---------------------------------------------------------------------------
  // Confirm handler
  // ---------------------------------------------------------------------------

  async function handleConfirm(darts: (DartField | null)[]) {
    if (!matchId || !activePlayerId) return

    setSubmitting(true)
    // With the cameras, the darts stay after an error and can be sent again. The number of
    // visits prevents a second visit if only the answer was lost.
    if (camera.isOn) setError(null)
    const knownVisits = camera.isOn ? matchState?.total_visits : undefined

    try {
      const res: VisitResponse = await recordVisit(
        parseInt(matchId, 10),
        toVisitRequest(darts, activePlayerId, knownVisits),
      )

      // Populated directly from the REST response, not from the WebSocket event:
      // so it works even without a connection.
      announceVisit(res)
      await reload()
      if (res.leg_finished && !res.match_finished) {
        setLegWinnerId(res.player_id)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Speichern')
      // The answer may have been lost although the visit was saved.
      if (camera.isOn) reload().catch(() => undefined)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUndo() {
    if (!matchId || undoing) return
    setUndoing(true)
    setError(null)
    try {
      await undoLastVisit(parseInt(matchId, 10))
      reopenMatch()
      setLegWinnerId(null)
      await reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Undo fehlgeschlagen')
    } finally {
      setUndoing(false)
    }
  }

  // ---------------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------------

  function handleNextLeg() {
    setLegWinnerId(null)
    playGameOn()
  }

  function handleNextMatch() {
    navigate(roundType === 'vorrunde' ? '/standings' : '/bracket')
  }

  // ---------------------------------------------------------------------------
  // Render guards
  // ---------------------------------------------------------------------------

  if (!match || !matchState) {
    return loadError !== null ? (
      <div className="score-loading score-error-page" role="alert">
        {loadError}
      </div>
    ) : (
      <div className="score-loading">Lade...</div>
    )
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  // Winning team: all players on the same side as winner_id
  const winnerTeamIds: number[] =
    winnerId == null
      ? []
      : team1Ids.includes(winnerId)
        ? team1Ids
        : team2Ids
  const winnerTeamNames = winnerTeamIds.map((pid) => playerMap.get(pid)?.name ?? '—').join(' & ')

  // Only the final is played over several legs.
  const hasLegs = matchState.legs_to_win > 1

  const refereeBar = hasReferee && (
    <RefereeBar
      refereeName={matchState.referee_name ?? '—'}
      onTakeOver={() => endRefereeRole(id)}
      onReleased={() => {
        reload().catch(() => undefined)
      }}
    />
  )

  const entryProps = {
    onConfirm: (darts: (DartField | null)[]) => void handleConfirm(darts),
    onDartsChange: (total: number, count: number) => {
      setPendingDartTotal(total)
      setPendingDartCount(count)
    },
    disabled: submitting || undoing || activePlayerId == null || popupQueue.length > 0,
  }

  const isTeam1Active =
    activePlayerId != null && team1Ids.includes(activePlayerId)

  return (
    <div className="score-screen">
      {/* ---- header ---- */}
      <div className="score-header">
        <span className="score-round-label">
          {hasLegs
            ? `Finale — Leg ${String(matchState.current_leg)}`
            : roundLabel(match.round_type, match.round_number)}
        </span>
        {showSingleOutBanner && (
          <span className="score-single-out-badge score-single-out-badge--active" role="alert">
            ✓ Single-Out aktiv
          </span>
        )}
        {showSingleOutCountdown && activeTeamVisitsDone != null && (
          <span className="score-single-out-badge score-single-out-badge--countdown">
            Single-Out: {activeTeamVisitsDone}&thinsp;/&thinsp;{singleOutThreshold}
          </span>
        )}
      </div>

      {/* ---- score panels ---- */}
      <div className={`score-panels${hasReferee ? ' score-panels--large' : ''}`}>
        {/* Team 1 */}
        <div
          className={`score-team${team1Ids.includes(activePlayerId ?? -1) ? ' score-team--active' : ''}`}
        >
          <div className="score-team-players">
            {team1Ids.map((pid) => (
              <div
                key={pid}
                className={`score-player-row${pid === activePlayerId ? ' score-player-row--active' : ''}`}
              >
                {pid === activePlayerId && <span className="score-active-arrow">{'>'}</span>}
                <span className="score-player-name">{playerMap.get(pid)?.name ?? '—'}</span>
                <span className="score-player-avg">{formatAvg(playerAvg(pid))}</span>
                {!matchFinished && (
                  <span className={`score-so-badge${playerSingleOutActive(pid) ? ' score-so-badge--active' : ''}`}>
                    {playerSingleOutActive(pid)
                      ? '✓ SO'
                      : `${teamVisitCount(team1Ids.includes(pid) ? team1Ids : team2Ids)}\u2009/\u2009${singleOutThreshold}`}
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className="score-remaining">
            {String(matchState.remaining_p1)}
            {shownTotal > 0 && team1Ids.includes(activePlayerId ?? -1) && (
              <span className="score-last-visit">({matchState.remaining_p1 - shownTotal})</span>
            )}
          </div>
          {renderSuggestions(isTeam1Active, matchState.remaining_p1)}
        </div>

        {hasLegs ? (
          <div className="score-vs score-vs--legs">
            <span className="score-legs">{`${String(matchState.legs_p1)} : ${String(matchState.legs_p2)}`}</span>
            <span className="score-legs-label">Legs</span>
          </div>
        ) : (
          <div className="score-vs">VS</div>
        )}

        {/* Team 2 */}
        <div
          className={`score-team${team2Ids.includes(activePlayerId ?? -1) ? ' score-team--active' : ''}`}
        >
          <div className="score-team-players">
            {team2Ids.map((pid) => (
              <div
                key={pid}
                className={`score-player-row${pid === activePlayerId ? ' score-player-row--active' : ''}`}
              >
                {pid === activePlayerId && <span className="score-active-arrow">{'>'}</span>}
                <span className="score-player-name">{playerMap.get(pid)?.name ?? '—'}</span>
                <span className="score-player-avg">{formatAvg(playerAvg(pid))}</span>
                {!matchFinished && (
                  <span className={`score-so-badge${playerSingleOutActive(pid) ? ' score-so-badge--active' : ''}`}>
                    {playerSingleOutActive(pid)
                      ? '✓ SO'
                      : `${teamVisitCount(team1Ids.includes(pid) ? team1Ids : team2Ids)}\u2009/\u2009${singleOutThreshold}`}
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className="score-remaining">
            {String(matchState.remaining_p2)}
            {shownTotal > 0 && team2Ids.includes(activePlayerId ?? -1) && (
              <span className="score-last-visit">({matchState.remaining_p2 - shownTotal})</span>
            )}
          </div>
          {renderSuggestions(!isTeam1Active && activePlayerId != null, matchState.remaining_p2)}
        </div>
      </div>

      {/* ---- error ---- */}
      {error && (
        <p className="score-inline-error" role="alert">
          {error}
        </p>
      )}

      {/* ---- dart field selector ---- */}
      {!matchFinished && refereeBar && (
        <div className="phone-entry">
          <ol className="phone-darts" aria-label="Darts vom Handy">
            {[0, 1, 2].map((index) => (
              <li key={index}>{phoneDarts[index]?.label ?? '—'}</li>
            ))}
          </ol>
          {refereeBar}
        </div>
      )}
      {!matchFinished &&
        !hasReferee &&
        (camera.isOn ? (
          <CameraFieldSelector
            // Not the number alone: the popups beside it have numbers as keys, too
            key={`visit-${matchState.total_visits}`}
            camera={camera}
            {...entryProps}
          />
        ) : (
          <>
            <ElsewhereBar camera={camera} />
            <DartFieldSelector {...entryProps} />
          </>
        ))}

      {/* ---- undo button ---- */}
      {visitHistory.length > 0 && !matchFinished && !hasReferee && (
        <div className="score-undo-bar">
          <button
            type="button"
            className="score-undo-btn"
            onClick={() => void handleUndo()}
            disabled={undoing || submitting}
            aria-label="Letzten Wurf rückgängig"
          >
            {undoing ? '...' : '↩ Letzten Wurf korrigieren'}
          </button>
        </div>
      )}

      {/* ---- leg finished overlay ---- */}
      {legWinnerId !== null && !matchFinished && (
        <div className="score-overlay score-overlay--finished" role="dialog" aria-modal="true">
          <div className="score-overlay-content">
            <div className="score-overlay-winner-name">
              {`Leg ${String(matchState.current_leg - 1)} gewonnen: ${playerMap.get(legWinnerId)?.name ?? '—'}`}
            </div>
            <div className="score-overlay-legs">
              {`Stand ${String(matchState.legs_p1)} : ${String(matchState.legs_p2)}`}
            </div>
            {activePlayerId !== null && (
              <div className="score-overlay-sub">
                {`${playerMap.get(activePlayerId)?.name ?? '—'} beginnt Leg ${String(matchState.current_leg)}.`}
              </div>
            )}
            {refereeBar || (
              <>
                <button
                  className="score-btn score-btn--primary"
                  onClick={handleNextLeg}
                  type="button"
                >
                  {`Leg ${String(matchState.current_leg)} starten`}
                </button>
                <button
                  className="score-btn score-btn--undo"
                  onClick={() => void handleUndo()}
                  disabled={undoing}
                  type="button"
                >
                  {undoing ? '...' : '↩ Letzten Wurf korrigieren'}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ---- match finished overlay ---- */}
      {matchFinished && (
        <div className="score-overlay score-overlay--finished" role="dialog" aria-modal="true">
          <div className="score-overlay-content">
            <div className="score-overlay-title">Spiel beendet!</div>
            {winnerTeamNames.length > 0 && (
              <div className="score-overlay-winner">
                <div className="score-overlay-winner-name">Sieger: {winnerTeamNames}</div>
              </div>
            )}
            <div className="score-overlay-scores">
              <span className="score-overlay-score-entry">
                {team1Ids.map((pid) => playerMap.get(pid)?.name ?? '—').join(' & ')}:{' '}
                {hasLegs ? formatLegs(matchState.legs_p1) : `${String(matchState.remaining_p1)} Rest`}
              </span>
              <span className="score-overlay-score-entry">
                {team2Ids.map((pid) => playerMap.get(pid)?.name ?? '—').join(' & ')}:{' '}
                {hasLegs ? formatLegs(matchState.legs_p2) : `${String(matchState.remaining_p2)} Rest`}
              </span>
            </div>
            <button
              className="score-btn score-btn--primary"
              onClick={handleNextMatch}
              type="button"
            >
              Nächstes Match
            </button>
            {refereeBar || (
              <button
                className="score-btn score-btn--undo"
                onClick={() => void handleUndo()}
                disabled={undoing}
                type="button"
              >
                {undoing ? '...' : '↩ Letzten Wurf korrigieren'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ---- popup queue ---- */}
      {popupQueue.length > 0 &&
        (popupQueue[0] === SINGLE_OUT ? (
          <SingleOutPopup key={popupKey} onDone={showNextPopup} />
        ) : (
          <SpecialEventPopup key={popupKey} event={popupQueue[0]} onDone={showNextPopup} />
        ))}

      {/* Placeholder hook point for Task 18 (audio) */}
    </div>
  )
}
