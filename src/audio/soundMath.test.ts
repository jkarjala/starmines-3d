import { describe, expect, it } from 'vitest';
import { createEnemies } from '../sim/enemies';
import type { Enemy } from '../sim/enemies';
import { createMines } from '../sim/mines';
import type { Mine } from '../sim/mines';
import { createPickups } from '../sim/pickups';
import {
  LOCK_CHIRP_TONES,
  PANNER_REF_DISTANCE,
  PICKUP_CHIME_TONES,
  SIREN_FULL_DISTANCE,
  SIREN_MAX_GAIN,
  SIREN_RANGE,
  bounceParams,
  computeListenerPose,
  explosionParams,
  fanfareNotes,
  enemyBoltParams,
  growingParams,
  hunterAlarmParams,
  laserParams,
  logoThumpParams,
  mineGrowthProgress,
  mostGrownMineCenter,
  nearestEnemyCenter,
  nearestEnemyDistance,
  nearestMineCenter,
  nearestMineDistance,
  nearestPullingPodDistance,
  shouldPlayFanfare,
  shouldPlayLockChirp,
  sirenParams,
  thrustFilterFrequency,
  thrustGain,
  thrustLevel,
  tractorHumParams,
} from './soundMath';
import type { ListenerPose } from './soundMath';
import type { Vec3 } from '../sim/vec3';

const noThrust = {
  forward: false,
  back: false,
  strafeLeft: false,
  strafeRight: false,
  up: false,
  down: false,
};

describe('thrustLevel', () => {
  it('0 with no thrust, 1 for primary thrust', () => {
    expect(thrustLevel(noThrust)).toBe(0);
    expect(thrustLevel({ ...noThrust, forward: true })).toBe(1);
    expect(thrustLevel({ ...noThrust, back: true })).toBe(1);
  });

  it('secondary axes are partial and cap at 1', () => {
    expect(thrustLevel({ ...noThrust, strafeRight: true })).toBeCloseTo(0.65);
    expect(thrustLevel({ ...noThrust, up: true })).toBeCloseTo(0.65);
    expect(thrustLevel({ ...noThrust, strafeRight: true, up: true })).toBe(1);
    expect(thrustLevel({ ...noThrust, forward: true, strafeLeft: true })).toBe(1);
  });

  it('gain and filter rise with level and speed', () => {
    expect(thrustGain(0)).toBe(0);
    expect(thrustGain(1)).toBeGreaterThan(thrustGain(0.5));
    expect(thrustFilterFrequency(1)).toBeGreaterThan(thrustFilterFrequency(0));
    expect(thrustFilterFrequency(0.5, 60)).toBeGreaterThan(thrustFilterFrequency(0.5, 0));
    expect(thrustFilterFrequency(0.5, -10)).toBe(thrustFilterFrequency(0.5, 0));
  });
});

describe('laserParams', () => {
  it('pitch drops over a short burst', () => {
    const p = laserParams();
    expect(p.startFreq).toBeGreaterThan(p.endFreq);
    expect(p.endFreq).toBeGreaterThan(0);
    expect(p.duration).toBeGreaterThan(0);
    expect(p.gain).toBeGreaterThan(0);
  });
});

describe('lock chirp', () => {
  it('is dual-tone and ascending', () => {
    expect(LOCK_CHIRP_TONES).toHaveLength(2);
    expect(LOCK_CHIRP_TONES[1]!.freq).toBeGreaterThan(LOCK_CHIRP_TONES[0]!.freq);
    expect(LOCK_CHIRP_TONES[1]!.offset).toBeGreaterThan(LOCK_CHIRP_TONES[0]!.offset);
  });

  it('chirps on rising edge, repeats while held, silent when unlocked', () => {
    expect(shouldPlayLockChirp(false, true, 0)).toBe(true);
    expect(shouldPlayLockChirp(true, true, 0.1)).toBe(false);
    expect(shouldPlayLockChirp(true, true, 0.4)).toBe(true);
    expect(shouldPlayLockChirp(true, false, 10)).toBe(false);
    expect(shouldPlayLockChirp(false, false, 10)).toBe(false);
  });
});

