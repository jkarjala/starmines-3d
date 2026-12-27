import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';
import {
  LOCK_CHIRP_TONES,
  bounceParams,
  explosionParams,
  fanfareNotes,
  growingParams,
  laserParams,
  mineGrowthProgress,
  nearestMineDistance,
  shouldPlayFanfare,
  shouldPlayLockChirp,
  sirenParams,
  thrustFilterFrequency,
  thrustGain,
  thrustLevel,
} from './soundMath';

// Zero-dependency WebAudio sound engine: no assets, no libraries.
// All synthesis is generated from oscillators and one shared
// white-noise buffer. Reads SimState/InputState only (no Three.js,
// no physics); main.ts calls step() after each sim tick for
// one-shot events and sync() once per frame for continuous sounds.
// Continuous paths allocate nothing; one-shot effects allocate
// AudioNodes per event, as WebAudio requires.

export interface SoundEngine {
  // Create the AudioContext and continuous voices. Must be called
  // from a user gesture (click / pointer lock); no-op when WebAudio
  // is unavailable or the context already exists.
  ensure: () => void;
  // One-shot events from the step just taken (laserFired,
  // wallBounceSpeed, new explosion events).
  step: (state: SimState, input: InputState) => void;
  // Continuous sounds: thrust roar, proximity siren, lock chirps.
  sync: (state: SimState, input: InputState) => void;
  toggleMute: () => boolean;
  isMuted: () => boolean;
  dispose: () => void;
}

interface ThrustVoice {
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
}

interface SirenVoice {
  osc: OscillatorNode;
  gain: GainNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
}

interface GrowingVoice {
  osc: OscillatorNode;
  gain: GainNode;
}

