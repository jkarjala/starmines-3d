import { describe, expect, it } from 'vitest';
import { applyTouchStick, clearTransientInput, createInputState, isTap, resetInputState } from './input';

describe('InputState sightline debug flag', () => {
  it('laser sight is hidden by default', () => {
    expect(createInputState().showSightline).toBe(false);
  });

  it('resetInputState hides the laser sight again', () => {
    const input = createInputState();
    input.showSightline = true;
    resetInputState(input);
    expect(input.showSightline).toBe(false);
  });
});

describe('clearTransientInput', () => {
  it('clears thrust, brake, fire, and aim but keeps preferences and lock', () => {
    const input = createInputState();
    input.forward = true;
    input.back = true;
    input.strafeLeft = true;
    input.strafeRight = true;
    input.up = true;
    input.down = true;
    input.rollLeft = true;
    input.rollRight = true;
    input.brake = true;
    input.firing = true;
    input.aimX = 0.5;
    input.aimY = -0.5;
    input.autoLevel = true;
    input.showSightline = true;
    input.touchMode = true;
    input.locked = true;

    clearTransientInput(input);

    expect(input.forward).toBe(false);
    expect(input.back).toBe(false);
    expect(input.strafeLeft).toBe(false);
    expect(input.strafeRight).toBe(false);
    expect(input.up).toBe(false);
    expect(input.down).toBe(false);
    expect(input.rollLeft).toBe(false);
    expect(input.rollRight).toBe(false);
    expect(input.brake).toBe(false);
    expect(input.firing).toBe(false);
    expect(input.aimX).toBe(0);
    expect(input.aimY).toBe(0);
    expect(input.autoLevel).toBe(true);
    expect(input.showSightline).toBe(true);
    expect(input.touchMode).toBe(true);
    expect(input.locked).toBe(true);
  });
});

describe('applyTouchStick', () => {
  it('inside the deadzone sets no thrust or strafe', () => {
    const input = createInputState();
    applyTouchStick(input, 5, -5);
    expect(input.forward).toBe(false);
    expect(input.back).toBe(false);
    expect(input.strafeLeft).toBe(false);
    expect(input.strafeRight).toBe(false);
  });

  it('dy = -13 thrusts forward only', () => {
    const input = createInputState();
    applyTouchStick(input, 0, -13);
    expect(input.forward).toBe(true);
    expect(input.back).toBe(false);
    expect(input.strafeLeft).toBe(false);
    expect(input.strafeRight).toBe(false);
  });

  it('dy = +13 thrusts back only', () => {
    const input = createInputState();
    applyTouchStick(input, 0, 13);
    expect(input.forward).toBe(false);
    expect(input.back).toBe(true);
    expect(input.strafeLeft).toBe(false);
    expect(input.strafeRight).toBe(false);
  });

  it('dx = -13 strafes left only', () => {
    const input = createInputState();
    applyTouchStick(input, -13, 0);
    expect(input.strafeLeft).toBe(true);
    expect(input.strafeRight).toBe(false);
    expect(input.forward).toBe(false);
    expect(input.back).toBe(false);
  });

  it('dx = +13 strafes right only', () => {
    const input = createInputState();
    applyTouchStick(input, 13, 0);
    expect(input.strafeRight).toBe(true);
    expect(input.strafeLeft).toBe(false);
    expect(input.forward).toBe(false);
    expect(input.back).toBe(false);
  });

  it('diagonal (-13, -13) thrusts forward and strafes left', () => {
    const input = createInputState();
    applyTouchStick(input, -13, -13);
    expect(input.forward).toBe(true);
    expect(input.strafeLeft).toBe(true);
    expect(input.back).toBe(false);
    expect(input.strafeRight).toBe(false);
  });

  it('boundary dy = -12 produces no thrust (strict)', () => {
    const input = createInputState();
    applyTouchStick(input, 0, -12);
    expect(input.forward).toBe(false);
    expect(input.back).toBe(false);
  });

  it('boundary dx = 12 produces no strafe (strict)', () => {
    const input = createInputState();
    applyTouchStick(input, 12, 0);
    expect(input.strafeRight).toBe(false);
    expect(input.strafeLeft).toBe(false);
  });

  it('re-applying inside the deadzone clears previous booleans', () => {
    const input = createInputState();
    applyTouchStick(input, -13, -13);
    applyTouchStick(input, 0, 0);
    expect(input.forward).toBe(false);
    expect(input.strafeLeft).toBe(false);
  });
});

describe('isTap', () => {
  it('249 ms / 11 px is a tap', () => {
    expect(isTap(249, 11)).toBe(true);
  });

  it('250 ms is not a tap', () => {
    expect(isTap(250, 11)).toBe(false);
  });

  it('12 px is not a tap', () => {
    expect(isTap(249, 12)).toBe(false);
  });

  it('0 ms / 0 px is a tap', () => {
    expect(isTap(0, 0)).toBe(true);
  });
});

describe('InputState touchMode', () => {
  it('defaults to false', () => {
    expect(createInputState().touchMode).toBe(false);
  });

  it('is cleared by resetInputState', () => {
    const input = createInputState();
    input.touchMode = true;
    resetInputState(input);
    expect(input.touchMode).toBe(false);
  });
});
