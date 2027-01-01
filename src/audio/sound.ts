import type { SimConfig } from '../sim/config';
import type { SimState } from '../sim/game';
import type { InputState } from '../sim/input';
import type { Vec3 } from '../sim/vec3';
import {
  LOCK_CHIRP_TONES,
  PANNER_REF_DISTANCE,
  PICKUP_CHIME_GAIN,
  PICKUP_CHIME_TONES,
  bounceParams,
  computeListenerPose,
  enemyBoltParams,
  explosionParams,
  fanfareNotes,
  growingParams,
  hunterAlarmParams,
  laserParams,
  logoThumpParams,
  mostGrownMineCenter,
  nearestEnemyCenter,
  nearestMineCenter,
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

// Zero-dependency WebAudio sound engine: no assets, no libraries.
// All synthesis is generated from oscillators and one shared
// white-noise buffer. Reads SimState/InputState only (no Three.js,
// no physics); main.ts calls step() after each sim tick for
// one-shot events and sync() once per frame for continuous sounds.
// Continuous paths allocate nothing; one-shot effects allocate
// AudioNodes per event, as WebAudio requires.
// Directional audio: the listener sits at the ship and mine /
// hunter / explosion sources route through HRTF PannerNodes
// (inverse falloff, refDistance PANNER_REF_DISTANCE); the laser
// uses an equalpower panner. Thrust, wall-bounce, fanfare, and
// lock chirps stay non-positional (ship-local feedback / UI cues).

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
  // One-shot logo-landing thump, triggered from a render event
  // (not from step()/sync()). Plays only when the context is already
  // running at the landing moment: the first-load landing happens
  // before any user gesture, so it is silent and is never queued to
  // play after a later click/touch.
  playLogoThump: () => void;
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
  panner: PannerNode;
}

interface GrowingVoice {
  osc: OscillatorNode;
  gain: GainNode;
  panner: PannerNode;
}

interface TractorVoice {
  osc: OscillatorNode;
  gain: GainNode;
}

interface HunterAlarmVoice {
  osc: OscillatorNode;
  gain: GainNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  panner: PannerNode;
}

