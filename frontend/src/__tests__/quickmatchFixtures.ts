import type { Quickmatch, QuickmatchSettings, Side, ThrownDart } from '../quickmatch/engine'

export const LARS: Side = { kind: 'human', playerId: 1, name: 'Lars' }
export const GUEST: Side = { kind: 'human', playerId: null, name: 'Gast' }
export const COMPUTER: Side = { kind: 'computer', average: 40, name: 'Computer' }

export function makeSettings(overrides: Partial<QuickmatchSettings> = {}): QuickmatchSettings {
  return {
    sides: [LARS, GUEST],
    startingPoints: 101,
    legsToWin: 1,
    setsToWin: 1,
    finish: 'double',
    switchAfter: 15,
    firstThrow: 0,
    ...overrides,
  }
}

const BANDS: Record<string, [string, number]> = { D: ['double', 2], T: ['triple', 3] }

/** Darts of a visit, e.g. "T20 5 D8", "BE" for the bullseye and "0" for a miss. */
export function visit(text: string): ThrownDart[] {
  return text.split(' ').map((label) => {
    if (label === '0') return { value: 0, band: 'miss' }
    if (label === 'B') return { value: 25, band: 'bull' }
    if (label === 'BE') return { value: 50, band: 'bullseye' }
    const [band, factor] = BANDS[label[0]] ?? ['single', 1]
    return { value: Number(label.replace(/\D/, '')) * factor, band }
  })
}

export function makeQuickmatch(
  settings: Partial<QuickmatchSettings> = {},
  visits: string[] = [],
): Quickmatch {
  return { id: 'test', settings: makeSettings(settings), firstSide: 0, visits: visits.map(visit) }
}
