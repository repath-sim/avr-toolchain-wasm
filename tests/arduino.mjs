// Build the sketches in tests/sketches, for each board that lists them, with
// arduino-cli, which uses Arduino's own avr-gcc, and twice with a release of the
// WebAssembly toolchain:
//
// - replayed: arduino-cli's own commands, run on the WebAssembly tools
//   (compile the core, the libraries and the sketch, archive the core, link
//   with LTO, convert to .hex);
// - built: runtime/arduino.mjs, from the sketch's C++ and the release's
//   arduino.tar, as a page does it, the core kept between sketches.
//
// A board that needs more of the release than the Uno gets it here, so that the
// Uno's sketches are built without it.
//
// Each .hex must be identical to arduino-cli's. arduino-cli does what comes
// before the compiler (it turns the .ino into C++); both take its output.
//
// Usage: node tests/arduino.mjs <release dir>
// with arduino-cli on the PATH, the arduino:avr core and the libraries installed.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PREFIX } from '../runtime/toolchain.mjs';
import { releaseToolchain } from './node-toolchain.mjs';

const [releaseDir] = process.argv.slice(2).map((p) => path.resolve(p));
if (!releaseDir) {
	console.error('usage: node tests/arduino.mjs <release dir>');
	process.exit(2);
}
const sketches = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sketches');
// The page's side, as the release ships it.
const { readTar } = await import(pathToFileURL(path.join(releaseDir, 'runtime', 'tar.mjs')).href);
const runtime = await import(pathToFileURL(path.join(releaseDir, 'runtime', 'arduino.mjs')).href);
const { buildSketch, ARDUINO_ROOT, LIBRARIES_ROOT } = runtime;
/**
 * Each board: its name in arduino-cli, the tars a release has for it besides
 * install.tar and arduino.tar, the flash a sketch may use (boards.txt's
 * upload.maximum_size), and its sketches.
 */
const BOARDS = [
	{
		fqbn: 'arduino:avr:uno',
		board: runtime.UNO,
		install: [],
		arduino: [],
		flash: 32256,
		sketches: ['Blink', 'LcdCounter', 'SerialEcho', 'ServoSweep']
	},
	{
		fqbn: 'arduino:avr:mega:cpu=atmega2560',
		board: runtime.MEGA,
		install: ['install-atmega2560.tar'],
		arduino: ['arduino-atmega2560.tar'],
		flash: 253952,
		sketches: ['Blink', 'Buses', 'FarFlash', 'TwoSerials']
	}
];
/** A sketch that must reach past this address, or it does not test what it is for. */
const PAST = { FarFlash: 128 * 1024 };
const userLibraries = path.join(execFileSync('arduino-cli', ['config', 'get', 'directories.user'], { encoding: 'utf8' }).trim(), 'libraries');
/**
 * The one library the sketches use that a release does not ship, as a page
 * would pass its own. Servo is installed for arduino-cli too, but the build
 * must take it from arduino.tar: ServoSweep fails if the release lacks it.
 */
const EXTERNAL = ['LiquidCrystal_I2C'];
const libraries = new Map();
for (const name of EXTERNAL) {
	const dir = path.join(userLibraries, name);
	for (const file of filesUnder(dir)) {
		libraries.set(`${LIBRARIES_ROOT}/${name}/${path.relative(dir, file).split(path.sep).join('/')}`, fs.readFileSync(file));
	}
}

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

/** The bytes an Intel hex file holds and the address past the last; throws on a malformed one. */
function measureHex(hex) {
	const records = hex.toString().trim().split(/\r?\n/);
	let base = 0;
	let bytes = 0;
	let end = 0;
	for (const record of records) {
		const data = Buffer.from(record.slice(1), 'hex');
		const sum = data.reduce((total, byte) => (total + byte) & 0xff, 0);
		if (record[0] !== ':' || data.length * 2 !== record.length - 1 || data.length !== data[0] + 5 || sum !== 0) {
			throw new Error(`not an Intel hex record: ${record}`);
		}
		const type = data[3];
		if (type === 2) base = data.readUInt16BE(4) * 16;
		else if (type === 4) base = data.readUInt16BE(4) * 65536;
		else if (type === 0) {
			bytes += data[0];
			end = Math.max(end, base + data.readUInt16BE(1) + data[0]);
		}
	}
	if (records.at(-1) !== ':00000001FF') throw new Error('the hex file has no end record');
	return { bytes, end };
}

