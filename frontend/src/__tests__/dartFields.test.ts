import { describe, expect, it } from 'vitest'
import { DOUBLE_ROW, SINGLE_ROW, TRIPLE_ROW, toVisitRequest } from '../utils/dartFields'

const field = (label: string) => {
  const found = [...SINGLE_ROW, ...DOUBLE_ROW, ...TRIPLE_ROW].find((f) => f.label === label)
  if (found === undefined) throw new Error(`Unknown field ${label}`)
  return found
}

describe('toVisitRequest', () => {
  it('treats missing darts as misses', () => {
    expect(toVisitRequest([field('T20'), null, null], 10, 4)).toEqual({
      player_id: 10,
      dart1: 60,
      dart2: 0,
      dart3: 0,
      bounce_flags: [false, false, false],
      robin_hood_flags: [false, false, false],
      dart_bands: ['triple', 'miss', 'miss'],
      known_visits: 4,
    })
  })

  it('fills up a shorter list', () => {
    const request = toVisitRequest([field('D16')], 10, 0)
    expect(request.dart_bands).toEqual(['double', 'miss', 'miss'])
    expect(request.bounce_flags).toHaveLength(3)
  })

  it('marks bounce and Robin Hood', () => {
    const request = toVisitRequest([field('B0'), field('R0'), field('BE')], 10, 0)
    expect(request.bounce_flags).toEqual([true, false, false])
    expect(request.robin_hood_flags).toEqual([false, true, false])
    expect(request.dart_bands).toEqual(['miss', 'miss', 'bullseye'])
  })
})
