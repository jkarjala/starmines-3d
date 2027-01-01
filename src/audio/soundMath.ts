import type { Enemy } from '../sim/enemies';
import { MINE_BOB_AMPLITUDE } from '../sim/mines';
import type { Mine } from '../sim/mines';
import type { Pickup } from '../sim/pickups';
import { quatRotateVec } from '../sim/quat';
import type { Quat } from '../sim/quat';
import type { Vec3 } from '../sim/vec3';

// Pure, WebAudio-free sound parameters. The WebAudio engine in
// sound.ts turns these into nodes; keeping the numbers here makes
// every effect testable in Node (no AudioContext, no Three.js).

export const SIREN_RANGE = 16; // siren sounds when a mine is within this distance
export const SIREN_FULL_DISTANCE = 8; // siren reaches full volume at/below this distance
export const SIREN_MAX_GAIN = 0.17; // siren gain at/below SIREN_FULL_DISTANCE
// Directional (PannerNode) attenuation: inverse model, full gain at or
// inside this distance, refDistance / distance beyond it. Matches the
// siren's old manual ramp (50% at 16 u, full at 8 u) so the panner can
// own distance falloff instead of sirenParams.
export const PANNER_REF_DISTANCE = 8;
export const LOCK_CHIRP_REPEAT_SECONDS = 0.4; // re-chirp while a lock is held
export const BOUNCE_MIN_SPEED = 1; // impact speeds below this are inaudible
export const BOUNCE_REFERENCE_SPEED = 40; // impact speed at full thump gain
export const BOUNCE_MAX_SPEED = 80; // impact speed at which pitch/gain saturate

export interface ThrustInput {
  forward: boolean;
  back: boolean;
  strafeLeft: boolean;
  strafeRight: boolean;
  up: boolean;
  down: boolean;
}

// 6-DOF thrust level in [0, 1]: primary thrust (W/S) is full roar,
// each secondary axis (strafe / vertical) adds 0.65, capped at 1 so
// any two axes together already sound like full thrust.
export function thrustLevel(input: ThrustInput): number {
  let level = 0;
  if (input.forward || input.back) level += 1;
  if (input.strafeLeft || input.strafeRight) level += 0.65;
  if (input.up || input.down) level += 0.65;
  return level > 1 ? 1 : level;
}

export function thrustGain(level: number): number {
  return 0.3 * level;
}

// Lowpass cutoff for the noise roar: rises with thrust and, more
// gently, with ship speed so a fast drift still hisses.
export function thrustFilterFrequency(level: number, speed = 0): number {
  const clampedSpeed = speed < 0 ? 0 : speed > 60 ? 60 : speed;
  return 160 + level * 950 + clampedSpeed * 5;
}

export interface LaserSoundParams {
  startFreq: number;
  endFreq: number;
  duration: number;
  gain: number;
}

// Pitch-dropping square-wave shot.
export function laserParams(): LaserSoundParams {
  return { startFreq: 920, endFreq: 180, duration: 0.14, gain: 0.18 };
}

export interface LockChirpTone {
  freq: number;
  offset: number; // seconds from chirp start
  duration: number;
}

// Dual-tone lock chirp: two ascending sine blips.
export const LOCK_CHIRP_TONES: readonly LockChirpTone[] = [
  { freq: 880, offset: 0, duration: 0.07 },
  { freq: 1318.5, offset: 0.09, duration: 0.09 },
];

// Rising three-tone chime on pickup collection.
export const PICKUP_CHIME_TONES: readonly LockChirpTone[] = [
  { freq: 660, offset: 0, duration: 0.09 },
  { freq: 880, offset: 0.08, duration: 0.09 },
  { freq: 1320, offset: 0.16, duration: 0.18 },
];
export const PICKUP_CHIME_GAIN = 0.15;

export interface TractorHumParams {
  freq: number;
  gain: number;
}