describe('pickup chime and tractor hum', () => {
  it('pickup chime tones are strictly rising', () => {
    expect(PICKUP_CHIME_TONES.length).toBeGreaterThan(1);
    for (let i = 1; i < PICKUP_CHIME_TONES.length; i++) {
      expect(PICKUP_CHIME_TONES[i]!.freq).toBeGreaterThan(PICKUP_CHIME_TONES[i - 1]!.freq);
    }
  });

  it('tractorHumParams is null beyond range and for non-finite distances', () => {
    expect(tractorHumParams(13.1, 13)).toBeNull();
    expect(tractorHumParams(Number.POSITIVE_INFINITY, 13)).toBeNull();
    expect(tractorHumParams(Number.NaN, 13)).toBeNull();
  });

  it('tractorHumParams endpoints at 0 and range', () => {
    expect(tractorHumParams(0, 13)).toEqual({ freq: 100, gain: 0.07 });
    expect(tractorHumParams(13, 13)).toEqual({ freq: 60, gain: 0.02 });
    const mid = tractorHumParams(6.5, 13)!;
    expect(mid.freq).toBeCloseTo(80);
    expect(mid.gain).toBeCloseTo(0.045);
  });

  it('nearestPullingPodDistance is Infinity with no pulling pod', () => {
    const pickups = createPickups(2);
    expect(nearestPullingPodDistance({ ship: { position: { x: 0, y: 0, z: 0 } }, pickups }, 13)).toBe(Infinity);
    pickups[0]!.active = true;
    pickups[0]!.position = { x: 3, y: 0, z: 0 };
    expect(nearestPullingPodDistance({ ship: { position: { x: 0, y: 0, z: 0 } }, pickups }, 13)).toBe(Infinity);
    pickups[0]!.pulling = true;
    expect(nearestPullingPodDistance({ ship: { position: { x: 0, y: 0, z: 0 } }, pickups }, 13)).toBeCloseTo(3);
  });
});

describe('bounceParams', () => {
  it('silent below the threshold', () => {
    expect(bounceParams(0)).toBeNull();
    expect(bounceParams(0.5)).toBeNull();
  });

  it('pitch and gain scale with impact speed and saturate', () => {
    const slow = bounceParams(10)!;
    const fast = bounceParams(40)!;
    const capped = bounceParams(200)!;
    expect(fast.carrierFreq).toBeGreaterThan(slow.carrierFreq);
    expect(fast.gain).toBeGreaterThan(slow.gain);
    expect(capped.carrierFreq).toBe(bounceParams(80)!.carrierFreq);
    expect(capped.gain).toBe(fast.gain);
    expect(fast.modulatorFreq).toBeCloseTo(fast.carrierFreq * 3.01);
    expect(fast.duration).toBeGreaterThan(slow.duration);
  });
});

describe('logoThumpParams', () => {
  it('has the fixed sub drop and noise transient values', () => {
    expect(logoThumpParams()).toEqual({
      subStartFreq: 95,
      subEndFreq: 38,
      duration: 0.28,
      subGain: 0.5,
      noiseStartFreq: 300,
      noiseEndFreq: 60,
      noiseGain: 0.35,
    });
  });

  it('sub and noise frequencies drop, with duration and gains in (0, 1]', () => {
    const p = logoThumpParams();
    expect(p.subEndFreq).toBeLessThan(p.subStartFreq);
    expect(p.noiseEndFreq).toBeLessThan(p.noiseStartFreq);
    expect(p.duration).toBeGreaterThan(0);
    expect(p.duration).toBeLessThanOrEqual(1);
    expect(p.subGain).toBeGreaterThan(0);
    expect(p.subGain).toBeLessThanOrEqual(1);
    expect(p.noiseGain).toBeGreaterThan(0);
    expect(p.noiseGain).toBeLessThanOrEqual(1);
  });
});

