import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TournamentProvider, useTournament } from '../contexts/TournamentContext'

// Every call is like opening the page: a new provider without any state.
const openPage = () => renderHook(() => useTournament(), { wrapper: TournamentProvider }).result

describe('TournamentContext', () => {
  beforeEach(() => localStorage.clear())

  it('starts without a tournament', () => {
    expect(openPage().current.tournamentId).toBeNull()
  })

  it('keeps the tournament after a reload', () => {
    const before = openPage()
    act(() => before.current.setTournamentId(7))
    expect(before.current.tournamentId).toBe(7)
    expect(openPage().current.tournamentId).toBe(7)
  })

  it('forgets a tournament that was reset', () => {
    const before = openPage()
    act(() => before.current.setTournamentId(7))
    act(() => before.current.setTournamentId(null))
    expect(openPage().current.tournamentId).toBeNull()
  })

  it.each(['', 'abc', '0', '1.5'])('ignores the invalid stored value "%s"', (value) => {
    localStorage.setItem('main_screen_tournament_id', value)
    expect(openPage().current.tournamentId).toBeNull()
  })

  it('works without access to the storage', () => {
    const denied = () => {
      throw new DOMException('denied', 'SecurityError')
    }
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied, removeItem: denied })
    try {
      const page = openPage()
      act(() => page.current.setTournamentId(7))
      expect(page.current.tournamentId).toBe(7)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
