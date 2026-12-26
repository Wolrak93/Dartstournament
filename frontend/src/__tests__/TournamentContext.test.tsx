import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getTournamentById } from '../api/client'
import type { TournamentDetail } from '../api/types'
import { TournamentProvider, useTournament } from '../contexts/TournamentContext'

vi.mock('../api/client', () => ({ getTournamentById: vi.fn() }))

const makeDetail = (id: number, has_lightning: boolean): TournamentDetail => ({
  id,
  player_count: 9,
  mode: 'swiss',
  status: 'vorrunde',
  has_lightning,
  swiss_rounds_left: 0,
})

// Every call is like opening the page: a new provider without any state.
const openPage = () => renderHook(() => useTournament(), { wrapper: TournamentProvider }).result

describe('TournamentContext', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(getTournamentById).mockImplementation((id) => Promise.resolve(makeDetail(id, true)))
  })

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

  it('knows whether the current tournament has a Lightning Round', async () => {
    vi.mocked(getTournamentById).mockImplementation((id) =>
      Promise.resolve(makeDetail(id, id !== 7)),
    )
    const page = openPage()
    act(() => page.current.setTournamentId(7))
    expect(page.current.hasLightning).toBe(true) // not known yet
    await waitFor(() => expect(page.current.hasLightning).toBe(false))
    act(() => page.current.setTournamentId(8))
    expect(page.current.hasLightning).toBe(true) // nothing left from the previous one
  })

  it('keeps the Lightning Round if the tournament cannot be loaded', async () => {
    vi.mocked(getTournamentById).mockRejectedValue(new Error('offline'))
    const page = openPage()
    await act(async () => page.current.setTournamentId(7))
    expect(page.current.hasLightning).toBe(true)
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
