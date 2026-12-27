import { describe, expect, it } from 'vitest';
import { createInputState, resetInputState } from './input';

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
