import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  claimReferee,
  claimRumbleReferee,
  getMatchState,
  getMobileMatches,
} from '../../api/client'
import type {
  MatchStateResponse,
  MatchStatus,
  MobileLiveMatch,
  MobileMatchesResponse,
  MobileRumble,
  MobileUpcomingMatch,
  RoundType,
} from '../../api/types'
import { useWebSocket } from '../../hooks/useWebSocket'
import { errorText } from '../errorText'
import { getStoredPlayerId } from '../mobileAuth'
import RumbleLive from '../RumbleLive'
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
  refereeId: number | null
  refereeName: string | null
  /** Whether the logged-in person could take the role now. */
  canReferee: boolean
  entryPath: string
  onClaim: () => Promise<void>
  /** Called if the role could not be taken, because the list is outdated then. */
  onOutdated: () => void
}

/** Shows the referee of a game and lets players volunteer. */
function RefereeLine({
  refereeId,
  refereeName,
  canReferee,
  entryPath,
  onClaim,
  onOutdated,
}: RefereeLineProps) {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const isOwn = refereeId !== null && refereeId === getStoredPlayerId()

  const claim = async () => {
    setBusy(true)
    setError(null)
    try {
      await onClaim()
      navigate(entryPath)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
      onOutdated()
    }
  }

  if (refereeName === null && !canReferee && error === null) return null

  return (
    <div className="referee-line">
      {refereeName !== null && <span>{`Schiedsrichter: ${refereeName}`}</span>}
      {isOwn && <Link to={entryPath}>Zur Eingabe</Link>}
      {canReferee && (
        <button type="button" onClick={() => void claim()} disabled={busy}>
          {refereeId === null ? 'Ich bin Schiedsrichter' : 'Übernehmen'}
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

interface MatchRefereeLineProps {
  match: MobileLiveMatch | MobileUpcomingMatch
  onOutdated: () => void
}

function MatchRefereeLine({ match, onOutdated }: MatchRefereeLineProps) {
  return (
    <RefereeLine
      refereeId={match.referee_id}
      refereeName={match.referee_name}
      canReferee={match.can_referee}
      entryPath={`/mobile/schiedsrichter/${match.match_id}`}
      onClaim={() => claimReferee(match.match_id)}
      onOutdated={onOutdated}
    />
  )
}

interface RumbleRefereeLineProps {
  rumble: MobileRumble
  onOutdated: () => void
}

function RumbleRefereeLine({ rumble, onOutdated }: RumbleRefereeLineProps) {
  const { rumble_id: rumbleId, referee_id: refereeId, referee_name: refereeName } = rumble.state
  return (
    <RefereeLine
      refereeId={refereeId}
      refereeName={refereeName}
      canReferee={rumble.can_referee}
      entryPath={`/mobile/rumble/${rumbleId}`}
      onClaim={() => claimRumbleReferee(rumbleId)}
      onOutdated={onOutdated}
    />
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
      <MatchRefereeLine match={match} onOutdated={onOutdated} />
    </div>
  )
}

function CompletedRow({ title, winner }: { title: string; winner: string }) {
  return (
    <li className="mobile-row">
      <span>{title}</span>
      <span className="mobile-row-winner">
        <span aria-hidden="true">🏆 </span>
        <span>{winner}</span>
      </span>
    </li>
  )
}

function Games({ data, reload }: { data: MobileMatchesResponse; reload: () => void }) {
  const { live, upcoming, completed, rumble } = data
  const isRumble = (status: MatchStatus) => rumble !== null && rumble.state.status === status
  const nextRumble = isRumble('pending') ? rumble : null
  const liveRumble = isRumble('in_progress') ? rumble : null
  const rumbleWinner = isRumble('finished')
    ? rumble?.state.players.find((player) => player.player_id === rumble.state.winner_id)
    : undefined
  return (
    <>
      <section aria-label="Live">
        <h2 className="mobile-heading mobile-heading--live">Live</h2>
        {live.length === 0 && liveRumble === null && (
          <p className="mobile-hint">Gerade läuft kein Match.</p>
        )}
        {liveRumble !== null && (
          <div className="live-card">
            <p className="live-card-round">Rumble</p>
            <RumbleLive state={liveRumble.state} />
            <RumbleRefereeLine rumble={liveRumble} onOutdated={reload} />
          </div>
        )}
        {live.map((match) => (
          <LiveMatchCard key={match.match_id} match={match} onOutdated={reload} />
        ))}
      </section>
      {(upcoming.length > 0 || nextRumble !== null) && (
        <section aria-label="Nächste Matches">
          <h2 className="mobile-heading">Nächste Matches</h2>
          <ul className="mobile-list">
            {nextRumble !== null && (
              <li className="mobile-row upcoming-row">
                <span>Rumble</span>
                <span className="mobile-row-note">{`${nextRumble.state.players.length} Spieler`}</span>
                <span className="rumble-order">
                  {nextRumble.state.players.map((player) => player.name).join(', ')}
                </span>
                <RumbleRefereeLine rumble={nextRumble} onOutdated={reload} />
              </li>
            )}
            {upcoming.map((match) => (
              <li key={match.match_id} className="mobile-row upcoming-row">
                <span>{teamNames(match).join(' vs ')}</span>
                <span className="mobile-row-note">{ROUND_LABEL[match.round_type]}</span>
                <MatchRefereeLine match={match} onOutdated={reload} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {(completed.length > 0 || rumbleWinner !== undefined) && (
        <section aria-label="Abgeschlossen">
          <h2 className="mobile-heading">Abgeschlossen</h2>
          <ul className="mobile-list">
            {rumbleWinner !== undefined && (
              <CompletedRow title="Rumble" winner={rumbleWinner.name} />
            )}
            {[...completed].reverse().map((match) => (
              <CompletedRow
                key={match.match_id}
                title={teamNames(match).join(' vs ')}
                winner={match.winner_name}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

export default function SpielePage() {
  return (
    <TournamentData load={getMobileMatches} errorText="Spiele konnten nicht geladen werden.">
      {(data, reload) => <Games data={data} reload={reload} />}
    </TournamentData>
  )
}
