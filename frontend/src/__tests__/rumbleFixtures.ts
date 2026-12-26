import type { RumblePlayer, RumbleState, RumbleVisitResult } from '../api/types'

export function makeRumblePlayer(overrides: Partial<RumblePlayer> = {}): RumblePlayer {
  return {
    player_id: 1,
    name: 'Anna',
    target: null,
    remaining: null,
    visits_left: 0,
    is_safe: false,
    last_checkout: 0,
    out_position: null,
    ...overrides,
  }
}

/** Running Rumble of Anna (1), Ben (2), Cem (3) and Dora (4); it is Anna's turn. */
export function makeRumble(overrides: Partial<RumbleState> = {}): RumbleState {
  return {
    rumble_id: 1,
    tournament_id: 1,
    status: 'in_progress',
    hurdle: 26,
    current_player_id: 1,
    winner_id: null,
    players: [
      makeRumblePlayer(),
      makeRumblePlayer({ player_id: 2, name: 'Ben' }),
      makeRumblePlayer({ player_id: 3, name: 'Cem' }),
      makeRumblePlayer({ player_id: 4, name: 'Dora' }),
    ],
    at_risk_ids: [],
    total_visits: 0,
    single_out_mode: false,
    checkout_suggestion: null,
    checkout_plan: null,
    finish_plan: {},
    referee_id: null,
    referee_name: null,
    ...overrides,
  }
}

/** Anna has 40 left and is throwing, Cem has 60 left, Ben and Dora are in setup mode. */
export function makeFinishRumble(overrides: Partial<RumbleState> = {}): RumbleState {
  return makeRumble({
    hurdle: 60,
    total_visits: 4,
    at_risk_ids: [2, 4],
    players: [
      makeRumblePlayer({ target: 40, remaining: 40, visits_left: 3 }),
      makeRumblePlayer({ player_id: 2, name: 'Ben' }),
      makeRumblePlayer({ player_id: 3, name: 'Cem', target: 60, remaining: 60, visits_left: 3 }),
      makeRumblePlayer({ player_id: 4, name: 'Dora' }),
    ],
    checkout_suggestion: { darts: ['D20'], is_finish: true, leave: 0, text: 'D20' },
    ...overrides,
  })
}

/** Cem has won; Ben and Dora were out first, then Anna. */
export function makeFinishedRumble(overrides: Partial<RumbleState> = {}): RumbleState {
  return makeRumble({
    status: 'finished',
    current_player_id: null,
    winner_id: 3,
    total_visits: 6,
    players: [
      makeRumblePlayer({ out_position: 2 }),
      makeRumblePlayer({ player_id: 2, name: 'Ben', out_position: 1 }),
      makeRumblePlayer({ player_id: 3, name: 'Cem', is_safe: true, last_checkout: 60 }),
      makeRumblePlayer({ player_id: 4, name: 'Dora', out_position: 1 }),
    ],
    ...overrides,
  })
}

export function makeRumbleVisit(overrides: Partial<RumbleVisitResult> = {}): RumbleVisitResult {
  return {
    player_id: 1,
    total: 60,
    is_bust: false,
    remaining_after: null,
    new_target: 60,
    has_failed: false,
    is_checkout: false,
    eliminated_ids: [],
    winner_id: null,
    special_events: [],
    ...overrides,
  }
}
