// Dev-only font converter (not run by Vite).
//
// Audiowide is licensed under the SIL Open Font License 1.1 (OFL) by
// Astigmatic (Vernon Adams / Astigmatic). The TTF is downloaded from Google
// Fonts as gitignored scratch; only the emitted typeface JSON is vendored.
//
// Regenerate with:
//   node tools/convert-audiowide-font.mjs

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import opentype from 'opentype.js';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ttfUrl =
	'https://raw.githubusercontent.com/google/fonts/main/ofl/audiowide/Audiowide-Regular.ttf';
const ttfPath = path.join(rootDir, 'tools', 'Audiowide-Regular.ttf');
const outPath = path.join(rootDir, 'public', 'fonts', 'audiowide.typeface.json');

// Only the charset needed by the logo ("StarMines 3D") plus '?' as the
// FontLoader fallback glyph. Deduplicated, in first-use order.
const charset = [...new Set('StarMines 3D ?')];

// Round to 3 decimals; normalise -0 to 0. FontLoader parses floats, so this
// keeps the JSON compact without losing glyph precision.
function round3(value) {
	const rounded = Math.round(value * 1000) / 1000;
	return Object.is(rounded, -0) ? 0 : rounded;
}

function outlineString(glyph) {
	const tokens = [];
	let firstPoint = null;
	// Use the raw glyph path commands: they are already in font units
	// (y-up, baseline 0), exactly what FontLoader expects when it scales
	// by size / resolution. Do NOT use glyph.getPath(): its signature is
	// getPath(x, y, fontSize, ...) and it flips y for canvas rendering,
	// so getPath(1) silently produced size-72, y-flipped outlines that
	// FontLoader then scaled a second time (letters ~28x too small).
	for (const cmd of glyph.path.commands) {
		switch (cmd.type) {
			case 'M':
				firstPoint = { x: cmd.x, y: cmd.y };
				tokens.push('m', String(round3(cmd.x)), String(round3(cmd.y)));
				break;
			case 'L':
				tokens.push('l', String(round3(cmd.x)), String(round3(cmd.y)));
				break;
			case 'Q':
				tokens.push('q', String(round3(cmd.x1)), String(round3(cmd.y1)), String(round3(cmd.x)), String(round3(cmd.y)));
				break;
			case 'C':
				tokens.push(
					'b',
					String(round3(cmd.x1)), String(round3(cmd.y1)),
					String(round3(cmd.x2)), String(round3(cmd.y2)),
					String(round3(cmd.x)), String(round3(cmd.y)),
				);
				break;
			case 'Z':
				// FontLoader has no 'z' case: close with an explicit line to
				// the current contour's first point.
				if (!firstPoint) throw new Error('Contour close (Z) before any moveTo');
				tokens.push('l', String(round3(firstPoint.x)), String(round3(firstPoint.y)));
				break;
			default:
				throw new Error(`Unsupported outline command: ${cmd.type}`);
		}
	}
	return tokens.join(' ');
}

const response = await fetch(ttfUrl);
if (!response.ok) {
	throw new Error(`Failed to download Audiowide TTF: ${response.status} ${response.statusText}`);
}
const ttfBuffer = await response.arrayBuffer();
await writeFile(ttfPath, Buffer.from(ttfBuffer));
console.log(`Downloaded ${ttfUrl} -> ${path.relative(rootDir, ttfPath)} (${ttfBuffer.byteLength} bytes)`);

const font = opentype.parse(ttfBuffer);

const glyphs = {};
for (const char of charset) {
	const glyph = font.charToGlyph(char);
	if (!glyph || glyph.index === 0) {
		throw new Error(`Glyph not found in Audiowide: ${JSON.stringify(char)}`);
	}
	if (char === ' ') {
		// Advance only, no outline.
		glyphs[char] = { ha: round3(glyph.advanceWidth), o: '', x_min: 0, x_max: 0 };
		continue;
	}
	const box = glyph.getBoundingBox();
	glyphs[char] = {
		ha: round3(glyph.advanceWidth),
		o: outlineString(glyph),
		x_min: round3(box.x1),
		x_max: round3(box.x2),
	};
}

const data = {
	familyName: 'Audiowide',
	style: 'normal',
	resolution: font.unitsPerEm,
	boundingBox: {
		xMin: 0,
		xMax: font.unitsPerEm,
		yMin: font.descender,
		yMax: font.ascender,
	},
	glyphs,
};

await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, `${JSON.stringify(data, null, 2)}\n`);
console.log(
	`Wrote ${path.relative(rootDir, outPath)}: ${Object.keys(glyphs).length} glyphs, ` +
		`resolution ${font.unitsPerEm}, boundingBox ${JSON.stringify(data.boundingBox)}`,
);

// Self-verify through the real consumer: parse the emitted file back with
// FontLoader and generate shapes for the logo string.
const emitted = new FontLoader().parse(JSON.parse(await readFile(outPath, 'utf8')));
const shapes = emitted.generateShapes('StarMines 3D', 100);
console.log(`generateShapes('StarMines 3D', 100) returned ${shapes.length} shapes`);
if (shapes.length < 11) {
	throw new Error(`Expected >= 11 shapes for 'StarMines 3D' (space contributes none, 'i' dot is extra), got ${shapes.length}`);
}
// Scale check: shape count alone does not catch a wrongly-scaled outline
// (the getPath(1) bug above still produced 12 shapes, just ~28x too
// small). At size 100 the string must span roughly the sum of the
// advance widths scaled by 100 / resolution, with cap/dot height ~70+.
let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
for (const shape of shapes) {
	for (const [x, y] of shape.getPoints(8)) {
		minX = Math.min(minX, x); minY = Math.min(minY, y);
		maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
	}
}
const width = maxX - minX;
const height = maxY - minY;
console.log(`generateShapes('StarMines 3D', 100) bounds: width ${width.toFixed(1)}, height ${height.toFixed(1)}`);
if (!(width > 600 && height > 50)) {
	throw new Error(`Unexpected glyph scale: width ${width}, height ${height} (expected width > 600, height > 50 at size 100)`);
}
console.log('Font conversion verified.');
