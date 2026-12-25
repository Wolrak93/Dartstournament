import { playerPhotoUrl } from '../api/client';
import type { KOBracketResponse, Player, RumbleState } from '../api/types';
import './Podium.css';

interface PodiumProps {
  bracket: KOBracketResponse;
  rumble: RumbleState | null;
  playerMap: Record<number, Player>;
}

interface PlaceProps {
  modifier: 'winner' | 'second' | 'rumble';
  label: string;
  playerId: number;
  playerMap: Record<number, Player>;
}

function Place({ modifier, label, playerId, playerMap }: PlaceProps) {
  const player = playerMap[playerId];
  const name = player?.name ?? `#${playerId}`;
  return (
    <li className={`podium-place podium-place--${modifier}`}>
      {player?.photo_path != null && (
        <img className="podium-photo" src={playerPhotoUrl(player.photo_path)} alt={name} />
      )}
      <div className="podium-step">
        <span className="podium-label">{label}</span>
        <span className="podium-name">{name}</span>
      </div>
    </li>
  );
}

/** Winner, runner-up and Rumble winner; nothing until all of them are decided. */
export default function Podium({ bracket, rumble, playerMap }: PodiumProps) {
  const { final, third_place: thirdPlace } = bracket;
  // Older tournaments have a third-place match instead of the Rumble.
  const thirdId = thirdPlace !== null ? thirdPlace.winner_id : (rumble?.winner_id ?? null);
  if (final === null || final.winner_id === null || thirdId === null) return null;
  const secondId = final.winner_id === final.player1_id ? final.player2_id : final.player1_id;

  return (
    <section className="podium" aria-label="Siegerehrung">
      <ol className="podium-places">
        <Place
          modifier="winner"
          label="Turniersieger"
          playerId={final.winner_id}
          playerMap={playerMap}
        />
        <Place modifier="second" label="2. Platz" playerId={secondId} playerMap={playerMap} />
        <Place
          modifier="rumble"
          label={thirdPlace !== null ? '3. Platz' : 'Rumble-Sieger'}
          playerId={thirdId}
          playerMap={playerMap}
        />
      </ol>
    </section>
  );
}
