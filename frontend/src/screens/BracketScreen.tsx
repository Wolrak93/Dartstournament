import { useEffect, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { useTournament } from '../contexts/TournamentContext'
import { useOpenRefereedMatch } from '../hooks/useOpenRefereedMatch'
import { useWebSocket } from '../hooks/useWebSocket'
import { getKOBracket, getPlayers, getRumble, playerPhotoUrl, startNextKORound } from '../api/client'
import type { KOBracketResponse, KOMatchupRead, Player, RumbleState } from '../api/types'
import NavBar from '../components/NavBar'
import Podium from '../components/Podium'
import RumbleCard from '../components/RumbleCard'
import './overview.css'
import './BracketScreen.css'

function resolvePlayerName(id: number | null, playerMap: Record<number, Player>): string {
  if (id === null) return 'TBD'
  return playerMap[id]?.name ?? `#${id}`
}

interface BracketMatchProps {
  match: KOMatchupRead
  playerMap: Record<number, Player>
}

function BracketPlayer({
  playerId,
  isWinner,
  playerMap,
}: {
  playerId: number
  isWinner: boolean
  playerMap: Record<number, Player>
}) {
  const player = playerMap[playerId]
  const name = resolvePlayerName(playerId, playerMap)
  return (
    <div className={`bracket-player${isWinner ? ' bracket-player--winner' : ''}`}>
      {player?.photo_path != null && (
        <img
          className="bracket-player-photo"
          src={playerPhotoUrl(player.photo_path)}
          alt={name}
        />
      )}
      <span className="bracket-player-name">{name}</span>
    </div>
  )
}

function BracketMatch({ match, playerMap }: BracketMatchProps) {
  const isFinished = match.status === 'finished'
  const legsPlayed = (match.legs_p1 ?? 0) + (match.legs_p2 ?? 0) > 0
  return (
    <div className="bracket-match" data-testid="bracket-match">
      <BracketPlayer
        playerId={match.player1_id}
        isWinner={isFinished && match.winner_id === match.player1_id}
        playerMap={playerMap}
      />
      {legsPlayed ? (
        <div className="bracket-vs bracket-vs--legs">{`${match.legs_p1} : ${match.legs_p2}`}</div>
      ) : (
        <div className="bracket-vs">vs</div>
      )}
      <BracketPlayer
        playerId={match.player2_id}
        isWinner={isFinished && match.winner_id === match.player2_id}
        playerMap={playerMap}
      />
    </div>
  )
}

function TbdMatch({ label }: { label: string }) {
  return (
    <div className="bracket-match bracket-match--tbd" data-testid="bracket-match">
      <div className="bracket-player">TBD</div>
      <div className="bracket-vs">{label}</div>
      <div className="bracket-player">TBD</div>
    </div>
  )
}

/** Label of the start button, or null if no further KO round can start yet. */
function nextRoundLabel(bracket: KOBracketResponse | null): string | null {
  if (bracket === null) return null
  const allFinished = (matches: KOMatchupRead[]) =>
    matches.length > 0 && matches.every(m => m.status === 'finished')
  if (bracket.semi_finals.length === 0) {
    return allFinished(bracket.quarter_finals) ? 'Halbfinale starten' : null
  }
  if (bracket.final === null && allFinished(bracket.semi_finals)) {
    return 'Finale & Rumble starten'
  }
  return null
}

export default function BracketScreen() {
  const { tournamentId } = useTournament()
  const [bracket, setBracket] = useState<KOBracketResponse | null>(null)
  const [rumble, setRumble] = useState<RumbleState | null>(null)
  const [bracketNotStarted, setBracketNotStarted] = useState(false)
  const [playerMap, setPlayerMap] = useState<Record<number, Player>>({})
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    getPlayers()
      .then(players => {
        const map: Record<number, Player> = {}
        players.forEach(p => {
          map[p.id] = p
        })
        setPlayerMap(map)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Fehler beim Laden'))
  }, [])

  const loadRumble = useCallback(() => {
    if (tournamentId === null) return
    getRumble(tournamentId)
      .then(setRumble)
      .catch(() => undefined) // keeps the last known state
  }, [tournamentId])

  const loadBracket = useCallback(() => {
    if (tournamentId === null) return
    getKOBracket(tournamentId)
      .then(data => { setBracket(data); setBracketNotStarted(false) })
      .catch(() => { setBracketNotStarted(true) })
    loadRumble()
  }, [tournamentId, loadRumble])

  useEffect(() => {
    loadBracket()
  }, [loadBracket])

  const openRefereedMatch = useOpenRefereedMatch()
  const { lastEvent } = useWebSocket('tournament', tournamentId ?? 0, openRefereedMatch)

  useEffect(() => {
    // standings_update is also sent when a KO match finishes
    if (
      lastEvent?.type === 'bracket_update' ||
      lastEvent?.type === 'standings_update' ||
      lastEvent?.type === 'rumble_update'
    ) {
      loadBracket()
    }
  }, [lastEvent, loadBracket])

  const handleStartNextRound = () => {
    if (tournamentId === null) return
    setStarting(true)
    setError(null)
    startNextKORound(tournamentId)
      .then(data => { setBracket(data); loadRumble() })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Fehler beim Starten der nächsten Runde'),
      )
      .finally(() => setStarting(false))
  }

  const startLabel = nextRoundLabel(bracket)

  // Always show 4 QF and 2 SF slots; fill missing ones with null (→ TBD)
  const qfSlots = Array.from(
    { length: 4 },
    (_, i): KOMatchupRead | null => bracket?.quarter_finals[i] ?? null,
  )
  const sfSlots = Array.from(
    { length: 2 },
    (_, i): KOMatchupRead | null => bracket?.semi_finals[i] ?? null,
  )

  if (tournamentId === null) {
    return (
      <div className="overview-screen">
        <NavBar />
        <p className="overview-empty">Kein aktives Turnier.</p>
      </div>
    )
  }

  return (
    <div className="overview-screen">
      <NavBar />
      <div className="overview-content">
        <section className="bracket-section">
          <div className="overview-title-row">
            <h1 className="overview-heading">KO Bracket</h1>
            {startLabel !== null && (
              <button className="btn-next-round" onClick={handleStartNextRound} disabled={starting}>
                {starting ? 'Wird geladen…' : startLabel}
              </button>
            )}
          </div>
          {error !== null && (
            <p className="overview-error" role="alert">
              {error}
            </p>
          )}
          {bracketNotStarted && (
            <p className="overview-empty">Das KO-Bracket beginnt nach der Vorrunde.</p>
          )}
          {!bracketNotStarted && <div className="bracket">
            <div className="bracket-round">
              <h2 className="bracket-round-label">Viertelfinale</h2>
              {qfSlots.map((match, i) =>
                match !== null ? (
                  <BracketMatch key={`match-${match.match_id}`} match={match} playerMap={playerMap} />
                ) : (
                  <TbdMatch key={`tbd-qf-${i}`} label="QF" />
                ),
              )}
            </div>
            <div className="bracket-connector" aria-hidden="true" />
            <div className="bracket-round">
              <h2 className="bracket-round-label">Halbfinale</h2>
              {sfSlots.map((match, i) =>
                match !== null ? (
                  <BracketMatch key={`match-${match.match_id}`} match={match} playerMap={playerMap} />
                ) : (
                  <TbdMatch key={`tbd-sf-${i}`} label="SF" />
                ),
              )}
            </div>
            <div className="bracket-connector" aria-hidden="true" />
            <div className="bracket-round bracket-round--finals">
              <h2 className="bracket-round-label">Finale</h2>
              {bracket?.final !== null && bracket?.final !== undefined ? (
                <BracketMatch match={bracket.final} playerMap={playerMap} />
              ) : (
                <TbdMatch label="Final" />
              )}
              {/* Older tournaments have a third-place match instead of the Rumble. */}
              {bracket?.third_place != null ? (
                <>
                  <h2 className="bracket-round-label bracket-round-label--third">3. Platz</h2>
                  <BracketMatch match={bracket.third_place} playerMap={playerMap} />
                </>
              ) : (
                <>
                  <h2 className="bracket-round-label bracket-round-label--third">Rumble</h2>
                  <div
                    className={`bracket-match${rumble === null ? ' bracket-match--tbd' : ''}`}
                    data-testid="bracket-match"
                  >
                    {rumble !== null ? (
                      <Link to={`/rumble/${rumble.rumble_id}`} className="bracket-rumble-link">
                        <RumbleCard state={rumble} />
                      </Link>
                    ) : (
                      <p className="rumble-card">Alle außer den Finalisten</p>
                    )}
                  </div>
                </>
              )}
            </div>
            {bracket !== null && (
              <Podium bracket={bracket} rumble={rumble} playerMap={playerMap} />
            )}
          </div>}
        </section>
      </div>
    </div>
  )
}
