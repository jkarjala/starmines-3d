// Debug mode, activated by a "#debug" URL hash. Pure parsing so it is
// unit-testable without a DOM; main.ts applies the result.
//
//   #debug            debug on, defaults (wave 1, mortal, single bolts)
//   #debug=N          start from wave N (integer >= 1)
//   #debug=god        ship never dies (mine hits destroy the mine only)
//   #debug=dual       twin bolts permanently (overcharge firing, no timer)
//   #debug=2,god      any combination, comma-separated, order-independent
//   #debug=dual,god,3
//
// Unknown tokens are ignored; a non-numeric or < 1 wave token leaves the
// previous/default wave. While debug is on, pressing N spawns the next
// wave immediately (see debugAdvanceWave in game.ts).
export interface DebugOptions {
  enabled: boolean;
  startWave: number;
  god: boolean;
  dual: boolean;
}

export function parseDebugHash(hash: string): DebugOptions {
  const options: DebugOptions = { enabled: false, startWave: 1, god: false, dual: false };
  const trimmed = hash.trim();
  if (!/^#debug($|=)/i.test(trimmed)) return options;
  options.enabled = true;
  const eq = trimmed.indexOf('=');
  if (eq < 0) return options;
  for (const rawToken of trimmed.slice(eq + 1).split(',')) {
    const token = rawToken.trim().toLowerCase();
    if (token === 'god') {
      options.god = true;
    } else if (token === 'dual') {
      options.dual = true;
    } else if (/^\d+$/.test(token)) {
      const wave = Number.parseInt(token, 10);
      if (wave >= 1) options.startWave = wave;
    }
  }
  return options;
}
