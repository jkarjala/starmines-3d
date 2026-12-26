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

## Controls (Milestone 1)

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
| Esc | Release pointer lock (pause) |

The ship drifts with no passive drag. Walls and the inner core bounce elastically
and flash; walls glow brighter as you approach them.
