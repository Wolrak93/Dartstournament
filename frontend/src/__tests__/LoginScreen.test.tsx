import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { getStoredPlayerId, getStoredPlayerName } from '../mobile/mobileAuth'
import LoginScreen from '../mobile/screens/LoginScreen'

vi.mock('../api/client', () => ({
  getPlayers: vi.fn().mockResolvedValue([
    { id: 1, name: 'Lars', photo_path: null, music_path: null, championship_count: 3, nickname: null, fun_fact: null, best_performance: null, has_pin: true, is_spectator: false },
    { id: 2, name: 'Mike', photo_path: null, music_path: null, championship_count: 1, nickname: null, fun_fact: null, best_performance: null, has_pin: true, is_spectator: false },
  ]),
  mobileLogin: vi.fn(),
  mobileRegister: vi.fn(),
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

  const openForm = async () => {
    render(<MemoryRouter><LoginScreen /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: /als zuschauer mitmachen/i }))
    fireEvent.change(screen.getByLabelText('Dein Name'), { target: { value: ' Anna ' } })
    fireEvent.change(screen.getByLabelText(/wähle eine pin/i), { target: { value: '4711' } })
  }

  it('registers a new spectator and logs in', async () => {
    const { mobileRegister } = await import('../api/client')
    vi.mocked(mobileRegister).mockResolvedValue({ token: 'tok', player_id: 11, name: 'Anna' })
    await openForm()
    fireEvent.click(screen.getByRole('button', { name: /mit 1000 ¥\$ starten/i }))
    await waitFor(() => expect(getStoredPlayerName()).toBe('Anna'))
    expect(mobileRegister).toHaveBeenCalledWith('Anna', '4711')
    expect(getStoredPlayerId()).toBe(11)
  })

  it('shows why a registration failed', async () => {
    const { mobileRegister } = await import('../api/client')
    vi.mocked(mobileRegister).mockRejectedValue(new Error('Dieser Name ist schon vergeben.'))
    await openForm()
    fireEvent.click(screen.getByRole('button', { name: /mit 1000 ¥\$ starten/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Dieser Name ist schon vergeben.')
  })
})