export function createSoundEngine(config: SimConfig): SoundEngine {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let noiseBuffer: AudioBuffer | null = null;
  let thrust: ThrustVoice | null = null;
  let siren: SirenVoice | null = null;
  let growing: GrowingVoice | null = null;
  let tractor: TractorVoice | null = null;
  let hunterAlarm: HunterAlarmVoice | null = null;
  let muted = false;
  let lastResumeAttempt = 0;
  let prevLocked = false;
  let lastLockChirpAt = -1;
  const lastExplosionId: number[] = [];
  // Preallocated scratch for listener / source positions (no
  // allocations in step()/sync()).
  const listenerPose: ListenerPose = {
    position: { x: 0, y: 0, z: 0 },
    forward: { x: 0, y: 0, z: -1 },
    up: { x: 0, y: 1, z: 0 },
  };
  const sourcePos: Vec3 = { x: 0, y: 0, z: 0 };

  // HRTF panner with inverse distance falloff (full gain at/below
  // PANNER_REF_DISTANCE). Directional sources route through one;
  // ship-local / UI sounds (thrust, bounce, fanfare, chirps) do not.
  function createPanner(): PannerNode {
    const panner = ctx!.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = PANNER_REF_DISTANCE;
    panner.rolloffFactor = 1;
    // Must be > 0 (0 throws RangeError). 1000 >> arena diagonal
    // (~113 u), so falloff never hard-cuts in play.
    panner.maxDistance = 1000;
    return panner;
  }

  function setPannerPosition(panner: PannerNode, pos: Vec3): void {
    panner.positionX.value = pos.x;
    panner.positionY.value = pos.y;
    panner.positionZ.value = pos.z;
  }

  // Listener at the ship (not the chase camera): ship-attached
  // sources stay centered and mine distances keep their sim meaning.
  function updateListener(state: SimState): void {
    if (!ctx) return;
    computeListenerPose(state.ship, listenerPose);
    const listener = ctx.listener;
    listener.positionX.value = listenerPose.position.x;
    listener.positionY.value = listenerPose.position.y;
    listener.positionZ.value = listenerPose.position.z;
    listener.forwardX.value = listenerPose.forward.x;
    listener.forwardY.value = listenerPose.forward.y;
    listener.forwardZ.value = listenerPose.forward.z;
    listener.upX.value = listenerPose.up.x;
    listener.upY.value = listenerPose.up.y;
    listener.upZ.value = listenerPose.up.z;
  }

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
    // until a mine comes within range. Panned toward the nearest
    // mine; the panner owns distance falloff.
    const sirenOsc = ctx.createOscillator();
    sirenOsc.type = 'sine';
    sirenOsc.frequency.value = 520;
    const sirenGainNode = ctx.createGain();
    sirenGainNode.gain.value = 0;
    const sirenPanner = createPanner();
    sirenOsc.connect(sirenGainNode);
    sirenGainNode.connect(sirenPanner);
    sirenPanner.connect(master);
    const sirenLfo = ctx.createOscillator();
    sirenLfo.frequency.value = 6;
    const sirenLfoGain = ctx.createGain();
    sirenLfoGain.gain.value = 0;
    sirenLfo.connect(sirenLfoGain);
    sirenLfoGain.connect(sirenOsc.frequency);
    sirenOsc.start();
    sirenLfo.start();
    siren = { osc: sirenOsc, gain: sirenGainNode, lfo: sirenLfo, lfoGain: sirenLfoGain, panner: sirenPanner };

    // Mine-growing voice: triangle oscillator, gain 0 until a mine
    // is growing (driven in sync()). Panned toward the most-grown
    // mine.
    const growingOsc = ctx.createOscillator();
    growingOsc.type = 'triangle';
    growingOsc.frequency.value = 180;
    const growingGainNode = ctx.createGain();
    growingGainNode.gain.value = 0;
    const growingPanner = createPanner();
    growingOsc.connect(growingGainNode);
    growingGainNode.connect(growingPanner);
    growingPanner.connect(master);
    growingOsc.start();
    growing = { osc: growingOsc, gain: growingGainNode, panner: growingPanner };

    // Tractor hum: sine oscillator, gain 0 until a pod is being
    // magnet-pulled (driven in sync()). Ship-local, non-positional.
    const tractorOsc = ctx.createOscillator();
    tractorOsc.type = 'sine';
    tractorOsc.frequency.value = 60;
    const tractorGainNode = ctx.createGain();
    tractorGainNode.gain.value = 0;
    tractorOsc.connect(tractorGainNode);
    tractorGainNode.connect(master);
    tractorOsc.start();
    tractor = { osc: tractorOsc, gain: tractorGainNode };

    // Hunter alarm: sine + vibrato LFO, gain 0 until a hunter comes
    // within range (driven in sync()). Panned toward the nearest
    // hunter; the panner owns distance falloff.
    const alarmOsc = ctx.createOscillator();
    alarmOsc.type = 'sine';
    alarmOsc.frequency.value = 380;
    const alarmGainNode = ctx.createGain();
    alarmGainNode.gain.value = 0;
    const alarmPanner = createPanner();
    alarmOsc.connect(alarmGainNode);
    alarmGainNode.connect(alarmPanner);
    alarmPanner.connect(master);
    const alarmLfo = ctx.createOscillator();
    alarmLfo.frequency.value = 4.5;
    const alarmLfoGain = ctx.createGain();
    alarmLfoGain.gain.value = 0;
    alarmLfo.connect(alarmLfoGain);
    alarmLfoGain.connect(alarmOsc.frequency);
    alarmOsc.start();
    alarmLfo.start();
    hunterAlarm = { osc: alarmOsc, gain: alarmGainNode, lfo: alarmLfo, lfoGain: alarmLfoGain, panner: alarmPanner };
    // A context created outside a user gesture starts 'suspended';
    // attempt a resume so it can run if the policy already allows it
    // (the throttled attempt is harmless when it cannot).
    resumeIfSuspended();
  }

  function playLaser(state: SimState): void {
    if (!ctx || !master) return;
    const p = laserParams();
    const t = ctx.currentTime;
    // Panned from the nose (2 u ahead of the ship, as in updateLasers);
    // at the listener's doorstep, so it stays centered and full gain.
    computeListenerPose(state.ship, listenerPose);
    sourcePos.x = listenerPose.position.x + listenerPose.forward.x * 2;
    sourcePos.y = listenerPose.position.y + listenerPose.forward.y * 2;
    sourcePos.z = listenerPose.position.z + listenerPose.forward.z * 2;
    const panner = createPanner();
    // Laser is ship-local (nose at the listener): equalpower, not
    // HRTF (reserved for explosions, siren, and growing mines).
    panner.panningModel = 'equalpower';
    setPannerPosition(panner, sourcePos);
    panner.connect(master);
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(p.startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(p.endFreq, t + p.duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(p.gain, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + p.duration);
    osc.connect(gain);
    gain.connect(panner);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
    osc.start(t);
    osc.stop(t + p.duration + 0.02);
  }

  function playEnemyBolt(state: SimState): void {
    if (!ctx || !master) return;
    const p = enemyBoltParams();
    const t = ctx.currentTime;
    // Panned from the firing hunter (flags.enemyBoltPosition), so a
    // bolt from behind sounds behind.
    const panner = createPanner();
    setPannerPosition(panner, state.flags.enemyBoltPosition);
    panner.connect(master);
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(p.startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(p.endFreq, t + p.duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(p.gain, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + p.duration);
    osc.connect(gain);
    gain.connect(panner);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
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
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
      osc.start(start);
      osc.stop(start + tone.duration + 0.02);
    }
  }

  function playPickupChime(): void {
    if (!ctx || !master) return;
    const t = ctx.currentTime;
    for (const tone of PICKUP_CHIME_TONES) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = tone.freq;
      const gain = ctx.createGain();
      const start = t + tone.offset;
      gain.gain.setValueAtTime(PICKUP_CHIME_GAIN, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + tone.duration);
      osc.connect(gain);
      gain.connect(master);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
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
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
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
    carrier.onended = () => {
      carrier.disconnect();
      gain.disconnect();
      modulator.disconnect();
      modGain.disconnect();
    };
    carrier.start(t);
    modulator.start(t);
    carrier.stop(t + p.duration + 0.02);
    modulator.stop(t + p.duration + 0.02);
  }

  function playLogoThump(): void {
    // Play only when the context is already running. The first-load
    // landing precedes any user gesture, so the context is suspended
    // and the landing stays silent — crucially, nothing is scheduled
    // on the suspended context, so no thump fires after the first
    // click/touch resumes it. Game-over landings occur after audio
    // has been unlocked, so they thump at the landing moment.
    if (muted || !ctx || !master || ctx.state !== 'running') return;
    const p = logoThumpParams();
    const t = ctx.currentTime;
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(p.subStartFreq, t);
    sub.frequency.exponentialRampToValueAtTime(p.subEndFreq, t + p.duration);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(p.subGain, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + p.duration);
    sub.connect(subGain);
    subGain.connect(master);

    let noise: AudioBufferSourceNode | null = null;
    let filter: BiquadFilterNode | null = null;
    let noiseGain: GainNode | null = null;
    if (noiseBuffer) {
      noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(p.noiseStartFreq, t);
      filter.frequency.exponentialRampToValueAtTime(p.noiseEndFreq, t + p.duration);
      noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(p.noiseGain, t);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, t + p.duration);
      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(master);
    }

    sub.onended = () => {
      sub.disconnect();
      subGain.disconnect();
      noise?.disconnect();
      filter?.disconnect();
      noiseGain?.disconnect();
    };
    sub.start(t);
    sub.stop(t + p.duration + 0.02);
    noise?.start(t);
    noise?.stop(t + p.duration + 0.02);
  }

  function playExplosion(kind: 'mine' | 'ship' | 'hunter' | 'boss', position: Vec3): void {
    if (!ctx || !master || !noiseBuffer) return;
    const p = explosionParams(kind);
    const t = ctx.currentTime;
    // Panned to the explosion site: a distant mine kill is quiet and
    // off to the side; a ship hit is at the listener, full blast.
    const panner = createPanner();
    setPannerPosition(panner, position);
    panner.connect(master);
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
    noiseGain.connect(panner);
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
    subGain.connect(panner);
    sub.onended = () => {
      noise.disconnect();
      filter.disconnect();
      noiseGain.disconnect();
      sub.disconnect();
      subGain.disconnect();
      panner.disconnect();
    };
    sub.start(t);
    sub.stop(t + p.duration + 0.02);
  }

  return {
    ensure,

    playLogoThump,

    step(state: SimState): void {
      // Snapshot explosion ids even without a context so a later
      // ensure() does not replay stale events. Compare ids (not
      // activity) so an overwritten pool slot still triggers audio.
      for (let i = 0; i < state.explosions.length; i++) {
        const event = state.explosions[i];
        if (event && ctx && !muted && event.active && event.id !== lastExplosionId[i]) {
          playExplosion(event.kind, event.position);
        }
        if (event) lastExplosionId[i] = event.id;
      }
      if (!ctx || muted) return;
      updateListener(state);
      if (state.flags.laserFired) playLaser(state);
      if (state.flags.enemyBoltFired) playEnemyBolt(state);
      if (state.flags.wallBounceSpeed > 0) playBounce(state.flags.wallBounceSpeed);
      if (state.flags.pickupCollected !== null) playPickupChime();
      if (shouldPlayFanfare(state)) playFanfare(state.wave);
    },

    sync(state: SimState, input: InputState): void {
      if (!ctx) {
        prevLocked = input.pipLocked;
        return;
      }
      // Resume whenever suspended, not only while locked: a context
      // suspended at game over / pause must recover promptly so a
      // landing thump (or other queued nodes) plays at the event,
      // not only after the next click.
      resumeIfSuspended();
      updateListener(state);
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

      // Proximity siren: panned toward the nearest mine; the
      // panner owns distance falloff (gain is constant).
      if (siren) {
        const distance = input.locked ? nearestMineCenter(state, sourcePos) : Number.POSITIVE_INFINITY;
        const params = sirenParams(distance);
        if (params) {
          siren.osc.frequency.setTargetAtTime(params.baseFreq, t, 0.05);
          siren.lfo.frequency.setTargetAtTime(params.vibratoRate, t, 0.05);
          siren.lfoGain.gain.setTargetAtTime(params.vibratoDepth, t, 0.05);
          siren.gain.gain.setTargetAtTime(params.gain, t, 0.05);
          setPannerPosition(siren.panner, sourcePos);
        } else {
          siren.gain.gain.setTargetAtTime(0, t, 0.08);
          siren.lfoGain.gain.setTargetAtTime(0, t, 0.08);
        }
      }

      // Mine-growing voice: silent while unlocked, during the
      // fanfare hold, or when no mine is growing; otherwise rise
      // with the most-grown mine's progress, panned toward it.
      if (growing) {
        const progress =
          input.locked && state.spawnHoldTimer <= 0
            ? mostGrownMineCenter(state.mines, config.mineGrowDuration, sourcePos)
            : null;
        if (progress !== null) {
          const params = growingParams(progress);
          growing.osc.frequency.setTargetAtTime(params.freq, t, 0.05);
          growing.gain.gain.setTargetAtTime(params.gain, t, 0.05);
          setPannerPosition(growing.panner, sourcePos);
        } else {
          growing.gain.gain.setTargetAtTime(0, t, 0.05);
        }
      }

      // Tractor hum while a pod is being magnet-pulled.
      if (tractor) {
        const distance =
          input.locked && !state.dying && !state.gameOver
            ? nearestPullingPodDistance(state, config.pickupMagnetRange)
            : Number.POSITIVE_INFINITY;
        const params = tractorHumParams(distance, config.pickupMagnetRange);
        if (params) {
          tractor.osc.frequency.setTargetAtTime(params.freq, t, 0.05);
          tractor.gain.gain.setTargetAtTime(params.gain, t, 0.05);
        } else {
          tractor.gain.gain.setTargetAtTime(0, t, 0.08);
        }
      }

      // Hunter alarm: panned toward the nearest hunter; the panner
      // owns distance falloff (gain is constant).
      if (hunterAlarm) {
        const distance = input.locked ? nearestEnemyCenter(state, sourcePos) : Number.POSITIVE_INFINITY;
        const params = hunterAlarmParams(distance);
        if (params) {
          hunterAlarm.osc.frequency.setTargetAtTime(params.baseFreq, t, 0.05);
          hunterAlarm.lfo.frequency.setTargetAtTime(params.vibratoRate, t, 0.05);
          hunterAlarm.lfoGain.gain.setTargetAtTime(params.vibratoDepth, t, 0.05);
          hunterAlarm.gain.gain.setTargetAtTime(params.gain, t, 0.05);
          setPannerPosition(hunterAlarm.panner, sourcePos);
        } else {
          hunterAlarm.gain.gain.setTargetAtTime(0, t, 0.08);
          hunterAlarm.lfoGain.gain.setTargetAtTime(0, t, 0.08);
        }
      }

      // Laser lock chirps.
      const locked = input.locked && input.pipLocked;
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
        tractor?.osc.stop();
        hunterAlarm?.osc.stop();
        hunterAlarm?.lfo.stop();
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
      tractor = null;
      hunterAlarm = null;
    },
  };
}