/** Fails a program that is empty, too big for the board, or short of what its sketch is for. */
function checkSize(name, hex, flash) {
	const { bytes, end } = measureHex(hex);
	if (bytes === 0 || bytes > flash) throw new Error(`${bytes} bytes of program, on a board with ${flash}`);
	if (PAST[name] && end <= PAST[name]) throw new Error(`ends at ${end}, not past ${PAST[name]}`);
	return `${bytes} bytes of program, sha256 ${createHash('sha256').update(hex).digest('hex').slice(0, 16)}`;
}

/** Functions above 128 KB are called through jumps the linker puts low in flash. */
function checkTrampolines(toolchain, elf, files) {
	const symbols = toolchain.run([`${PREFIX}/bin/avr-nm`, elf], { files }).stdout;
	const address = (symbol) => parseInt(symbols.match(new RegExp(`^([0-9a-f]+) . ${symbol}$`, 'm'))?.[1] ?? '0', 16);
	const size = address('__trampolines_end') - address('__trampolines_start');
	if (size <= 0) throw new Error('no trampolines in the program');
	return size;
}

const unlisted = fs.readdirSync(sketches).filter((name) => !BOARDS.some((board) => board.sketches.includes(name)));
if (unlisted.length > 0) throw new Error(`no board builds ${unlisted.join(', ')}`);

let failed = 0;
for (const { fqbn, board, install, arduino: more, flash, sketches: names } of BOARDS) {
	const toolchain = await releaseToolchain(releaseDir, install);
	const arduino = new Map(['arduino.tar', ...more].flatMap((tar) => [...readTar(fs.readFileSync(path.join(releaseDir, tar)), ARDUINO_ROOT)]));
	const cache = new Map();
	console.log(`${fqbn}:`);
	for (const name of names) await check(name, { fqbn, board, flash, toolchain, arduino, cache });
}

async function check(name, { fqbn, board, flash, toolchain, arduino, cache }) {
	const sketch = path.join(sketches, name);
	const buildPath = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
	try {
		const log = execFileSync(
			'arduino-cli',
			['compile', '-b', fqbn, '-v', '--clean', '--build-path', buildPath, sketch],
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
		const size = checkSize(name, official, flash);
		if (Buffer.compare(official, Buffer.from(wasm)) === 0) {
			console.log(`ok   ${name}, replayed: ${commands.length} commands, ${size}, identical`);
			if (PAST[name]) {
				const bytes = checkTrampolines(toolchain, path.join(buildPath, `${name}.ino.elf`), files);
				console.log(`ok   ${name}: ${bytes} bytes of trampolines, ends past ${PAST[name]}`);
			}
		} else {
			failed++;
			fs.writeFileSync(path.join(buildPath, `${name}.replayed.hex`), wasm);
			console.log(`FAIL ${name}, replayed: differs from arduino-cli's; both kept in ${buildPath}`);
		}

		const cached = cache.size > 0;
		const started = Date.now();
		const built = buildSketch(toolchain, {
			sketch: fs.readFileSync(path.join(buildPath, 'sketch', `${name}.ino.cpp`), 'utf8'),
			arduino,
			libraries,
			board,
			cache
		});
		const seconds = ((Date.now() - started) / 1000).toFixed(1);
		if (!built.ok) {
			failed++;
			console.log(`FAIL ${name}, built: ${built.log}`);
		} else if (Buffer.compare(official, Buffer.from(built.hex)) === 0) {
			console.log(`ok   ${name}, built (${built.libraries.join(', ') || 'no libraries'}; core ${cached ? 'kept' : 'compiled'}; ${seconds} s): identical`);
		} else {
			failed++;
			fs.writeFileSync(path.join(buildPath, `${name}.built.hex`), built.hex);
			console.log(`FAIL ${name}, built: differs from arduino-cli's; both kept in ${buildPath}. arduino-cli ran:`);
			console.log(log.split('\n').filter((line) => /avr-(gcc|g\+\+|gcc-ar)\b/.test(line) && !line.includes(' -E ')).join('\n'));
		}
	} catch (error) {
		failed++;
		console.log(`FAIL ${name}: ${error.message}`);
	}
}

process.exit(failed ? 1 : 0);