// Subtle hum while a pod is being magnet-pulled. Null beyond range
// (or for non-finite distances); pitch/gain rise as the pod closes in.
export function tractorHumParams(distance: number, range: number): TractorHumParams | null {
  if (!Number.isFinite(distance) || distance > range) return null;
  const closeness = Math.min(Math.max(1 - distance / range, 0), 1);
  return { freq: 60 + closeness * 40, gain: 0.02 + closeness * 0.05 };
}

export interface NearestPullingPodState {
  ship: { position: Vec3 };
  pickups: readonly Pickup[];
}

// Distance from the ship to the nearest active, pulling pod, or
// Infinity when none is being pulled.
export function nearestPullingPodDistance(state: NearestPullingPodState, range: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < state.pickups.length; i++) {
    const pod = state.pickups[i];
    if (!pod || !pod.active || !pod.pulling) continue;
    const dx = state.ship.position.x - pod.position.x;
    const dy = state.ship.position.y - pod.position.y;
    const dz = state.ship.position.z - pod.position.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < best) best = dist;
  }
  return best > range ? Number.POSITIVE_INFINITY : best;
}

// Chirp on the rising edge of a lock, then repeat while held.
export function shouldPlayLockChirp(
  prevLocked: boolean,
  locked: boolean,
  secondsSinceLastChirp: number,
  repeatSeconds: number = LOCK_CHIRP_REPEAT_SECONDS,
): boolean {
  if (!locked) return false;
  if (!prevLocked) return true;
  return secondsSinceLastChirp >= repeatSeconds;
}

export interface BounceSoundParams {
  carrierFreq: number;
  modulatorFreq: number;
  modulationIndex: number; // modulator depth as a multiple of carrierFreq
  gain: number;
  duration: number;
}

// FM metallic thump, scaled by impact speed. Null below the
// audibility threshold so slow brushes stay silent.
export function bounceParams(speed: number): BounceSoundParams | null {
  if (speed < BOUNCE_MIN_SPEED) return null;
  const clamped = speed > BOUNCE_MAX_SPEED ? BOUNCE_MAX_SPEED : speed;
  const carrierFreq = 70 + clamped * 3.2;
  const fullness = speed > BOUNCE_REFERENCE_SPEED ? 1 : speed / BOUNCE_REFERENCE_SPEED;
  return {
    carrierFreq,
    modulatorFreq: carrierFreq * 3.01,
    modulationIndex: 2.2 + fullness * 1.5,
    gain: 0.35 * fullness,
    duration: 0.16 + (clamped / BOUNCE_MAX_SPEED) * 0.08,
  };
}

export interface LogoThumpParams {
  subStartFreq: number;
  subEndFreq: number;
  duration: number;
  subGain: number;
  noiseStartFreq: number;
  noiseEndFreq: number;
  noiseGain: number;
}

// Fixed sine sub drop plus a filtered-noise transient when the
// logo lands. Fixed values: no speed scaling.
export function logoThumpParams(): LogoThumpParams {
  return {
    subStartFreq: 95,
    subEndFreq: 38,
    duration: 0.28,
    subGain: 0.5,
    noiseStartFreq: 300,
    noiseEndFreq: 60,
    noiseGain: 0.35,
  };
}

export interface ExplosionSoundParams {
  duration: number;
  noiseStartFreq: number;
  noiseEndFreq: number;
  subFreq: number;
  gain: number;
  subGain: number;
}

// Filtered noise burst plus a sub-bass sine drop. Ship hits are
// longer, lower, and louder than mine hits; hunter kills sit between.
export function explosionParams(kind: 'mine' | 'ship' | 'hunter' | 'boss'): ExplosionSoundParams {
  if (kind === 'ship' || kind === 'boss') {
    return { duration: 1.9, noiseStartFreq: 1000, noiseEndFreq: 55, subFreq: 38, gain: 0.8, subGain: 0.7 };
  }
  if (kind === 'hunter') {
    return { duration: 1.3, noiseStartFreq: 1200, noiseEndFreq: 70, subFreq: 48, gain: 0.65, subGain: 0.58 };
  }
  return { duration: 0.85, noiseStartFreq: 1400, noiseEndFreq: 90, subFreq: 58, gain: 0.5, subGain: 0.45 };
}

