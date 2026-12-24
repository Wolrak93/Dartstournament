import type { RumbleState } from '../api/types'
import RumbleCard from '../components/RumbleCard'
import RumblePlayerList from '../components/RumblePlayerList'
import { useRumbleState } from '../hooks/useRumbleState'

/** Live status of the Rumble on the phone; only the winner once it is finished. */
export default function RumbleLive({ state: initial }: { state: RumbleState }) {
  const state = useRumbleState(initial)
  return (
    <div className="rumble-live">
      <RumbleCard state={state} />
      {state.status !== 'finished' && <RumblePlayerList state={state} />}
    </div>
  )
}
