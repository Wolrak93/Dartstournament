import type {
  AdminStatus,
  AdminToken,
  CameraCalibration,
  CameraMode,
  CameraPicture,
  CameraPoint,
  CameraStatus,
  Player,
  PlayerInput,
  Tournament,
  TournamentDetail,
  TournamentCreateRequest,
  StandingEntry,
  MatchRead,
  BullThrowRequest,
  BullThrowResponse,
  KOBracketResponse,
  LightningResponse,
  VisitRequest,
  VisitResponse,
  VisitHistoryItem,
  MatchStateResponse,
  MobileLoginRequest,
  MobileLoginResponse,
  MobileMatchesResponse,
  MobileStandingsResponse,
  MobileBracketResponse,
  MobileStatsResponse,
  MobileProfileResponse,
  ThrowProfile,
  BettingOverview,
  MobileBettingResponse,
  BetSide,
  PendingBullThrow,
  PendingDart,
  LiveQuickmatch,
  QuickmatchAction,
  QuickmatchAdvice,
  RumbleState,
  RumbleVisitResult,
} from './types'

import { getAdminToken, lockAdmin } from '../admin/adminAuth'
import { ApiError } from './ApiError'
import { expireLogin, getToken } from '../mobile/mobileAuth'
import type { ThrownDart } from '../quickmatch/engine'

// Defaults to the same-origin /api prefix, which Vite proxies to the backend
// (see vite.config.ts), so phones only need the address of the frontend.
export const API_BASE: string =
  (import.meta.env.VITE_API_URL as string | undefined) ?? '/api'

// WebSocket URLs are built absolute: a relative base is resolved against the page host.
export const WS_BASE: string = API_BASE.startsWith('/')
  ? `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}${API_BASE}`
  : API_BASE.replace(/^http/, 'ws')

// Returns the full URL for a player photo served as a static file by the backend.
export const playerPhotoUrl = (photoPath: string): string =>
  `${API_BASE}/static/${photoPath}`

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

async function apiGet<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`)
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: response.statusText }))
    throw new Error((err as { detail?: string }).detail ?? response.statusText)
  }
  return response.json() as Promise<T>
}

async function apiDelete<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, { method: 'DELETE' })
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: response.statusText }))
    throw new Error((err as { detail?: string }).detail ?? response.statusText)
  }
  return response.json() as Promise<T>
}

async function apiSendNoContent(method: 'POST' | 'DELETE', path: string): Promise<void> {
  const response = await fetch(`${API_BASE}${path}`, { method })
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: response.statusText }))
    throw new Error((err as { detail?: string }).detail ?? response.statusText)
  }
}

async function apiPost<T, B = unknown>(path: string, body?: B): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: response.statusText }))
    throw new Error((err as { detail?: string }).detail ?? response.statusText)
  }
  return response.json() as Promise<T>
}

// Requests of the phone. Without a valid token the login page comes back.
async function apiGetAuth<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${getToken() ?? ''}` },
  })
  if (!response.ok) {
    if (response.status === 401) expireLogin()
    const err = await response.json().catch(() => ({ detail: response.statusText }))
    throw new Error((err as { detail?: string }).detail ?? response.statusText)
  }
  return response.json() as Promise<T>
}

