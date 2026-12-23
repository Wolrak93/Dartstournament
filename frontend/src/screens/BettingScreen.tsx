import { Link } from 'react-router-dom'
import BettingLeaderboard from '../components/BettingLeaderboard'
import NavBar from '../components/NavBar'
import { useTournament } from '../contexts/TournamentContext'
import { useBetting } from '../hooks/useBetting'
import { useWebSocket } from '../hooks/useWebSocket'
import './overview.css'
import './BettingScreen.css'

export default function BettingScreen() {
  const { tournamentId } = useTournament()
  const { lastEvent } = useWebSocket('tournament', tournamentId ?? 0)
  const overview = useBetting(tournamentId, lastEvent)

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
      <div className="overview-content overview-content--single betting-screen">
        <div className="overview-title-row">
          <h1 className="overview-heading">¥$-Rangliste</h1>
          {overview?.is_finished && (
            <Link to="/certificates" className="betting-certificates-link">
              Zertifikate drucken
            </Link>
          )}
        </div>
        {overview !== null && <BettingLeaderboard entries={overview.leaderboard} />}
      </div>
    </div>
  )
}
