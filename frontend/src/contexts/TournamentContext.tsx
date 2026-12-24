import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'

interface TournamentContextType {
  tournamentId: number | null
  currentMatchId: number | null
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

  const setTournamentId = useCallback((id: number | null) => {
    storeId(id)
    setTournamentIdState(id)
  }, [])

  return (
    <TournamentContext.Provider
      value={{ tournamentId, currentMatchId, setTournamentId, setCurrentMatchId }}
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
