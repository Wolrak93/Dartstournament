import { Link } from 'react-router-dom'
import { useTournament } from '../contexts/TournamentContext'
import { useBetting } from '../hooks/useBetting'
import { formatMoney } from '../utils/money'
import './CertificatesScreen.css'

const LAST_AWARDED_RANK = 3

/** Print view: one A4 page in landscape for each of the top 3 ¥$ earners. */
export default function CertificatesScreen() {
  const { tournamentId } = useTournament()
  const overview = useBetting(tournamentId, null)
  const isReady = overview !== null && overview.is_finished
  const date = new Date().toLocaleDateString('de-DE', { dateStyle: 'long' })

  return (
    <div className="certificates">
      <div className="certificates-actions">
        <Link to="/betting">← Zurück zur Rangliste</Link>
        {isReady && (
          <button type="button" onClick={() => window.print()}>
            Drucken
          </button>
        )}
      </div>
      {tournamentId === null && (
        <p className="certificates-hint">
          Kein Turnier ausgewählt. Bitte auf der Startseite ein Turnier fortsetzen.
        </p>
      )}
      {overview !== null && !overview.is_finished && (
        <p className="certificates-hint">Zertifikate gibt es erst nach dem Turnier.</p>
      )}
      {isReady &&
        overview.leaderboard
          .filter((entry) => entry.rank <= LAST_AWARDED_RANK)
          .map((entry) => (
            <article key={entry.player_id} className="certificate">
              <div className="certificate-frame">
                <p className="certificate-tournament">
                  {overview.tournament_name ?? 'Backsberger Open'}
                </p>
                <div>
                  <h1 className="certificate-title">Darts Expert</h1>
                  <p>{`${entry.rank}. Platz der ¥$-Rangliste`}</p>
                </div>
                <p className="certificate-name">{entry.name}</p>
                <p className="certificate-text">
                  hat mit Fachwissen, Nervenstärke und einer Prise Glück
                  <br />
                  aus 1.000 ¥$ stolze <strong>{formatMoney(entry.total)}</strong> gemacht.
                </p>
                <div className="certificate-footer">
                  <span>{date}</span>
                  <span className="certificate-signature">Turnierleitung</span>
                </div>
              </div>
            </article>
          ))}
    </div>
  )
}
