import { useEffect, useRef } from 'react'
import { API_BASE } from '../api/client'

// ---------------------------------------------------------------------------
// useAudio — score announcement, bust sound, win fanfare, and game-on jingle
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
  playWin: () => void
  playGameOn: () => void
} {
  // The audio element that was played last (if any)
  const currentRef = useRef<HTMLAudioElement | null>(null)

  useEffect(
    () => () => {
      // Stop playback on unmount
      currentRef.current?.pause()
      currentRef.current = null
    },
    [],
  )

  function play(name: string): void {
    // Cancel any currently playing sound
    currentRef.current?.pause()
    const audio = new Audio(`${API_BASE}/sounds/${name}.mp3`)
    currentRef.current = audio
    audio.play()?.catch((err: unknown) => {
      console.warn(`[useAudio] Playback failed: ${name}.mp3`, err)
    })
  }

  function playScore(total: number): void {
    play(String(total))
  }

  // Bust sound: 0.mp3 (also the "0 points" announcement; used for both cases)
  function playBust(): void {
    play('0')
  }

  // Win fanfare: played when a match is finished
  function playWin(): void {
    play('gewonnen')
  }

  // Game-on jingle: played when a leg starts
  function playGameOn(): void {
    play('gameon')
  }

  return { playScore, playBust, playWin, playGameOn }
}