async function apiSendAuth(
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<void> {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${getToken() ?? ''}`,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    if (response.status === 401) expireLogin()
    const err = (await response.json().catch(() => ({ detail: response.statusText }))) as {
      detail?: string
      code?: string
    }
    throw new ApiError(err.detail ?? response.statusText, err.code)
  }
}

// Requests of the start page. Without a valid admin token the PIN page comes back.
async function apiAdmin<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const isFile = body instanceof Blob
  const token = getAdminToken()
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      ...(token !== null && { Authorization: `Bearer ${token}` }),
      ...(body !== undefined && !isFile && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined || isFile ? body : JSON.stringify(body),
  })
  if (!response.ok) {
    const err = (await response.json().catch(() => ({ detail: response.statusText }))) as {
      detail?: string
      code?: string
    }
    if (err.code === 'admin_required') lockAdmin()
    throw new ApiError(err.detail ?? response.statusText, err.code)
  }
  return (response.status === 204 ? undefined : await response.json()) as T
}

// ---------------------------------------------------------------------------
// Admin PIN
// ---------------------------------------------------------------------------

export const getAdminStatus = (): Promise<AdminStatus> =>
  apiAdmin<AdminStatus>('GET', '/admin/status')

export const setFirstAdminPin = (pin: string): Promise<AdminToken> =>
  apiPost<AdminToken>('/admin/setup', { pin })

export const adminLogin = (pin: string): Promise<AdminToken> =>
  apiPost<AdminToken>('/admin/login', { pin })

export const changeAdminPin = (currentPin: string, newPin: string): Promise<AdminToken> =>
  apiAdmin<AdminToken>('PUT', '/admin/pin', { current_pin: currentPin, new_pin: newPin })

// ---------------------------------------------------------------------------
// Player endpoints
// ---------------------------------------------------------------------------

export const getPlayers = (): Promise<Player[]> => apiGet<Player[]>('/players')

export const createPlayer = (input: PlayerInput): Promise<Player> =>
  apiAdmin<Player>('POST', '/players', input)

export const updatePlayer = (playerId: number, input: PlayerInput): Promise<Player> =>
  apiAdmin<Player>('PATCH', `/players/${playerId}`, input)

export const uploadPlayerPhoto = (playerId: number, file: File): Promise<Player> =>
  apiAdmin<Player>('PUT', `/players/${playerId}/photo`, file)

export const uploadPlayerMusic = (playerId: number, file: File): Promise<Player> =>
  apiAdmin<Player>('PUT', `/players/${playerId}/music`, file)

export const getMatch = (matchId: number): Promise<MatchRead> =>
  apiGet<MatchRead>(`/matches/${matchId}`)

// ---------------------------------------------------------------------------
// Tournament endpoints
// ---------------------------------------------------------------------------

export const getTournaments = (): Promise<Tournament[]> =>
  apiGet<Tournament[]>('/tournaments')

export const getTournamentById = (tournamentId: number): Promise<TournamentDetail> =>
  apiGet<TournamentDetail>(`/tournaments/${tournamentId}`)

export const startKOPhase = (tournamentId: number): Promise<KOBracketResponse> =>
  apiPost<KOBracketResponse>(`/tournaments/${tournamentId}/ko/start`)

// Creates the semi-finals, or afterwards the final and the Rumble.
export const startNextKORound = (tournamentId: number): Promise<KOBracketResponse> =>
  apiPost<KOBracketResponse>(`/tournaments/${tournamentId}/ko/next-round`)

export const createTournament = (body: TournamentCreateRequest): Promise<Tournament> =>
  apiAdmin<Tournament>('POST', '/tournaments', body)

export const cloneTournament = (tournamentId: number): Promise<Tournament> =>
  apiAdmin<Tournament>('POST', `/tournaments/${tournamentId}/clone`)

// The phones show the tournament that the main screen has opened last.
export const activateTournament = (tournamentId: number): Promise<void> =>
  apiAdmin<void>('POST', `/tournaments/${tournamentId}/activate`)

// An empty name removes the name; the date is shown instead.
export const renameTournament = (tournamentId: number, name: string): Promise<Tournament> =>
  apiAdmin<Tournament>('PATCH', `/tournaments/${tournamentId}`, { name })

export const startTournament = (tournamentId: number): Promise<unknown> =>
  apiAdmin<unknown>('POST', `/tournaments/${tournamentId}/start`)

// The main screen shows the bull throw: a referee can volunteer on the phone now.
export const openMatch = (matchId: number): Promise<void> =>
  apiSendNoContent('POST', `/matches/${matchId}/open`)

export const recordBullThrow = (
  matchId: number,
  body: BullThrowRequest,
): Promise<BullThrowResponse> =>
  apiPost<BullThrowResponse, BullThrowRequest>(`/matches/${matchId}/bull-throw`, body)

export const startMatch = (matchId: number): Promise<unknown> =>
  apiPost<unknown>(`/matches/${matchId}/start`)

export const getStandings = (tournamentId: number): Promise<StandingEntry[]> =>
  apiGet<StandingEntry[]>(`/tournaments/${tournamentId}/standings`)

export const getNextMatches = (tournamentId: number): Promise<MatchRead[]> =>
  apiGet<MatchRead[]>(`/tournaments/${tournamentId}/matches/next`)

export const getKOBracket = (tournamentId: number): Promise<KOBracketResponse> =>
  apiGet<KOBracketResponse>(`/tournaments/${tournamentId}/ko/bracket`)

export const getLightning = (tournamentId: number): Promise<LightningResponse> =>
  apiGet<LightningResponse>(`/tournaments/${tournamentId}/lightning`)

export const getMatchState = (matchId: number): Promise<MatchStateResponse> =>
  apiGet<MatchStateResponse>(`/matches/${matchId}/state`)

export const triggerNextRound = (tournamentId: number): Promise<MatchRead[]> =>
  apiPost<MatchRead[]>(`/tournaments/${tournamentId}/next-round`)

export const recordVisit = (matchId: number, body: VisitRequest): Promise<VisitResponse> =>
  apiPost<VisitResponse, VisitRequest>(`/matches/${matchId}/visits`, body)

export const getMatchVisits = (matchId: number): Promise<VisitHistoryItem[]> =>
  apiGet<VisitHistoryItem[]>(`/matches/${matchId}/visits`)

export const undoLastVisit = (matchId: number): Promise<{ undone_visit_id: number; match_id: number }> =>
  apiDelete(`/matches/${matchId}/visits/last`)

// Ends the role of the referee on the phone, so that the laptop can enter again.
export const endRefereeRole = (matchId: number): Promise<void> =>
  apiSendNoContent('DELETE', `/matches/${matchId}/referee`)

// null: tournaments before the last round, and older ones with a third-place match
export const getRumble = (tournamentId: number): Promise<RumbleState | null> =>
  apiGet<RumbleState | null>(`/tournaments/${tournamentId}/rumble`)

export const getRumbleState = (rumbleId: number): Promise<RumbleState> =>
  apiGet<RumbleState>(`/rumbles/${rumbleId}/state`)

// The main screen shows the Rumble: a referee can volunteer on the phone now.
export const openRumble = (rumbleId: number): Promise<void> =>
  apiSendNoContent('POST', `/rumbles/${rumbleId}/open`)

export const startRumble = (rumbleId: number): Promise<RumbleState> =>
  apiPost<RumbleState>(`/rumbles/${rumbleId}/start`)

export const recordRumbleVisit = (
  rumbleId: number,
  body: VisitRequest,
): Promise<RumbleVisitResult> =>
  apiPost<RumbleVisitResult, VisitRequest>(`/rumbles/${rumbleId}/visits`, body)

export const undoRumbleVisit = (rumbleId: number, knownVisits: number): Promise<void> =>
  apiSendNoContent('DELETE', `/rumbles/${rumbleId}/visits/last?known_visits=${knownVisits}`)

export const endRumbleRefereeRole = (rumbleId: number): Promise<void> =>
  apiSendNoContent('DELETE', `/rumbles/${rumbleId}/referee`)

/** playerId: null for a guest. */
export const getQuickmatchAdvice = (
  playerId: number | null,
  remaining: number,
  singleOut: boolean,
): Promise<QuickmatchAdvice> =>
  apiPost('/quickmatch/suggestions', {
    player_id: playerId,
    remaining,
    single_out: singleOut,
  })

export const throwComputerVisit = async (
  average: number,
  remaining: number,
  singleOut: boolean,
): Promise<ThrownDart[]> => {
  const visit = await apiPost<{ darts: ThrownDart[] }>('/quickmatch/computer-visit', {
    average,
    remaining,
    single_out: singleOut,
  })
  return visit.darts
}

export const deleteTournament = (tournamentId: number): Promise<void> =>
  apiAdmin<void>('DELETE', `/tournaments/${tournamentId}`)

// ---------------------------------------------------------------------------
// Cameras
// ---------------------------------------------------------------------------

export const getCameraStatus = (): Promise<CameraStatus> =>
  apiAdmin<CameraStatus>('GET', '/camera/status')

// Live pictures of the setup. Without this request for 15 s, the backend ends the setup.
export const getCameraPictures = async (): Promise<CameraPicture[]> =>
  (await apiAdmin<{ pictures: CameraPicture[] }>('GET', '/camera/pictures')).pictures

/** indexes: the three chosen cameras, only for "align". */
export const setCameraMode = (mode: CameraMode, indexes?: number[]): Promise<CameraStatus> =>
  apiAdmin<CameraStatus>('POST', '/camera/mode', { mode, indexes })

export const lockCameraExposure = (): Promise<unknown> =>
  apiAdmin<unknown>('POST', '/camera/exposure')

/** Pictures for the clicks, in the order of the chosen cameras. */
export const takeCameraSnapshot = async (): Promise<CameraPicture[]> =>
  (await apiAdmin<{ pictures: CameraPicture[] }>('POST', '/camera/snapshot')).pictures

/** camera: position among the chosen cameras. clicks: pixels of the 1280x720 picture. */
export const calibrateCamera = (
  camera: number,
  clicks: CameraPoint[],
): Promise<CameraCalibration> =>
  apiAdmin<CameraCalibration>('POST', '/camera/calibrate', { camera, clicks })

export const saveCameraCalibration = (): Promise<CameraStatus> =>
  apiAdmin<CameraStatus>('PUT', '/camera/calibration')

export const setCameraEnabled = (enabled: boolean): Promise<CameraStatus> =>
  apiAdmin<CameraStatus>('PUT', '/camera/enabled', { enabled })

export const reportBoardEmpty = (): Promise<CameraStatus> =>
  apiAdmin<CameraStatus>('POST', '/camera/board-empty')

// ---------------------------------------------------------------------------
// Mobile endpoints
// ---------------------------------------------------------------------------

export const mobileLogin = (
  playerId: number,
  pin: string,
): Promise<MobileLoginResponse> =>
  apiPost<MobileLoginResponse, MobileLoginRequest>('/mobile/auth/login', {
    player_id: playerId,
    pin,
  })

export const mobileRegister = (name: string, pin: string): Promise<MobileLoginResponse> =>
  apiPost<MobileLoginResponse>('/mobile/auth/register', { name, pin })

export const getMobileMatches = (): Promise<MobileMatchesResponse> =>
  apiGetAuth<MobileMatchesResponse>('/mobile/matches')

export const getMobileStandings = (): Promise<MobileStandingsResponse> =>
  apiGetAuth<MobileStandingsResponse>('/mobile/standings')

export const getMobileBracket = (): Promise<MobileBracketResponse> =>
  apiGetAuth<MobileBracketResponse>('/mobile/bracket')

export const getMobileStats = (): Promise<MobileStatsResponse> =>
  apiGetAuth<MobileStatsResponse>('/mobile/stats')

export const getMobileMe = (): Promise<MobileProfileResponse> =>
  apiGetAuth<MobileProfileResponse>('/mobile/me')

// null: the player has no profile and gets the standard checkouts.
export const getThrowProfile = (): Promise<ThrowProfile | null> =>
  apiGetAuth<ThrowProfile | null>('/mobile/throw-profile')

export const saveThrowProfile = (profile: ThrowProfile): Promise<void> =>
  apiSendAuth('PUT', '/mobile/throw-profile', profile)

export const deleteThrowProfile = (): Promise<void> =>
  apiSendAuth('DELETE', '/mobile/throw-profile')

// ---------------------------------------------------------------------------
// Referee on the phone (the laptop uses the functions without a token above)
// ---------------------------------------------------------------------------

export const claimReferee = (matchId: number): Promise<void> =>
  apiSendAuth('PUT', `/mobile/matches/${matchId}/referee`)

export const releaseReferee = (matchId: number): Promise<void> =>
  apiSendAuth('DELETE', `/mobile/matches/${matchId}/referee`)

// Shows the darts entered so far on the laptop.
export const sendPendingDarts = (
  matchId: number,
  knownVisits: number,
  darts: PendingDart[],
): Promise<void> =>
  apiSendAuth('POST', `/mobile/matches/${matchId}/darts`, {
    known_visits: knownVisits,
    darts,
  })

// Shows the current selection of the bull throw on the laptop.
export const sendPendingBullThrow = (
  matchId: number,
  selection: PendingBullThrow,
): Promise<void> => apiSendAuth('POST', `/mobile/matches/${matchId}/bull-throw`, selection)

export const refereeBullThrow = (matchId: number, body: BullThrowRequest): Promise<void> =>
  apiSendAuth('POST', `/matches/${matchId}/bull-throw`, body)

export const refereeStartMatch = (matchId: number): Promise<void> =>
  apiSendAuth('POST', `/matches/${matchId}/start`)

export const refereeRecordVisit = (matchId: number, body: VisitRequest): Promise<void> =>
  apiSendAuth('POST', `/matches/${matchId}/visits`, body)

export const refereeUndoVisit = (matchId: number, knownVisits: number): Promise<void> =>
  apiSendAuth('DELETE', `/matches/${matchId}/visits/last?known_visits=${knownVisits}`)

// ---- Quickmatch of the main screen ----

export const getLiveQuickmatch = (): Promise<{ quickmatch: LiveQuickmatch | null }> =>
  apiGetAuth('/mobile/quickmatch')

export const claimQuickmatch = (): Promise<void> =>
  apiSendAuth('PUT', '/mobile/quickmatch/control')

export const releaseQuickmatch = (): Promise<void> =>
  apiSendAuth('DELETE', '/mobile/quickmatch/control')

export const sendQuickmatchDarts = (
  match: string,
  totalVisits: number,
  darts: PendingDart[],
): Promise<void> =>
  apiSendAuth('POST', '/mobile/quickmatch/darts', { match, total_visits: totalVisits, darts })

/** Answered when the main screen has carried it out. */
export const sendQuickmatchAction = (action: QuickmatchAction): Promise<void> =>
  apiSendAuth('POST', '/mobile/quickmatch/actions', action)

// ---- Referee of the Rumble ----

export const claimRumbleReferee = (rumbleId: number): Promise<void> =>
  apiSendAuth('PUT', `/mobile/rumbles/${rumbleId}/referee`)

export const releaseRumbleReferee = (rumbleId: number): Promise<void> =>
  apiSendAuth('DELETE', `/mobile/rumbles/${rumbleId}/referee`)

export const sendRumblePendingDarts = (
  rumbleId: number,
  knownVisits: number,
  darts: PendingDart[],
): Promise<void> =>
  apiSendAuth('POST', `/mobile/rumbles/${rumbleId}/darts`, {
    known_visits: knownVisits,
    darts,
  })

export const refereeStartRumble = (rumbleId: number): Promise<void> =>
  apiSendAuth('POST', `/rumbles/${rumbleId}/start`)

export const refereeRecordRumbleVisit = (rumbleId: number, body: VisitRequest): Promise<void> =>
  apiSendAuth('POST', `/rumbles/${rumbleId}/visits`, body)

export const refereeUndoRumbleVisit = (rumbleId: number, knownVisits: number): Promise<void> =>
  apiSendAuth('DELETE', `/rumbles/${rumbleId}/visits/last?known_visits=${knownVisits}`)

// ---------------------------------------------------------------------------
// Betting
// ---------------------------------------------------------------------------

export const getBetting = (tournamentId: number): Promise<BettingOverview> =>
  apiGet<BettingOverview>(`/tournaments/${tournamentId}/betting`)

export const closeBetting = (matchId: number): Promise<unknown> =>
  apiPost<unknown>(`/matches/${matchId}/close-betting`)

export const getMobileBetting = (): Promise<MobileBettingResponse> =>
  apiGetAuth<MobileBettingResponse>('/mobile/betting')

export const placeBet = (matchId: number, side: BetSide, amount: number): Promise<void> =>
  apiSendAuth('PUT', `/mobile/bets/${matchId}`, { side, amount })

export const withdrawBet = (matchId: number): Promise<void> =>
  apiSendAuth('DELETE', `/mobile/bets/${matchId}`)

export const placeRumbleBet = (rumbleId: number, pickId: number, amount: number): Promise<void> =>
  apiSendAuth('PUT', `/mobile/rumbles/${rumbleId}/bet`, { pick_id: pickId, amount })

export const withdrawRumbleBet = (rumbleId: number): Promise<void> =>
  apiSendAuth('DELETE', `/mobile/rumbles/${rumbleId}/bet`)
