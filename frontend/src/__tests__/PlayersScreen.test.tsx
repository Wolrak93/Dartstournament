import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createPlayer,
  getPlayers,
  updatePlayer,
  uploadPlayerMusic,
  uploadPlayerPhoto,
} from '../api/client'
import type { Player } from '../api/types'
import PlayersScreen from '../screens/PlayersScreen'

vi.mock('../api/client', () => ({
  API_BASE: '/api',
  playerPhotoUrl: (path: string) => `/api/static/${path}`,
  getPlayers: vi.fn(),
  createPlayer: vi.fn(),
  updatePlayer: vi.fn(),
  uploadPlayerPhoto: vi.fn(),
  uploadPlayerMusic: vi.fn(),
}))

const makePlayer = (overrides: Partial<Player> = {}): Player => ({
  id: 4,
  name: 'Lars',
  photo_path: 'Lars.png',
  music_path: 'Lars.mp3',
  championship_count: 0,
  nickname: 'Nordhornet',
  fun_fact: 'schreibt Protokoll',
  best_performance: null,
  has_pin: true,
  is_spectator: false,
  ...overrides,
})

const lars = makePlayer()
const mike = makePlayer({ id: 2, name: 'Mike', nickname: null, photo_path: null, has_pin: false })
const guest = makePlayer({ id: 9, name: 'Anna', is_spectator: true })

const photo = new File(['photo'], 'neu.png', { type: 'image/png' })
const music = new File(['music'], 'neu.mp3', { type: 'audio/mpeg' })

function renderPlayers(players: Player[] = [lars, mike, guest]) {
  vi.mocked(getPlayers).mockResolvedValue(players)
  render(
    <MemoryRouter>
      <PlayersScreen />
    </MemoryRouter>,
  )
}

const open = async (button: string) => {
  await userEvent.click(await screen.findByRole('button', { name: button }))
  return screen.getByRole('dialog')
}
const save = () => userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
const names = () => screen.getAllByRole('listitem').map((li) => within(li).getByRole('strong').textContent)

