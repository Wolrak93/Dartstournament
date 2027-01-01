import { describe, expect, it } from 'vitest'
import { addVisit, canUndo, createMatch, rematch, replay, undo } from '../quickmatch/engine'
import { COMPUTER, makeQuickmatch, makeSettings, visit } from './quickmatchFixtures'

// 101 points: T20 leaves 41, then 1 and D20 finish.
const SETUP = 'T20 0 0'
const FINISH = '1 D20'
const MISS = '0 0 0'

/** A leg that the side with the first throw wins, and one that the other side wins. */
const FIRST_WINS = [SETUP, MISS, FINISH]
const SECOND_WINS = [MISS, SETUP, MISS, FINISH]

describe('visits', () => {
  it('subtracts the points and passes the turn', () => {
    const state = replay(makeQuickmatch({}, ['T20 5 1']))
    expect(state).toMatchObject({ remaining: [35, 101], current: 1, visitsInLeg: [1, 0] })
    expect(state.last).toEqual({ side: 0, total: 66, isBust: false, legWon: false })
  })

  it.each([
    ['too much', 'T20 T20'],
    ['1 left', 'T20 D20'],
    ['zero on a single', 'T20 D10 20 1'],
    ['zero on a triple', 'T20 D7 T9'],
  ])('is a bust in Double-Out: %s', (_name, darts) => {
    const state = replay(makeQuickmatch({}, [darts]))
    expect(state.last).toMatchObject({ total: 0, isBust: true, legWon: false })
    expect(state).toMatchObject({ remaining: [101, 101], current: 1, averages: [0, 0] })
  })

  it('tells a double from a triple with the same value', () => {
    expect(replay(makeQuickmatch({}, ['T20 5 D18'])).winner).toBe(0)
    expect(replay(makeQuickmatch({}, ['T20 5 T12'])).winner).toBeNull()
  })

  it('finishes on the bullseye, and later darts do not matter', () => {
    expect(replay(makeQuickmatch({ startingPoints: 110 }, ['T20 BE 0'])).winner).toBe(0)
  })

  it('finishes on any field in Single-Out', () => {
    expect(replay(makeQuickmatch({ finish: 'single' }, ['T20 D10 1', MISS, '20'])).winner).toBe(0)
  })

  it('may leave 1 in Single-Out, but not less than 0', () => {
    const state = replay(makeQuickmatch({ finish: 'single' }, ['T20 D20', MISS, '2']))
    expect(state.remaining).toEqual([1, 101])
    expect(state.last?.isBust).toBe(true)
  })
})

describe('switch to Single-Out', () => {
  const settings = { finish: 'switch', switchAfter: 2, legsToWin: 2 } as const

  it('counts the visits of each side', () => {
    const visits = [MISS, MISS, MISS]
    expect(replay(makeQuickmatch(settings, visits)).singleOut).toBe(false) // side 2, 1 visit
    visits.push(MISS)
    expect(replay(makeQuickmatch(settings, visits)).singleOut).toBe(true) // side 1, 2 visits
  })

  it('accepts a single as the finish from then on, and starts again in the next leg', () => {
    const state = replay(makeQuickmatch(settings, [SETUP, MISS, '20', MISS, '1 20']))
    expect(state.last?.legWon).toBe(true)
    expect(state).toMatchObject({ legs: [1, 0], singleOut: false, visitsInLeg: [0, 0] })
  })
})

describe('legs and sets', () => {
  it('starts the next leg with full points and the other side', () => {
    const state = replay(makeQuickmatch({ legsToWin: 2 }, FIRST_WINS))
    expect(state).toMatchObject({
      legs: [1, 0], remaining: [101, 101], current: 1, legNumber: 2, winner: null,
    })
  })

  it('counts legs from zero in every set and alternates across sets', () => {
    // Side 1 wins legs 1 and 2 (second throw in leg 2) and so the first set.
    const set = [...FIRST_WINS, ...SECOND_WINS]
    const state = replay(makeQuickmatch({ legsToWin: 2, setsToWin: 2 }, set))
    expect(state).toMatchObject({ sets: [1, 0], legs: [0, 0], legNumber: 3, current: 0 })
  })

  it('keeps the legs of the deciding set for the result', () => {
    const visits = [...FIRST_WINS, ...FIRST_WINS, ...FIRST_WINS] // 1:0, 1:1, 2:1
    const state = replay(makeQuickmatch({ legsToWin: 2 }, visits))
    expect(state).toMatchObject({ winner: 0, sets: [1, 0], legs: [2, 1], remaining: [0, 101] })
  })
})

it('calculates the averages over the whole match, a bust counts 0', () => {
  const visits = [...FIRST_WINS, 'T20 0 0', 'T20 T20', '20 0 0']
  // Side 1: 60 + 41 + 0; side 2: 0 + 60 + 20
  const { averages } = replay(makeQuickmatch({ legsToWin: 2 }, visits))
  expect(averages[0]).toBeCloseTo(101 / 3)
  expect(averages[1]).toBeCloseTo(80 / 3)
})

describe('undo', () => {
  it('removes the last visit between two humans', () => {
    const match = makeQuickmatch({}, [SETUP, MISS])
    expect(undo(match).visits).toHaveLength(1)
    expect(match.visits).toHaveLength(2)
  })

  it.each([
    ['during the turn of the computer', [SETUP], 0],
    ['after the visit of the computer', [SETUP, MISS], 0],
    ['after the second visit', [SETUP, MISS, '1 0 0'], 2],
  ])('goes back to the last visit of the human %s', (_name, visits, left) => {
    const match = makeQuickmatch({ sides: [makeSettings().sides[0], COMPUTER] }, visits)
    expect(undo(match).visits).toHaveLength(left)
  })

  it('brings back a finished leg, set and match', () => {
    const settings = { legsToWin: 1, setsToWin: 2 }
    expect(replay(undo(makeQuickmatch(settings, FIRST_WINS)))).toMatchObject({
      sets: [0, 0], remaining: [41, 101], current: 0, legNumber: 1,
    })
    expect(replay(undo(makeQuickmatch({}, FIRST_WINS))).winner).toBeNull()
  })

  it('is impossible as long as only the computer has thrown', () => {
    const sides = [COMPUTER, makeSettings().sides[1]] as const
    const match = makeQuickmatch({ sides: [...sides] }, [MISS])
    expect(canUndo(match)).toBe(false)
    expect(undo(match)).toEqual(match)
    expect(canUndo(addVisit(match, visit(MISS)))).toBe(true)
  })
})

describe('start', () => {
  it.each([[0.1, 0], [0.9, 1]])('draws the first throw: %s', (random, side) => {
    const match = createMatch(makeSettings({ firstThrow: 'random' }), () => random)
    expect(replay(match).current).toBe(side)
  })

  it('uses the chosen side', () => {
    expect(createMatch(makeSettings({ firstThrow: 1 })).firstSide).toBe(1)
  })

  it('lets the other side start the rematch', () => {
    expect(rematch(makeQuickmatch({}, FIRST_WINS))).toEqual({
      id: expect.any(String), rematchOf: 'test', settings: makeSettings(), firstSide: 1,
      visits: [],
    })
  })

  it('gives every match an id of its own, also a rematch', () => {
    const match = createMatch(makeSettings())
    const ids = [match, createMatch(makeSettings()), rematch(match)].map(({ id }) => id)
    ids.forEach((id) => expect(id).toMatch(/^\w+$/))
    expect(new Set(ids).size).toBe(3)
    expect(addVisit(match, visit(MISS)).id).toBe(match.id)
  })
})
