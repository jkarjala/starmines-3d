# StarMines 3D

Full 3D 6DoF Omega Race-style arena shooter built with Vite, TypeScript, and Three.js.

## Run

```sh
npm install
npm run dev
```

Open the URL printed by Vite, then click the canvas to lock the pointer and fly.

## Build

```sh
npm run build
npm run preview
```

## Test / typecheck

```sh
npm test
npm run typecheck
```

## Controls (Milestones 1–2)

| Input | Action |
|---|---|
| W / S | Thrust forward / reverse |
| A / D | Strafe left / right |
| R / F | Up / down |
| Q / E | Roll left / right |
| Mouse | Pitch / yaw (pointer lock) |
| Left click | Fire laser |
| Space | Brake (exponential damping) |
| T | Toggle auto-level (roll only) |
| Enter | Restart after game over |
| Esc | Release pointer lock (pause) |

The ship drifts with no passive drag. Walls and the inner core bounce elastically
and flash; walls glow brighter as you approach them.

## Mines, waves, and scoring (Milestone 2)

Each wave spawns `min(4 + wave, 12)` drifting, bobbing mines (radius 1.6) in the
corridor, at least 15 u from the ship. Destroying a mine with a laser scores
+100. Hitting a mine costs 1 hull (start: 3) and respawns the ship at the spawn
point with zero velocity; hull 0 is game over — press Enter to restart. Clearing
all mines advances to the next wave. The HUD shows score, wave, and hull.
The crosshair is projected onto the first point the laser line will hit
(a mine or a wall), so it marks where shots land rather than screen center.
A faint 3D sightline shows the laser path and highlights a targeted mine.
Destroyed mines burst into particles; a ship hit triggers a large
explosion at the impact point, the camera holds on it for 1.5 s, and
only then does the ship respawn.
