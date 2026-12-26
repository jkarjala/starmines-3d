export interface InputState {
  forward: boolean;
  back: boolean;
  strafeLeft: boolean;
  strafeRight: boolean;
  up: boolean;
  down: boolean;
  rollLeft: boolean;
  rollRight: boolean;
  brake: boolean;
  firing: boolean;
  autoLevel: boolean;
  mouseDX: number;
  mouseDY: number;
  locked: boolean;
}

export function createInputState(): InputState {
  return {
    forward: false,
    back: false,
    strafeLeft: false,
    strafeRight: false,
    up: false,
    down: false,
    rollLeft: false,
    rollRight: false,
    brake: false,
    firing: false,
    autoLevel: false,
    mouseDX: 0,
    mouseDY: 0,
    locked: false,
  };
}

export function resetInputState(input: InputState): void {
  input.forward = false;
  input.back = false;
  input.strafeLeft = false;
  input.strafeRight = false;
  input.up = false;
  input.down = false;
  input.rollLeft = false;
  input.rollRight = false;
  input.brake = false;
  input.firing = false;
  input.autoLevel = false;
  input.mouseDX = 0;
  input.mouseDY = 0;
  input.locked = false;
}
