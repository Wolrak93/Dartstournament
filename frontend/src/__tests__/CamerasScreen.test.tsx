import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/ApiError'
import type { CameraDart, CameraPicture, CameraState, CameraStatus } from '../api/types'
import CamerasScreen from '../camera/CamerasScreen'

vi.mock('../api/client', () => ({
  getCameraStatus: vi.fn(),
  getCameraPictures: vi.fn(),
  setCameraMode: vi.fn(),
  lockCameraExposure: vi.fn(),
  takeCameraSnapshot: vi.fn(),
  calibrateCamera: vi.fn(),
  saveCameraCalibration: vi.fn(),
  setCameraEnabled: vi.fn(),
  reportBoardEmpty: vi.fn(),
}))

import {
  calibrateCamera,
  getCameraPictures,
  getCameraStatus,
  lockCameraExposure,
  reportBoardEmpty,
  saveCameraCalibration,
  setCameraEnabled,
  setCameraMode,
  takeCameraSnapshot,
} from '../api/client'

const NAMES = ['Webcam', 'USB 1', 'USB 2', 'USB 3']
const picture = (index: number, sharpness = 100): CameraPicture => ({
  index,
  name: NAMES[index],
  kind: index === 0 ? '1111:2222' : '0BDA:5844',
  jpeg: `live${index}`,
  sharpness,
})
const pictures = (indexes: number[]) => indexes.map((index) => picture(index))

const makeStatus = (overrides: Partial<CameraStatus> = {}): CameraStatus => ({
  enabled: true,
  calibrated: true,
  state: 'ready',
  cameras: [1, 2, 3].map((index) => ({ index, name: NAMES[index], number: index, ok: true })),
  error: null,
  darts: [],
  ...overrides,
})
const off = makeStatus({ enabled: false, state: 'off', cameras: [] })

const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const press = async (name: string | RegExp) => {
  fireEvent.click(button(name))
  await wait()
}
const alerts = () => screen.queryAllByRole('alert').map((alert) => alert.textContent)

async function open(status: CameraStatus = makeStatus()) {
  vi.mocked(getCameraStatus).mockResolvedValue(status)
  const router = createMemoryRouter(
    [
      { path: '/', element: <p>Startseite</p> },
      { path: '/cameras', element: <CamerasScreen /> },
    ],
    { initialEntries: ['/', '/cameras'] },
  )
  render(<RouterProvider router={router} />)
  await wait()
  return router
}

async function openChoose() {
  const router = await open(off)
  await press('Kameras einrichten')
  return router
}

async function openAlign() {
  const router = await openChoose()
  for (const name of [/USB 1/, /USB 2/, /USB 3/]) await press(name)
  vi.mocked(getCameraPictures).mockResolvedValue(pictures([1, 2, 3]))
  await press('Weiter')
  await wait(400)
  return router
}

async function openCalibration() {
  const router = await openAlign()
  await press('Belichtung festlegen')
  await press('Weiter')
  return router
}

const snapshot = () => screen.getByRole('img', { name: /Bild der Kamera/ })

/** A click at a position of the 1280x720 picture, which is shown with half its size. */
async function clickAt(x: number, y: number) {
  const image = snapshot()
  vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 640, 360))
  fireEvent.click(image, { clientX: 100 + x / 2, clientY: 50 + y / 2 })
  await wait()
}
async function clickFour() {
  for (const [x, y] of [
    [640, 360],
    [1000, 420],
    [470, 640],
    [260, 310],
  ])
    await clickAt(x, y)
}

