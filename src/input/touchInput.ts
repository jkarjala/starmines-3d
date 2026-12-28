import {
  applyAimDelta,
  applyTouchStick,
  isTap,
  TAP_FIRE_PULSE_MS,
  TOUCH_AIM_SENSITIVITY,
} from '../sim/input';
import type { InputState } from '../sim/input';

export interface TouchInputOptions {
  onActivate?: () => void;
  isGameOver?: () => boolean;
}

type Half = 'left' | 'right';

interface TrackedPointer {
  half: Half;
  anchorX: number;
  anchorY: number;
  lastX: number;
  lastY: number;
  downTime: number;
  maxDisplacement: number;
  gameOverAtDown: boolean;
}

// Display-only clamp for the stick knob (px from the anchor).
const KNOB_MAX_RADIUS_PX = 48;

function isTouchOrPen(event: PointerEvent): boolean {
  return event.pointerType === 'touch' || event.pointerType === 'pen';
}

function clearStick(input: InputState): void {
  input.forward = false;
  input.back = false;
  input.strafeLeft = false;
  input.strafeRight = false;
}

export class TouchInput {
  private canvas: HTMLCanvasElement | null = null;
  private input: InputState | null = null;
  private options: TouchInputOptions = {};
  private pointers = new Map<number, TrackedPointer>();
  private fireTimer: ReturnType<typeof setTimeout> | null = null;
  private activated = false;
  private stickBase: HTMLDivElement | null = null;
  private stickKnob: HTMLDivElement | null = null;

  attach(canvas: HTMLCanvasElement, input: InputState, options: TouchInputOptions = {}): void {
    this.canvas = canvas;
    this.input = input;
    this.options = options;

    const hud = document.getElementById('hud') ?? document.body;
    this.stickBase = document.createElement('div');
    this.stickBase.id = 'touch-stick-base';
    this.stickBase.className = 'hidden';
    hud.appendChild(this.stickBase);
    this.stickKnob = document.createElement('div');
    this.stickKnob.id = 'touch-stick-knob';
    this.stickKnob.className = 'hidden';
    hud.appendChild(this.stickKnob);

    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
  }

  detach(): void {
    if (this.canvas) this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
    if (this.fireTimer !== null) {
      clearTimeout(this.fireTimer);
      this.fireTimer = null;
    }
    this.pointers.clear();
    this.hideStick();
    this.stickBase?.remove();
    this.stickKnob?.remove();
    this.stickBase = null;
    this.stickKnob = null;
    this.canvas = null;
    this.input = null;
    this.activated = false;
  }

  // Drop every tracked pointer, pending tap-fire pulse, and the stick
  // display. Called on auto-pause (tab switch / window blur) so a
  // finger released off-screen cannot leave thrust or fire stuck on.
  releaseAll(): void {
    if (this.fireTimer !== null) {
      clearTimeout(this.fireTimer);
      this.fireTimer = null;
    }
    this.pointers.clear();
    this.hideStick();
  }

  private onPointerDown = (event: PointerEvent): void => {
    const input = this.input;
    if (!input || !isTouchOrPen(event)) return;
    // Untracked on game over: main.ts resets on its own pointerdown
    // listener, so no aim/stick state leaks into the reset sim.
    if (this.options.isGameOver?.()) return;

    const half: Half = event.clientX < window.innerWidth / 2 ? 'left' : 'right';
    for (const tracked of this.pointers.values()) {
      if (tracked.half === half) {
        // Second pointer on an already-occupied half: first wins.
        event.preventDefault();
        return;
      }
    }

    event.preventDefault();
    // Re-lock after an auto-pause (tab switch / blur): `activated` only
    // gates the one-time onActivate callback, not resuming.
    if (!input.locked) input.locked = true;
    if (!this.activated) {
      this.activated = true;
      input.touchMode = true;
      this.options.onActivate?.();
    }
    this.pointers.set(event.pointerId, {
      half,
      anchorX: event.clientX,
      anchorY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      downTime: performance.now(),
      maxDisplacement: 0,
      gameOverAtDown: false,
    });
    if (half === 'left') {
      input.brake = false;
      clearStick(input);
      this.showStick(event.clientX, event.clientY, event.clientX, event.clientY);
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    const input = this.input;
    if (!input || !isTouchOrPen(event)) return;
    const tracked = this.pointers.get(event.pointerId);
    if (!tracked) return;
    event.preventDefault();
    if (tracked.half === 'left') {
      applyTouchStick(input, event.clientX - tracked.anchorX, event.clientY - tracked.anchorY);
      this.showStick(tracked.anchorX, tracked.anchorY, event.clientX, event.clientY);
    } else {
      applyAimDelta(input, event.clientX - tracked.lastX, event.clientY - tracked.lastY, TOUCH_AIM_SENSITIVITY);
      tracked.lastX = event.clientX;
      tracked.lastY = event.clientY;
      const displacement = Math.hypot(event.clientX - tracked.anchorX, event.clientY - tracked.anchorY);
      if (displacement > tracked.maxDisplacement) tracked.maxDisplacement = displacement;
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    const input = this.input;
    if (!input || !isTouchOrPen(event)) return;
    const tracked = this.pointers.get(event.pointerId);
    if (!tracked) return;
    event.preventDefault();
    this.pointers.delete(event.pointerId);
    if (tracked.half === 'left') {
      clearStick(input);
      input.brake = true;
      this.hideStick();
    } else {
      const displacement = Math.hypot(event.clientX - tracked.anchorX, event.clientY - tracked.anchorY);
      if (displacement > tracked.maxDisplacement) tracked.maxDisplacement = displacement;
      if (!tracked.gameOverAtDown && isTap(performance.now() - tracked.downTime, tracked.maxDisplacement)) {
        if (this.fireTimer !== null) {
          clearTimeout(this.fireTimer);
          this.fireTimer = null;
        }
        input.firing = true;
        this.fireTimer = setTimeout(() => {
          this.fireTimer = null;
          if (this.input) this.input.firing = false;
        }, TAP_FIRE_PULSE_MS);
      }
    }
  };

  private onPointerCancel = (event: PointerEvent): void => {
    const input = this.input;
    if (!input || !isTouchOrPen(event)) return;
    const tracked = this.pointers.get(event.pointerId);
    if (!tracked) return;
    event.preventDefault();
    this.pointers.delete(event.pointerId);
    if (tracked.half === 'left') {
      clearStick(input);
      input.brake = true;
      this.hideStick();
    }
    // Right-half cancel never fires.
  };

  private showStick(anchorX: number, anchorY: number, knobX: number, knobY: number): void {
    if (!this.stickBase || !this.stickKnob) return;
    let dx = knobX - anchorX;
    let dy = knobY - anchorY;
    const len = Math.hypot(dx, dy);
    if (len > KNOB_MAX_RADIUS_PX) {
      const scale = KNOB_MAX_RADIUS_PX / len;
      dx *= scale;
      dy *= scale;
    }
    this.stickBase.classList.remove('hidden');
    this.stickKnob.classList.remove('hidden');
    this.stickBase.style.left = `${anchorX}px`;
    this.stickBase.style.top = `${anchorY}px`;
    this.stickKnob.style.left = `${anchorX + dx}px`;
    this.stickKnob.style.top = `${anchorY + dy}px`;
  }

  private hideStick(): void {
    this.stickBase?.classList.add('hidden');
    this.stickKnob?.classList.add('hidden');
  }
}
