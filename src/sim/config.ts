import type { Quat } from "./quat";
import type { Vec3 } from "./vec3";

export interface ArenaConfig {
  outerHalf: Vec3;
  coreHalf: Vec3;
  shipRadius: number;
  warningRange: number;
  flashRadius: number;
  rippleSpeed: number;
  rippleWidth: number;
  rippleFadeRate: number;
  outerGridBaseIntensity: number;
  outerGridProximityIntensity: number;
}

export interface SimConfig {
  initialSeed: number;
  dt: number;
  thrust: number;
  strafeThrust: number;
  pitchRate: number;
  yawRate: number;
  rollRate: number;
  brakeLambda: number;
  cursorSensitivity: number;
  autoLevelRate: number;
  fireInterval: number;
  goldCarrierRadius: number;
  goldCarrierScore: number;
  goldCarrierMinWave: number;
  pickupPoolSize: number;
  pickupRadius: number;
  pickupLifetime: number;
  pickupBlinkDuration: number;
  pickupMagnetRange: number;
  pickupMagnetAccel: number;
  pickupMagnetDamping: number;
  pickupRepairChance: number;
  pickupRepairMinWave: number;
  pickupRepairScore: number;
  pickupOverchargeScore: number;
  overchargeDuration: number;
  overchargeStackIncrement: number;
  overchargeMaxDuration: number;
  overchargeBoltOffset: number;
  laserSpeed: number;
  laserLife: number;
  laserPoolSize: number;
  maxLasersInFlight: number;
  maxOverchargeLasersInFlight: number;
  minePoolSize: number;
  explosionPoolSize: number;
  mineRadius: number;
  mineGrowStartRadius: number; // radius at spawn; grows linearly to mineRadius
  mineGrowDuration: number; // seconds from spawn until full size
  fanfareDuration: number; // seconds: wave-clear fanfare length, mine-growth hold, and auto-steer window
  autoSteerRate: number; // 1/s: exponential approach rate for fanfare auto-steer (position + orientation)
  autoSteerMaxSpeed: number; // u/s: speed cap for fanfare auto-steer
  scorePerMine: number;
  enemyPoolSize: number;
  enemyBoltPoolSize: number;
  skirmisherRadius: number;
  lancerRadius: number;
  skirmisherScore: number;
  lancerScore: number;
  skirmisherSpeed: number;
  skirmisherTurnRate: number;
  skirmisherChargeDuration: number;
  skirmisherCooldown: number;
  skirmisherFireRange: number;
  skirmisherMinDistance: number;
  skirmisherMaxDistance: number;
  lancerDriftSpeed: number;
  lancerTurnRate: number;
  lancerLockDuration: number;
  lancerDashSpeed: number;
  lancerDashDuration: number;
  lancerCooldown: number;
  enemyBoltSpeed: number;
  enemyBoltRadius: number;
  enemyBoltLife: number;
  hunterSpawnGrace: number;
  spawnShieldDuration: number;
  spawnShieldRadius: number;
  spawnShieldFlashDuration: number;
  spawnShieldFadeDuration: number;
  spawnShieldYScale: number;
  bossRadius: number;
  bossMineRadius: number;
  bossMineOrbitRadius: number;
  bossCoreOrbitRadius: number;
  bossOrbitSpeed: number;
  bossShrinkDuration: number;
  bossExpandDuration: number;
  bossMineLife: number;
  bossScore: number;
  bossMaxMines: number;
  bossSupplyInterval: number;
  bossTwinSalvoSpreadMin: number;
  bossTwinSalvoSpreadMax: number;
  bossEnrageMultiplier: number;
  bossEnrageFraction: number;
  bossEnragedHitPlaneRotation: number;
  startHull: number;
  deathDelay: number; // seconds the camera holds on the ship explosion before respawn
  spawnPosition: Vec3;
  spawnOrientation: Quat;
  arena: ArenaConfig;
}

