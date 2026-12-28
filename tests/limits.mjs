// Sketches made to give the compiler trouble: each must end, with an error of a
// size a page can show, and leave the toolchain fit to build the next one.
//
// Usage: node tests/limits.mjs <release dir>

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { releaseToolchain } from './node-toolchain.mjs';

const [releaseDir] = process.argv.slice(2).map((p) => path.resolve(p));
if (!releaseDir) {
	console.error('usage: node tests/limits.mjs <release dir>');
	process.exit(2);
}
const load = (file) => import(pathToFileURL(path.join(releaseDir, 'runtime', file)).href);
const { MAX_STDERR } = await load('toolchain.mjs');
const { readTar } = await load('tar.mjs');
const { buildSketch, ARDUINO_ROOT } = await load('arduino.mjs');

const toolchain = await releaseToolchain(releaseDir);
const arduino = readTar(new Uint8Array(fs.readFileSync(path.join(releaseDir, 'arduino.tar'))), ARDUINO_ROOT);
const cache = new Map();
const build = (body) => {
	const sketch = `#include <Arduino.h>\n${body}\nvoid setup() {}\nvoid loop() {}\n`;
	return buildSketch(toolchain, { sketch, arduino, cache });
};

const refused = {
	'includes itself': '#include "sketch.ino.cpp"',
	'has thousands of errors': Array.from({ length: 6000 }, (_, i) => `x${i} y;`).join('\n'),
	'embeds a file of the host': 'asm(".section .progmem.data\\n.incbin \\"/etc/passwd\\"\\n.text");'
};
for (const [what, body] of Object.entries(refused)) {
	const { ok, log } = build(body);
	assert.equal(ok, false, what);
	assert.ok(log.length < MAX_STDERR + 4096, `${what}: the log has ${log.length} characters`);
	console.log(`ok: a sketch that ${what} is refused, with ${log.length} characters of log`);
}
assert.match(build(refused['includes itself']).log, /The rest of the messages is left out/);
assert.equal(build('').ok, true, 'a good sketch after them');
console.log('ok: a good sketch builds after them');