describe('explosionParams', () => {
  it('ship hits are longer, lower, and louder than mine hits', () => {
    const mine = explosionParams('mine');
    const ship = explosionParams('ship');
    expect(mine.duration).toBe(0.85);
    expect(ship.duration).toBe(1.9);
    expect(ship.duration).toBeGreaterThan(mine.duration);
    expect(ship.subFreq).toBeLessThan(mine.subFreq);
    expect(ship.gain).toBeGreaterThan(mine.gain);
    expect(ship.subGain).toBeGreaterThan(mine.subGain);
    expect(mine.noiseStartFreq).toBeGreaterThan(mine.noiseEndFreq);
    expect(ship.noiseStartFreq).toBeGreaterThan(ship.noiseEndFreq);
  });
});

function mineAt(x: number, y: number, z: number, active = true, bobPhase = 0): Mine {
  const mine = createMines(1)[0]!;
  mine.active = active;
  mine.position = { x, y, z };
  mine.bobPhase = bobPhase;
  mine.bobAxis = { x: 0, y: 1, z: 0 };
  return mine;
}

describe('nearestMineDistance', () => {
  it('Infinity when no mine is active', () => {
    expect(nearestMineDistance({ ship: { position: { x: 0, y: 0, z: 0 } }, mines: [] })).toBe(Infinity);
    expect(
      nearestMineDistance({ ship: { position: { x: 0, y: 0, z: 0 } }, mines: [mineAt(1, 0, 0, false)] }),
    ).toBe(Infinity);
  });

  it('returns the nearest active mine, using the bobbed center', () => {
    const state = {
      ship: { position: { x: 0, y: 0, z: 0 } },
      mines: [mineAt(20, 0, 0), mineAt(3, 0, 0)],
    };
    expect(nearestMineDistance(state)).toBeCloseTo(3);
    // bobPhase pi/2 lifts the mine 0.6 along +Y: distance sqrt(3^2 + 0.6^2).
    state.mines[1] = mineAt(3, 0, 0, true, Math.PI / 2);
    expect(nearestMineDistance(state)).toBeCloseTo(Math.sqrt(9 + 0.36));
  });
});

describe('sirenParams', () => {
  it('silent beyond the range, full intensity at contact', () => {
    expect(SIREN_RANGE).toBe(16);
    expect(SIREN_FULL_DISTANCE).toBe(8);
    expect(sirenParams(SIREN_RANGE + 0.1)).toBeNull();
    expect(sirenParams(Number.POSITIVE_INFINITY)).toBeNull();
    const edge = sirenParams(SIREN_RANGE)!;
    expect(edge.intensity).toBe(0);
    const contact = sirenParams(0)!;
    expect(contact.intensity).toBe(1);
    // Gain is constant now; the panner attenuates with distance.
    expect(contact.gain).toBe(edge.gain);
  });

  it('gain is constant: the panner owns distance falloff (ref = full distance)', () => {
    expect(PANNER_REF_DISTANCE).toBe(SIREN_FULL_DISTANCE);
    for (const d of [SIREN_RANGE, 12, SIREN_FULL_DISTANCE, 4, 0]) {
      expect(sirenParams(d)!.gain).toBeCloseTo(SIREN_MAX_GAIN);
    }
  });

  it('frequency and vibrato rise as the mine gets closer', () => {
    const far = sirenParams(6)!;
    const near = sirenParams(2)!;
    expect(near.baseFreq).toBeGreaterThan(far.baseFreq);
    expect(near.vibratoDepth).toBeGreaterThan(far.vibratoDepth);
    expect(near.vibratoRate).toBeGreaterThan(far.vibratoRate);
    expect(near.vibratoDepth).toBeGreaterThan(0);
  });
});

