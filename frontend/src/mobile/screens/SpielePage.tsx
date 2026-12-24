import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { claimReferee, getMatchState, getMobileMatches } from '../../api/client'
import type {
  MatchStateResponse,
  MobileLiveMatch,
  MobileUpcomingMatch,
  RoundType,
} from '../../api/types'
import { useWebSocket } from '../../hooks/useWebSocket'
import { errorText } from '../errorText'
import { getStoredPlayerId } from '../mobileAuth'
import TournamentData from '../TournamentData'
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

interface RefereeLineProps {
  match: MobileLiveMatch | MobileUpcomingMatch
  /** Called if the role could not be taken, because the list is outdated then. */
  onOutdated: () => void
}

/** Shows the referee of a match and lets players volunteer. */
function RefereeLine({ match, onOutdated }: RefereeLineProps) {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const entryPath = `/mobile/schiedsrichter/${match.match_id}`
  const isOwn = match.referee_id !== null && match.referee_id === getStoredPlayerId()

  const claim = async () => {
    setBusy(true)
    setError(null)
    try {
      await claimReferee(match.match_id)
      navigate(entryPath)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
      onOutdated()
    }
  }

  if (match.referee_name === null && !match.can_referee && error === null) return null

  return (
    <div className="referee-line">
      {match.referee_name !== null && <span>{`Schiedsrichter: ${match.referee_name}`}</span>}
      {isOwn && <Link to={entryPath}>Zur Eingabe</Link>}
      {match.can_referee && (
        <button type="button" onClick={() => void claim()} disabled={busy}>
          {match.referee_id === null ? 'Ich bin Schiedsrichter' : 'Übernehmen'}
        </button>
      )}
      {error !== null && (
        <p className="referee-line-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function LiveMatchCard({ match, onOutdated }: { match: MobileLiveMatch; onOutdated: () => void }) {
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
  // Only the final is played over several legs.
  const hasLegs = state !== null && state.legs_to_win > 1
  const throwText = state !== null ? describeThrow(match, state) : null

  return (
    <div className="live-card">
      <p className="live-card-round">
        {hasLegs ? `Finale, Leg ${state.current_leg}` : ROUND_LABEL[match.round_type]}
      </p>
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
      {hasLegs && <p className="live-card-legs">{`Legs ${state.legs_p1} : ${state.legs_p2}`}</p>}
      {throwText !== null && <p className="live-card-throw">{throwText}</p>}
      <RefereeLine match={match} onOutdated={onOutdated} />
    </div>
  )
}

export default function SpielePage() {
  return (
    <TournamentData load={getMobileMatches} errorText="Spiele konnten nicht geladen werden.">
      {(data, reload) => (
        <>
          <section aria-label="Live">
            <h2 className="mobile-heading mobile-heading--live">Live</h2>
            {data.live.length === 0 && <p className="mobile-hint">Gerade läuft kein Match.</p>}
            {data.live.map((match) => (
              <LiveMatchCard key={match.match_id} match={match} onOutdated={reload} />
            ))}
          </section>
          {data.upcoming.length > 0 && (
            <section aria-label="Nächste Matches">
              <h2 className="mobile-heading">Nächste Matches</h2>
              <ul className="mobile-list">
                {data.upcoming.map((match) => (
                  <li key={match.match_id} className="mobile-row upcoming-row">
                    <span>{teamNames(match).join(' vs ')}</span>
                    <span className="mobile-row-note">{ROUND_LABEL[match.round_type]}</span>
                    <RefereeLine match={match} onOutdated={reload} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.completed.length > 0 && (
            <section aria-label="Abgeschlossen">
              <h2 className="mobile-heading">Abgeschlossen</h2>
              <ul className="mobile-list">
                {[...data.completed].reverse().map((match) => (
                  <li key={match.match_id} className="mobile-row">
                    <span>{teamNames(match).join(' vs ')}</span>
                    <span className="mobile-row-winner">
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
    </TournamentData>
  )
}
