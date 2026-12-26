import { NavLink } from 'react-router-dom'
import { useTournament } from '../contexts/TournamentContext'
import './NavBar.css'

export default function NavBar() {
  const { hasLightning } = useTournament()
  return (
    <nav className="nav-bar">
      <NavLink to="/" end className="nav-link">
        Start
      </NavLink>
      <NavLink
        to="/standings"
        className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
      >
        Vorrunde
      </NavLink>
      <NavLink
        to="/next-matches"
        className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
      >
        Nächste Matches
      </NavLink>
      <NavLink
        to="/bracket"
        className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
      >
        KO Bracket
      </NavLink>
      {hasLightning && (
        <NavLink
          to="/lightning"
          className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
        >
          Lightning
        </NavLink>
      )}
      <NavLink
        to="/betting"
        className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
      >
        ¥$
      </NavLink>
    </nav>
  )
}
