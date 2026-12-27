import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';

export interface Hud {
  sync: (state: SimState, input: InputState) => void;
}

// Reticle travel: the cursor moves at most this fraction of the
// smaller viewport dimension from screen center. This is the single
// source of truth for the cursor→screen mapping: main.ts converts
// (aimX, aimY) to NDC with reticleToNdc() using the same fraction,
// so the chase-camera ray, the 3D sightline, and fired lasers all
// pass through the reticle pixel. (Unprojecting aimX directly as
// full NDC [-1, 1] would aim at the screen edge while the reticle
// stays within 35% — the ray diverges from the reticle in
// proportion to the cursor offset.)
export const RETICLE_MAX_FRACTION = 0.35;

export function reticleToNdc(
  aimX: number,
  aimY: number,
  width: number,
  height: number,
  out: { x: number; y: number },
): void {
  const maxOffset = Math.min(width, height) * RETICLE_MAX_FRACTION;
  out.x = aimX * (maxOffset / (width / 2));
  out.y = aimY * (maxOffset / (height / 2));
}

// DOM HUD: pause/game-over overlays plus the virtual gimbal cursor.
// A fixed center-screen nose dot marks ship forward; a neon circular
// reticle moves with (aimX, aimY) — up to 35% of the smaller viewport
// dimension from center — and turns red when the chase-camera ray
// hits a mine (input.aimHitMine, computed in main.ts).
export function createHud(): Hud {
  const pauseOverlay = document.getElementById('pause-overlay');
  const gameOverOverlay = document.getElementById('game-over-overlay');
  const container = document.getElementById('hud') ?? document.body;

  const noseDot = document.createElement('div');
  noseDot.id = 'nose-dot';
  noseDot.className = 'hidden';
  container.appendChild(noseDot);

  const reticle = document.createElement('div');
  reticle.id = 'aim-reticle';
  reticle.className = 'hidden';
  container.appendChild(reticle);

  return {
    sync(state: SimState, input: InputState): void {
      if (pauseOverlay) pauseOverlay.classList.toggle('hidden', input.locked || state.gameOver);
      if (gameOverOverlay) gameOverOverlay.classList.toggle('hidden', !state.gameOver);

      const visible = input.locked && !state.dying && !state.gameOver;
      noseDot.classList.toggle('hidden', !visible);
      reticle.classList.toggle('hidden', !visible);
      if (!visible) return;

      const maxOffset = Math.min(window.innerWidth, window.innerHeight) * RETICLE_MAX_FRACTION;
      reticle.style.left = `${window.innerWidth / 2 + input.aimX * maxOffset}px`;
      reticle.style.top = `${window.innerHeight / 2 - input.aimY * maxOffset}px`;
      reticle.classList.toggle('hit', input.aimHitMine);
    },
  };
}