describe('CamerasScreen', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.mocked(getCameraPictures).mockResolvedValue(pictures([0, 1, 2, 3]))
    vi.mocked(setCameraMode).mockResolvedValue(off)
    vi.mocked(lockCameraExposure).mockResolvedValue([-5, -6, -6])
    vi.mocked(takeCameraSnapshot).mockResolvedValue(pictures([1, 2, 3]))
    vi.mocked(calibrateCamera).mockResolvedValue({ error: null, deviation: 0.17, jpeg: 'grid' })
    vi.mocked(saveCameraCalibration).mockResolvedValue(off)
    vi.mocked(setCameraEnabled).mockResolvedValue(makeStatus({ state: 'starting' }))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('overview', () => {
    it.each<[CameraState, string]>([
      ['starting', 'Kameras starten ...'],
      ['board_unknown', 'Board leeren, dann „Board ist leer“ tippen'],
      ['ready', 'Kameras bereit'],
      ['no_picture', 'Eine Kamera hat kein Bild'],
      ['restless', 'Zu viel Bewegung im Bild'],
      ['recalibrate', 'Bitte neu kalibrieren'],
      ['stopped', 'Kamera-Programm ausgefallen'],
    ])('describes the state %s', async (state, text) => {
      await open(makeStatus({ state }))
      expect(screen.getByRole('status')).toHaveTextContent(text)
    })

    it('says that the cameras are switched off', async () => {
      await open(off)
      expect(screen.getByRole('status')).toHaveTextContent('Kameras ausgeschaltet')
      expect(button('Kameras einrichten')).toHaveClass('admin-btn--quiet')
    })

    it('leads to a new setup if the detection cannot start', async () => {
      const error = 'Die gespeicherte Einmessung ist unbrauchbar. Bitte neu einrichten.'
      await open(makeStatus({ state: 'off', cameras: [], error }))
      expect(alerts()).toEqual([error])
      expect(screen.queryByText('Kameras ausgeschaltet')).not.toBeInTheDocument()
      expect(button('Kameras einrichten')).not.toHaveClass('admin-btn--quiet')
    })

    it('shows for each camera whether it has a picture, and why not', async () => {
      const error = 'Kamera USB 2 lässt sich nicht öffnen. Benutzt sie ein anderes Programm?'
      await open(
        makeStatus({
          state: 'no_picture',
          cameras: [
            { index: 2, name: 'USB 2', number: 1, ok: true },
            { index: 1, name: 'USB 1', number: 2, ok: false },
          ],
          error,
        }),
      )
      const items = within(screen.getByRole('list', { name: 'Kameras' })).getAllByRole('listitem')
      expect(items.map((item) => item.textContent)).toEqual([
        '1 · USB 2Bild da',
        '2 · USB 1kein Bild',
      ])
      expect(alerts()).toEqual([error])
    })

    it.each<[string, Partial<CameraStatus>]>([
      ['Die gespeicherte Einmessung ist unbrauchbar. Bitte neu einrichten.', { state: 'off' }],
      ['Keine Kamera gefunden.', { state: 'no_picture' }],
    ])('shows an error without any camera: %s', async (error, values) => {
      await open(makeStatus({ ...values, cameras: [], error }))
      expect(alerts()).toEqual([error])
    })

    it('shows that a camera is missing, without blaming the other two', async () => {
      const error = 'Nur 2 von 3 Kameras gefunden.'
      const cameras = [1, 2].map((index) => ({ index, name: NAMES[index], number: null, ok: true }))
      await open(makeStatus({ state: 'no_picture', cameras, error }))
      expect(alerts()).toEqual([error])
      expect(screen.queryByText('kein Bild')).not.toBeInTheDocument()
      // Without the third camera, nobody knows which ones these are.
      expect(screen.getByText('USB 1')).toBeInTheDocument()
    })

    it.each<Partial<CameraStatus>>([{ state: 'ready' }, { state: 'off', enabled: false }])(
      'does not show an error that is solved: %o',
      async (values) => {
        await open(makeStatus({ ...values, error: 'Nur 2 von 3 Kameras gefunden.' }))
        expect(alerts()).toEqual([])
      },
    )

    it('says what to do before a new calibration', async () => {
      const hint =
        'Ist der Lichtring an und die Sicht frei? Sonst bitte die Kameras neu einrichten.'
      await open(makeStatus({ state: 'recalibrate' }))
      expect(screen.getByText(hint)).toBeInTheDocument()
      expect(button('Kameras einrichten')).not.toHaveClass('admin-btn--quiet')
      vi.mocked(getCameraStatus).mockResolvedValue(makeStatus())
      await wait(1000)
      expect(screen.queryByText(hint)).not.toBeInTheDocument()
      expect(button('Kameras einrichten')).toHaveClass('admin-btn--quiet')
    })

    it('marks an unsure dart with a question mark', async () => {
      const darts: CameraDart[] = [
        { field: 'T20', sure: true, neighbours: ['20'] },
        { field: '5', sure: false, neighbours: ['20'] },
      ]
      await open(makeStatus({ darts }))
      const items = within(screen.getByRole('list', { name: 'Darts im Board' })).getAllByRole(
        'listitem',
      )
      expect(items.map((item) => item.textContent)).toEqual(['T20', '5 ?'])
    })

    it('loads the state every second, but never twice at the same time', async () => {
      await open()
      await wait(1000)
      expect(getCameraStatus).toHaveBeenCalledTimes(2)
      let answer = (_status: CameraStatus) => {}
      vi.mocked(getCameraStatus).mockReturnValue(new Promise((resolve) => (answer = resolve)))
      await wait(10_000)
      expect(getCameraStatus).toHaveBeenCalledTimes(3)
      answer(makeStatus({ state: 'restless' }))
      await wait()
      expect(screen.getByRole('status')).toHaveTextContent('Zu viel Bewegung im Bild')
    })

    it('shows one alert while the server is away and recovers by itself', async () => {
      await open()
      vi.mocked(getCameraStatus).mockRejectedValue(new TypeError('Failed to fetch'))
      await wait(5000)
      expect(alerts()).toEqual([expect.stringContaining('Keine Verbindung')])
      vi.mocked(getCameraStatus).mockResolvedValue(makeStatus())
      await wait(1000)
      expect(alerts()).toEqual([])
    })

    it('switches the cameras on; an older answer does not switch them back', async () => {
      await open(off)
      let answer = (_status: CameraStatus) => {}
      vi.mocked(getCameraStatus).mockReturnValue(new Promise((resolve) => (answer = resolve)))
      await wait(1000)
      const toggle = screen.getByRole('switch', { name: 'Kameras einschalten' })
      expect(toggle).not.toBeChecked()
      fireEvent.click(toggle)
      await wait()
      expect(setCameraEnabled).toHaveBeenCalledExactlyOnceWith(true)
      expect(toggle).toBeChecked()
      answer(off)
      await wait()
      expect(toggle).toBeChecked()
    })

    it('shows why switching on failed', async () => {
      vi.mocked(setCameraEnabled).mockRejectedValue(new ApiError('Datenbank gesperrt'))
      await open(off)
      fireEvent.click(screen.getByRole('switch'))
      await wait()
      expect(alerts()).toEqual(['Datenbank gesperrt'])
      expect(screen.getByRole('switch')).not.toBeChecked()
    })

    it('cannot switch on before the setup', async () => {
      await open({ ...off, calibrated: false })
      expect(screen.getByRole('switch')).toBeDisabled()
      expect(button('Kameras einrichten')).toBeEnabled()
    })

    it('reports the empty board', async () => {
      await open(makeStatus({ state: 'board_unknown' }))
      vi.mocked(reportBoardEmpty).mockResolvedValue(makeStatus())
      await press('Board ist leer')
      expect(reportBoardEmpty).toHaveBeenCalledOnce()
      expect(screen.getByRole('status')).toHaveTextContent('Kameras bereit')
    })

    it('offers no empty board without pictures', async () => {
      await open(off)
      expect(button('Board ist leer')).toBeDisabled()
    })

    it('leads back to the start page and stops asking', async () => {
      await open()
      await press('← Zurück zur Übersicht')
      expect(screen.getByText('Startseite')).toBeInTheDocument()
      await wait(5000)
      expect(getCameraStatus).toHaveBeenCalledOnce()
      expect(setCameraMode).not.toHaveBeenCalled()
    })
  })

  describe('a setup that the backend has ended', () => {
    const ended = new ApiError('Bitte zuerst die Kameras ausrichten.', 'no_setup')

    it.each([
      ['step 1', openChoose],
      ['step 2', openAlign],
    ])('is reported in %s and can begin again', async (_, openStep) => {
      await openStep()
      vi.mocked(getCameraPictures).mockRejectedValue(ended)
      await wait(400)
      expect(alerts()).toEqual(['Die Einrichtung wurde unterbrochen. Bitte beginne neu.'])
      await wait(400)
      vi.mocked(getCameraPictures).mockResolvedValue(pictures([0, 1, 2, 3]))
      await press('Neu beginnen')
      await wait(400)
      expect(alerts()).toEqual([])
      expect(setCameraMode).toHaveBeenLastCalledWith('choose', undefined)
      expect(button(/USB 1/)).toBeInTheDocument()
    })

    it('is not reported while the calibration is being saved, which ends it, too', async () => {
      await openCalibration()
      vi.mocked(getCameraPictures).mockRejectedValue(ended)
      await wait(3000)
      expect(alerts()).toEqual([])
      expect(snapshot()).toBeInTheDocument()
    })

    it('is not reported before the setup has begun', async () => {
      let answer = (_status: CameraStatus) => {}
      vi.mocked(setCameraMode).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      vi.mocked(getCameraPictures).mockRejectedValue(ended)
      await openChoose()
      await wait(400)
      // This request is still on its way when the setup begins.
      let fail = (_error: Error) => {}
      vi.mocked(getCameraPictures).mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
      await wait(400)
      vi.mocked(getCameraPictures).mockResolvedValue(pictures([0, 1, 2, 3]))
      answer(off)
      await wait()
      fail(ended)
      await wait(400)
      expect(alerts()).toEqual([])
      expect(button(/USB 1/)).toBeInTheDocument()
    })
  })

  describe('step 1', () => {
    it('sends the three chosen cameras; a fourth one cannot be chosen', async () => {
      await openChoose()
      expect(setCameraMode).toHaveBeenLastCalledWith('choose', undefined)
      await press(/USB 3/)
      await press(/Webcam/)
      expect(button('Weiter')).toBeDisabled()
      await press(/USB 1/)
      await press(/USB 2/)
      expect(button(/USB 2/)).toHaveAttribute('aria-pressed', 'false')
      await press(/Webcam/)
      expect(button('Weiter')).toBeDisabled()
      await press(/USB 2/)
      await press('Weiter')
      expect(setCameraMode).toHaveBeenLastCalledWith('align', [3, 1, 2])
      expect(screen.getByRole('heading', { name: 'Ausrichten' })).toBeInTheDocument()
    })

    it('does not count a camera that has been unplugged', async () => {
      await openChoose()
      for (const name of [/Webcam/, /USB 1/, /USB 2/]) await press(name)
      vi.mocked(getCameraPictures).mockResolvedValue(pictures([0, 1, 3]))
      await wait(400)
      expect(button('Weiter')).toBeDisabled()
      await press(/USB 3/)
      await press('Weiter')
      expect(setCameraMode).toHaveBeenLastCalledWith('align', [0, 1, 3])
    })

    it('shows which camera cannot be opened', async () => {
      await openChoose()
      const error = 'Kamera USB 1 lässt sich nicht öffnen. Benutzt sie ein anderes Programm?'
      const cameras = [
        { index: 0, name: 'Webcam', number: null, ok: true },
        { index: 1, name: 'USB 1', number: null, ok: false },
      ]
      vi.mocked(getCameraStatus).mockResolvedValue({ ...off, cameras, error })
      await wait(1000)
      expect(alerts()).toEqual([error])
    })

    it('shows why the cameras cannot be searched, until the next search', async () => {
      const error = 'Die Kameras lassen sich nicht suchen.'
      vi.mocked(getCameraPictures).mockResolvedValue([])
      await openChoose()
      vi.mocked(getCameraStatus).mockResolvedValue({ ...off, error })
      await wait(1000)
      expect(alerts()).toEqual([error])
      await wait(10_000)
      // The status is still the old one before the answer to the new search.
      let answer = (_status: CameraStatus) => {}
      vi.mocked(setCameraMode).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      await press('Kameras neu suchen')
      expect(alerts()).toEqual([])
      answer(off)
      await wait()
      expect(alerts()).toEqual([])
    })

    it('searches the cameras again and forgets the selection', async () => {
      vi.mocked(getCameraPictures).mockResolvedValue(pictures([0, 1, 2]))
      await openChoose()
      await wait(400)
      await press(/USB 1/)
      vi.mocked(getCameraPictures).mockResolvedValue([])
      let answer = (_status: CameraStatus) => {}
      vi.mocked(setCameraMode).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      await press('Kameras neu suchen')
      expect(vi.mocked(setCameraMode).mock.calls).toEqual([
        ['choose', undefined],
        ['choose', undefined],
      ])
      expect(screen.getByText('0 von 3 ausgewählt')).toBeInTheDocument()
      expect(button('Kameras neu suchen')).toBeDisabled()
      answer(off)
      await wait(400)
      expect(button('Kameras neu suchen')).toBeDisabled() // the cameras are being opened
      vi.mocked(getCameraPictures).mockResolvedValue(pictures([0, 1, 2, 3]))
      await wait(400)
      expect(button('Kameras neu suchen')).toBeEnabled()
      expect(button(/USB 1/)).toHaveAttribute('aria-pressed', 'false')
      expect(button(/USB 3/)).toBeInTheDocument()
    })

    it('can search again if no camera was found', async () => {
      vi.mocked(getCameraPictures).mockResolvedValue([])
      await openChoose()
      expect(button('Kameras neu suchen')).toBeDisabled()
      await wait(11_000)
      expect(button('Kameras neu suchen')).toBeEnabled()
    })

    it('shows a camera without a picture after a while, but it cannot be chosen', async () => {
      const text = 'Kein Bild – benutzt sie ein anderes Programm?'
      const cameras = [0, 1, 2, 3].map((index) => ({
        index,
        name: NAMES[index],
        number: null,
        ok: index !== 2,
      }))
      vi.mocked(getCameraPictures).mockResolvedValue(pictures([0, 1, 3]))
      vi.mocked(setCameraMode).mockResolvedValue({ ...off, cameras })
      await openChoose()
      vi.mocked(getCameraStatus).mockResolvedValue({ ...off, cameras })
      await wait(4500) // a camera needs a moment
      expect(screen.queryByText(text)).not.toBeInTheDocument()
      await wait(1500)
      expect(screen.getByText(text)).toBeInTheDocument()
      expect(screen.getByText('USB 2')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /USB 2/ })).not.toBeInTheDocument()

      vi.mocked(getCameraPictures).mockResolvedValue(pictures([0, 1, 2, 3]))
      await wait(400)
      expect(screen.queryByText(text)).not.toBeInTheDocument()
      expect(button(/USB 2/)).toBeInTheDocument()
    })

    it('does not report an old failure of the program when the setup begins', async () => {
      const stopped = makeStatus({ state: 'stopped', cameras: [] })
      let answer = (_status: CameraStatus) => {}
      vi.mocked(setCameraMode).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      await open(stopped)
      await press('Kameras einrichten')
      expect(alerts()).toEqual([])
      expect(screen.getByRole('heading', { name: 'Kameras auswählen' })).toBeInTheDocument()
      answer(off)
      await wait()
      expect(alerts()).toEqual([])
      await wait(1000) // the program has failed again
      expect(alerts()).toEqual([expect.stringContaining('Kamera-Programm ausgefallen')])
    })

    it('goes back to the overview and ends the setup', async () => {
      await openChoose()
      await press('Zurück')
      expect(setCameraMode).toHaveBeenLastCalledWith('off')
      expect(button('Kameras einrichten')).toBeInTheDocument()
    })

    it('ends the setup only after the cameras have been requested', async () => {
      let answer = (_status: CameraStatus) => {}
      vi.mocked(setCameraMode).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      await openChoose()
      await press('Zurück')
      expect(setCameraMode).toHaveBeenCalledOnce()
      answer(off)
      await wait()
      expect(vi.mocked(setCameraMode).mock.calls.map(([mode]) => mode)).toEqual(['choose', 'off'])
    })

    it('shows that the cameras could not be started and begins again', async () => {
      vi.mocked(setCameraMode).mockRejectedValueOnce(new ApiError('Interner Fehler'))
      await openChoose()
      expect(alerts()).toEqual([expect.stringContaining('Interner Fehler')])
      await press('Neu beginnen')
      expect(alerts()).toEqual([])
      expect(screen.getByRole('heading', { name: 'Kameras auswählen' })).toBeInTheDocument()
      expect(setCameraMode).toHaveBeenCalledTimes(2)
    })

    it('begins again after the camera program failed', async () => {
      await openChoose()
      vi.mocked(getCameraStatus).mockResolvedValue({ ...off, state: 'stopped' })
      await wait(1000)
      expect(alerts()).toEqual([expect.stringContaining('Kamera-Programm ausgefallen')])
      vi.mocked(getCameraStatus).mockResolvedValue(off)
      await press('Neu beginnen')
      expect(setCameraMode).toHaveBeenLastCalledWith('choose', undefined)
      expect(alerts()).toEqual([])
    })
  })

  describe('step 2', () => {
    it('shows the sharpness with the highest value so far', async () => {
      await openAlign()
      vi.mocked(getCameraPictures).mockResolvedValue([picture(1, 531.4), picture(2), picture(3)])
      await wait(400)
      vi.mocked(getCameraPictures).mockResolvedValue([picture(1, 412.7), picture(2), picture(3)])
      await wait(400)
      const rows = screen.getAllByRole('listitem')
      expect(rows[0]).toHaveTextContent('Schärfe 413Höchster Wert 531')
      expect(rows[1]).toHaveTextContent('Schärfe 100Höchster Wert 100')
    })

    it('never shows the webcam, also if its last picture comes late', async () => {
      await openAlign()
      vi.mocked(getCameraPictures).mockResolvedValue(pictures([0, 1, 2, 3]))
      await wait(400)
      expect(screen.queryByText(/Webcam/)).not.toBeInTheDocument()
    })

    it('goes on only after the exposure has been fixed', async () => {
      await openAlign()
      expect(button('Weiter')).toBeDisabled()
      expect(
        screen.getByText('Danach dürfen sich die Kameras nicht mehr bewegen.'),
      ).toBeInTheDocument()
      for (const text of [
        'Schalte den Lichtring ein, bevor du die Belichtung festlegst.',
        'Für den nächsten Schritt muss das Board leer sein.',
      ])
        expect(screen.getByText(text)).toBeInTheDocument()
      await press('Belichtung festlegen')
      expect(lockCameraExposure).toHaveBeenCalledOnce()
      expect(button('Weiter')).toBeEnabled()
    })

    it('cannot fix the exposure while a camera has no picture', async () => {
      await openAlign()
      vi.mocked(getCameraPictures).mockResolvedValue(pictures([1, 3]))
      await wait(400)
      expect(button('Belichtung festlegen')).toBeDisabled()
      expect(screen.getByText('Kein Bild')).toBeInTheDocument()
    })

    it('shows why the exposure could not be fixed', async () => {
      const text = 'Das Kamera-Programm antwortet nicht.'
      vi.mocked(lockCameraExposure).mockRejectedValue(new ApiError(text, 'camera_no_answer'))
      await openAlign()
      await press('Belichtung festlegen')
      expect(alerts()).toEqual([text])
      expect(button('Weiter')).toBeDisabled()
      expect(button('Belichtung festlegen')).toBeEnabled()
    })

    it('ignores the answer to the exposure after the step was left', async () => {
      await openAlign()
      let fail = (_error: Error) => {}
      vi.mocked(lockCameraExposure).mockReturnValue(new Promise((_, reject) => (fail = reject)))
      await press('Belichtung festlegen')
      vi.mocked(getCameraStatus).mockResolvedValue({ ...off, state: 'stopped' })
      await wait(1000)
      vi.mocked(getCameraStatus).mockResolvedValue(off)
      await press('Neu beginnen')
      fail(new ApiError('Bitte zuerst die Kameras ausrichten.', 'no_setup'))
      await wait()
      expect(alerts()).toEqual([])
      expect(screen.getByRole('heading', { name: 'Kameras auswählen' })).toBeInTheDocument()
    })

    it('ends the setup when the page is left', async () => {
      const router = await openAlign()
      await act(() => router.navigate(-1))
      await wait()
      expect(screen.getByText('Startseite')).toBeInTheDocument()
      expect(setCameraMode).toHaveBeenLastCalledWith('off')
      vi.mocked(getCameraPictures).mockClear()
      await wait(5000)
      expect(getCameraPictures).not.toHaveBeenCalled()
    })

    it('needs a new exposure after coming back', async () => {
      await openAlign()
      await press('Belichtung festlegen')
      await press('Weiter')
      await press('Zurück')
      expect(setCameraMode).toHaveBeenLastCalledWith('align', [1, 2, 3])
      expect(button('Weiter')).toBeDisabled()
    })

    it('says that the setup was interrupted, e.g. by a sleeping laptop', async () => {
      await openAlign()
      let answer = (_pictures: CameraPicture[]) => {}
      vi.mocked(getCameraPictures).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      await wait(20_000)
      answer([])
      await wait()
      expect(alerts()).toEqual(['Die Einrichtung wurde unterbrochen. Bitte beginne neu.'])
      vi.mocked(getCameraPictures).mockResolvedValue(pictures([0, 1, 2, 3]))
      await press('Neu beginnen')
      await wait(400)
      expect(setCameraMode).toHaveBeenLastCalledWith('choose', undefined)
      expect(alerts()).toEqual([])
      expect(button(/USB 1/)).toHaveAttribute('aria-pressed', 'true')
    })
  })

  describe('step 3', () => {
    const instruction = (wire: string) =>
      `Klicke auf den Draht zwischen ${wire}, am äußeren Rand des Doppelrings.`

    it('asks for four clicks and sends them in pixels of the camera', async () => {
      await openCalibration()
      expect(screen.getByText('Das Board muss leer sein.')).toBeInTheDocument()
      expect(snapshot()).toHaveAttribute('src', 'data:image/jpeg;base64,live1')
      expect(screen.getByText(instruction('20 und 1'))).toBeInTheDocument()
      await clickAt(640, 360)
      expect(screen.getByText(instruction('6 und 10'))).toBeInTheDocument()
      await clickAt(1000, 420)
      expect(screen.getByText(instruction('3 und 19'))).toBeInTheDocument()
      await clickAt(470, 640)
      expect(screen.getByText(instruction('11 und 14'))).toBeInTheDocument()
      expect(calibrateCamera).not.toHaveBeenCalled()
      await clickAt(260, 310)
      expect(calibrateCamera).toHaveBeenCalledExactlyOnceWith(0, [
        [640, 360],
        [1000, 420],
        [470, 640],
        [260, 310],
      ])
      expect(snapshot()).toHaveAttribute('src', 'data:image/jpeg;base64,grid')
      expect(screen.getByText('Abweichung: 0,17 mm')).toBeInTheDocument()
    })

    it('takes the last click back', async () => {
      await openCalibration()
      expect(button('Letzter Klick zurück')).toBeDisabled()
      await clickAt(640, 360)
      await press('Letzter Klick zurück')
      expect(screen.getByText(instruction('20 und 1'))).toBeInTheDocument()
      await clickFour()
      expect(vi.mocked(calibrateCamera).mock.calls[0][1]).toHaveLength(4)
    })

    it('ignores the second click of a double click', async () => {
      await openCalibration()
      await clickAt(640, 360)
      fireEvent.click(snapshot(), { clientX: 420, clientY: 230, detail: 2 })
      expect(screen.getByText(instruction('6 und 10'))).toBeInTheDocument()
    })

    it('shows why the calibration failed and lets the user click again', async () => {
      const error = 'Das Raster passt nicht zum Board - bitte neu klicken.'
      vi.mocked(calibrateCamera).mockResolvedValueOnce({ error, deviation: null, jpeg: null })
      await openCalibration()
      await clickFour()
      expect(alerts()).toEqual([error])
      expect(screen.queryByRole('button', { name: 'Raster passt' })).not.toBeInTheDocument()
      expect(screen.getByText(instruction('20 und 1'))).toBeInTheDocument()
      await clickFour()
      expect(alerts()).toEqual([])
      expect(calibrateCamera).toHaveBeenCalledTimes(2)
      expect(button('Raster passt')).toBeEnabled()
    })

    it('warns of a large deviation and starts the clicks again', async () => {
      vi.mocked(calibrateCamera).mockResolvedValue({ error: null, deviation: 0.93, jpeg: 'grid' })
      await openCalibration()
      await clickFour()
      expect(screen.getByText(/Abweichung: 0,93 mm/)).toHaveClass('cam-deviation--bad')
      await press('Neu klicken')
      expect(screen.getByText(instruction('20 und 1'))).toBeInTheDocument()
      expect(snapshot()).toHaveAttribute('src', 'data:image/jpeg;base64,live1')
    })

    it('stores the three calibrations and switches the cameras on', async () => {
      await openCalibration()
      for (const camera of [0, 1, 2]) {
        expect(saveCameraCalibration).not.toHaveBeenCalled()
        await clickFour()
        expect(vi.mocked(calibrateCamera).mock.lastCall?.[0]).toBe(camera)
        if (camera < 2) await press('Raster passt')
      }
      let saved = (_status: CameraStatus) => {}
      vi.mocked(saveCameraCalibration).mockReturnValue(new Promise((resolve) => (saved = resolve)))
      await press('Raster passt')
      expect(button('Raster passt')).toBeDisabled()
      expect(setCameraEnabled).not.toHaveBeenCalled()
      saved(off)
      await wait()
      expect(saveCameraCalibration).toHaveBeenCalledOnce()
      expect(setCameraEnabled).toHaveBeenCalledExactlyOnceWith(true)
      expect(screen.getByRole('switch')).toBeChecked()
    })

    it('keeps the grid if storing fails, so that it can be tried again', async () => {
      vi.mocked(saveCameraCalibration).mockRejectedValueOnce(new ApiError('Datenbank gesperrt'))
      await openCalibration()
      for (let camera = 0; camera < 3; camera += 1) {
        await clickFour()
        await press('Raster passt')
      }
      expect(alerts()).toEqual(['Datenbank gesperrt'])
      expect(setCameraEnabled).not.toHaveBeenCalled()
      await press('Raster passt')
      expect(setCameraEnabled).toHaveBeenCalledExactlyOnceWith(true)
    })

    it('takes a new picture, e.g. because a dart was in the board', async () => {
      await openCalibration()
      await clickAt(640, 360)
      vi.mocked(takeCameraSnapshot).mockResolvedValue(
        pictures([1, 2, 3]).map((p) => ({ ...p, jpeg: 'new' })),
      )
      await press('Neues Bild')
      expect(snapshot()).toHaveAttribute('src', 'data:image/jpeg;base64,new')
      expect(screen.getByText(instruction('20 und 1'))).toBeInTheDocument()
    })

    it('can repeat a failed snapshot', async () => {
      const text = 'Erst müssen alle drei Kameras ein Bild liefern.'
      vi.mocked(takeCameraSnapshot).mockRejectedValueOnce(new ApiError(text, 'camera_error'))
      await openCalibration()
      expect(alerts()).toEqual([text])
      await press('Neues Bild')
      expect(alerts()).toEqual([])
      expect(snapshot()).toBeInTheDocument()
    })

    it('keeps the setup alive while the user clicks', async () => {
      await openCalibration()
      vi.mocked(getCameraPictures).mockClear()
      await wait(12_000)
      expect(vi.mocked(getCameraPictures).mock.calls.length).toBeGreaterThanOrEqual(3)
      expect(setCameraMode).toHaveBeenLastCalledWith('align', [1, 2, 3])
    })

    it('says that the setup was interrupted if the backend has ended it', async () => {
      vi.mocked(calibrateCamera).mockRejectedValue(
        new ApiError('Bitte zuerst die Kameras ausrichten.', 'no_setup'),
      )
      await openCalibration()
      await clickFour()
      expect(alerts()).toEqual(['Die Einrichtung wurde unterbrochen. Bitte beginne neu.'])
      expect(button('Neu beginnen')).toBeEnabled()
    })

    it('does not switch on if the page was left while storing', async () => {
      const router = await openCalibration()
      let saved = (_status: CameraStatus) => {}
      vi.mocked(saveCameraCalibration).mockReturnValue(new Promise((resolve) => (saved = resolve)))
      for (let camera = 0; camera < 3; camera += 1) {
        await clickFour()
        await press('Raster passt')
      }
      await act(() => router.navigate(-1))
      saved(off)
      await wait()
      expect(setCameraEnabled).not.toHaveBeenCalled()
    })
  })
})
