import CameraStatus from './CameraStatus'
import type { CameraEntry } from './useCameraEntry'
import './entry.css'

/** Above the entry by hand on the main screen, while another device uses the cameras. */
export default function ElsewhereBar({ camera }: { camera: CameraEntry }) {
  if (camera.state !== 'elsewhere') return null
  return (
    <div className="camera-bar">
      <CameraStatus camera={camera} />
    </div>
  )
}