describe('hunter audio', () => {
  it('hunter explosion sits between mine and ship hits', () => {
    const hunter = explosionParams('hunter');
    expect(hunter.duration).toBe(1.3);
    expect(hunter.duration).toBeGreaterThan(explosionParams('mine').duration);
    expect(hunter.duration).toBeLessThan(explosionParams('ship').duration);
    expect(hunter.noiseStartFreq).toBeGreaterThan(hunter.noiseEndFreq);
    expect(hunter.gain).toBeGreaterThan(explosionParams('mine').gain);
  });

  it('enemy bolt params are a short pitch-dropping shot', () => {
    const p = enemyBoltParams();
    expect(p).toEqual({ startFreq: 520, endFreq: 140, duration: 0.16, gain: 0.14 });
    expect(p.startFreq).toBeGreaterThan(p.endFreq);
  });

  function enemyAt(x: number, y: number, z: number, active = true): Enemy {
    const enemy = createEnemies(1)[0]!;
    enemy.active = active;
    enemy.position = { x, y, z };
    return enemy;
  }

  it('nearestEnemyDistance is Infinity with no active hunter', () => {
    expect(nearestEnemyDistance({ ship: { position: { x: 0, y: 0, z: 0 } }, enemies: [] })).toBe(Infinity);
    expect(nearestEnemyDistance({ ship: { position: { x: 0, y: 0, z: 0 } }, enemies: [enemyAt(1, 0, 0, false)] })).toBe(Infinity);
  });

  it('nearestEnemyCenter returns the nearest active hunter position', () => {
    const out: Vec3 = { x: 9, y: 9, z: 9 };
    const state = { ship: { position: { x: 0, y: 0, z: 0 } }, enemies: [enemyAt(20, 0, 0), enemyAt(3, 0, 0)] };
    expect(nearestEnemyCenter(state, out)).toBeCloseTo(3);
    expect(out).toEqual({ x: 3, y: 0, z: 0 });
    expect(nearestEnemyCenter({ ship: { position: { x: 0, y: 0, z: 0 } }, enemies: [] }, out)).toBe(Infinity);
    expect(out).toEqual({ x: 3, y: 0, z: 0 }); // untouched on miss
  });

  it('hunterAlarmParams is null beyond range and rises as the hunter closes', () => {
    expect(hunterAlarmParams(SIREN_RANGE + 0.1)).toBeNull();
    expect(hunterAlarmParams(Number.POSITIVE_INFINITY)).toBeNull();
    const edge = hunterAlarmParams(SIREN_RANGE)!;
    expect(edge.intensity).toBe(0);
    expect(edge.baseFreq).toBe(380);
    const contact = hunterAlarmParams(0)!;
    expect(contact.intensity).toBe(1);
    expect(contact.baseFreq).toBe(700);
    expect(contact.vibratoRate).toBeCloseTo(6.5);
    expect(contact.vibratoDepth).toBeCloseTo(45);
    expect(contact.gain).toBe(0.12);
    const near = hunterAlarmParams(2)!;
    const far = hunterAlarmParams(6)!;
    expect(near.baseFreq).toBeGreaterThan(far.baseFreq);
    expect(near.vibratoDepth).toBeGreaterThan(far.vibratoDepth);
  });
});

describe('shouldPlayFanfare', () => {
  it('false for wave 1 or when the flag is clear, true for wave >= 2', () => {
    expect(shouldPlayFanfare({ flags: { waveCleared: true }, wave: 1 })).toBe(false);
    expect(shouldPlayFanfare({ flags: { waveCleared: false }, wave: 2 })).toBe(false);
    expect(shouldPlayFanfare({ flags: { waveCleared: true }, wave: 2 })).toBe(true);
    expect(shouldPlayFanfare({ flags: { waveCleared: true }, wave: 5 })).toBe(true);
  });
});