export interface EnemyBoltSoundParams {
  startFreq: number;
  endFreq: number;
  duration: number;
  gain: number;
}

// Pitch-dropping sawtooth shot for hunter bolts: lower and quieter
// than the player's laser so the two read as different sources.
export function enemyBoltParams(): EnemyBoltSoundParams {
  return { startFreq: 520, endFreq: 140, duration: 0.16, gain: 0.14 };
}

export interface NearestEnemyState {
  ship: { position: Vec3 };
  enemies: readonly Enemy[];
}

// Position of the nearest active hunter, written into `out`, and its
// distance from the ship — or Infinity (and `out` untouched) when no
// hunter is active. Hunters have no bob, so the position is exact.
export function nearestEnemyCenter(state: NearestEnemyState, out: Vec3): number {
  let best = Number.POSITIVE_INFINITY;
  let bestEnemy: Enemy | undefined;
  for (let i = 0; i < state.enemies.length; i++) {
    const enemy = state.enemies[i];
    if (!enemy || !enemy.active) continue;
    const dx = state.ship.position.x - enemy.position.x;
    const dy = state.ship.position.y - enemy.position.y;
    const dz = state.ship.position.z - enemy.position.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < best) {
      best = dist;
      bestEnemy = enemy;
    }
  }
  if (!bestEnemy) return Number.POSITIVE_INFINITY;
  out.x = bestEnemy.position.x;
  out.y = bestEnemy.position.y;
  out.z = bestEnemy.position.z;
  return best;
}

// Distance from the ship to the nearest active hunter, or Infinity
// when no hunter is active.
export function nearestEnemyDistance(state: NearestEnemyState): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < state.enemies.length; i++) {
    const enemy = state.enemies[i];
    if (!enemy || !enemy.active) continue;
    const dx = state.ship.position.x - enemy.position.x;
    const dy = state.ship.position.y - enemy.position.y;
    const dz = state.ship.position.z - enemy.position.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < best) best = dist;
  }
  return best;
}

export interface HunterAlarmParams {
  intensity: number; // 0 at/beyond fullDistance, 1 at contact (pitch/vibrato only)
  baseFreq: number;
  vibratoRate: number; // Hz
  vibratoDepth: number; // Hz of frequency wobble
  gain: number;
}

// Lower, slower cousin of the mine siren for nearby hunters. Null
// beyond range; gain is constant (the PannerNode owns falloff), as
// with sirenParams.
export function hunterAlarmParams(
  distance: number,
  range: number = SIREN_RANGE,
  fullDistance: number = SIREN_FULL_DISTANCE,
): HunterAlarmParams | null {
  if (!Number.isFinite(distance) || distance > range) return null;
  const intensity = Math.min(Math.max(1 - distance / fullDistance, 0), 1);
  return {
    intensity,
    baseFreq: 380 + 320 * intensity,
    vibratoRate: 4.5 + 2 * intensity,
    vibratoDepth: 15 + 30 * intensity,
    gain: 0.12,
  };
}

export interface NearestMineState {
  ship: { position: Vec3 };
  mines: readonly Mine[];
}

// Listener pose for the WebAudio listener: the ship's position and
// orientation (forward = local -Z, up = local +Y, as in shipForward /
// shipUp). Written into `out` so sync() allocates nothing per frame.
export interface ListenerPose {
  position: Vec3;
  forward: Vec3;
  up: Vec3;
}

const AXIS_FORWARD: Vec3 = { x: 0, y: 0, z: -1 };
const AXIS_UP: Vec3 = { x: 0, y: 1, z: 0 };

