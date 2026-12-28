# Vite LAN Access Plan

## Goal

Make `npm run dev` and `npm run preview` reachable from other devices on the
local network (e.g. a phone at `http://<LAN-IP>:5173`) for touch-control
debugging, instead of localhost only.

## Current state (verified)

- `vite.config.ts` has no `server`/`preview` block — both default to
  localhost only. Only `base: './'` and the Vitest `test` block exist.
- Installed Vite is 6.4.6 (`package-lock.json:1429`). Its
  `allowedHosts` default already permits `localhost` and **all IP
  addresses** (`node_modules/vite/dist/node/index.d.ts:679-680`), so
  LAN-IP access needs only `host` — do **not** add `allowedHosts: true`
  (that would disable DNS-rebinding protection for hostnames).
- HMR needs no extra config: the Vite client connects the HMR websocket
  to the page's own hostname, so it follows the LAN IP automatically.

## Decisions (resolved with user)

1. **Dev + preview** both get LAN access.
2. **Pin ports with `strictPort: true`** — dev `5173`, preview `4173` —
   so the URL typed on the phone is predictable and a busy port fails
   loudly instead of silently incrementing.
3. Use `host: true` (bind all interfaces, IPv4 + IPv6) rather than the
   explicit `'0.0.0.0'`.

## Tasks

### 1. `vite.config.ts` — add `server` and `preview` blocks

```ts
export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: true,
    port: 4173,
    strictPort: true,
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
```

Leave `base: './'`, the `test` block, and the `vitest/config` import
unchanged. No `allowedHosts`, `hmr`, or `open` settings.

### 2. `README.md` — document LAN debugging

Add a short note under **Run** (per AGENTS.md, keep README in sync with
usage instructions): `npm run dev` listens on all interfaces; find the
machine's LAN IP (`ipconfig` on Windows) and open
`http://<LAN-IP>:5173` on a device on the same network. Note that the
first run may trigger a Windows Firewall prompt for `node.exe` — allow
private-network access.

## Validation

- `npm run typecheck` and `npm test` (config-only change; build unaffected,
  but run `npm run build` too per AGENTS.md).
- `npm run dev`: startup output lists both `Local: http://localhost:5173/`
  and `Network: http://<LAN-IP>:5173/`.
- From a phone/other device on the same Wi-Fi: page loads at the Network
  URL, HMR reloads on file save, and touch input works.
- `npm run preview` after a build: reachable at `http://<LAN-IP>:4173/`.
- Occupying port 5173 first makes `npm run dev` exit with a port-in-use
  error instead of picking another port (confirms `strictPort`).
- `http://localhost:5173/` still works on the dev machine.

## Out of scope

- HTTPS / TLS (`server.https`) — LAN debugging over plain HTTP is fine;
  pointer lock and WebAudio work on LAN IPs in modern browsers for this
  use (no secure-context-only APIs are required by the touch path).
- Firewall rule automation — one-time manual prompt only.
- Changing `base`, the Vitest config, or any `package.json` script.
