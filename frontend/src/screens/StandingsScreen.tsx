import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTournament } from '../contexts/TournamentContext'
import { useOpenRefereedMatch } from '../hooks/useOpenRefereedMatch'
import { useWebSocket } from '../hooks/useWebSocket'
import {
  getStandings,
  getPlayers,
  triggerNextRound,
  getNextMatches,
  getTournamentById,
  startKOPhase,
} from '../api/client'
import type { StandingEntry, Player, TournamentMode, TournamentStatus } from '../api/types'
import ConfirmDialog from '../components/ConfirmDialog'
import NavBar from '../components/NavBar'
import './overview.css'
import './StandingsScreen.css'

export default function StandingsScreen() {
  const { tournamentId } = useTournament()
  const navigate = useNavigate()
  const [standings, setStandings] = useState<StandingEntry[]>([])
  const [playerMap, setPlayerMap] = useState<Record<number, Player>>({})
  const [error, setError] = useState<string | null>(null)
  const [nextRoundLoading, setNextRoundLoading] = useState(false)
  const [hasPendingMatches, setHasPendingMatches] = useState(true)
  const [tournamentMode, setTournamentMode] = useState<TournamentMode | null>(null)
  const [tournamentStatus, setTournamentStatus] = useState<TournamentStatus | null>(null)
  const [hasLightning, setHasLightning] = useState(true)
  const [swissRoundsLeft, setSwissRoundsLeft] = useState(0)
  const [isConfirmingKO, setIsConfirmingKO] = useState(false)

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

  const loadTournament = useCallback(() => {
    if (tournamentId === null) return
    getTournamentById(tournamentId)
      .then(t => {
        setTournamentMode(t.mode)
        setTournamentStatus(t.status)
        setHasLightning(t.has_lightning)
        setSwissRoundsLeft(t.swiss_rounds_left)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Fehler beim Laden'))
  }, [tournamentId])

  const loadPendingMatches = useCallback(() => {
    if (tournamentId === null) return
    getNextMatches(tournamentId)
      .then(matches => setHasPendingMatches(matches.length > 0))
      .catch(() => setHasPendingMatches(false))
  }, [tournamentId])

  const loadStandings = useCallback(() => {
    if (tournamentId === null) return
    getStandings(tournamentId)
      .then(setStandings)
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Fehler beim Laden'),
      )
  }, [tournamentId])

  useEffect(() => {
    loadTournament()
    loadStandings()
    loadPendingMatches()
  }, [loadTournament, loadStandings, loadPendingMatches])

  const openRefereedMatch = useOpenRefereedMatch()
  const { lastEvent } = useWebSocket('tournament', tournamentId ?? 0, openRefereedMatch)

  useEffect(() => {
    if (lastEvent?.type === 'standings_update') {
      loadTournament()
      loadStandings()
      loadPendingMatches()
    }
  }, [lastEvent, loadTournament, loadStandings, loadPendingMatches])

  const handleNextRound = useCallback(() => {
    if (tournamentId === null) return
    setNextRoundLoading(true)
    setError(null)
    triggerNextRound(tournamentId)
      .then((matches) => {
        if (matches.length === 0) {
          navigate('/bracket')
        } else {
          navigate('/next-matches')
        }
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Fehler beim Erstellen der nächsten Runde'),
      )
      .finally(() => setNextRoundLoading(false))
  }, [tournamentId, navigate])

  const handleStartKO = useCallback(() => {
    if (tournamentId === null) return
    setIsConfirmingKO(false)
    setNextRoundLoading(true)
    setError(null)
    startKOPhase(tournamentId)
      .then(() => navigate('/bracket'))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Fehler beim Starten der KO-Runde'),
      )
      .finally(() => setNextRoundLoading(false))
  }, [tournamentId, navigate])

  const startKOLabel = hasLightning ? 'KO-Runde & Nebenrunde starten' : 'KO-Runde starten'
  // Once the KO phase runs, the next rounds are started on the bracket screen.
  const vorrundeDone = tournamentStatus === 'vorrunde' && !hasPendingMatches

  if (tournamentId === null) {
    return (
      <div className="overview-screen">
        <NavBar />
        <p className="overview-empty">Kein aktives Turnier. Bitte zuerst ein Turnier starten.</p>
      </div>
    )
  }

  return (
    <div className="overview-screen">
      <NavBar />
      <div className="overview-content">
        <section className="standings-section">
          <h1 className="overview-heading">Vorrunde – Standings</h1>
          {error !== null && (
            <p className="overview-error" role="alert">
              {error}
            </p>
          )}
          <table className="standings-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Spieler</th>
                <th>Siege</th>
                <th>Spiele</th>
                <th>Punkte</th>
                <th>Bonus</th>
                <th>Average</th>
              </tr>
            </thead>
            <tbody>
              {standings.map(entry => {
                let rowClass = 'standings-row'
                if (entry.rank <= 6) rowClass += ' standings-row--ko'
                else if (entry.rank <= 8) rowClass += ' standings-row--wildcard'
                return (
                  <tr key={entry.player_id} className={rowClass}>
                    <td className="standings-rank">{entry.rank}</td>
                    <td className="standings-name">
                      {playerMap[entry.player_id]?.name ?? `Spieler ${entry.player_id}`}
                    </td>
                    <td>{entry.wins}</td>
                    <td>{entry.games_played}</td>
                    <td>{entry.total_points.toFixed(4)}</td>
                    <td>{entry.bonus_points}</td>
                    <td>{entry.avg_score.toFixed(2)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {standings.length > 0 && (
            <div className="standings-legend">
              <span className="legend-ko">■ Top 6: Qualifikation durch Punkte</span>
              <span className="legend-wildcard">■ Platz 7–8: Qualifikation durch Bonuspunkte</span>
            </div>
          )}
          {vorrundeDone && tournamentMode === 'fixed' && (
            <div className="standings-actions">
              <button
                className="btn-next-round"
                onClick={handleStartKO}
                disabled={nextRoundLoading}
              >
                {nextRoundLoading ? 'Wird geladen…' : startKOLabel}
              </button>
            </div>
          )}
          {vorrundeDone && tournamentMode === 'swiss' && (
            <div className="standings-actions">
              {swissRoundsLeft > 0 && (
                <button
                  className="btn-next-round"
                  onClick={handleNextRound}
                  disabled={nextRoundLoading}
                >
                  {nextRoundLoading ? 'Wird geladen…' : 'Nächste Swiss Runde starten'}
                </button>
              )}
              <button
                className="btn-next-round"
                onClick={swissRoundsLeft > 0 ? () => setIsConfirmingKO(true) : handleStartKO}
                disabled={nextRoundLoading}
              >
                {nextRoundLoading ? 'Wird geladen…' : startKOLabel}
              </button>
            </div>
          )}
        </section>
      </div>
      {isConfirmingKO && (
        <ConfirmDialog
          title="Vorrunde jetzt beenden?"
          confirmLabel="Trotzdem starten"
          onConfirm={handleStartKO}
          onCancel={() => setIsConfirmingKO(false)}
        >
          {swissRoundsLeft === 1
            ? 'Es fehlt noch 1 Swiss-Runde. '
            : `Es fehlen noch ${swissRoundsLeft} Swiss-Runden. `}
          Nach dem Start der KO-Runde geht es nicht mehr zurück in die Vorrunde.
        </ConfirmDialog>
      )}
    </div>
  )
}
