import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWebSocket, type WsEvent } from '../hooks/useWebSocket'

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  url: string

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  close() {
    // Closing is driven by the tests.
  }

  receive(event: WsEvent) {
    this.onmessage?.({ data: JSON.stringify(event) })
  }
}

describe('useWebSocket', () => {
  beforeEach(() => {
    FakeWebSocket.instances = []
    vi.stubGlobal('WebSocket', FakeWebSocket)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('reports every event, even if several arrive before the next render', () => {
    const seen: string[] = []
    const { result } = renderHook(() => useWebSocket('match', 1, (event) => seen.push(event.type)))
    act(() => {
      FakeWebSocket.instances[0].receive({ type: 'first', data: {} })
      FakeWebSocket.instances[0].receive({ type: 'second', data: {} })
    })
    expect(seen).toEqual(['first', 'second'])
    expect(result.current.lastEvent?.type).toBe('second')
  })

  it('uses the newest callback without a new connection', () => {
    const older = vi.fn()
    const newer = vi.fn()
    const { rerender } = renderHook(({ callback }) => useWebSocket('match', 1, callback), {
      initialProps: { callback: older },
    })
    rerender({ callback: newer })
    act(() => FakeWebSocket.instances[0].receive({ type: 'event', data: {} }))
    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(older).not.toHaveBeenCalled()
    expect(newer).toHaveBeenCalledTimes(1)
  })

  describe('after a lost connection', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('connects again after 3 seconds and receives events', () => {
      const { result } = renderHook(() => useWebSocket('match', 1))
      act(() => FakeWebSocket.instances[0].onopen?.())
      expect(result.current.isConnected).toBe(true)

      act(() => FakeWebSocket.instances[0].onclose?.())
      expect(result.current.isConnected).toBe(false)
      act(() => vi.advanceTimersByTime(2999))
      expect(FakeWebSocket.instances).toHaveLength(1)
      act(() => vi.advanceTimersByTime(1))
      expect(FakeWebSocket.instances).toHaveLength(2)

      act(() => {
        FakeWebSocket.instances[1].onopen?.()
        FakeWebSocket.instances[1].receive({ type: 'match_state', data: {} })
      })
      expect(result.current).toEqual({
        lastEvent: { type: 'match_state', data: {} },
        isConnected: true,
      })
    })

    it('stays closed after the page has been left', () => {
      const { unmount } = renderHook(() => useWebSocket('match', 1))
      act(() => FakeWebSocket.instances[0].onclose?.())
      unmount()
      act(() => vi.advanceTimersByTime(10_000))
      expect(FakeWebSocket.instances).toHaveLength(1)
    })
  })
})
