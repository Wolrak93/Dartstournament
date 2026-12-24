import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  getMobileBetting,
  placeBet,
  placeRumbleBet,
  withdrawBet,
  withdrawRumbleBet,
} from '../api/client'
import type { MobileBettingResponse } from '../api/types'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'
import WettenPage from '../mobile/screens/WettenPage'
import {
  makeBettingMatch,
  makeBettingRumble,
  makeClosedMatch,
  makeClosedRumble,
  makeMobileBetting,
} from './bettingFixtures'

vi.mock('../api/client', () => ({
  getMobileBetting: vi.fn(),
  placeBet: vi.fn(),
  placeRumbleBet: vi.fn(),
  withdrawBet: vi.fn(),
  withdrawRumbleBet: vi.fn(),
}))
vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))

let event: WsEvent | null

const user = userEvent.setup()
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const openTab = (name: string) => user.click(screen.getByRole('tab', { name }))

describe('WettenPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    event = null
    vi.mocked(useWebSocket).mockImplementation(() => ({ lastEvent: event, isConnected: true }))
    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({ matches: [makeBettingMatch({ pot: 95 })] }),
    )
    vi.mocked(placeBet).mockResolvedValue(undefined)
    vi.mocked(withdrawBet).mockResolvedValue(undefined)
    vi.mocked(placeRumbleBet).mockResolvedValue(undefined)
    vi.mocked(withdrawRumbleBet).mockResolvedValue(undefined)
  })

  it('shows balance and pot, but no odds before closing', async () => {
    render(<WettenPage />)
    expect(await screen.findByText('875,00 ¥$')).toBeInTheDocument()
    expect(screen.getByText('Topf 95 ¥$')).toBeInTheDocument()
    expect(screen.queryByText(/quote/i)).not.toBeInTheDocument()
  })

  it('places a bet inside the match card', async () => {
    render(<WettenPage />)
    await user.click(await screen.findByRole('button', { name: 'Mike' }))
    await user.click(button('+50'))
    await user.click(button('+10'))
    expect(screen.getByLabelText('Einsatz in ¥$')).toHaveValue('60')
    await user.click(button('60 ¥$ auf Mike setzen'))
    expect(placeBet).toHaveBeenCalledWith(1, 2, 60)
    await waitFor(() => expect(getMobileBetting).toHaveBeenCalledTimes(2))
    expect(screen.queryByLabelText('Einsatz in ¥$')).not.toBeInTheDocument()
  })

  it('limits the stake to the available balance', async () => {
    render(<WettenPage />)
    await user.click(await screen.findByRole('button', { name: 'Lars' }))
    await user.click(button('All-in'))
    expect(button('875 ¥$ auf Lars setzen')).toBeEnabled()
    await user.click(button('+10'))
    expect(screen.getByLabelText('Einsatz in ¥$')).toHaveValue('875')

    await user.clear(screen.getByLabelText('Einsatz in ¥$'))
    expect(button(/setzen/)).toBeDisabled()
    await user.type(screen.getByLabelText('Einsatz in ¥$'), '876')
    expect(button(/setzen/)).toBeDisabled()
    expect(screen.getByText('Du kannst höchstens 875 ¥$ setzen.')).toBeInTheDocument()
  })

  it('changes and withdraws an existing bet', async () => {
    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({
        available: 0,
        matches: [makeBettingMatch()],
        my_bets: [{ match_id: 1, side: 2, amount: 50, payout: null }],
      }),
    )
    render(<WettenPage />)
    expect(await screen.findByText('50 ¥$ auf Mike')).toBeInTheDocument()

    await user.click(button('Ändern'))
    // The old stake is available again.
    await user.click(button('All-in'))
    await user.click(button('Lars'))
    await user.click(button('50 ¥$ auf Lars setzen'))
    expect(placeBet).toHaveBeenCalledWith(1, 1, 50)

    await user.click(await screen.findByRole('button', { name: 'Ändern' }))
    await user.click(button('Wette zurückziehen'))
    expect(withdrawBet).toHaveBeenCalledWith(1)
  })

  it('locks own matches', async () => {
    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({ player_id: 2, matches: [makeBettingMatch()] }),
    )
    render(<WettenPage />)
    expect(await screen.findByText(/dein eigenes match/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mike' })).not.toBeInTheDocument()
  })

  it('keeps a half-entered bet when the pot changes', async () => {
    const { rerender } = render(<WettenPage />)
    await user.click(await screen.findByRole('button', { name: 'Lars' }))
    await user.type(screen.getByLabelText('Einsatz in ¥$'), '42')

    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({ matches: [makeBettingMatch({ pot: 300 })] }),
    )
    event = { type: 'betting_update', data: {} }
    rerender(<WettenPage />)
    expect(await screen.findByText('Topf 300 ¥$')).toBeInTheDocument()
    expect(screen.getByLabelText('Einsatz in ¥$')).toHaveValue('42')
  })

  it('explains when betting closes while a bet is being entered', async () => {
    const { rerender } = render(<WettenPage />)
    await user.click(await screen.findByRole('button', { name: 'Lars' }))

    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({ matches: [makeClosedMatch()] }),
    )
    event = { type: 'betting_update', data: {} }
    rerender(<WettenPage />)
    expect(
      await screen.findByText('Zu spät: Die Wetten für Lars – Mike sind geschlossen.'),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Einsatz in ¥$')).not.toBeInTheDocument()
  })

  it('shows why a bet was rejected', async () => {
    vi.mocked(placeBet).mockRejectedValue(new Error('Dein Guthaben reicht dafür nicht.'))
    render(<WettenPage />)
    await user.click(await screen.findByRole('button', { name: 'Lars' }))
    await user.click(button('+10'))
    await user.click(button('10 ¥$ auf Lars setzen'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Dein Guthaben reicht dafür nicht.')
    expect(screen.getByLabelText('Einsatz in ¥$')).toHaveValue('10')
  })

  it('reveals odds and all bets of a running match', async () => {
    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({ matches: [makeBettingMatch({ match_id: 9 }), makeClosedMatch()] }),
    )
    render(<WettenPage />)
    const running = await screen.findByRole('region', { name: 'Laufende Matches' })
    expect(within(running).getByText('1,55')).toBeInTheDocument()
    expect(within(running).getByText('2,83')).toBeInTheDocument()
    expect(within(running).getByText('Anna (du)')).toBeInTheDocument()
    expect(within(running).getByText('Ben')).toBeInTheDocument()
    expect(within(running).getByText('Lars 🎁')).toBeInTheDocument()
  })

  it('lists open bets, settled bets and own winnings', async () => {
    vi.mocked(getMobileBetting).mockResolvedValue(
      makeMobileBetting({
        open_stakes: 100,
        matches: [
          makeClosedMatch(),
          makeClosedMatch({ match_id: 2, team1_name: 'Lena', team2_name: 'Henrik', winner_side: 1 }),
          makeClosedMatch({ match_id: 3, team1_name: 'Jonas', team2_name: 'Janni', winner_side: 2 }),
          makeClosedMatch({ match_id: 4, team1_name: 'Anna', team2_name: 'Jens', winner_side: 1 }),
        ],
        my_bets: [
          { match_id: 1, side: 1, amount: 100, payout: null },
          { match_id: 2, side: 1, amount: 100, payout: 154.55 },
          { match_id: 3, side: 1, amount: 30, payout: 0 },
        ],
        my_winnings: [{ match_id: 4, payout: 15.45 }],
      }),
    )
    render(<WettenPage />)
    await screen.findByText('875,00 ¥$')
    await openTab('Meine')
    expect(screen.getByRole('heading', { name: 'Offen · 100 ¥$ gesetzt' })).toBeInTheDocument()
    expect(screen.getByText('+54,55 ¥$')).toBeInTheDocument()
    expect(screen.getByText('−30,00 ¥$')).toBeInTheDocument()
    expect(screen.getByText('+15,45 ¥$')).toBeInTheDocument()
  })

  it('shows the leaderboard with guests and the own row', async () => {
    render(<WettenPage />)
    await screen.findByText('875,00 ¥$')
    await openTab('Rangliste')
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      '🥇Lena1.142,50 ¥$',
      '🥈Anna (du)Gast1.025,00 ¥$',
      '🥉Lars1.020,00 ¥$',
      '4.BenGast950,00 ¥$',
    ])
  })

  describe('Rumble', () => {
    const show = (overrides: Partial<MobileBettingResponse>) => {
      vi.mocked(getMobileBetting).mockResolvedValue(makeMobileBetting(overrides))
      return render(<WettenPage />)
    }

    it('bets on a participant of the Rumble', async () => {
      show({ rumble: makeBettingRumble() })
      expect(await screen.findByText('Topf 150 ¥$')).toBeInTheDocument()
      expect(screen.queryByText(/kein Match/)).not.toBeInTheDocument()
      await user.click(button('Cem'))
      await user.click(button('+50'))
      await user.click(button('50 ¥$ auf Cem setzen'))
      expect(placeRumbleBet).toHaveBeenCalledWith(1, 7, 50)
      await waitFor(() => expect(screen.queryByLabelText('Einsatz in ¥$')).not.toBeInTheDocument())
    })

    it('lets a participant bet on themselves', async () => {
      show({ player_id: 7, rumble: makeBettingRumble() })
      await user.click(await screen.findByRole('button', { name: 'Cem (du)' }))
      await user.click(button('+10'))
      await user.click(button('10 ¥$ auf Cem setzen'))
      expect(placeRumbleBet).toHaveBeenCalledWith(1, 7, 10)
    })

    it('offers all eleven names', async () => {
      const names = Array.from({ length: 11 }, (_, index) => `Spieler ${index + 1}`)
      const participants = names.map((name, index) => ({ player_id: index + 20, name, odds: null }))
      show({ rumble: makeBettingRumble({ participants }) })
      await screen.findByText('Topf 150 ¥$')
      names.forEach((name) => expect(button(name)).toBeEnabled())
    })

    it('expands only one card at a time', async () => {
      show({ rumble: makeBettingRumble(), matches: [makeBettingMatch()] })
      await user.click(await screen.findByRole('button', { name: 'Mike' }))
      await user.click(button('+50'))
      await user.click(button('Cem'))
      expect(screen.getByLabelText('Einsatz in ¥$')).toHaveValue('')
      expect(button('Mike')).toHaveAttribute('aria-pressed', 'false')
    })

    it('changes and withdraws the bet', async () => {
      show({
        available: 0,
        rumble: makeBettingRumble(),
        my_rumble_bet: { pick_id: 7, amount: 50, payout: null },
      })
      expect(await screen.findByText('50 ¥$ auf Cem')).toBeInTheDocument()
      await user.click(button('Ändern'))
      await user.click(button('All-in'))
      await user.click(button('Jens W'))
      await user.click(button('50 ¥$ auf Jens W setzen'))
      expect(placeRumbleBet).toHaveBeenCalledWith(1, 8, 50)

      await user.click(await screen.findByRole('button', { name: 'Ändern' }))
      await user.click(button('Wette zurückziehen'))
      expect(withdrawRumbleBet).toHaveBeenCalledWith(1)
    })

    it('explains when the Rumble starts while a bet is being entered', async () => {
      const { rerender } = show({ rumble: makeBettingRumble() })
      await user.click(await screen.findByRole('button', { name: 'Cem' }))
      vi.mocked(getMobileBetting).mockResolvedValue(
        makeMobileBetting({ rumble: makeClosedRumble() }),
      )
      event = { type: 'betting_update', data: {} }
      rerender(<WettenPage />)
      expect(
        await screen.findByText('Zu spät: Die Wetten für den Rumble sind geschlossen.'),
      ).toBeInTheDocument()
      expect(screen.queryByLabelText('Einsatz in ¥$')).not.toBeInTheDocument()
    })

    it('shows odds and bets after the start', async () => {
      show({ player_id: 1, rumble: makeClosedRumble() })
      const running = await screen.findByRole('region', { name: 'Laufende Matches' })
      // Lowest odds first
      const rows = within(running).getAllByRole('listitem')
      expect(rows.map((row) => row.textContent)).toEqual([
        'Cem2,00Anna\u00a0100 · 🎁\u00a050',
        'Lars (du)3,00Lars (du)\u00a050 · 🎁\u00a050',
        'Jens W6,00🎁\u00a050',
      ])
    })

    it('hides a decided Rumble', async () => {
      show({ rumble: makeClosedRumble({ winner_id: 7 }) })
      await screen.findByText('875,00 ¥$')
      expect(screen.queryByText(/Rumble/)).not.toBeInTheDocument()
    })

    it('lists the open bet in "Meine"', async () => {
      show({
        rumble: makeBettingRumble(),
        open_stakes: 100,
        my_rumble_bet: { pick_id: 7, amount: 100, payout: null },
      })
      await screen.findByText('875,00 ¥$')
      await openTab('Meine')
      expect(screen.getByText('Rumble-Sieger: Cem')).toBeInTheDocument()
      expect(screen.getByText('Quote noch offen')).toBeInTheDocument()
      expect(screen.queryByText('Abgerechnet')).not.toBeInTheDocument()
    })

    it('lists the settled bet and the own winnings', async () => {
      show({
        rumble: makeClosedRumble({ winner_id: 7 }),
        my_rumble_bet: { pick_id: 7, amount: 100, payout: 200 },
        my_rumble_winnings: 99.5,
      })
      await screen.findByText('875,00 ¥$')
      await openTab('Meine')
      expect(screen.getByText('Rumble-Sieger: Cem')).toBeInTheDocument()
      expect(screen.getByText('100 ¥$ · Quote 2,00')).toBeInTheDocument()
      expect(screen.getByText('+100,00 ¥$')).toBeInTheDocument()
      expect(screen.getByText('Rumble')).toBeInTheDocument()
      expect(screen.getByText('+99,50 ¥$')).toBeInTheDocument()
    })
  })
})
