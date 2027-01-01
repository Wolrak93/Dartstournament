import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as client from '../api/client'
import { getAdminToken, onAdminLock, setAdminToken } from '../admin/adminAuth'
import { clearToken, isLoggedIn, setToken } from '../mobile/mobileAuth'
import type { VisitRequest } from '../api/types'

const visit = { player_id: 1, dart1: 20, dart2: 0, dart3: 0 } as VisitRequest
const darts = [{ label: 'T20', value: 60 }]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('API client', () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockImplementation(async () => json({}))
    vi.stubGlobal('fetch', fetchMock)
    setToken('secret')
    setAdminToken('admin-secret')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    clearToken()
    localStorage.clear()
  })

  // [request, method, path, body]
  const laptop: [() => Promise<unknown>, string, string, unknown?][] = [
    [() => client.getMatchState(3), 'GET', '/matches/3/state'],
    [() => client.startKOPhase(2), 'POST', '/tournaments/2/ko/start'],
    [() => client.startNextKORound(2), 'POST', '/tournaments/2/ko/next-round'],
    [() => client.triggerNextRound(2), 'POST', '/tournaments/2/next-round'],
    [
      () => client.recordBullThrow(3, { winner_id: 1 }),
      'POST',
      '/matches/3/bull-throw',
      { winner_id: 1 },
    ],
    [() => client.recordVisit(3, visit), 'POST', '/matches/3/visits', visit],
    [() => client.undoLastVisit(3), 'DELETE', '/matches/3/visits/last'],
    [() => client.openMatch(3), 'POST', '/matches/3/open'],
    [() => client.openRumble(4), 'POST', '/rumbles/4/open'],
    [() => client.endRefereeRole(3), 'DELETE', '/matches/3/referee'],
    [() => client.undoRumbleVisit(4, 7), 'DELETE', '/rumbles/4/visits/last?known_visits=7'],
    [() => client.closeBetting(3), 'POST', '/matches/3/close-betting'],
  ]

  const input = {
    name: 'Lars',
    nickname: '',
    championship_count: 1,
    fun_fact: '',
    best_performance: '',
  }
  const undo = { match: 'a', total_visits: 2, action: 'undo' as const, darts: [] }
  const newTournament = { player_ids: [1, 2], mode: 'swiss' as const, has_lightning: true }
  const admin: [() => Promise<unknown>, string, string, unknown?][] = [
    [() => client.getAdminStatus(), 'GET', '/admin/status'],
    [
      () => client.changeAdminPin('1234', '5678'),
      'PUT',
      '/admin/pin',
      { current_pin: '1234', new_pin: '5678' },
    ],
    [() => client.createPlayer(input), 'POST', '/players', input],
    [() => client.updatePlayer(4, input), 'PATCH', '/players/4', input],
    [() => client.createTournament(newTournament), 'POST', '/tournaments', newTournament],
    [() => client.startTournament(2), 'POST', '/tournaments/2/start'],
    [() => client.cloneTournament(2), 'POST', '/tournaments/2/clone'],
    [() => client.renameTournament(2, 'Finale'), 'PATCH', '/tournaments/2', { name: 'Finale' }],
    [() => client.deleteTournament(2), 'DELETE', '/tournaments/2'],
    [() => client.getCameraStatus(), 'GET', '/camera/status'],
    [() => client.getCameraPictures(), 'GET', '/camera/pictures'],
    [() => client.setCameraMode('off'), 'POST', '/camera/mode', { mode: 'off' }],
    [
      () => client.setCameraMode('align', [1, 2, 3]),
      'POST',
      '/camera/mode',
      { mode: 'align', indexes: [1, 2, 3] },
    ],
    [() => client.lockCameraExposure(), 'POST', '/camera/exposure'],
    [() => client.takeCameraSnapshot(), 'POST', '/camera/snapshot'],
    [
      () => client.calibrateCamera(0, [[640, 360]]),
      'POST',
      '/camera/calibrate',
      { camera: 0, clicks: [[640, 360]] },
    ],
    [() => client.saveCameraCalibration(), 'PUT', '/camera/calibration'],
    [() => client.setCameraEnabled(true), 'PUT', '/camera/enabled', { enabled: true }],
    [() => client.reportBoardEmpty(), 'POST', '/camera/board-empty'],
  ]

  const phone: [() => Promise<unknown>, string, string, unknown?][] = [
    [() => client.getMobileBetting(), 'GET', '/mobile/betting'],
    [() => client.claimReferee(3), 'PUT', '/mobile/matches/3/referee'],
    [() => client.releaseReferee(3), 'DELETE', '/mobile/matches/3/referee'],
    [
      () => client.sendPendingDarts(3, 5, darts),
      'POST',
      '/mobile/matches/3/darts',
      { known_visits: 5, darts },
    ],
    [
      () => client.sendPendingBullThrow(3, { best_player_id: 1, best_opponent_id: null }),
      'POST',
      '/mobile/matches/3/bull-throw',
      { best_player_id: 1, best_opponent_id: null },
    ],
    [() => client.refereeRecordVisit(3, visit), 'POST', '/matches/3/visits', visit],
    [() => client.refereeUndoVisit(3, 5), 'DELETE', '/matches/3/visits/last?known_visits=5'],
    [() => client.refereeRecordRumbleVisit(4, visit), 'POST', '/rumbles/4/visits', visit],
    [() => client.placeBet(3, 2, 50), 'PUT', '/mobile/bets/3', { side: 2, amount: 50 }],
    [() => client.withdrawBet(3), 'DELETE', '/mobile/bets/3'],
    [() => client.getLiveQuickmatch(), 'GET', '/mobile/quickmatch'],
    [() => client.claimQuickmatch(), 'PUT', '/mobile/quickmatch/control'],
    [() => client.releaseQuickmatch(), 'DELETE', '/mobile/quickmatch/control'],
    [
      () => client.sendQuickmatchDarts('a', 2, [{ label: 'T20', value: 60 }]),
      'POST',
      '/mobile/quickmatch/darts',
      { match: 'a', total_visits: 2, darts: [{ label: 'T20', value: 60 }] },
    ],
    [() => client.sendQuickmatchAction(undo), 'POST', '/mobile/quickmatch/actions', undo],
    [
      () => client.placeRumbleBet(4, 9, 50),
      'PUT',
      '/mobile/rumbles/4/bet',
      { pick_id: 9, amount: 50 },
    ],
  ]

  const sent = () => {
    const [url, init] = fetchMock.mock.calls[0]
    return {
      method: init?.method ?? 'GET',
      path: url.replace(client.API_BASE, ''),
      body: init?.body === undefined ? undefined : (JSON.parse(init.body as string) as unknown),
      token: new Headers(init?.headers).get('Authorization'),
      contentType: new Headers(init?.headers).get('Content-Type'),
    }
  }

  // The backend refuses a request with a token if its owner is not the referee.
  it.each(laptop)('sends laptop request %# without a token', async (request, method, path, body) => {
    await request()
    const contentType = body === undefined ? null : 'application/json'
    expect(sent()).toEqual({ method, path, body, token: null, contentType })
  })

  it.each(phone)('sends phone request %# with the token', async (request, method, path, body) => {
    await request()
    const contentType = body === undefined ? null : 'application/json'
    expect(sent()).toEqual({ method, path, body, token: 'Bearer secret', contentType })
  })

  it.each(admin)('sends admin request %# with its token', async (request, method, path, body) => {
    await request()
    const contentType = body === undefined ? null : 'application/json'
    expect(sent()).toEqual({ method, path, body, token: 'Bearer admin-secret', contentType })
  })

  it.each([
    ['photo', client.uploadPlayerPhoto],
    ['music', client.uploadPlayerMusic],
  ])('sends the %s of a player as it is', async (kind, upload) => {
    const file = new File(['content'], 'file.bin')
    await upload(4, file)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${client.API_BASE}/players/4/${kind}`)
    expect(init?.method).toBe('PUT')
    expect(init?.body).toBe(file)
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer admin-secret')
  })

  it('locks the start page only if the admin token is refused', async () => {
    const listener = vi.fn()
    const stop = onAdminLock(listener)
    const refuse = (code: string) =>
      fetchMock.mockImplementation(async () => json({ detail: 'Nein.', code }, 401))

    refuse('wrong_pin')
    await expect(client.changeAdminPin('1234', '5678')).rejects.toThrow('Nein.')
    expect(getAdminToken()).toBe('admin-secret')
    expect(listener).not.toHaveBeenCalled()

    refuse('admin_required')
    await expect(client.deleteTournament(2)).rejects.toThrow('Nein.')
    expect(getAdminToken()).toBeNull()
    expect(listener).toHaveBeenCalledOnce()
    stop()
  })

  it('ends the login on the phone only if its token is refused', async () => {
    const refuse = (status: number) =>
      fetchMock.mockImplementation(async () => json({ detail: 'Nein.' }, status))

    refuse(409)
    await expect(client.getMobileMe()).rejects.toThrow('Nein.')
    await expect(client.claimReferee(3)).rejects.toThrow('Nein.')
    refuse(401)
    await expect(client.mobileLogin(5, '0000')).rejects.toThrow('Nein.')
    expect(isLoggedIn()).toBe(true)

    await expect(client.getMobileMe()).rejects.toThrow('Nein.')
    expect(isLoggedIn()).toBe(false)

    setToken('secret')
    await expect(client.claimReferee(3)).rejects.toThrow('Nein.')
    expect(isLoggedIn()).toBe(false)
  })

  it('sends the situation of a quickmatch', async () => {
    await client.getQuickmatchAdvice(null, 170, true)
    fetchMock.mockImplementation(async () => json({ darts: [{ value: 60, band: 'triple' }] }))
    const darts = await client.throwComputerVisit(40, 501, false)

    const requests = fetchMock.mock.calls.map(([url, init]) => [
      url.replace(client.API_BASE, ''),
      JSON.parse(String(init?.body)),
    ])
    expect(requests).toEqual([
      ['/quickmatch/suggestions', { player_id: null, remaining: 170, single_out: true }],
      ['/quickmatch/computer-visit', { average: 40, remaining: 501, single_out: false }],
    ])
    expect(darts).toEqual([{ value: 60, band: 'triple' }])
  })

  it.each([
    ['GET', () => client.getPlayers()],
    ['DELETE of the start page', () => client.deleteTournament(2)],
    ['POST', () => client.startMatch(3)],
    ['DELETE', () => client.undoLastVisit(3)],
    ['DELETE without content', () => client.endRefereeRole(3)],
    ['GET with token', () => client.getMobileMe()],
    ['PUT with token', () => client.claimReferee(3)],
  ])('passes on the reason of a refused %s request', async (_name, request) => {
    fetchMock.mockImplementation(async () => json({ detail: 'Das geht gerade nicht.' }, 409))
    await expect(request()).rejects.toThrow('Das geht gerade nicht.')

    // E.g. the proxy answers while the backend is restarted.
    fetchMock.mockImplementation(
      async () => new Response('<html>', { status: 502, statusText: 'Bad Gateway' }),
    )
    await expect(request()).rejects.toThrow('Bad Gateway')
  })
})
