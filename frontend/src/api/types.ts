// TypeScript interfaces mirroring the backend Pydantic schemas.

export type TournamentMode = 'swiss' | 'fixed'
export type TournamentStatus = 'pending' | 'vorrunde' | 'ko' | 'finished'
export type MatchStatus = 'pending' | 'bull_throw' | 'in_progress' | 'finished'
export type RoundType = 'vorrunde' | 'ko' | 'lightning'

export interface AdminStatus {
  configured: boolean
  unlocked: boolean
}

export interface AdminToken {
  token: string
}

export interface Player {
  id: number
  name: string
  photo_path: string | null
  music_path: string | null
  championship_count: number
  nickname: string | null
  fun_fact: string | null
  best_performance: string | null
  has_pin: boolean
  is_spectator: boolean
}

export interface PlayerInput {
  name: string
  nickname: string
  championship_count: number
  fun_fact: string
  best_performance: string
  /** Missing: the stored PIN stays. */
  pin?: string
}

export interface Tournament {
  id: number
  name: string | null
  created_at: string
  player_count: number
  mode: TournamentMode
  status: TournamentStatus
  has_lightning: boolean
}

export interface TournamentDetail {
  id: number
  player_count: number
  mode: TournamentMode
  status: TournamentStatus
  has_lightning: boolean
  swiss_rounds_left: number // rounds not created yet; 0 with a fixed draw
}

export interface TournamentCreateRequest {
  player_ids: number[]
  mode: TournamentMode
  name?: string
  has_lightning: boolean
}

// ---------------------------------------------------------------------------
// Bull throw
// ---------------------------------------------------------------------------

export interface BullThrowRequest {
  winner_id?: number | null
  best_player_id?: number | null
  best_opponent_id?: number | null
}

/** Selected on the phone, but not confirmed yet */
export interface PendingBullThrow {
  best_player_id: number | null
  /** Doubles only */
  best_opponent_id: number | null
}

export interface BullThrowResponse {
  starting_player_id: number
  play_order: number[]
}

// ---------------------------------------------------------------------------
// Standings
// ---------------------------------------------------------------------------

export interface StandingEntry {
  rank: number
  player_id: number
  reg_points: number
  bonus_points: number
  avg_score: number
  total_points: number
  wins: number
  games_played: number
}

// ---------------------------------------------------------------------------
// Matches
// ---------------------------------------------------------------------------

export interface MatchRead {
  id: number
  tournament_id: number
  round_type: RoundType
  round_number: number
  player1_id: number
  player2_id: number
  player3_id: number | null
  player4_id: number | null
  starting_score_p1: number
  starting_score_p2: number
  legs_to_win: number
  winner_id: number | null
  starting_player_id: number | null
  /** Doubles only */
  second_player_id: number | null
  status: MatchStatus
  referee_id: number | null
}

// ---------------------------------------------------------------------------
// KO Bracket
// ---------------------------------------------------------------------------

export interface QualifiedPlayerRead {
  player_id: number
  seed: number
  qualified_via: 'regular' | 'bonus'
}

export interface KOMatchupRead {
  match_id: number
  stage: 'qf' | 'sf' | 'final' | 'third_place'
  player1_id: number
  player2_id: number
  starting_score_p1: number
  starting_score_p2: number
  status: MatchStatus
  winner_id: number | null
  // Leg score, only for matches over several legs (the final)
  legs_p1: number | null
  legs_p2: number | null
}

export interface KOBracketResponse {
  qualified_players: QualifiedPlayerRead[]
  quarter_finals: KOMatchupRead[]
  semi_finals: KOMatchupRead[]
  final: KOMatchupRead | null
  third_place: KOMatchupRead | null // only in tournaments from before the Rumble
  lightning_player_ids: number[]
}

// ---------------------------------------------------------------------------
// Lightning Round
// ---------------------------------------------------------------------------

export interface LightningMatchRead {
  match_id: number
  round_number: number
  player1_id: number
  player2_id: number
  status: MatchStatus
  winner_id: number | null
}

export interface LightningResponse {
  matches: LightningMatchRead[]
}

// ---------------------------------------------------------------------------
// Score entry (visits)
// ---------------------------------------------------------------------------

