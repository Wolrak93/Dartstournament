import { useNavigate } from 'react-router-dom'
import { API_BASE, getMobileMe } from '../../api/client'
import type { MobileProfileResponse } from '../../api/types'
import profiles from '../../data/playerProfiles.json'
import { clearToken } from '../mobileAuth'
import ThrowProfileSection from '../throwProfile/ThrowProfileSection'
import TournamentData from '../TournamentData'
import './ProfilPage.css'

const playerProfiles = profiles as Record<string, { nickname: string; funFact: string } | undefined>

function TournamentStats({ me }: { me: MobileProfileResponse }) {
  if (me.rank === null) {
    return <p className="mobile-hint">Du spielst in diesem Turnier nicht mit.</p>
  }
  const points = me.total_points.toFixed(2)
  const stats = [
    { label: 'Siege / Niederlagen', value: `${me.wins} / ${me.losses}` },
    { label: 'Average', value: me.avg_score.toFixed(1) },
    { label: '180er', value: me.count_180 },
    { label: 'Bonuspunkte', value: me.bonus_points },
  ]
  return (
    <>
      <section>
        <h2 className="mobile-heading">Aktueller Stand</h2>
        <div className="profil-standing">
          <p className="profil-rank">{me.ko_standing ?? `Platz ${me.rank}`}</p>
          {me.is_rumble_winner && <p className="profil-rumble">Rumble-Sieger</p>}
          <p>
            {me.ko_standing === null
              ? `${points} Punkte in der Vorrunde`
              : `Vorrunde: Platz ${me.rank} mit ${points} Punkten`}
          </p>
        </div>
      </section>
      <section>
        <h2 className="mobile-heading">Meine Stats</h2>
        <dl className="mobile-stat-grid">
          {stats.map(({ label, value }) => (
            <div key={label} className="mobile-stat">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  )
}

function Profile({ me }: { me: MobileProfileResponse }) {
  const profile = playerProfiles[me.name]
  return (
    <>
      <section className="profil-person">
        {me.photo_url !== null && <img src={`${API_BASE}${me.photo_url}`} alt={me.name} />}
        <div>
          <h2 className="profil-name">{me.name}</h2>
          {profile !== undefined && (
            <>
              <p className="profil-nickname">{`„${profile.nickname}“`}</p>
              <p>{profile.funFact}</p>
            </>
          )}
        </div>
      </section>
      {me.tournament_id !== null && <TournamentStats me={me} />}
      {!me.is_spectator && <ThrowProfileSection />}
    </>
  )
}

export default function ProfilPage() {
  const navigate = useNavigate()

  const handleLogout = () => {
    clearToken()
    navigate('/mobile/login', { replace: true })
  }

  return (
    <div className="mobile-page">
      <TournamentData
        load={getMobileMe}
        errorText="Profil konnte nicht geladen werden."
        showWithoutTournament
      >
        {(me) => <Profile me={me} />}
      </TournamentData>
      {/* Always available, e.g. when the login has expired. */}
      <button type="button" className="profil-logout" onClick={handleLogout}>
        Abmelden
      </button>
    </div>
  )
}
