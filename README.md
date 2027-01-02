# StarMines 3D

Work-in-progress AI coding exercise which implements a full 3D six degrees of freedom [Omega Race](https://en.wikipedia.org/wiki/Omega_Race) inspired arena shooter.

See the latest build in action in https://jkarjala.github.io/starmines-3d/.

Coded using [Kilo Code](https://kilo.ai) extension in [VS Code](https://code.visualstudio.com/) with [Muse Glimmer 1.5](https://research.meta.ai/blog/muse-glimmer-1-5) local model
running in [Basalt](https://basaltllm.com/) on [RTX 5090](https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5090/), with some design discussions in the free [Google AI mode chat](https://www.google.com/webhp) and paid M365 [Microsoft Copilot](https://www.microsoft.com/en-us/microsoft-copilot). The game implementation uses [Vite](https://vite.dev/), [TypeScript](https://www.typescriptlang.org/), and [Three.js](https://threejs.org/).

This intro section is the only manually edited piece of content in this repository, and even here Kilo added the links :-)

The new open models released December 2026 prove that the local models are now good enough for web game development, and likely many other tasks.

Parallel game design brainstorming with an online chat is also useful, even though Glimmer in
Kilo Plan mode is quite powerful now. Given a fairly vague prompt it asks the right questions
with good answer proposals and produces an effective implementation plan. I had Google review
a few rather complex Kilo plans and it rarely found anything to change in them.

Timeline of discoveries..

Dec 23, 2026:

Project started, brainstormed the first two milestones in Google Chat.
No time for coding during Dec 24-25 holidays, flight model tuning continued Dec 26-27..

Dec 28, 2026:

The 128k token context size started to fill up when adding the two hunters in a single plan, continuing the plan in
a couple of new sessions completed the plan implementation. At this point of time, ~7100 LOC game and
~4100 LOC tests; ~420 kB source size.

Dec 29, 2026:

After hunters, the boss integration plan started looping without apparent progress. Prompting Kilo to implement only the sim
section and its tests in a new session, it completed successfully, then in another new session the plan implementation
completed and the result was as planned. At this time, ~7900 LOC game and ~4500 LOC tests; ~470 kB source size.

With the hunters and boss in place, the code base is large enough that even fairly simple things
like pickup logic change failed if a plan was not created separately, "code" agent implemented things blindly
and did some bad choices. Separate Plan produced a nice tidy fix after a few confirming questions.

Dec 31, 2026:

After optimizing the Kilo/Glimmer/Basalt configuration (see .kilo folder), a complex plan to enhance the enemy behavior and wave
spawn logic succeeded in one session without issues, even using parallel subagents. ~8250/5200 LOC, ~515kB.

This is now quite good local AI coding system. I am starting to belive it when Google says Glimmer 1.5 NVFP4 is pretty comparable to, if not even better than, GPT-5.6 Luna in capability and speed.

## Run

```sh
npm install
npm run dev
```

Open the URL printed by Vite, then click the canvas to lock the pointer and fly. On first load and on game over, a flying 3D "StarMines 3D" logo animates in above a restart prompt (drawn as glowing neon tubes from the built-in vector font, so no font asset or build step is needed).

`npm run dev` listens on all interfaces, so it is also reachable from other
devices on the local network (e.g. a phone for touch-control debugging).
Find this machine's LAN IP (`ipconfig` on Windows) and open
`http://<LAN-IP>:5173` on a device on the same network. The first run may
trigger a Windows Firewall prompt for `node.exe` — allow private-network
access. `npm run preview` likewise listens on all interfaces at
`http://<LAN-IP>:4173`.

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

## Deployment (GitHub Pages)

`.github/workflows/deploy.yml` runs `npm ci`, `npm run typecheck`,
`npm test`, and `npm run build` on pushes to `master` and on pull requests
targeting `master`. Pushes to `master` additionally deploy `dist/` to
GitHub Pages via `actions/configure-pages@v5`,
`actions/upload-pages-artifact@v3`, and `actions/deploy-pages@v4`, so the
game is published at
<https://jkarjala.github.io/starmines-3d/>. Vite is configured with
`base: './'` so asset URLs stay relative and resolve under the
`/starmines-3d/` subpath.

## Controls (Milestones 1–2)

| Input            | Action                                                                 |
| ---------------- | ---------------------------------------------------------------------- |
| W / S            | Thrust forward / reverse                                               |
| A / D            | Strafe left / right                                                    |
| R / F            | Up / down                                                              |
| Q / E            | Roll left / right                                                      |
| Mouse            | Move gimbal cursor (pointer lock); ship turns proportionally toward it |
| Left click       | Fire laser                                                             |
| Space            | Brake (exponential damping)                                            |
| T                | Toggle auto-level (roll only)                                          |
| Enter            | Restart after game over                                                |
| Esc              | Release pointer lock (pause)                                           |
| M                | Mute / unmute sound                                                    |
| Top-right button | Toggle fullscreen                                                      |

### Touch controls

| Input                     | Action                        |
| ------------------------- | ----------------------------- |
| Left-half drag up/down    | Thrust forward / reverse      |
| Left-half drag left/right | Strafe left / right           |
| Left-half release         | Brake (until next left touch) |
| Right-half drag           | Move gimbal cursor (aim)      |
| Right-half tap            | Fire laser                    |

Touch reuses the same gimbal cursor as the mouse, so aiming and firing
behave the same. Up/down (R/F), roll (Q/E), auto-level (T), sightline
(L), and mute (M) are keyboard-only. The controls hint swaps to touch
instructions on first touch, and the fullscreen button is hidden while
the pointer is locked (Esc unlocks, then it reappears).

The ship drifts with no passive drag. Walls and the inner core bounce elastically
and flash; walls glow brighter as you approach them. Outer-wall bounces send an
expanding ripple from the contact point — a ring front travelling at
24 u/s with a fading interior trail, reaching an 8 u radius and then
fading out in intensity —
and laser hits on outer walls flash the single grid cell containing
the exact impact point.

## Mines, waves, and scoring (Milestone 2)

Wave composition — mine counts, Gold Carriers, hunters, and bosses — is
defined by a table in `src/sim/waves.ts` (`getWaveSpec`): waves 1–16 are
hand-authored, and from wave 17 non-boss waves have 12 mines while
every 4th wave is boss-only (no mines or hunters). Mines (radius 1.6)
drift and bob in the corridor, at least 15 u from the spawn point.
Mines grow in place from radius 0.1 to full size over one second before
drifting. Destroying a mine with a laser scores +100. Hitting a mine
costs 1 hull (start: 3) and respawns the ship at the spawn point with
zero velocity; hull 0 is game over — press Enter to restart. The ship
is shielded for 2 s after spawning or a wave advance (the timer
pauses during the wave fanfare hold), so hits during that window
flash the shield instead of costing hull. Clearing
all mines, hunters, and the boss advances to the next wave. Score and
wave are displayed as 3D text and hull as miniature ship icons (one
per hull point) on all six inner core walls.
A faint 3D sightline shows the laser path to the first point it will hit
(a mine or a wall) and highlights a target's predicted intercept
position only when the reticle locks onto it.

Active hunter enemies join from wave 5 (one Tier-1 skirmisher), per
the wave table above. Orange Skirmishers (radius 1.4, base +300)
orbit the ship and, when within 45 u with a clear line of sight,
freeze and fire a bolt at you. Magenta Lancers (radius 1.7,
base +400) drift toward you, lock on, then dash straight at your
locked position. Hunters come in three tiers: Tier 1 dies in one
hit (×1 score), Tier 2 and Tier 3 take two hits (×1.5 / ×2
score), and only Tier 3 leads its shot or lock at your velocity
— Tier 3 hunters also get a gold/white core and halo, and Tier-3
lancers show a dashed gold lock line while locking. Skirmishers
are thin discs with a front dome and radial rim spikes; lancers
are small balls with spikes on their corners. Hunters grow in
place like mines, starting tiny and reaching full size over a
second before moving. Hunters destroy mines they touch, and their
bolts can be shot down. Locking the reticle onto a hunter's
predicted intercept position turns the reticle red,
and a low alarm sounds when one is near.

Bosses appear on every 4th wave (4, 8, 12, …), alone with no mines
or hunters: a sphere orbiting the core with orbiting mines that it
launches at you when hit. Later bosses launch twin salvos, reverse
orbit on hits, enrage below half their mines, and eject a
Gold Carrier supply mine every 14 s.

Gold Carriers (radius 1.9, +200) appear per the wave table: none
on wave 1 or boss-only waves, exactly one on wave 2, and 1–2 on
other non-boss waves. Laser-destroying one drops a pickup pod that drifts for 15 s
and magnet-pulls toward the ship within 13 u. Waves 2–5 always drop
overcharge pods; from wave 6, 25% drop repair pods instead. Collecting
a repair pod restores 1 hull, or at full hull pays double points
(+1000, or +500 if shot with a laser) and shows
`BONUS FOR EXTRA REPAIR CELL`. Collecting an overcharge pod grants
Rapid Twin-Laser Overcharge (+250, or +125 if shot) — twin bolts at
twice the normal fire rate. Tether (contact) pickups stack the total
permanently for the run: `min(60, 15 + 5 × pickups)` seconds
(1st = 20 s, 9th+ = 60 s), carrying across waves; shooting a pod
re-activates the current total without extending it. Ramming a Gold Carrier is just a normal mine
hit.
Destroyed mines burst into particles; a ship hit triggers a large
explosion at the impact point, the camera holds on it for 1.5 s, and
only then does the ship respawn.

## Debug mode

Append `#debug` to the URL to enable debug mode. Options are
comma-separated after `=`:

- `#debug=N` — start from wave N (e.g. `#debug=3`). The wave layout
  (mine positions, velocities, bob axes/phases, radii, and Gold Carrier
  slots) is exactly the same as wave N reached by playing from the
  beginning, since each wave is seeded from its wave number.
- `#debug=god` — the ship never dies; mine hits destroy the mine only.
- `#debug=dual` — twin bolts permanently, at the overcharge fire rate.
- `#debug=2,god` — any combination, in any order.

While debug mode is on, pressing **N** spawns the next wave immediately,
any time (paused or not).

## Sound

All sound is synthesized at runtime with the WebAudio API — no audio
assets or dependencies. Thrust produces a filtered white-noise roar
that follows your 6-DOF thrust input and ship speed; lasers drop in
pitch, laser locks chirp, wall bounces thump with an FM metallic
ring scaled by impact speed, explosions combine filtered noise with a
sub-bass drop, and a vibrato siren warns when a mine is within 16
units, rising from half volume to full by 8 units. Hunter bolts have
their own shot sound, and a lower alarm warns when a hunter is near.
Mine, explosion,
and laser sounds are directional (native HRTF `PannerNode`s with the
listener at the ship), so you can hear which way a mine or explosion
is; thrust, bounces, fanfares, and chirps stay centered. Clearing a
wave plays a wave-scaled ascending fanfare (arpeggio plus final
chord) while the new mines stay frozen for 1.1 s; once the fanfare
ends, a continuous voice rises in pitch and volume as the mines
grow. Press `M` to mute.
Audio starts on the first click / pointer
lock (browser autoplay policy).
