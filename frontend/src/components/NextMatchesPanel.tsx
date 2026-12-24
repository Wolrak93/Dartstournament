import { useEffect, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { getNextMatches, getRumble, playerPhotoUrl } from '../api/client'
import type { BettingMatch, BettingRumble, MatchRead, Player, RumbleState } from '../api/types'
import { useBetting } from '../hooks/useBetting'
import type { WsEvent } from '../hooks/useWebSocket'
import { formatStake } from '../utils/money'
import RumbleCard from './RumbleCard'
import './NextMatchesPanel.css'

interface NextMatchesPanelProps {
  tournamentId: number
  playerMap: Record<number, Player>
  lastWsEvent: WsEvent | null
}

const ROUND_LABELS: Record<string, string> = {
  vorrunde: 'Vorrunde',
  ko: 'KO-Runde',
  lightning: 'Lightning',
}

function roundLabel(match: MatchRead): string {
  // Round 3 holds the final, the only match with legs. Older tournaments have a
  // third-place match as well.
  if (match.round_type === 'ko' && match.round_number === 3) {
    return match.legs_to_win > 1 ? 'Finale' : 'Spiel um Platz 3'
  }
  return `${ROUND_LABELS[match.round_type] ?? match.round_type} · Runde ${match.round_number}`
}

function matchLink(match: MatchRead): string {
  if (match.status === 'in_progress') return `/score/${match.id}`
  if (
    match.status === 'pending' &&
    (match.round_type === 'ko' || match.round_type === 'lightning')
  )
    return `/walkon/${match.id}`
  return `/bull-throw/${match.id}`
}

interface PlayerSlotProps {
  id: number
  playerMap: Record<number, Player>
}

function PlayerSlot({ id, playerMap }: PlayerSlotProps) {
  const player = playerMap[id]
  return (
    <div className="nm-player">
      {player?.photo_path != null ? (
        <img
          src={playerPhotoUrl(player.photo_path)}
          alt={player.name}
          className="nm-photo"
        />
      ) : (
        <div className="nm-photo nm-photo--placeholder">
          {player?.name?.[0]?.toUpperCase() ?? '?'}
        </div>
      )}
      <span className="nm-player-name">{player?.name ?? `#${id}`}</span>
    </div>
  )
}

/** Size of the pot, as long as bets can still be placed. */
function Pot({ betting }: { betting?: BettingMatch | BettingRumble | null }) {
  if (!betting?.is_open) return null
  return (
    <span className="nm-pot">
      {`Topf ${formatStake(betting.pot)} · ${betting.bet_count} ${betting.bet_count === 1 ? 'Wette' : 'Wetten'}`}
    </span>
  )
}

interface MatchCardProps {
  match: MatchRead
  playerMap: Record<number, Player>
  betting?: BettingMatch
}

function MatchCard({ match, playerMap, betting }: MatchCardProps) {
  const isDoubles = match.player3_id !== null && match.player4_id !== null
  const isActive = match.status === 'in_progress'

  return (
    <div className={`nm-card${isActive ? ' nm-card--active' : ''}`}>
      <div className="nm-card-header">
        <span className="nm-round-label" data-testid="nm-round-label">
          {roundLabel(match)}
        </span>
        <Pot betting={betting} />
      </div>

      <div className="nm-matchup">
        <div className="nm-team">
          <PlayerSlot id={match.player1_id} playerMap={playerMap} />
          {isDoubles && match.player3_id !== null && (
            <PlayerSlot id={match.player3_id} playerMap={playerMap} />
          )}
        </div>

        <div className="nm-vs">VS</div>

        <div className="nm-team">
          <PlayerSlot id={match.player2_id} playerMap={playerMap} />
          {isDoubles && match.player4_id !== null && (
            <PlayerSlot id={match.player4_id} playerMap={playerMap} />
          )}
        </div>
      </div>

      <div className="nm-card-footer">
        <Link
          to={matchLink(match)}
          className={`nm-start-btn${isActive ? ' nm-start-btn--active' : ''}`}
        >
          {isActive ? 'Fortsetzen' : 'Starten'}
        </Link>
      </div>
    </div>
  )
}

interface RumbleEntryProps {
  rumble: RumbleState
  betting?: BettingRumble | null
}

function RumbleEntry({ rumble, betting }: RumbleEntryProps) {
  const isActive = rumble.status === 'in_progress'
  return (
    <div className={`nm-card${isActive ? ' nm-card--active' : ''}`}>
      <div className="nm-card-header">
        <span className="nm-round-label" data-testid="nm-round-label">
          Rumble
        </span>
        <Pot betting={betting} />
      </div>
      <RumbleCard state={rumble} />
      <div className="nm-card-footer">
        <Link
          to={`/rumble/${rumble.rumble_id}`}
          className={`nm-start-btn${isActive ? ' nm-start-btn--active' : ''}`}
        >
          {isActive ? 'Fortsetzen' : 'Starten'}
        </Link>
      </div>
    </div>
  )
}

export default function NextMatchesPanel({
  tournamentId,
  playerMap,
  lastWsEvent,
}: NextMatchesPanelProps) {
  const [matches, setMatches] = useState<MatchRead[]>([])
  const [rumble, setRumble] = useState<RumbleState | null>(null)
  const overview = useBetting(tournamentId, lastWsEvent)

  const loadMatches = useCallback(() => {
    getNextMatches(tournamentId)
      .then(setMatches)
      .catch(() => setMatches([]))
    getRumble(tournamentId)
      .then(setRumble)
      .catch(() => undefined) // keeps the last known state
  }, [tournamentId])

  useEffect(() => {
    loadMatches()
  }, [loadMatches])

  useEffect(() => {
    if (
      lastWsEvent?.type === 'standings_update' ||
      lastWsEvent?.type === 'bracket_update' ||
      lastWsEvent?.type === 'match_finished' ||
      lastWsEvent?.type === 'rumble_update'
    ) {
      loadMatches()
    }
  }, [lastWsEvent, loadMatches])

  const openRumble = rumble !== null && rumble.status !== 'finished' ? rumble : null

  if (matches.length === 0 && openRumble === null) {
    return (
      <div className="nm-panel">
        <h2 className="nm-title">Nächste Matches</h2>
        <p className="nm-empty">Keine ausstehenden Matches.</p>
      </div>
    )
  }

  // The Rumble is meant to be played right before the final.
  const isFinal = (match: MatchRead) => match.round_type === 'ko' && match.round_number === 3
  const beforeRumble = matches.filter((match) => !isFinal(match))
  const afterRumble = matches.filter(isFinal)
  const renderMatch = (match: MatchRead) => (
    <li key={match.id}>
      <MatchCard
        match={match}
        playerMap={playerMap}
        betting={overview?.matches.find((entry) => entry.match_id === match.id)}
      />
    </li>
  )

  return (
    <div className="nm-panel">
      <h2 className="nm-title">Nächste Matches</h2>
      <ul className="nm-list">
        {beforeRumble.map(renderMatch)}
        {openRumble !== null && (
          <li key="rumble">
            <RumbleEntry rumble={openRumble} betting={overview?.rumble} />
          </li>
        )}
        {afterRumble.map(renderMatch)}
      </ul>
    </div>
  )
}