export function createSoundEngine(config: SimConfig): SoundEngine {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let noiseBuffer: AudioBuffer | null = null;
  let thrust: ThrustVoice | null = null;
  let siren: SirenVoice | null = null;
  let growing: GrowingVoice | null = null;
  let muted = false;
  let lastResumeAttempt = 0;
  let prevLocked = false;
  let lastLockChirpAt = -1;
  const prevExplosionActive: boolean[] = [];

  function resumeIfSuspended(): void {
    if (!ctx || ctx.state !== 'suspended') return;
    const now = performance.now();
    if (now - lastResumeAttempt < 500) return;
    lastResumeAttempt = now;
    void ctx.resume();
  }

  function ensure(): void {
    if (ctx) {
      resumeIfSuspended();
      return;
    }
    if (typeof window === 'undefined') return;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      ctx = new Ctor();
    } catch {
      return;
    }
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    master.connect(ctx.destination);

    // One shared 2 s white-noise buffer: looped for the thrust
    // roar, re-sourced per explosion.
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // Thrust roar: looped noise -> lowpass -> gain. An 11 Hz LFO
    // wobbles the cutoff for a roaring texture.
    const thrustSource = ctx.createBufferSource();
    thrustSource.buffer = noiseBuffer;
    thrustSource.loop = true;
    const thrustFilter = ctx.createBiquadFilter();
    thrustFilter.type = 'lowpass';
    thrustFilter.frequency.value = 160;
    thrustFilter.Q.value = 0.8;
    const thrustGainNode = ctx.createGain();
    thrustGainNode.gain.value = 0;
    thrustSource.connect(thrustFilter);
    thrustFilter.connect(thrustGainNode);
    thrustGainNode.connect(master);
    const thrustLfo = ctx.createOscillator();
    thrustLfo.frequency.value = 11;
    const thrustLfoGain = ctx.createGain();
    thrustLfoGain.gain.value = 50;
    thrustLfo.connect(thrustLfoGain);
    thrustLfoGain.connect(thrustFilter.frequency);
    thrustSource.start();
    thrustLfo.start();
    thrust = { source: thrustSource, filter: thrustFilter, gain: thrustGainNode, lfo: thrustLfo, lfoGain: thrustLfoGain };

    // Proximity siren: sine + vibrato LFO on frequency, gain 0
    // until a mine comes within range.
    const sirenOsc = ctx.createOscillator();
    sirenOsc.type = 'sine';
    sirenOsc.frequency.value = 520;
    const sirenGainNode = ctx.createGain();
    sirenGainNode.gain.value = 0;
    sirenOsc.connect(sirenGainNode);
    sirenGainNode.connect(master);
    const sirenLfo = ctx.createOscillator();
    sirenLfo.frequency.value = 6;
    const sirenLfoGain = ctx.createGain();
    sirenLfoGain.gain.value = 0;
    sirenLfo.connect(sirenLfoGain);
    sirenLfoGain.connect(sirenOsc.frequency);
    sirenOsc.start();
    sirenLfo.start();
    siren = { osc: sirenOsc, gain: sirenGainNode, lfo: sirenLfo, lfoGain: sirenLfoGain };

    // Mine-growing voice: triangle oscillator, gain 0 until a mine
    // is growing (driven in sync()).
    const growingOsc = ctx.createOscillator();
    growingOsc.type = 'triangle';
    growingOsc.frequency.value = 180;
    const growingGainNode = ctx.createGain();
    growingGainNode.gain.value = 0;
    growingOsc.connect(growingGainNode);
    growingGainNode.connect(master);
    growingOsc.start();
    growing = { osc: growingOsc, gain: growingGainNode };
  }

  function playLaser(): void {
    if (!ctx || !master) return;
    const p = laserParams();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(p.startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(p.endFreq, t + p.duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(p.gain, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + p.duration);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t);
    osc.stop(t + p.duration + 0.02);
  }

  function playLockChirp(): void {
    if (!ctx || !master) return;
    const t = ctx.currentTime;
    for (const tone of LOCK_CHIRP_TONES) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = tone.freq;
      const gain = ctx.createGain();
      const start = t + tone.offset;
      gain.gain.setValueAtTime(0.12, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + tone.duration);
      osc.connect(gain);
      gain.connect(master);
      osc.start(start);
      osc.stop(start + tone.duration + 0.02);
    }
  }

  function playFanfare(wave: number): void {
    if (!ctx || !master) return;
    const t = ctx.currentTime;
    for (const tone of fanfareNotes(wave, config.fanfareDuration)) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = tone.freq;
      const gain = ctx.createGain();
      const start = t + tone.offset;
      gain.gain.setValueAtTime(tone.gain, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + tone.duration);
      osc.connect(gain);
      gain.connect(master);
      osc.start(start);
      osc.stop(start + tone.duration + 0.02);
    }
  }

  function playBounce(speed: number): void {
    if (!ctx || !master) return;
    const p = bounceParams(speed);
    if (!p) return;
    const t = ctx.currentTime;
    const carrier = ctx.createOscillator();
    carrier.type = 'sine';
    carrier.frequency.value = p.carrierFreq;
    const modulator = ctx.createOscillator();
    modulator.type = 'sine';
    modulator.frequency.value = p.modulatorFreq;
    const modGain = ctx.createGain();
    modGain.gain.setValueAtTime(p.carrierFreq * p.modulationIndex, t);
    modGain.gain.exponentialRampToValueAtTime(0.001, t + p.duration);
    modulator.connect(modGain);
    modGain.connect(carrier.frequency);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(p.gain, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + p.duration);
    carrier.connect(gain);
    gain.connect(master);
    carrier.start(t);
    modulator.start(t);
    carrier.stop(t + p.duration + 0.02);
    modulator.stop(t + p.duration + 0.02);
  }

  function playExplosion(kind: 'mine' | 'ship'): void {
    if (!ctx || !master || !noiseBuffer) return;
    const p = explosionParams(kind);
    const t = ctx.currentTime;
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(p.noiseStartFreq, t);
    filter.frequency.exponentialRampToValueAtTime(p.noiseEndFreq, t + p.duration);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(p.gain, t);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, t + p.duration);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(master);
    noise.start(t);
    noise.stop(t + p.duration + 0.02);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(p.subFreq, t);
    sub.frequency.exponentialRampToValueAtTime(p.subFreq * 0.5, t + p.duration);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(p.subGain, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + p.duration);
    sub.connect(subGain);
    subGain.connect(master);
    sub.start(t);
    sub.stop(t + p.duration + 0.02);
  }

  return {
    ensure,

    step(state: SimState): void {
      // Snapshot explosion activity even without a context so a
      // later ensure() does not replay stale events.
      for (let i = 0; i < state.explosions.length; i++) {
        const event = state.explosions[i];
        const active = event ? event.active : false;
        if (ctx && !muted && active && !prevExplosionActive[i]) {
          playExplosion(event ? event.kind : 'mine');
        }
        prevExplosionActive[i] = active;
      }
      if (!ctx || muted) return;
      if (state.flags.laserFired) playLaser();
      if (state.flags.wallBounceSpeed > 0) playBounce(state.flags.wallBounceSpeed);
      if (shouldPlayFanfare(state)) playFanfare(state.wave);
    },

    sync(state: SimState, input: InputState): void {
      if (!ctx) {
        prevLocked = input.aimHitMine;
        return;
      }
      if (input.locked) resumeIfSuspended();
      const t = ctx.currentTime;

      // Thrust roar: silent while unlocked, dying, or game over.
      if (thrust) {
        const level = state.dying || state.gameOver || !input.locked ? 0 : thrustLevel(input);
        const speed = Math.sqrt(
          state.ship.velocity.x ** 2 + state.ship.velocity.y ** 2 + state.ship.velocity.z ** 2,
        );
        thrust.gain.gain.setTargetAtTime(thrustGain(level), t, 0.06);
        thrust.filter.frequency.setTargetAtTime(thrustFilterFrequency(level, speed), t, 0.08);
      }

      // Proximity siren.
      if (siren) {
        const params = input.locked ? sirenParams(nearestMineDistance(state)) : null;
        if (params) {
          siren.osc.frequency.setTargetAtTime(params.baseFreq, t, 0.05);
          siren.lfo.frequency.setTargetAtTime(params.vibratoRate, t, 0.05);
          siren.lfoGain.gain.setTargetAtTime(params.vibratoDepth, t, 0.05);
          siren.gain.gain.setTargetAtTime(params.gain, t, 0.05);
        } else {
          siren.gain.gain.setTargetAtTime(0, t, 0.08);
          siren.lfoGain.gain.setTargetAtTime(0, t, 0.08);
        }
      }

      // Mine-growing voice: silent while unlocked, during the
      // fanfare hold, or when no mine is growing; otherwise rise
      // with the most-grown mine's progress.
      if (growing) {
        const progress =
          input.locked && state.spawnHoldTimer <= 0
            ? mineGrowthProgress(state.mines, config.mineGrowDuration)
            : null;
        if (progress !== null) {
          const params = growingParams(progress);
          growing.osc.frequency.setTargetAtTime(params.freq, t, 0.05);
          growing.gain.gain.setTargetAtTime(params.gain, t, 0.05);
        } else {
          growing.gain.gain.setTargetAtTime(0, t, 0.05);
        }
      }

      // Laser lock chirps.
      const locked = input.locked && input.aimHitMine;
      const sinceLast = lastLockChirpAt < 0 ? Number.POSITIVE_INFINITY : t - lastLockChirpAt;
      if (!muted && shouldPlayLockChirp(prevLocked, locked, sinceLast)) {
        playLockChirp();
        lastLockChirpAt = t;
      }
      prevLocked = locked;
    },

    toggleMute(): boolean {
      muted = !muted;
      if (ctx && master) master.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.03);
      return muted;
    },

    isMuted(): boolean {
      return muted;
    },

    dispose(): void {
      try {
        thrust?.source.stop();
        thrust?.lfo.stop();
        siren?.osc.stop();
        siren?.lfo.stop();
        growing?.osc.stop();
      } catch {
        // Already stopped / closed: nothing to clean up.
      }
      void ctx?.close();
      ctx = null;
      master = null;
      noiseBuffer = null;
      thrust = null;
      siren = null;
      growing = null;
    },
  };
}
