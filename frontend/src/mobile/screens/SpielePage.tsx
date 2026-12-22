import { useCallback, useEffect, useRef, useState } from 'react'
import { getMatchState, getMobileMatches } from '../../api/client'
import type {
  MatchStateResponse,
  MobileLiveMatch,
  MobileMatchesResponse,
  RoundType,
} from '../../api/types'
import { useWebSocket } from '../../hooks/useWebSocket'
import './SpielePage.css'

const ROUND_LABEL: Record<RoundType, string> = {
  vorrunde: 'Vorrunde',
  ko: 'KO',
  lightning: 'Nebenrunde',
}

interface MatchNames {
  player1_name: string
  player2_name: string
  player3_name: string | null
  player4_name: string | null
}

// In doubles, player1 + player3 play against player2 + player4.
const teamNames = (match: MatchNames): [string, string] => {
  const join = (name: string, partner: string | null) =>
    partner !== null ? `${name} & ${partner}` : name
  return [
    join(match.player1_name, match.player3_name),
    join(match.player2_name, match.player4_name),
  ]
}

const describeThrow = (match: MobileLiveMatch, state: MatchStateResponse): string | null => {
  const currentId = state.current_player_id
  if (currentId === null) return null
  const names = new Map([
    [match.player1_id, match.player1_name],
    [match.player2_id, match.player2_name],
    [match.player3_id, match.player3_name],
    [match.player4_id, match.player4_name],
  ])
  const isTeam1 = currentId === match.player1_id || currentId === match.player3_id
  const teamVisits = isTeam1
    ? state.visit_count_p1 + (state.visit_count_p3 ?? 0)
    : state.visit_count_p2 + (state.visit_count_p4 ?? 0)
  return `Aufnahme ${teamVisits + 1}, ${names.get(currentId) ?? '?'} am Wurf`
}

function LiveMatchCard({ match }: { match: MobileLiveMatch }) {
  const { lastEvent } = useWebSocket('match', match.match_id)
  const [state, setState] = useState<MatchStateResponse | null>(null)

  // Events only signal a change; the state endpoint is the single source of truth.
  useEffect(() => {
    let cancelled = false
    getMatchState(match.match_id)
      .then((next) => {
        if (!cancelled) setState(next)
      })
      // Keep the last known score; the next event or reconnect loads again.
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [match.match_id, lastEvent])

  const [team1, team2] = teamNames(match)
  const throwText = state !== null ? describeThrow(match, state) : null

  return (
    <div className="live-card">
      <p className="live-card-round">{ROUND_LABEL[match.round_type]}</p>
      <div className="live-card-teams">
        <div className="live-card-team">
          <span className="live-card-name">{team1}</span>
          <span className="live-card-score">{state?.remaining_p1 ?? '–'}</span>
        </div>
        <span className="live-card-vs">vs</span>
        <div className="live-card-team">
          <span className="live-card-name">{team2}</span>
          <span className="live-card-score">{state?.remaining_p2 ?? '–'}</span>
        </div>
      </div>
      {throwText !== null && <p className="live-card-throw">{throwText}</p>}
    </div>
  )
}

// Separate component, so that a connection is only opened for an existing tournament.
function TournamentUpdates({
  tournamentId,
  onUpdate,
}: {
  tournamentId: number
  onUpdate: () => void
}) {
  const { lastEvent } = useWebSocket('tournament', tournamentId)

  useEffect(() => {
    if (lastEvent !== null) onUpdate()
  }, [lastEvent, onUpdate])

  return null
}

export default function SpielePage() {
  const [data, setData] = useState<MobileMatchesResponse | null>(null)
  const [failed, setFailed] = useState(false)
  const latestRequest = useRef(0)

  const load = useCallback(() => {
    latestRequest.current += 1
    const request = latestRequest.current
    getMobileMatches()
      .then((response) => {
        if (request !== latestRequest.current) return
        setData(response)
        setFailed(false)
      })
      .catch(() => {
        if (request === latestRequest.current) setFailed(true)
      })
  }, [])

  useEffect(() => {
    load()
  }, [load])

  return (
    <div className="spiele">
      {failed && (
        <div className="spiele-error" role="alert">
          <p>Spiele konnten nicht geladen werden.</p>
          <button type="button" onClick={load}>
            Erneut versuchen
          </button>
        </div>
      )}
      {data === null && !failed && <p className="spiele-hint">Lädt…</p>}
      {data !== null && data.tournament_id === null && (
        <p className="spiele-hint">Zurzeit gibt es kein aktives Turnier.</p>
      )}
      {data !== null && data.tournament_id !== null && (
        <>
          <TournamentUpdates tournamentId={data.tournament_id} onUpdate={load} />
          <section aria-label="Live">
            <h2 className="spiele-heading spiele-heading--live">Live</h2>
            {data.live.length === 0 && <p className="spiele-hint">Gerade läuft kein Match.</p>}
            {data.live.map((match) => (
              <LiveMatchCard key={match.match_id} match={match} />
            ))}
          </section>
          {data.upcoming.length > 0 && (
            <section aria-label="Nächste Matches">
              <h2 className="spiele-heading">Nächste Matches</h2>
              <ul className="spiele-list">
                {data.upcoming.map((match) => (
                  <li key={match.match_id} className="spiele-row">
                    <span>{teamNames(match).join(' vs ')}</span>
                    <span className="spiele-row-round">{ROUND_LABEL[match.round_type]}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.completed.length > 0 && (
            <section aria-label="Abgeschlossen">
              <h2 className="spiele-heading">Abgeschlossen</h2>
              <ul className="spiele-list">
                {[...data.completed].reverse().map((match) => (
                  <li key={match.match_id} className="spiele-row">
                    <span>{teamNames(match).join(' vs ')}</span>
                    <span className="spiele-row-winner">
                      <span aria-hidden="true">🏆 </span>
                      <span>{match.winner_name}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}