describe('PlayersScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    // Not part of jsdom
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:neu', revokeObjectURL: () => undefined }),
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('lists the players without the spectators', async () => {
    renderPlayers()
    await screen.findByText('Lars')
    expect(names()).toEqual(['Lars', 'Mike'])
    expect(screen.getByText('„Nordhornet“')).toBeInTheDocument()
  })

  it('shows and changes everything that is stored about a player', async () => {
    vi.mocked(updatePlayer).mockResolvedValue({ ...lars, championship_count: 2, fun_fact: 'neu' })
    renderPlayers()
    const dialog = await open('Lars bearbeiten')
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Lars')
    expect(within(dialog).getByLabelText('Spitzname')).toHaveValue('Nordhornet')
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', '/api/static/Lars.png')
    expect(within(dialog).getByLabelText('Einlaufmusik anhören')).toHaveAttribute(
      'src',
      '/api/music/Lars.mp3',
    )

    await userEvent.click(within(dialog).getByRole('button', { name: 'Ein Titel mehr' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ein Titel mehr' }))
    await userEvent.clear(within(dialog).getByLabelText('Fun Fact'))
    await userEvent.type(within(dialog).getByLabelText('Fun Fact'), 'neu')
    await save()

    // Without the PIN: it stays as it is.
    expect(updatePlayer).toHaveBeenCalledExactlyOnceWith(4, {
      name: 'Lars',
      nickname: 'Nordhornet',
      championship_count: 2,
      fun_fact: 'neu',
      best_performance: '',
    })
    expect(uploadPlayerPhoto).not.toHaveBeenCalled()
    expect(uploadPlayerMusic).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('2 Titel')).toBeInTheDocument()
  })

  it('never goes below zero titles', async () => {
    renderPlayers()
    const dialog = await open('Mike bearbeiten')
    expect(within(dialog).getByRole('button', { name: 'Ein Titel weniger' })).toBeDisabled()
  })

  it('sets a new PIN of exactly four digits', async () => {
    vi.mocked(updatePlayer).mockResolvedValue({ ...mike, has_pin: true })
    renderPlayers()
    const pin = within(await open('Mike bearbeiten')).getByLabelText(/PIN fürs Handy/)
    await userEvent.type(pin, '12x3')
    await save()
    expect(screen.getByRole('alert')).toHaveTextContent('genau 4 Ziffern')
    expect(updatePlayer).not.toHaveBeenCalled()

    await userEvent.type(pin, '4')
    await save()
    expect(updatePlayer).toHaveBeenCalledWith(2, expect.objectContaining({ pin: '1234' }))
  })

  it('creates a player with photo and music', async () => {
    const klaus = makePlayer({ id: 12, name: 'Klaus', photo_path: null, music_path: null })
    vi.mocked(createPlayer).mockResolvedValue(klaus)
    vi.mocked(uploadPlayerPhoto).mockResolvedValue({ ...klaus, photo_path: 'p.png' })
    vi.mocked(uploadPlayerMusic).mockResolvedValue({
      ...klaus,
      photo_path: 'p.png',
      music_path: 'm.mp3',
    })
    renderPlayers()
    const dialog = await open('+ Neuer Spieler')
    expect(within(dialog).getByRole('button', { name: 'Speichern' })).toBeDisabled()
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Klaus')
    await userEvent.upload(within(dialog).getByLabelText(/^Foto/), photo)
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', 'blob:neu')
    await userEvent.upload(within(dialog).getByLabelText(/^Einlaufmusik \(/), music)
    await save()

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(uploadPlayerPhoto).toHaveBeenCalledExactlyOnceWith(12, photo)
    expect(uploadPlayerMusic).toHaveBeenCalledExactlyOnceWith(12, music)
    expect(names()).toEqual(['Klaus', 'Lars', 'Mike'])
  })

  it('does not create a second player if the photo was refused', async () => {
    const klaus = makePlayer({ id: 12, name: 'Klaus', photo_path: null })
    vi.mocked(createPlayer).mockResolvedValue(klaus)
    vi.mocked(updatePlayer).mockResolvedValue(klaus)
    vi.mocked(uploadPlayerPhoto).mockRejectedValueOnce(new Error('Dieses Bildformat geht nicht.'))
    renderPlayers()
    const dialog = await open('+ Neuer Spieler')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Klaus')
    await userEvent.upload(within(dialog).getByLabelText(/^Foto/), photo)
    await save()
    expect(await screen.findByRole('alert')).toHaveTextContent('Dieses Bildformat geht nicht.')
    expect(names()).toEqual(['Klaus', 'Lars', 'Mike'])

    vi.mocked(uploadPlayerPhoto).mockResolvedValue({ ...klaus, photo_path: 'p.png' })
    await save()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(createPlayer).toHaveBeenCalledOnce()
    expect(updatePlayer).toHaveBeenCalledExactlyOnceWith(12, expect.anything())
    expect(names()).toEqual(['Klaus', 'Lars', 'Mike'])
  })

  it('keeps the form open with the reason if saving fails', async () => {
    vi.mocked(updatePlayer).mockRejectedValue(new Error('Dieser Name ist schon vergeben.'))
    renderPlayers()
    const name = within(await open('Lars bearbeiten')).getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Mike')
    await save()
    expect(await screen.findByRole('alert')).toHaveTextContent('schon vergeben')
    expect(name).toHaveValue('Mike')
    expect(names()).toEqual(['Lars', 'Mike'])
  })

  it('shows why the players could not be loaded', async () => {
    vi.mocked(getPlayers).mockRejectedValue(new Error('Failed to fetch'))
    render(
      <MemoryRouter>
        <PlayersScreen />
      </MemoryRouter>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch')
  })
})