export interface VisitRequest {
  player_id: number
  dart1: number
  dart2: number
  dart3: number
  bounce_flags: boolean[]
  robin_hood_flags: boolean[]
  dart_bands: string[]
  // Visits of the game the sender knows; the server rejects a different number
  known_visits?: number
}

export interface SpecialEventItem {
  event_type: string
  bonus_value: number
  count: number
  tournament_count: number
}

export interface VisitResponse {
  visit_id: number
  player_id: number
  visit_number: number
  total: number
  is_bust: boolean
  remaining_after: number
  leg_finished: boolean
  legs_p1: number
  legs_p2: number
  match_finished: boolean
  winner_id: number | null
  special_events: SpecialEventItem[]
}

/** Dart entered on the referee's phone, but not confirmed yet. */
export interface PendingDart {
  label: string
  value: number
}

export interface CheckoutSuggestion {
  darts: string[]
  is_finish: boolean
  leave: number
  text: string
}

export interface VisitHistoryItem {
  visit_id: number
  player_id: number
  visit_number: number
  dart1: number
  dart2: number
  dart3: number
  total: number
  is_bust: boolean
}

export interface MatchStateResponse {
  match_id: number
  status: MatchStatus
  round_type: RoundType
  starting_player_id: number | null
  current_player_id: number | null
  remaining_p1: number
  remaining_p2: number
  legs_to_win: number
  current_leg: number
  legs_p1: number
  legs_p2: number
  // Visit counts refer to the current leg, averages to the whole match
  visit_count_p1: number
  visit_count_p2: number
  visit_count_p3: number | null
  visit_count_p4: number | null
  avg_p1: number
  avg_p2: number
  avg_p3: number | null
  avg_p4: number | null
  last_visit_total: number | null
  single_out_mode: boolean
  checkout_suggestion: CheckoutSuggestion | null
  // Calculated suggestions for the rest of the visit: darts left → remaining score →
  // text. null: the fixed tables are used
  checkout_plan: Record<number, Record<number, string>> | null
  // Routes with the best chance to finish in this visit (as above, also for 3 darts);
  // only where they differ from the normal suggestion
  finish_plan: Record<number, Record<number, string>>
  total_visits: number
  betting_closed: boolean
  // Referee on a phone; null: the match is entered on the laptop
  referee_id: number | null
  referee_name: string | null
}

/** Suggestions for a visit in a quickmatch, as in MatchStateResponse. */
export type QuickmatchAdvice = Pick<MatchStateResponse, 'checkout_plan' | 'finish_plan'> & {
  checkout_suggestion: { text: string } | null
}

/** The quickmatch as the main screen publishes it. Pairs are in the order of the sides. */
export interface LiveQuickmatchState {
  match: string
  rematch_of: string | null
  status: 'versus' | 'playing' | 'leg_done' | 'finished'
  total_visits: number // of the whole match
  leg: number // counted through the whole match
  sides: [LiveQuickmatchSide, LiveQuickmatchSide]
  current: 0 | 1
  remaining: [number, number]
  legs: [number, number] // in the current set
  sets: [number, number]
  legs_to_win: number
  sets_to_win: number
  single_out: boolean // for the current side
  can_undo: boolean
  winner: 0 | 1 | null
  computer_darts: string[]
}

export interface LiveQuickmatchSide {
  kind: 'human' | 'computer'
  name: string
  player_id: number | null // null for a guest and the computer
}

/** The running quickmatch as the phones get it. */
export interface LiveQuickmatch extends LiveQuickmatchState {
  is_open: boolean // on the main screen
  controller_id: number | null // the player whose phone enters the darts
  controller_name: string | null
}

/** An action of the phone; match and total_visits: what it showed at that moment. */
export interface QuickmatchAction {
  match: string
  total_visits: number
  action: 'visit' | 'undo' | 'next_leg' | 'rematch'
  darts: { value: number; band: string }[] // three for a visit, otherwise none
}

// ---------------------------------------------------------------------------
// Rumble
// ---------------------------------------------------------------------------

export interface RumblePlayer {
  player_id: number
  name: string
  // Own number and remaining score; null in setup mode
  target: number | null
  remaining: number | null
  visits_left: number
  is_safe: boolean
  // 0 before the first checkout; decides who is out if all are safe
  last_checkout: number
  // 1 = first out; players who are out together share it
  out_position: number | null
}

