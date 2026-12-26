import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';

export interface Hud {
  sync: (state: SimState, input: InputState) => void;
}

export function createHud(): Hud {
  const pauseOverlay = document.getElementById('pause-overlay');
  const gameOverOverlay = document.getElementById('game-over-overlay');
  const scoreEl = document.getElementById('score');
  const waveEl = document.getElementById('wave');
  const hullEl = document.getElementById('hull');

  // Cache last written values so textContent is only touched on change.
  let lastScore = -1;
  let lastWave = -1;
  let lastHull = -1;
  let maxHullSeen = 0;

  return {
    sync(state: SimState, input: InputState): void {
      if (pauseOverlay) pauseOverlay.classList.toggle('hidden', input.locked || state.gameOver);
      if (gameOverOverlay) gameOverOverlay.classList.toggle('hidden', !state.gameOver);

      if (scoreEl && state.score !== lastScore) {
        scoreEl.textContent = `SCORE ${state.score}`;
        lastScore = state.score;
      }
      if (waveEl && state.wave !== lastWave) {
        waveEl.textContent = `WAVE ${state.wave}`;
        lastWave = state.wave;
      }
      if (hullEl && state.hull !== lastHull) {
        if (state.hull > maxHullSeen) maxHullSeen = state.hull;
        const filled = '▮'.repeat(Math.max(0, state.hull));
        const empty = '▯'.repeat(Math.max(0, maxHullSeen - state.hull));
        hullEl.textContent = `HULL ${filled}${empty}`;
        lastHull = state.hull;
      }
    },
  };
}
