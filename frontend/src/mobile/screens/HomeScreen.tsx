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
  const [hasLightning, setHasLightning] = useState(false)
  const playerName = getStoredPlayerName()

  useEffect(() => {
    getMobileMatches()
      .then(({ live, rumble, has_lightning }) => {
        setLiveText(
          formatLiveCount(live.length + (rumble?.state.status === 'in_progress' ? 1 : 0)),
        )
        setHasLightning(has_lightning)
      })
      .catch(() => setLiveText('Live-Stand nicht verfügbar'))
  }, [])

  const tiles = [
    { icon: '⚡', label: 'Spiele', subtext: liveText, path: '/mobile/spiele' },
    { icon: '📊', label: 'Vorrunde', subtext: 'Tabelle', path: '/mobile/vorrunde' },
    {
      icon: '🏆',
      label: 'KO-Bracket',
      subtext: hasLightning ? 'KO + Nebenrunde' : 'KO-Runde',
      path: '/mobile/bracket',
    },
    { icon: '📈', label: 'Statistiken', subtext: 'Gesamt + Spieler', path: '/mobile/statistiken' },
    { icon: '👤', label: 'Profil', subtext: 'Foto + Stats', path: '/mobile/profil' },
    { icon: '¥$', label: 'Wetten', subtext: 'Tippen + Rangliste', path: '/mobile/wetten' },
  ]

  return (
    <>
      <div className="mobile-tiles">
        {tiles.map(({ icon, label, subtext, path }) => (
          <Link key={label} to={path} className="mobile-tile">
            <span className="mobile-tile-icon" aria-hidden="true">
              {icon}
            </span>
            <span className="mobile-tile-label">{label}</span>
            <span className="mobile-tile-subtext">{subtext}</span>
          </Link>
        ))}
      </div>
      {playerName !== null && <p className="mobile-login-name">{`Eingeloggt als ${playerName}`}</p>}
    </>
  )
}
