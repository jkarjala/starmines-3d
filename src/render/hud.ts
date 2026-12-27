import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';

export interface Hud {
  sync: (state: SimState, input: InputState) => void;
}

export function createHud(): Hud {
  const pauseOverlay = document.getElementById('pause-overlay');
  const gameOverOverlay = document.getElementById('game-over-overlay');

  return {
    sync(state: SimState, input: InputState): void {
      if (pauseOverlay) pauseOverlay.classList.toggle('hidden', input.locked || state.gameOver);
      if (gameOverOverlay) gameOverOverlay.classList.toggle('hidden', !state.gameOver);
    },
  };
}
