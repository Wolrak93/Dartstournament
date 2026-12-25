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
    render(<RumblePlayerList state={makeFinishRumble()} pending={{ total: 20, count: 1 }} />)
    expect(row('Anna').getByText('Rest 20 von 40')).toBeInTheDocument()
    expect(row('Cem').getByText('Rest 60')).toBeInTheDocument()
  })

  it('keeps the own number visible once the finish has begun', () => {
    const player = makeRumblePlayer({ target: 28, remaining: 8, visits_left: 2 })
    render(<RumblePlayerList state={makeRumble({ players: [player] })} />)
    expect(screen.getByText('Rest 8 von 28')).toBeInTheDocument()
  })

  it('names an overthrow before it is confirmed', () => {
    render(<RumblePlayerList state={makeFinishRumble()} pending={{ total: 60, count: 1 }} />)
    expect(row('Anna').getByText('Überworfen')).toBeInTheDocument()
  })

  describe('players who would be out', () => {
    const marked = () => screen.queryAllByTitle('Scheidet bei einem Finish aus')
      .map((item) => /Anna|Ben|Cem|Dora/.exec(item.textContent)?.[0])
    /** Anna is throwing with this rest. */
    const withRest = (remaining: number) => {
      const state = makeFinishRumble()
      state.players[0] = { ...state.players[0], target: remaining, remaining }
      return state
    }

    it.each([
      ['a possible finish', 40, { total: 0, count: 0 }, true],
      ['the highest finish', 170, { total: 0, count: 0 }, true],
      ['a bogey number', 169, { total: 0, count: 0 }, false],
      ['a finish with the last dart', 40, { total: 0, count: 2 }, true],
      ['too few darts left', 120, { total: 0, count: 1 }, false],
      ['an odd rest for the last dart', 40, { total: 21, count: 2 }, false],
      ['an entered finish', 40, { total: 40, count: 1 }, true],
      ['no darts left', 40, { total: 20, count: 3 }, false],
      ['an overthrow', 40, { total: 60, count: 1 }, false],
    ])('follow %s', (_name, remaining, pending, isMarked) => {
      render(<RumblePlayerList state={withRest(remaining)} pending={pending} />)
      expect(marked()).toEqual(isMarked ? ['Ben', 'Dora'] : [])
    })

    it('are not marked in setup mode', () => {
      render(<RumblePlayerList state={makeRumble()} />)
      expect(marked()).toEqual([])
    })
  })

  it('shows photos if there are any', () => {
    render(<RumblePlayerList state={makeRumble()} photos={new Map([[1, '/anna.png']])} />)
    expect(screen.getByRole('listitem', { current: true }).querySelector('img')).toHaveAttribute('src', '/anna.png')
  })
})
