import { renderHook, act } from '@testing-library/react'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { useAudio } from '../hooks/useAudio'

// ---------------------------------------------------------------------------
// Mock api/client so API_BASE resolves to a known value
// ---------------------------------------------------------------------------

vi.mock('../api/client', () => ({
  API_BASE: 'http://localhost:8000',
  WS_BASE: 'ws://localhost:8000',
  playerPhotoUrl: (path: string) => `http://localhost:8000/static/${path}`,
}))

// ---------------------------------------------------------------------------
// Mock HTMLAudioElement using a proper constructor function so that
// vi.stubGlobal works correctly and jsdom's real Audio is not used.
// ---------------------------------------------------------------------------

interface AudioInstance {
  src: string
  play: ReturnType<typeof vi.fn>
  pause: ReturnType<typeof vi.fn>
}

let audioInstances: AudioInstance[]
let playResult: () => Promise<void>

beforeEach(() => {
  audioInstances = []
  playResult = () => Promise.resolve()

  // Use a regular function (not an arrow function) so it can act as a constructor.
  const AudioMock = vi.fn(function (this: AudioInstance, src: string) {
    this.src = src
    this.play = vi.fn(() => playResult())
    this.pause = vi.fn()
    audioInstances.push(this)
  })

  vi.stubGlobal('Audio', AudioMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useAudio', () => {
  // The browser prepares audio elements one after the other. With one element per
  // sound, "Game on" had to wait more than ten seconds behind all the scores.
  it('creates only the audio element that is played', () => {
    const { result } = renderHook(() => useAudio())
    expect(audioInstances).toHaveLength(0)

    act(() => {
      result.current.playGameOn()
    })

    expect(audioInstances.map((a) => a.src)).toEqual(['http://localhost:8000/sounds/gameon.mp3'])
  })

  it('playGameOn plays gameon.mp3', () => {
    const { result } = renderHook(() => useAudio())

    act(() => {
      result.current.playGameOn()
    })

    const audioGameOn = audioInstances.find((a) => a.src.endsWith('/gameon.mp3'))
    expect(audioGameOn).toBeDefined()
    expect(audioGameOn!.play).toHaveBeenCalledTimes(1)
  })

  it('playWin plays gewonnen.mp3', () => {
    const { result } = renderHook(() => useAudio())

    act(() => {
      result.current.playWin()
    })

    const audioWin = audioInstances.find((a) => a.src.endsWith('/gewonnen.mp3'))
    expect(audioWin).toBeDefined()
    expect(audioWin!.play).toHaveBeenCalledTimes(1)
  })

  it('playScore(180) plays the correct audio file', () => {
    const { result } = renderHook(() => useAudio())

    act(() => {
      result.current.playScore(180)
    })

    const audio180 = audioInstances.find((a) => a.src.endsWith('/180.mp3'))
    expect(audio180).toBeDefined()
    expect(audio180!.play).toHaveBeenCalledTimes(1)
  })

  it('playBust plays 0.mp3', () => {
    const { result } = renderHook(() => useAudio())

    act(() => {
      result.current.playBust()
    })

    const audio0 = audioInstances.find((a) => a.src.endsWith('/0.mp3'))
    expect(audio0).toBeDefined()
    expect(audio0!.play).toHaveBeenCalledTimes(1)
  })

  it('second playScore call pauses the first before starting the second', () => {
    const { result } = renderHook(() => useAudio())

    act(() => {
      result.current.playScore(100)
    })

    const audio100 = audioInstances.find((a) => a.src.endsWith('/100.mp3'))!
    expect(audio100.play).toHaveBeenCalledTimes(1)
    expect(audio100.pause).not.toHaveBeenCalled()

    act(() => {
      result.current.playScore(60)
    })

    // First audio must have been paused before the second started
    expect(audio100.pause).toHaveBeenCalledTimes(1)

    const audio60 = audioInstances.find((a) => a.src.endsWith('/60.mp3'))!
    expect(audio60.play).toHaveBeenCalledTimes(1)
  })

  it('playing the same score twice restarts it without overlap', () => {
    const { result } = renderHook(() => useAudio())

    act(() => {
      result.current.playScore(50)
    })
    act(() => {
      result.current.playScore(50)
    })

    const [first, second] = audioInstances
    expect(first.pause).toHaveBeenCalledTimes(1)
    expect(second.play).toHaveBeenCalledTimes(1)
    expect(second.pause).not.toHaveBeenCalled()
  })

  it('stops the sound when the screen is left', () => {
    const { result, unmount } = renderHook(() => useAudio())

    act(() => {
      result.current.playWin()
    })
    unmount()

    expect(audioInstances[0].pause).toHaveBeenCalledTimes(1)
  })

  it('only warns when a sound cannot be played', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { result } = renderHook(() => useAudio())
    playResult = () => Promise.reject(new Error('missing'))

    await act(async () => {
      result.current.playScore(179)
    })

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('179.mp3'), expect.any(Error))
    warn.mockRestore()
  })
})
