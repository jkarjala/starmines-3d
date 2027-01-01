import { overchargeDurationForCount } from '../sim/config';
import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';

export interface Hud {
  sync: (state: SimState, input: InputState, hasStarted: boolean, pauseTextTopFraction?: number) => void;
}

export function computeLogoVisible(state: SimState, input: InputState, hasStarted: boolean): boolean {
  return (!hasStarted && !input.locked && !state.gameOver) || state.gameOver;
}

// Mid-game pause only (unlocked after having started, not game over,
// not dying): pre-start and game-over are animated via computeLogoVisible.
export function computeLogoPaused(state: SimState, input: InputState, hasStarted: boolean): boolean {
  return hasStarted && !input.locked && !state.gameOver && !state.dying;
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
// dimension from center — and turns red on a PIP 2 lock
// (input.pipLocked, computed in main.ts), not on a raw aimHit* hit on
// a target's current position.
export function createHud(config: SimConfig): Hud {
  const pauseOverlay = document.getElementById('pause-overlay');
  const pauseText = pauseOverlay?.querySelector<HTMLElement>('.overlay-text') ?? null;
  const logoPrompt = document.getElementById('logo-prompt');
  const container = document.getElementById('hud') ?? document.body;

  const noseDot = document.createElement('div');
  noseDot.id = 'nose-dot';
  noseDot.className = 'hidden';
  container.appendChild(noseDot);

  const reticle = document.createElement('div');
  reticle.id = 'aim-reticle';
  reticle.className = 'hidden';
  container.appendChild(reticle);

  const overchargeIndicator = document.createElement('div');
  overchargeIndicator.id = 'overcharge-indicator';
  overchargeIndicator.className = 'hidden';
  const overchargeText = document.createElement('span');
  overchargeText.id = 'overcharge-text';
  const overchargeBar = document.createElement('div');
  overchargeBar.id = 'overcharge-bar';
  const overchargeBarFill = document.createElement('div');
  overchargeBarFill.id = 'overcharge-bar-fill';
  overchargeBar.appendChild(overchargeBarFill);
  overchargeIndicator.appendChild(overchargeText);
  overchargeIndicator.appendChild(overchargeBar);
  container.appendChild(overchargeIndicator);
  let lastIndicatorText: string | null = null;
  let lastLogoPromptText: string | null = null;

  return {
    sync(state: SimState, input: InputState, hasStarted: boolean, pauseTextTopFraction?: number): void {
      const logoVisible = computeLogoVisible(state, input, hasStarted);
      // The paused logo is rendered statically by logo.ts; the pause
      // overlay text remains the resume prompt (logoPaused does not
      // hide the overlay or show #logo-prompt).
      if (pauseOverlay) pauseOverlay.classList.toggle('hidden', input.locked || state.gameOver || logoVisible);
      if (!input.locked && !state.gameOver && !logoVisible && pauseTextTopFraction !== undefined && pauseText) {
        pauseText.style.top = `${pauseTextTopFraction * window.innerHeight}px`;
      }
      if (logoPrompt) {
        logoPrompt.classList.toggle('hidden', !logoVisible);
        if (logoVisible) {
          const logoPromptText = state.gameOver ? 'Click, touch, or press Enter to restart' : 'Click or touch the canvas to resume';
          if (logoPromptText !== lastLogoPromptText) {
            logoPrompt.textContent = logoPromptText;
            lastLogoPromptText = logoPromptText;
          }
        }
      }

      // Overcharge / pickup-flash update before the visibility early
      // return so the timer tracks state even while paused/dying.
      // Hidden entirely on game over (the timer is frozen then).
      let indicatorText: string | null = null;
      let barFraction: number | null = null;
      if (!state.gameOver && state.lastPickupFullHullBonus && state.time - state.lastPickupTime < 1.5) {
        indicatorText = 'BONUS FOR EXTRA REPAIR CELL';
        barFraction = null;
      } else if (!state.gameOver && state.overchargeTimer > 0) {
        indicatorText = `OVERCHARGE ${Math.ceil(state.overchargeTimer)}`;
        const duration = overchargeDurationForCount(config, state.overchargePickups);
        barFraction = duration > 0 ? state.overchargeTimer / duration : 0;
      } else if (
        !state.gameOver &&
        state.lastPickupReward !== null &&
        state.time - state.lastPickupTime < 1.5
      ) {
        indicatorText = state.lastPickupReward === 'repair' ? 'REPAIR CELL' : 'OVERCHARGE!';
      }
      overchargeIndicator.classList.toggle('hidden', indicatorText === null);
      overchargeBar.classList.toggle('hidden', barFraction === null);
      if (indicatorText !== null && indicatorText !== lastIndicatorText) {
        overchargeText.textContent = indicatorText;
        lastIndicatorText = indicatorText;
      }
      if (barFraction !== null) {
        overchargeBarFill.style.width = `${Math.min(Math.max(barFraction, 0), 1) * 100}%`;
      }

      const visible = input.locked && !state.dying && !state.gameOver;
      noseDot.classList.toggle('hidden', !visible);
      reticle.classList.toggle('hidden', !visible);
      if (!visible) return;

      const maxOffset = Math.min(window.innerWidth, window.innerHeight) * RETICLE_MAX_FRACTION;
      reticle.style.left = `${window.innerWidth / 2 + input.aimX * maxOffset}px`;
      reticle.style.top = `${window.innerHeight / 2 - input.aimY * maxOffset}px`;
      reticle.classList.toggle('hit', input.pipLocked);
    },
  };
}
