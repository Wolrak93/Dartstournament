import type {
  BettingMatch,
  BettingOverview,
  BettingRumble,
  MobileBettingResponse,
} from '../api/types'

export const makeBettingMatch = (overrides: Partial<BettingMatch> = {}): BettingMatch => ({
  match_id: 1,
  round_type: 'vorrunde',
  round_number: 2,
  legs_to_win: 1,
  team1_ids: [1],
  team2_ids: [2],
  team1_name: 'Lars',
  team2_name: 'Mike',
  is_open: true,
  pot: 20,
  bet_count: 0,
  odds1: null,
  odds2: null,
  stakes: [],
  winner_side: null,
  ...overrides,
})

/** Lars against Mike after closing: Anna bet 100 on Lars, Ben 50 on Mike. */
export const makeClosedMatch = (overrides: Partial<BettingMatch> = {}): BettingMatch =>
  makeBettingMatch({
    is_open: false,
    pot: 170,
    bet_count: 2,
    odds1: 170 / 110,
    odds2: 170 / 60,
    stakes: [
      { player_id: 5, name: 'Anna', side: 1, amount: 100, is_system: false },
      { player_id: 6, name: 'Ben', side: 2, amount: 50, is_system: false },
      { player_id: 1, name: 'Lars', side: 1, amount: 10, is_system: true },
      { player_id: 2, name: 'Mike', side: 2, amount: 10, is_system: true },
    ],
    ...overrides,
  })

export const makeBettingRumble = (overrides: Partial<BettingRumble> = {}): BettingRumble => ({
  rumble_id: 1,
  is_open: true,
  pot: 150,
  bet_count: 0,
  winner_id: null,
  participants: [
    { player_id: 1, name: 'Lars', odds: null },
    { player_id: 7, name: 'Cem', odds: null },
    { player_id: 8, name: 'Jens W', odds: null },
  ],
  stakes: [],
  ...overrides,
})

/** Rumble after the start: Anna bet 100 on Cem, Lars 50 on Lars. */
export const makeClosedRumble = (overrides: Partial<BettingRumble> = {}): BettingRumble =>
  makeBettingRumble({
    is_open: false,
    pot: 300,
    bet_count: 2,
    participants: [
      { player_id: 1, name: 'Lars', odds: 3 },
      { player_id: 7, name: 'Cem', odds: 2 },
      { player_id: 8, name: 'Jens W', odds: 6 },
    ],
    stakes: [
      { player_id: 5, name: 'Anna', pick_id: 7, amount: 100, is_system: false },
      { player_id: 1, name: 'Lars', pick_id: 1, amount: 50, is_system: false },
      { player_id: 1, name: 'Lars', pick_id: 1, amount: 50, is_system: true },
      { player_id: 7, name: 'Cem', pick_id: 7, amount: 50, is_system: true },
      { player_id: 8, name: 'Jens W', pick_id: 8, amount: 50, is_system: true },
    ],
    ...overrides,
  })

export const makeOverview = (overrides: Partial<BettingOverview> = {}): BettingOverview => ({
  tournament_id: 1,
  tournament_name: 'Backsberger Open 2027',
  is_finished: false,
  matches: [],
  rumble: null,
  leaderboard: [
    { rank: 1, player_id: 3, name: 'Lena', is_guest: false, total: 1142.5 },
    { rank: 2, player_id: 5, name: 'Anna', is_guest: true, total: 1025 },
    { rank: 3, player_id: 1, name: 'Lars', is_guest: false, total: 1020 },
    { rank: 4, player_id: 6, name: 'Ben', is_guest: true, total: 950 },
  ],
  ...overrides,
})

/** Betting data as seen by the spectator Anna (id 5). */
export const makeMobileBetting = (
  overrides: Partial<MobileBettingResponse> = {},
): MobileBettingResponse => ({
  ...makeOverview(),
  player_id: 5,
  available: 875,
  open_stakes: 0,
  my_bets: [],
  my_winnings: [],
  my_rumble_bet: null,
  my_rumble_winnings: null,
  ...overrides,
})
