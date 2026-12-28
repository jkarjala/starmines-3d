import { describe, expect, it } from 'vitest';
import { parseDebugHash } from './debug';

describe('parseDebugHash', () => {
  it('is disabled without a #debug hash', () => {
    expect(parseDebugHash('')).toEqual({ enabled: false, startWave: 1, god: false, dual: false });
    expect(parseDebugHash('#other')).toEqual({ enabled: false, startWave: 1, god: false, dual: false });
    expect(parseDebugHash('#debugx=2')).toEqual({ enabled: false, startWave: 1, god: false, dual: false });
  });

  it('#debug alone enables defaults', () => {
    expect(parseDebugHash('#debug')).toEqual({ enabled: true, startWave: 1, god: false, dual: false });
    expect(parseDebugHash('#debug=')).toEqual({ enabled: true, startWave: 1, god: false, dual: false });
  });

  it('parses a start wave', () => {
    expect(parseDebugHash('#debug=2')).toEqual({ enabled: true, startWave: 2, god: false, dual: false });
    expect(parseDebugHash('#debug=12')).toEqual({ enabled: true, startWave: 12, god: false, dual: false });
  });

  it('parses god and dual', () => {
    expect(parseDebugHash('#debug=god')).toEqual({ enabled: true, startWave: 1, god: true, dual: false });
    expect(parseDebugHash('#debug=dual')).toEqual({ enabled: true, startWave: 1, god: false, dual: true });
  });

  it('parses comma-separated combinations in any order', () => {
    expect(parseDebugHash('#debug=2,god')).toEqual({ enabled: true, startWave: 2, god: true, dual: false });
    expect(parseDebugHash('#debug=dual,god,3')).toEqual({ enabled: true, startWave: 3, god: true, dual: true });
    expect(parseDebugHash('#debug= god , dual ')).toEqual({ enabled: true, startWave: 1, god: true, dual: true });
  });

  it('is case-insensitive', () => {
    expect(parseDebugHash('#DEBUG=God,DUAL,4')).toEqual({ enabled: true, startWave: 4, god: true, dual: true });
  });

  it('ignores unknown tokens and invalid waves', () => {
    expect(parseDebugHash('#debug=0')).toEqual({ enabled: true, startWave: 1, god: false, dual: false });
    expect(parseDebugHash('#debug=-1')).toEqual({ enabled: true, startWave: 1, god: false, dual: false });
    expect(parseDebugHash('#debug=abc,god')).toEqual({ enabled: true, startWave: 1, god: true, dual: false });
    expect(parseDebugHash('#debug=2.5')).toEqual({ enabled: true, startWave: 1, god: false, dual: false });
  });
});
