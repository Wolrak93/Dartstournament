import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { getStoredPlayerId, getStoredPlayerName } from '../mobile/mobileAuth'
import LoginScreen from '../mobile/screens/LoginScreen'

vi.mock('../api/client', () => ({
  getPlayers: vi.fn().mockResolvedValue([
    { id: 1, name: 'Lars', photo_path: null, music_path: null, championship_count: 3 },
    { id: 2, name: 'Mike', photo_path: null, music_path: null, championship_count: 1 },
  ]),
  mobileLogin: vi.fn(),
}))

describe('LoginScreen', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
  })

  it('renders name dropdown and submit button', async () => {
    render(<MemoryRouter><LoginScreen /></MemoryRouter>)
    await waitFor(() => screen.getByText('Lars'))
    expect(screen.getByRole('combobox')).toBeTruthy()
    expect(screen.getByRole('button', { name: /anmelden/i })).toBeTruthy()
  })

  it('shows error on wrong PIN', async () => {
    const { mobileLogin } = await import('../api/client')
    vi.mocked(mobileLogin).mockRejectedValue(new Error('Invalid credentials'))
    render(<MemoryRouter><LoginScreen /></MemoryRouter>)
    await waitFor(() => screen.getByText('Lars'))
    const pinInput = screen.getByPlaceholderText('••••')
    fireEvent.change(pinInput, { target: { value: '1234' } })
    fireEvent.click(screen.getByRole('button', { name: /anmelden/i }))
    await waitFor(() => screen.getByText(/ungültig/i))
  })

  it('remembers the player after the login', async () => {
    const { mobileLogin } = await import('../api/client')
    vi.mocked(mobileLogin).mockResolvedValue({ token: 'tok', player_id: 1, name: 'Lars' })
    render(<MemoryRouter><LoginScreen /></MemoryRouter>)
    await waitFor(() => screen.getByText('Lars'))
    fireEvent.change(screen.getByPlaceholderText('••••'), { target: { value: '1234' } })
    fireEvent.click(screen.getByRole('button', { name: /anmelden/i }))
    await waitFor(() => expect(getStoredPlayerName()).toBe('Lars'))
    expect(getStoredPlayerId()).toBe(1)
  })
})