describe('fanfareNotes', () => {
  it('arpeggio is ascending with note duration and gain from totalDuration', () => {
    const tones = fanfareNotes(2, 1.1);
    const arpeggio = tones.slice(0, 4);
    expect(arpeggio.map((t) => t.freq)).toEqual([523.25, 659.25, 783.99, 1046.5]);
    for (let i = 1; i < arpeggio.length; i++) {
      expect(arpeggio[i]!.freq).toBeGreaterThan(arpeggio[i - 1]!.freq);
      expect(arpeggio[i]!.offset).toBeGreaterThan(arpeggio[i - 1]!.offset);
    }
    for (const tone of arpeggio) {
      expect(tone.duration).toBeCloseTo(1.1 * 0.16);
      expect(tone.gain).toBe(0.15);
    }
  });

  it('every tone ends at or before totalDuration', () => {
    for (const wave of [2, 3, 6, 12]) {
      for (const tone of fanfareNotes(wave, 1.1)) {
        expect(tone.offset + tone.duration).toBeLessThanOrEqual(1.1 + 1e-9);
      }
    }
  });

  it('wave >= 3 appends C7 and a final chord of the last three tones', () => {
    const wave2 = fanfareNotes(2, 1.1);
    const wave3 = fanfareNotes(3, 1.1);
    expect(wave2).toHaveLength(7);
    expect(wave3).toHaveLength(8);
    expect(Math.max(...wave2.map((t) => t.freq))).toBe(1046.5);
    expect(Math.max(...wave3.map((t) => t.freq))).toBe(2093);
    const arpeggio = wave3.slice(0, 5);
    const chord = wave3.slice(5);
    expect(chord.map((t) => t.freq)).toEqual(arpeggio.slice(-3).map((t) => t.freq));
    for (const tone of chord) {
      expect(tone.offset).toBeCloseTo(arpeggio[4]!.offset);
      expect(tone.duration).toBeCloseTo(1.1 - arpeggio[4]!.offset);
      expect(tone.gain).toBe(0.12);
    }
  });

  it('stagger is non-increasing with wave and never below 0.88x base', () => {
    const staggers = [2, 3, 4, 5, 6, 10].map((wave) => {
      const tones = fanfareNotes(wave, 1.1);
      return tones[1]!.offset - tones[0]!.offset;
    });
    for (let i = 1; i < staggers.length; i++) {
      expect(staggers[i]!).toBeLessThanOrEqual(staggers[i - 1]!);
    }
    expect(staggers[staggers.length - 1]!).toBeGreaterThanOrEqual(1.1 * 0.08 * 0.88 - 1e-9);
    expect(staggers[0]).toBeCloseTo(1.1 * 0.08 * 0.97);
  });
});

function growingMine(spawnAge: number, active = true): Mine {
  const mine = mineAt(0, 0, 0, active);
  mine.spawnAge = spawnAge;
  return mine;
}

describe('mineGrowthProgress', () => {
  it('null when none growing, inactive, Infinity sentinel, or duration <= 0', () => {
    expect(mineGrowthProgress([], 1)).toBeNull();
    expect(mineGrowthProgress([growingMine(0.5, false)], 1)).toBeNull();
    expect(mineGrowthProgress([growingMine(Number.POSITIVE_INFINITY)], 1)).toBeNull();
    expect(mineGrowthProgress([growingMine(2)], 1)).toBeNull();
    expect(mineGrowthProgress([growingMine(0.5)], 0)).toBeNull();
    expect(mineGrowthProgress([growingMine(0.5)], -1)).toBeNull();
  });

  it('0 at spawn, 1 at duration, max over growing mines, clamped', () => {
    expect(mineGrowthProgress([growingMine(0)], 1)).toBe(0);
    expect(mineGrowthProgress([growingMine(1)], 1)).toBe(1);
    expect(mineGrowthProgress([growingMine(0.25), growingMine(0.75)], 1)).toBeCloseTo(0.75);
    expect(mineGrowthProgress([growingMine(-0.5)], 1)).toBe(0);
  });
});

