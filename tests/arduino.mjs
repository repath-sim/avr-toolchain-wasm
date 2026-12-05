// Build each sketch in tests/sketches for the Uno with arduino-cli, which
// uses Arduino's own avr-gcc, then run the same commands on the WebAssembly
// toolchain: compile the core, the libraries and the sketch, archive the
// core, link with LTO, convert to .hex. The two .hex files must be identical.
//
// arduino-cli does what comes before the compiler (it turns the .ino into
// C++ and finds the libraries); the test takes its output as the input.
//
// Usage: node tests/arduino.mjs <native prefix> <dir with the .mjs/.wasm tools>
// with arduino-cli on the PATH and the arduino:avr core installed.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PREFIX } from '../runtime/toolchain.mjs';
import { nodeToolchain } from './node-toolchain.mjs';

const [nativePrefix, toolsDir] = process.argv.slice(2).map((p) => path.resolve(p));
if (!nativePrefix || !toolsDir) {
	console.error('usage: node tests/arduino.mjs <native prefix> <tools dir>');
	process.exit(2);
}
const sketches = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sketches');
const toolchain = await nodeToolchain(nativePrefix, toolsDir);

/** The programs of the build; the rest (ctags, avr-size) are not the compiler's. */
const REPLAYED = new Set(['avr-gcc', 'avr-g++', 'avr-gcc-ar', 'avr-objcopy']);

/** A command line as arduino-cli prints it: shell quoting, with backslash escapes. */
function words(line) {
	return [...line.matchAll(/(?:"(?:[^"\\]|\\.)*"|[^\s"]+)+/g)].map((m) =>
		m[0].replace(/"((?:[^"\\]|\\.)*)"/g, (_, inner) => inner.replace(/\\(.)/g, '$1'))
	);
}

/** The build's commands, in order, with the compiler's path moved to the WebAssembly installation. */
function buildCommands(log) {
	const commands = [];
	for (const line of log.split('\n')) {
		const argv = words(line.trim());
		const program = path.basename(argv[0] ?? '');
		if (!REPLAYED.has(program) || argv.includes('-E')) continue;
		commands.push([`${PREFIX}/bin/${program}`, ...argv.slice(1)]);
	}
	return commands;
}

function filesUnder(dir, keep = () => true) {
	const out = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...filesUnder(full, keep));
		else if (entry.isFile() && keep(full)) out.push(full);
	}
	return out;
}

/**
 * What the build reads: the include folders (core, variant, libraries), the
 * sources the commands name, and the C++ arduino-cli made of the sketch. Not
 * what arduino-cli's own compiler wrote into the build folder.
 */
function inputs(commands, buildPath) {
	const files = new Set();
	for (const argv of commands) {
		for (const arg of argv.slice(1)) {
			const dir = arg.startsWith('-I') ? arg.slice(2) : null;
			if (dir && fs.existsSync(dir) && !dir.startsWith(buildPath)) filesUnder(dir).forEach((f) => files.add(f));
			else if (!arg.startsWith('-') && !arg.startsWith(buildPath) && fs.statSync(arg, { throwIfNoEntry: false })?.isFile()) {
				files.add(arg);
			}
		}
	}
	filesUnder(path.join(buildPath, 'sketch'), (f) => !/\.(o|d)$/.test(f)).forEach((f) => files.add(f));
	return new Map([...files].map((f) => [f, fs.readFileSync(f)]));
}

let failed = 0;
for (const name of fs.readdirSync(sketches).sort()) {
	const sketch = path.join(sketches, name);
	const buildPath = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
	try {
		const log = execFileSync(
			'arduino-cli',
			['compile', '-b', 'arduino:avr:uno', '-v', '--clean', '--build-path', buildPath, sketch],
			{ encoding: 'utf8', maxBuffer: 64 << 20 }
		);
		const commands = buildCommands(log);
		if (!commands.some((argv) => argv.some((a) => a.endsWith('core.a')))) {
			throw new Error('arduino-cli did not build the core; the comparison needs every command');
		}
		let files = inputs(commands, buildPath);
		for (const argv of commands) {
			// arduino-cli makes the output's folder before it runs the compiler.
			const output = argv[argv.indexOf('-o') + 1];
			const dirs = argv.includes('-o') ? [path.dirname(output)] : [];
			const result = toolchain.run(argv, { files, dirs, cwd: buildPath });
			if (result.status !== 0) {
				throw new Error(`${argv.join(' ')} exited with ${result.status}:\n${result.stderr}`);
			}
			files = result.files;
		}
		const hexPath = path.join(buildPath, `${name}.ino.hex`);
		const official = fs.readFileSync(hexPath);
		const wasm = files.get(hexPath);
		if (!wasm) throw new Error(`the WebAssembly build wrote no ${hexPath}`);
		if (Buffer.compare(official, Buffer.from(wasm)) === 0) {
			console.log(`ok   ${name}: ${commands.length} commands, ${official.length} bytes of .hex, identical`);
		} else {
			failed++;
			fs.writeFileSync(path.join(buildPath, `${name}.wasm.hex`), wasm);
			console.log(`FAIL ${name}: the WebAssembly build differs from arduino-cli's; both kept in ${buildPath}`);
		}
	} catch (error) {
		failed++;
		console.log(`FAIL ${name}: ${error.message}`);
	}
}
process.exit(failed ? 1 : 0);