export function computeListenerPose(
  ship: { position: Vec3; orientation: Quat },
  out: ListenerPose,
): void {
  out.position.x = ship.position.x;
  out.position.y = ship.position.y;
  out.position.z = ship.position.z;
  quatRotateVec(out.forward, ship.orientation, AXIS_FORWARD);
  quatRotateVec(out.up, ship.orientation, AXIS_UP);
}

// Bobbed center of the nearest active mine, written into `out`, and
// its distance from the ship — or Infinity (and `out` untouched) when
// no mine is active. Same center collisions use.
export function nearestMineCenter(state: NearestMineState, out: Vec3): number {
  let best = Number.POSITIVE_INFINITY;
  let bestMine: Mine | undefined;
  for (let i = 0; i < state.mines.length; i++) {
    const mine = state.mines[i];
    if (!mine || !mine.active) continue;
    const bob = Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE;
    const dx = state.ship.position.x - (mine.position.x + mine.bobAxis.x * bob);
    const dy = state.ship.position.y - (mine.position.y + mine.bobAxis.y * bob);
    const dz = state.ship.position.z - (mine.position.z + mine.bobAxis.z * bob);
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < best) {
      best = dist;
      bestMine = mine;
    }
  }
  if (!bestMine) return Number.POSITIVE_INFINITY;
  const bob = Math.sin(bestMine.bobPhase) * MINE_BOB_AMPLITUDE;
  out.x = bestMine.position.x + bestMine.bobAxis.x * bob;
  out.y = bestMine.position.y + bestMine.bobAxis.y * bob;
  out.z = bestMine.position.z + bestMine.bobAxis.z * bob;
  return best;
}

// Distance from the ship to the nearest active mine's bobbed center
// (the same center collisions use), or Infinity when no mine is
// active.
export function nearestMineDistance(state: NearestMineState): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < state.mines.length; i++) {
    const mine = state.mines[i];
    if (!mine || !mine.active) continue;
    const bob = Math.sin(mine.bobPhase) * MINE_BOB_AMPLITUDE;
    const dx = state.ship.position.x - (mine.position.x + mine.bobAxis.x * bob);
    const dy = state.ship.position.y - (mine.position.y + mine.bobAxis.y * bob);
    const dz = state.ship.position.z - (mine.position.z + mine.bobAxis.z * bob);
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < best) best = dist;
  }
  return best;
}

export interface SirenParams {
  intensity: number; // 0 at/beyond SIREN_FULL_DISTANCE, 1 at contact (pitch/vibrato only)
  baseFreq: number;
  vibratoRate: number; // Hz
  vibratoDepth: number; // Hz of frequency wobble
  gain: number;
}

// Vibrato-swept proximity siren. Null beyond SIREN_RANGE. Gain is
// constant: distance falloff is owned by the PannerNode (inverse
// model, refDistance PANNER_REF_DISTANCE = SIREN_FULL_DISTANCE), so
// the siren is full at/below SIREN_FULL_DISTANCE and halves by
// SIREN_RANGE. Pitch/vibrato keep their ramp inside SIREN_FULL_DISTANCE.
export function sirenParams(
  distance: number,
  range: number = SIREN_RANGE,
  fullDistance: number = SIREN_FULL_DISTANCE,
): SirenParams | null {
  if (!Number.isFinite(distance) || distance > range) return null;
  const intensity = Math.min(Math.max(1 - distance / fullDistance, 0), 1);
  return {
    intensity,
    baseFreq: 520 + 480 * intensity,
    vibratoRate: 5.5 + 2.5 * intensity,
    vibratoDepth: 20 + 40 * intensity,
    gain: SIREN_MAX_GAIN,
  };
}

export interface FanfareState {
  flags: { waveCleared: boolean };
  wave: number;
}

