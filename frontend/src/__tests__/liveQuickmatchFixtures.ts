import type { LiveQuickmatch } from '../api/types'

/** Lars (player 1) against a guest; the phone of Lena (player 7) has the entry. */
export const makeLive = (overrides: Partial<LiveQuickmatch> = {}): LiveQuickmatch => ({
  match: 'qm',
  rematch_of: null,
  status: 'playing',
  total_visits: 2,
  leg: 1,
  sides: [
    { kind: 'human', name: 'Lars', player_id: 1 },
    { kind: 'human', name: 'Gast', player_id: null },
  ],
  current: 0,
  remaining: [141, 201],
  legs: [0, 0],
  sets: [0, 0],
  legs_to_win: 1,
  sets_to_win: 1,
  single_out: false,
  can_undo: true,
  winner: null,
  computer_darts: [],
  is_open: true,
  controller_id: 7,
  controller_name: 'Lena',
  ...overrides,
})
