import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import RumblePlayerList from '../components/RumblePlayerList'
import { makeFinishedRumble, makeFinishRumble, makeRumble, makeRumblePlayer } from './rumbleFixtures'

const row = (name: string) => within(screen.getByText(name).closest('li')!)

describe('RumblePlayerList', () => {
  it('shows the mode of every player', () => {
    const state = makeFinishRumble()
    state.players[3] = makeRumblePlayer({ player_id: 4, name: 'Dora', is_safe: true, last_checkout: 33 })
    render(<RumblePlayerList state={state} />)

    expect(row('Anna').getByText('FINISH')).toBeInTheDocument()
    expect(row('Anna').getByText('Rest 40')).toBeInTheDocument()
    expect(row('Anna').getByText('noch 3 Aufnahmen')).toBeInTheDocument()
    expect(row('Ben').getByText('SETUP')).toBeInTheDocument()
    expect(row('Ben').getByText('braucht 61+')).toBeInTheDocument()
    expect(row('Ben').queryByText(/SAFE/)).not.toBeInTheDocument()
    expect(row('Dora').getByText('SAFE (33)')).toBeInTheDocument()
  })

  it('uses the singular for the last visit', () => {
    const player = makeRumblePlayer({ target: 40, remaining: 40, visits_left: 1 })
    render(<RumblePlayerList state={makeRumble({ players: [player] })} />)
    expect(screen.getByText('noch 1 Aufnahme')).toBeInTheDocument()
  })

  it('marks the current player', () => {
    render(<RumblePlayerList state={makeFinishRumble()} />)
    const current = screen.getAllByRole('listitem').filter((item) => item.ariaCurrent === 'true')
    expect(current).toHaveLength(1)
    expect(current[0]).toHaveTextContent('Anna')
  })

  it('moves eliminated players to the end, latest first', () => {
    render(<RumblePlayerList state={makeFinishedRumble()} />)
    const names = screen.getAllByRole('listitem').map((item) => /Anna|Ben|Cem|Dora/.exec(item.textContent)?.[0])
    expect(names).toEqual(['Cem', 'Anna', 'Ben', 'Dora'])
    expect(within(screen.getByRole('list', { name: 'Raus' })).getAllByRole('listitem')).toHaveLength(3)
  })

  it('subtracts darts that are not confirmed', () => {
    render(<RumblePlayerList state={makeFinishRumble()} pendingTotal={20} />)
    expect(row('Anna').getByText('Rest 20 von 40')).toBeInTheDocument()
    expect(row('Cem').getByText('Rest 60')).toBeInTheDocument()
  })

  it('keeps the own number visible once the finish has begun', () => {
    const player = makeRumblePlayer({ target: 28, remaining: 8, visits_left: 2 })
    render(<RumblePlayerList state={makeRumble({ players: [player] })} />)
    expect(screen.getByText('Rest 8 von 28')).toBeInTheDocument()
  })

  it('names an overthrow before it is confirmed', () => {
    render(<RumblePlayerList state={makeFinishRumble()} pendingTotal={60} />)
    expect(row('Anna').getByText('Überworfen')).toBeInTheDocument()
  })

  it('shows photos if there are any', () => {
    render(<RumblePlayerList state={makeRumble()} photos={new Map([[1, '/anna.png']])} />)
    expect(screen.getByRole('listitem', { current: true }).querySelector('img')).toHaveAttribute('src', '/anna.png')
  })
})
