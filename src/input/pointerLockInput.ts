import { applyAimDelta, CURSOR_SENSITIVITY } from '../sim/input';
import type { InputState } from '../sim/input';

export class PointerLockInput {
  private canvas: HTMLCanvasElement | null = null;
  private input: InputState | null = null;
  private cursorSensitivity: number = CURSOR_SENSITIVITY;

  attach(canvas: HTMLCanvasElement, input: InputState, cursorSensitivity: number = CURSOR_SENSITIVITY): void {
    this.canvas = canvas;
    this.input = input;
    this.cursorSensitivity = cursorSensitivity;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('mousedown', this.onMouseDown);
    document.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  detach(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('mousedown', this.onMouseDown);
    document.removeEventListener('mouseup', this.onMouseUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.canvas = null;
    this.input = null;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const input = this.input;
    if (!input) return;
    if (event.code === 'Space') event.preventDefault();
    switch (event.code) {
      case 'KeyW': input.forward = true; break;
      case 'KeyS': input.back = true; break;
      case 'KeyA': input.strafeLeft = true; break;
      case 'KeyD': input.strafeRight = true; break;
      case 'KeyR': input.up = true; break;
      case 'KeyF': input.down = true; break;
      case 'KeyQ': input.rollLeft = true; break;
      case 'KeyE': input.rollRight = true; break;
      case 'Space': input.brake = true; break;
      case 'KeyT':
        if (!event.repeat) input.autoLevel = !input.autoLevel;
        break;
      case 'KeyL':
        // Debug toggle for the 3D laser sight (hidden by default).
        if (!event.repeat) input.showSightline = !input.showSightline;
        break;
      default: break;
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    const input = this.input;
    if (!input) return;
    switch (event.code) {
      case 'KeyW': input.forward = false; break;
      case 'KeyS': input.back = false; break;
      case 'KeyA': input.strafeLeft = false; break;
      case 'KeyD': input.strafeRight = false; break;
      case 'KeyR': input.up = false; break;
      case 'KeyF': input.down = false; break;
      case 'KeyQ': input.rollLeft = false; break;
      case 'KeyE': input.rollRight = false; break;
      case 'Space': input.brake = false; break;
      default: break;
    }
  };

  private onMouseMove = (event: MouseEvent): void => {
    const input = this.input;
    if (!input || !document.pointerLockElement) return;
    applyAimDelta(input, event.movementX, event.movementY, this.cursorSensitivity);
  };

  private onMouseDown = (event: MouseEvent): void => {
    if (event.button === 0 && this.input) this.input.firing = true;
  };

  private onMouseUp = (event: MouseEvent): void => {
    if (event.button === 0 && this.input) this.input.firing = false;
  };

  private onPointerLockChange = (): void => {
    if (!this.input) return;
    this.input.locked = document.pointerLockElement !== null;
    // Center the virtual cursor on every lock transition so a stale
    // offset never steers the ship on (re-)lock or after unlock.
    this.input.aimX = 0;
    this.input.aimY = 0;
    if (!this.input.locked) this.input.firing = false;
  };
}
