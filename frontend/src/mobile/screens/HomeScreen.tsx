import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getMobileMatches } from '../../api/client'
import { getStoredPlayerName } from '../mobileAuth'
import './HomeScreen.css'

const formatLiveCount = (count: number): string => {
  if (count === 0) return 'Kein Match aktiv'
  return count === 1 ? '1 Match aktiv' : `${count} Matches aktiv`
}

export default function HomeScreen() {
  const [liveText, setLiveText] = useState('Lädt…')
  const playerName = getStoredPlayerName()

  useEffect(() => {
    getMobileMatches()
      .then((response) => setLiveText(formatLiveCount(response.live.length)))
      .catch(() => setLiveText('Live-Stand nicht verfügbar'))
  }, [])

  const tiles = [
    { icon: '⚡', label: 'Spiele', subtext: liveText, path: '/mobile/spiele' },
    { icon: '📊', label: 'Vorrunde', subtext: 'Tabelle', path: '/mobile/vorrunde' },
    { icon: '🏆', label: 'KO-Bracket', subtext: 'KO + Nebenrunde', path: '/mobile/bracket' },
    { icon: '📈', label: 'Statistiken', subtext: 'Gesamt + Spieler', path: '/mobile/statistiken' },
    { icon: '👤', label: 'Profil', subtext: 'Foto + Stats', path: '/mobile/profil' },
    // No path: disabled until the betting system exists (Cycle 4).
    { icon: '¥$', label: 'Wetten', subtext: 'Coming soon', path: null },
  ]

  return (
    <>
      <div className="mobile-tiles">
        {tiles.map(({ icon, label, subtext, path }) => {
          const content = (
            <>
              <span className="mobile-tile-icon" aria-hidden="true">
                {icon}
              </span>
              <span className="mobile-tile-label">{label}</span>
              <span className="mobile-tile-subtext">{subtext}</span>
            </>
          )
          return path !== null ? (
            <Link key={label} to={path} className="mobile-tile">
              {content}
            </Link>
          ) : (
            <div key={label} className="mobile-tile mobile-tile--disabled">
              {content}
            </div>
          )
        })}
      </div>
      {playerName !== null && <p className="mobile-login-name">{`Eingeloggt als ${playerName}`}</p>}
    </>
  )
}