export interface RumbleState {
  rumble_id: number
  tournament_id: number
  status: MatchStatus
  hurdle: number
  current_player_id: number | null
  winner_id: number | null
  players: RumblePlayer[] // in the order of play
  at_risk_ids: number[] // out if the current player checks out; empty in setup mode
  total_visits: number
  single_out_mode: boolean
  // Only in finish mode; the plans as in MatchStateResponse
  checkout_suggestion: CheckoutSuggestion | null
  checkout_plan: Record<number, Record<number, string>> | null
  finish_plan: Record<number, Record<number, string>>
  // Referee on a phone; null: the Rumble is entered on the laptop
  referee_id: number | null
  referee_name: string | null
}

export interface RumbleVisitResult {
  player_id: number
  total: number
  is_bust: boolean
  remaining_after: number | null
  new_target: number | null // set if the visit led into finish mode
  has_failed: boolean
  is_checkout: boolean
  eliminated_ids: number[]
  winner_id: number | null
  special_events: SpecialEventItem[]
}

// ---------------------------------------------------------------------------
// Mobile interfaces
// ---------------------------------------------------------------------------

export interface MobileLoginRequest {
  player_id: number
  pin: string
}

export interface MobileLoginResponse {
  token: string
  player_id: number
  name: string
}

export interface MobileLiveMatch {
  match_id: number
  round_type: RoundType
  player1_id: number
  player1_name: string
  player2_id: number
  player2_name: string
  // Doubles partners: player1 + player3 play against player2 + player4
  player3_id: number | null
  player3_name: string | null
  player4_id: number | null
  player4_name: string | null
  // Referee on a phone; null: the match is entered on the laptop
  referee_id: number | null
  referee_name: string | null
  // Whether the logged-in person could take the role now
  can_referee: boolean
}

export interface MobileUpcomingMatch {
  match_id: number
  round_type: RoundType
  player1_name: string
  player2_name: string
  player3_name: string | null
  player4_name: string | null
  // Referee on a phone; null: the match is entered on the laptop
  referee_id: number | null
  referee_name: string | null
  // Whether the logged-in person could take the role now
  can_referee: boolean
}

export interface MobileCompletedMatch {
  match_id: number
  round_type: RoundType
  player1_name: string
  player2_name: string
  player3_name: string | null
  player4_name: string | null
  winner_name: string
}

export interface MobileRumble {
  state: RumbleState
  // Whether the logged-in person could take the role now
  can_referee: boolean
}

export interface MobileMatchesResponse {
  tournament_id: number | null
  has_lightning: boolean
  live: MobileLiveMatch[]
  upcoming: MobileUpcomingMatch[]
  completed: MobileCompletedMatch[]
  rumble: MobileRumble | null // in any status
}

export interface MobileStandingEntry {
  rank: number
  player_id: number
  name: string
  wins: number
  losses: number
  avg_score: number
  reg_points: number
  total_points: number
  bonus_points: number
  ko_qualified: boolean
}

export interface MobileStandingsResponse {
  tournament_id: number | null
  phase: string
  entries: MobileStandingEntry[]
}

export interface MobileBracketMatch {
  match_id: number | null
  player1_name: string | null
  player2_name: string | null
  winner_name: string | null
  is_completed: boolean
  // Leg score, only for matches over several legs (the final)
  legs_p1: number | null
  legs_p2: number | null
}

export interface MobileBracketRound {
  label: string
  matches: MobileBracketMatch[]
}

export interface MobileNebenrundeMatch {
  match_id: number
  round_number: number
  player1_name: string
  player2_name: string
  winner_name: string | null
  is_completed: boolean
}

export interface MobileBracketResponse {
  tournament_id: number | null
  has_lightning: boolean
  ko_rounds: MobileBracketRound[]
  nebenrunde: MobileNebenrundeMatch[]
  rumble: RumbleState | null
}

export interface MobilePlayerStats {
  player_id: number
  name: string
  avg_score: number
  wins: number
  losses: number
  bonus_points: number
  event_counts: Record<string, number>
}

export interface MobileStatsResponse {
  tournament_id: number | null
  players: MobilePlayerStats[]
  totals: Record<string, number>
}

/** Accuracy of a player: spread of the throws in mm. */
export interface ThrowProfile {
  sigma: number
  strong_sigma: number
  /** Fields with the smaller spread, e.g. "20", "D16", "T20" or "Bull" */
  strong_fields: string[]
}