describe('growingParams', () => {
  it('freq and gain rise monotonically, gain 0 at progress 0', () => {
    expect(growingParams(0)).toEqual({ freq: 180, gain: 0 });
    expect(growingParams(1)).toEqual({ freq: 520, gain: 0.12 });
    expect(growingParams(0.5).freq).toBeGreaterThan(growingParams(0.25).freq);
    expect(growingParams(0.5).gain).toBeGreaterThan(growingParams(0.25).gain);
  });
});

describe('computeListenerPose', () => {
  function pose(): ListenerPose {
    return { position: { x: 0, y: 0, z: 0 }, forward: { x: 0, y: 0, z: 0 }, up: { x: 0, y: 0, z: 0 } };
  }

  it('identity orientation: forward -Z, up +Y, position copied', () => {
    const out = pose();
    computeListenerPose(
      { position: { x: 1, y: 2, z: 3 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
      out,
    );
    expect(out.position).toEqual({ x: 1, y: 2, z: 3 });
    expect(out.forward).toEqual({ x: 0, y: 0, z: -1 });
    expect(out.up).toEqual({ x: 0, y: 1, z: 0 });
  });

  it('rotates forward/up with the ship (90° yaw about +Y)', () => {
    const out = pose();
    const s = Math.SQRT1_2;
    computeListenerPose(
      { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: s, z: 0, w: s } },
      out,
    );
    expect(out.forward.x).toBeCloseTo(-1);
    expect(out.forward.y).toBeCloseTo(0);
    expect(out.forward.z).toBeCloseTo(0);
    expect(out.up).toEqual({ x: 0, y: 1, z: 0 });
  });
});

describe('nearestMineCenter', () => {
  it('Infinity when no mine is active', () => {
    const out: Vec3 = { x: 9, y: 9, z: 9 };
    expect(nearestMineCenter({ ship: { position: { x: 0, y: 0, z: 0 } }, mines: [] }, out)).toBe(Infinity);
    expect(
      nearestMineCenter({ ship: { position: { x: 0, y: 0, z: 0 } }, mines: [mineAt(1, 0, 0, false)] }, out),
    ).toBe(Infinity);
  });

  it('returns the nearest active mine bobbed center and its distance', () => {
    const out: Vec3 = { x: 0, y: 0, z: 0 };
    const state = {
      ship: { position: { x: 0, y: 0, z: 0 } },
      mines: [mineAt(20, 0, 0), mineAt(3, 0, 0, true, Math.PI / 2)],
    };
    expect(nearestMineCenter(state, out)).toBeCloseTo(Math.sqrt(9 + 0.36));
    expect(out).toEqual({ x: 3, y: 0.6, z: 0 });
  });
});

describe('mostGrownMineCenter', () => {
  it('null when none growing, inactive, Infinity sentinel, past duration, or duration <= 0', () => {
    const out: Vec3 = { x: 0, y: 0, z: 0 };
    expect(mostGrownMineCenter([], 1, out)).toBeNull();
    expect(mostGrownMineCenter([growingMine(0.5, false)], 1, out)).toBeNull();
    expect(mostGrownMineCenter([growingMine(Number.POSITIVE_INFINITY)], 1, out)).toBeNull();
    expect(mostGrownMineCenter([growingMine(2)], 1, out)).toBeNull();
    expect(mostGrownMineCenter([growingMine(0.5)], 0, out)).toBeNull();
  });

  it('returns max progress and that mine bobbed center', () => {
    const out: Vec3 = { x: 0, y: 0, z: 0 };
    const slow = growingMine(0.25);
    slow.position = { x: 10, y: 0, z: 0 };
    const fast = growingMine(0.75);
    fast.position = { x: 5, y: 0, z: 0 };
    fast.bobPhase = Math.PI / 2;
    expect(mostGrownMineCenter([slow, fast], 1, out)).toBeCloseTo(0.75);
    expect(out).toEqual({ x: 5, y: 0.6, z: 0 });
    expect(mostGrownMineCenter([growingMine(0)], 1, out)).toBe(0);
    expect(mostGrownMineCenter([growingMine(1)], 1, out)).toBe(1);
  });
});
