import { useEffect, useRef } from 'react'
import { API_BASE } from '../api/client'

// ---------------------------------------------------------------------------
// useAudio — score announcement, bust sound, win fanfare with the song of the
// winner, and game-on jingle
//
// An audio element is created only when its sound is played. Do not preload all
// sounds: the browser prepares audio elements one after the other (about 30 per
// second), so a sound that is needed right away would wait for all the others.
// Guarantees no overlap: any currently playing sound is stopped before a new
// one starts. Missing files are handled gracefully (console.warn only).
// ---------------------------------------------------------------------------

export function useAudio(): {
  playScore: (total: number) => void
  playBust: () => void
  playWin: (musicPath?: string | null) => void
  playGameOn: () => void
  stop: () => void
} {
  // The audio element that was played last (if any)
  const currentRef = useRef<HTMLAudioElement | null>(null)

  function stop(): void {
    currentRef.current?.pause()
    currentRef.current = null
  }

  useEffect(() => stop, [])

  /** `onDone` is called at the end of the sound, also if it cannot be played. */
  function playFile(path: string, onDone?: () => void): void {
    // Cancel any currently playing sound
    stop()
    const audio = new Audio(`${API_BASE}/${path}`)
    currentRef.current = audio
    const finish = () => {
      // Stopped or replaced by another sound in the meantime
      if (currentRef.current === audio) onDone?.()
    }
    audio.onended = finish
    audio.play()?.catch((err: unknown) => {
      console.warn(`[useAudio] Playback failed: ${path}`, err)
      finish()
    })
  }

  function play(name: string): void {
    playFile(`sounds/${name}.mp3`)
  }

  function playScore(total: number): void {
    play(String(total))
  }

  // Bust sound: 0.mp3 (also the "0 points" announcement; used for both cases)
  function playBust(): void {
    play('0')
  }

  // Win fanfare: played when a leg is finished, followed by the music if there is one
  function playWin(musicPath?: string | null): void {
    playFile('sounds/gewonnen.mp3', () => {
      if (musicPath) playFile(`music/${musicPath}`)
    })
  }

  // Game-on jingle: played when a leg starts
  function playGameOn(): void {
    play('gameon')
  }

  return { playScore, playBust, playWin, playGameOn, stop }
}
