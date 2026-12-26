import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { getTournamentById } from '../api/client'
import type { TournamentDetail } from '../api/types'

interface TournamentContextType {
  tournamentId: number | null
  currentMatchId: number | null
  /** Whether the tournament has a Lightning Round; true until this is known. */
  hasLightning: boolean
  setTournamentId: (id: number | null) => void
  setCurrentMatchId: (id: number | null) => void
}

const TournamentContext = createContext<TournamentContextType | null>(null)

const STORAGE_KEY = 'main_screen_tournament_id'

// Without access to the storage, the tournament is only lost after a reload.
function readStoredId(): number | null {
  try {
    const id = Number(localStorage.getItem(STORAGE_KEY))
    return Number.isInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

function storeId(id: number | null): void {
  try {
    if (id === null) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, String(id))
  } catch {
    // See above
  }
}

export function TournamentProvider({ children }: { children: ReactNode }) {
  const [tournamentId, setTournamentIdState] = useState<number | null>(readStoredId)
  const [currentMatchId, setCurrentMatchId] = useState<number | null>(null)

  const [details, setDetails] = useState<TournamentDetail | null>(null)

  // Loaded here and not in the navigation bar, which is new on every screen.
  useEffect(() => {
    if (tournamentId === null) return
    let cancelled = false
    getTournamentById(tournamentId)
      .then((tournament) => {
        if (!cancelled) setDetails(tournament)
      })
      .catch(() => undefined) // the Lightning Round stays visible
    return () => {
      cancelled = true
    }
  }, [tournamentId])

  const hasLightning = details?.id === tournamentId ? details.has_lightning : true

  const setTournamentId = useCallback((id: number | null) => {
    storeId(id)
    setTournamentIdState(id)
  }, [])

  return (
    <TournamentContext.Provider
      value={{ tournamentId, currentMatchId, hasLightning, setTournamentId, setCurrentMatchId }}
    >
      {children}
    </TournamentContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTournament(): TournamentContextType {
  const ctx = useContext(TournamentContext)
  if (!ctx) throw new Error('useTournament must be used within TournamentProvider')
  return ctx
}