export interface MobileProfileResponse {
  tournament_id: number | null
  player_id: number
  name: string
  is_spectator: boolean
  photo_url: string | null
  nickname: string | null
  fun_fact: string | null
  // Vorrunde standings; rank is null for players who do not take part
  rank: number | null
  total_points: number
  bonus_points: number
  // How far the player has come, e.g. "Im Halbfinale"; null in the Vorrunde
  ko_standing: string | null
  is_rumble_winner: boolean
  // Whole tournament
  wins: number
  losses: number
  avg_score: number
  count_180: number
}

// ---------------------------------------------------------------------------
// Betting — stakes are whole ¥$, payouts and balances have cents
// ---------------------------------------------------------------------------

export type BetSide = 1 | 2

export interface BettingStake {
  player_id: number
  name: string
  side: BetSide
  amount: number
  // Free stake of a match player on themselves
  is_system: boolean
}

export interface BettingMatch {
  match_id: number
  round_type: RoundType
  round_number: number
  legs_to_win: number
  team1_ids: number[]
  team2_ids: number[]
  team1_name: string
  team2_name: string
  is_open: boolean
  pot: number
  bet_count: number
  // Null / empty while betting is open
  odds1: number | null
  odds2: number | null
  stakes: BettingStake[]
  winner_side: BetSide | null
}

export interface RumbleStake {
  player_id: number
  name: string
  pick_id: number
  amount: number
  // Free stake of a participant on themselves
  is_system: boolean
}

export interface BettingRumble {
  rumble_id: number
  is_open: boolean
  pot: number
  bet_count: number
  winner_id: number | null
  // In the order of play; the odds are null and the stakes empty while betting is open
  participants: { player_id: number; name: string; odds: number | null }[]
  stakes: RumbleStake[]
}

export interface BettingLeaderboardEntry {
  rank: number
  player_id: number
  name: string
  is_guest: boolean
  total: number
}

export interface BettingOverview {
  tournament_id: number | null
  tournament_name: string | null
  is_finished: boolean
  matches: BettingMatch[]
  rumble: BettingRumble | null
  leaderboard: BettingLeaderboardEntry[]
}

export interface MobileBet {
  match_id: number
  side: BetSide
  amount: number
  // Null while the match is undecided, 0 for a lost bet
  payout: number | null
}

export interface MobileWinning {
  match_id: number
  payout: number
}

export interface MobileRumbleBet {
  pick_id: number
  amount: number
  // Null while the Rumble is undecided, 0 for a lost bet
  payout: number | null
}

export interface MobileBettingResponse extends BettingOverview {
  player_id: number
  available: number
  open_stakes: number
  my_bets: MobileBet[]
  my_winnings: MobileWinning[]
  my_rumble_bet: MobileRumbleBet | null
  // Payout of the own system stake
  my_rumble_winnings: number | null
}

// ---------------------------------------------------------------------------
// Cameras
// ---------------------------------------------------------------------------

export type CameraState =
  | 'off'
  | 'starting'
  | 'board_unknown'
  | 'ready'
  | 'no_picture'
  | 'restless'
  | 'recalibrate'
  | 'stopped'

export type CameraMode = 'choose' | 'align' | 'off'

/** Position in the 1280x720 picture of a camera. */
export type CameraPoint = [x: number, y: number]

export interface CameraInfo {
  index: number
  name: string
  // In the order of the calibration; null: not known
  number: number | null
  // Has a picture
  ok: boolean
}

export interface CameraDart {
  // T20, B, BE or 0
  field: string
  sure: boolean
  // Nearest first
  neighbours: string[]
}

export interface CameraStatus {
  enabled: boolean
  calibrated: boolean
  state: CameraState
  cameras: CameraInfo[]
  // The last error; it stays after the problem is solved
  error: string | null
  // Since the last empty board
  darts: CameraDart[]
}

export interface CameraPicture {
  index: number
  name: string
  // USB vendor and product
  kind: string
  // Base64
  jpeg: string
  sharpness: number
}

export interface CameraCalibration {
  // The clicks did not fit
  error: string | null
  // In mm
  deviation: number | null
  // The picture with the grid, base64
  jpeg: string | null
}
