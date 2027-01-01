import { beforeEach, expect, it } from 'vitest'
import { loadMatch, saveMatch } from '../quickmatch/storage'
import { makeQuickmatch } from './quickmatchFixtures'

beforeEach(() => localStorage.clear())

it('returns the saved match', () => {
  const match = makeQuickmatch({}, ['T20 0 0'])
  saveMatch(match)
  expect(loadMatch()).toEqual(match)
})

it('adds an id to a match stored by an older version', () => {
  const old = { ...makeQuickmatch({}, ['T20 0 0']), id: undefined }
  localStorage.setItem('quickmatch', JSON.stringify(old))
  const match = loadMatch()
  expect(match).toEqual({ ...old, id: expect.stringMatching(/^\w+$/) })
  expect(loadMatch()).toEqual(match)
})

it('has no match at first', () => {
  expect(loadMatch()).toBeNull()
})

it.each(['null', '{}', '{"settings":{},"visits":[]}', '{"settings":{"sides":[]},"visits":[]}', '{oops'])(
  'treats unreadable data as no match: %s',
  (data) => {
    localStorage.setItem('quickmatch', data)
    expect(loadMatch()).toBeNull()
  },
)