export const DEFAULT_CONFIG: SimConfig = {
  initialSeed: 42,
  dt: 1 / 60,
  thrust: 30,
  strafeThrust: 22,
  pitchRate: 2.2,
  yawRate: 2.2,
  rollRate: 3.0,
  brakeLambda: 4.0,
  cursorSensitivity: 0.0025,
  autoLevelRate: 2.0,
  fireInterval: 0.25,
  goldCarrierRadius: 1.9,
  goldCarrierScore: 200,
  goldCarrierMinWave: 2,
  pickupPoolSize: 8,
  pickupRadius: 1.0,
  pickupLifetime: 15,
  pickupBlinkDuration: 2.5,
  pickupMagnetRange: 13,
  pickupMagnetAccel: 30,
  pickupMagnetDamping: 3.5,
  pickupRepairChance: 0.25,
  pickupRepairMinWave: 6,
  pickupRepairScore: 500,
  pickupOverchargeScore: 250,
  overchargeDuration: 15,
  overchargeStackIncrement: 5,
  overchargeMaxDuration: 60,
  overchargeBoltOffset: 0.9,
  laserSpeed: 90,
  laserLife: 1.2,
  laserPoolSize: 32,
  maxLasersInFlight: 3,
  maxOverchargeLasersInFlight: 6,
  minePoolSize: 16,
  explosionPoolSize: 8,
  mineRadius: 1.6,
  mineGrowStartRadius: 0.1,
  mineGrowDuration: 1,
  fanfareDuration: 2.0,
  autoSteerRate: 4.0,
  autoSteerMaxSpeed: 60,
  scorePerMine: 100,
  enemyPoolSize: 4,
  enemyBoltPoolSize: 16,
  skirmisherRadius: 1.4,
  lancerRadius: 1.7,
  skirmisherScore: 300,
  lancerScore: 400,
  skirmisherSpeed: 14,
  skirmisherTurnRate: 1.8,
  skirmisherChargeDuration: 0.35,
  skirmisherCooldown: 1.6,
  skirmisherFireRange: 45,
  skirmisherMinDistance: 18,
  skirmisherMaxDistance: 26,
  lancerDriftSpeed: 6,
  lancerTurnRate: 1.0,
  lancerLockDuration: 1.0,
  lancerDashSpeed: 48,
  lancerDashDuration: 2.5,
  lancerCooldown: 3.0,
  enemyBoltSpeed: 60,
  enemyBoltRadius: 0.5,
  enemyBoltLife: 3.5,
  hunterSpawnGrace: 2.5,
  spawnShieldDuration: 2,
  spawnShieldRadius: 2.2,
  spawnShieldFlashDuration: 0.25,
  spawnShieldFadeDuration: 0.5,
  spawnShieldYScale: 0.6,
  bossRadius: 1.5,
  bossMineRadius: 0.5,
  bossMineOrbitRadius: 2.5,
  bossCoreOrbitRadius: 22,
  bossOrbitSpeed: 0.35,
  bossShrinkDuration: 0.1,
  bossExpandDuration: 0.05,
  bossMineLife: 3.5,
  bossScore: 1000,
  bossMaxMines: 16,
  bossSupplyInterval: 14,
  bossTwinSalvoSpreadMin: (12 * Math.PI) / 180,
  bossTwinSalvoSpreadMax: (18 * Math.PI) / 180,
  bossEnrageMultiplier: 1.6,
  bossEnrageFraction: 0.5,
  bossEnragedHitPlaneRotation: (30 * Math.PI) / 180,
  startHull: 3,
  deathDelay: 1.5,
  spawnPosition: { x: 0, y: 0, z: 28 },
  spawnOrientation: { x: 0, y: 0, z: 0, w: 1 },
  arena: {
    outerHalf: { x: 40, y: 40, z: 40 },
    coreHalf: { x: 10, y: 10, z: 10 },
    shipRadius: 1.2,
    warningRange: 12,
    flashRadius: 8,
    rippleSpeed: 24,
    rippleWidth: 2,
    rippleFadeRate: 2.0,
    outerGridBaseIntensity: 0.01,
    outerGridProximityIntensity: 0.04,
  },
};

export function overchargeDurationForCount(
  config: SimConfig,
  count: number,
): number {
  return Math.min(
    config.overchargeMaxDuration,
    config.overchargeDuration + config.overchargeStackIncrement * count,
  );
}