// Fanfare only on a real clear: the initial wave 0 -> 1 spawn also
// sets waveCleared, but wave 1 must stay silent.
export function shouldPlayFanfare(state: FanfareState): boolean {
  return state.flags.waveCleared && state.wave > 1;
}

export interface FanfareTone {
  freq: number;
  offset: number; // seconds from fanfare start
  duration: number;
  gain: number;
}

// Ascending arpeggio (C5 -> E5 -> G5 -> C6, plus C7 from wave 3)
// followed by a final chord of the last three arpeggio tones held
// until totalDuration. Every tone ends at or before totalDuration.
export function fanfareNotes(wave: number, totalDuration: number): FanfareTone[] {
  const arpeggioFreqs = wave >= 3 ? [523.25, 659.25, 783.99, 1046.5, 2093] : [523.25, 659.25, 783.99, 1046.5];
  const waveStep = Math.min(Math.max(wave - 1, 0), 4);
  const stagger = totalDuration * 0.08 * (1 - waveStep * 0.03);
  const noteDuration = totalDuration * 0.16;
  const tones: FanfareTone[] = arpeggioFreqs.map((freq, i) => ({
    freq,
    offset: i * stagger,
    duration: noteDuration,
    gain: 0.15,
  }));
  const lastOffset = (arpeggioFreqs.length - 1) * stagger;
  for (let i = arpeggioFreqs.length - 3; i < arpeggioFreqs.length; i++) {
    tones.push({
      freq: arpeggioFreqs[i]!,
      offset: lastOffset,
      duration: totalDuration - lastOffset,
      gain: 0.12,
    });
  }
  return tones;
}

// Growth progress of the most-grown active mine, in [0, 1], or null
// when no mine is growing. The endpoint spawnAge === duration counts
// as progress 1; mines past duration, inactive, or with a non-finite
// spawnAge (the Infinity fully-grown sentinel) do not qualify.
export function mineGrowthProgress(mines: readonly Mine[], duration: number): number | null {
  if (duration <= 0) return null;
  let best: number | null = null;
  for (let i = 0; i < mines.length; i++) {
    const mine = mines[i];
    if (!mine || !mine.active || !Number.isFinite(mine.spawnAge) || mine.spawnAge > duration) continue;
    const progress = Math.min(Math.max(mine.spawnAge / duration, 0), 1);
    if (best === null || progress > best) best = progress;
  }
  return best;
}

export interface GrowingParams {
  freq: number;
  gain: number;
}

// Continuous rising voice while mines grow: pitch and gain rise
// with growth progress, silent (gain 0) at progress 0.
export function growingParams(progress: number): GrowingParams {
  return { freq: 180 + 340 * progress, gain: 0.12 * progress };
}

// Growth progress of the most-grown active mine, in [0, 1], with its
// bobbed center written into `out` — or null (and `out` untouched)
// when no mine is growing. Same selection criteria as
// mineGrowthProgress; the center lets the growing voice pan toward
// the mine that is actually spawning.
export function mostGrownMineCenter(mines: readonly Mine[], duration: number, out: Vec3): number | null {
  if (duration <= 0) return null;
  let best: number | null = null;
  let bestMine: Mine | undefined;
  for (let i = 0; i < mines.length; i++) {
    const mine = mines[i];
    if (!mine || !mine.active || !Number.isFinite(mine.spawnAge) || mine.spawnAge > duration) continue;
    const progress = Math.min(Math.max(mine.spawnAge / duration, 0), 1);
    if (best === null || progress > best) {
      best = progress;
      bestMine = mine;
    }
  }
  if (!bestMine || best === null) return null;
  const bob = Math.sin(bestMine.bobPhase) * MINE_BOB_AMPLITUDE;
  out.x = bestMine.position.x + bestMine.bobAxis.x * bob;
  out.y = bestMine.position.y + bestMine.bobAxis.y * bob;
  out.z = bestMine.position.z + bestMine.bobAxis.z * bob;
  return best;
}
