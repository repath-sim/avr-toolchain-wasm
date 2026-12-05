// Build each program in tests/programs twice: with the native avr-gcc, and
// with the WebAssembly tools replaying the exact commands the native driver
// runs. The two .hex files must be identical.
//
// Usage: node tests/smoke.mjs <native prefix> <dir with the .mjs/.wasm tools>

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [nativePrefix, toolsDir] = process.argv.slice(2).map((p) => path.resolve(p));
if (!nativePrefix || !toolsDir) {
	console.error('usage: node tests/smoke.mjs <native prefix> <tools dir>');
	process.exit(2);
}
const bin = (name) => path.join(nativePrefix, 'bin', name);
const MCU = 'atmega328p';
const programs = path.join(path.dirname(fileURLToPath(import.meta.url)), 'programs');

// What the driver reads besides the program itself: headers, start-up code,
// libraries, linker scripts and device specs. Copied into each tool's in-memory file system at
// the same absolute paths, so the native command lines work unchanged.
const mirrored = [
	path.join(nativePrefix, 'avr', 'include'),
	path.join(nativePrefix, 'avr', 'lib', 'avr5'),
	path.join(nativePrefix, 'avr', 'lib', 'ldscripts'),
	path.join(nativePrefix, 'lib', 'gcc', 'avr')
];

function filesUnder(dir) {
	const out = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...filesUnder(full));
		else if (entry.isFile()) out.push(full);
	}
	return out;
}
const sysroot = mirrored.flatMap(filesUnder).map((file) => [file, fs.readFileSync(file)]);

/** The commands `avr-gcc -###` would run, each as [program, ...args]. */
function nativeCommands(source, output) {
	const driver = source.endsWith('.cpp') ? 'avr-g++' : 'avr-gcc';
	const run = spawnSync(bin(driver), ['-###', `-mmcu=${MCU}`, '-Os', '-o', output, source], {
		encoding: 'utf8'
	});
	if (run.status !== 0) throw new Error(`${driver} -### failed:\n${run.stderr}`);
	// Each command is a line that starts with a space; the driver quotes only
	// the arguments that need it, shell style.
	const commands = run.stderr
		.split('\n')
		.filter((line) => line.startsWith(' ') && line.trim())
		.map((line) => [...line.matchAll(/(?:"(?:[^"\\]|\\.)*"|[^\s"]+)+/g)].map((m) => m[0].replace(/"((?:[^"\\]|\\.)*)"/g, (_, inner) => inner.replace(/\\(.)/g, '$1'))));
	if (commands.length === 0) throw new Error(`no commands in the output of ${driver} -###:\n${run.stderr}`);
	return commands;
}

/** collect2 takes the linker's arguments, plus the LTO plugin's; ld wants only the first. */
function linkerArgs(args) {
	return args.filter((arg, i) => {
		if (arg === '-plugin') return false;
		if (args[i - 1] === '-plugin') return false;
		return !arg.startsWith('-plugin-opt=') && !arg.startsWith('-fuse-linker-plugin');
	});
}

const modules = new Map();
async function tool(name) {
	if (!modules.has(name)) {
		modules.set(name, (await import(pathToFileURL(path.join(toolsDir, `${name}.mjs`)).href)).default);
	}
	return modules.get(name);
}

/**
 * Run one WebAssembly tool on a fresh instance. `files` is the state of the
 * world it sees beyond the sysroot; whatever it writes under the paths in
 * `collect` comes back.
 */
async function runWasm(name, args, files, collect) {
	const log = [];
	const instance = await (await tool(name))({
		noInitialRun: true,
		print: (text) => log.push(text),
		printErr: (text) => log.push(text),
		...(name === 'avr-ld' && { thisProgram: bin('avr-ld') }),
		// The driver tells cc1 where the toolchain is through the environment, not
		// the command line, so -### leaves it out. The C environment is built
		// while the module loads, so it has to be set before then.
		preRun: [
			(module) => {
				module.ENV.GCC_EXEC_PREFIX = `${path.posix.join(nativePrefix, 'lib', 'gcc')}/`;
			}
		]
	});
	const { FS } = instance;
	const put = (file, data) => {
		FS.mkdirTree(path.posix.dirname(file));
		FS.writeFile(file, data);
	};
	for (const [file, data] of sysroot) put(file, data);
	for (const [file, data] of files) put(file, data);
	for (const dir of collect) FS.mkdirTree(dir);
	// ld finds its scripts relative to its own path, which it resolves with
	// realpath: the file has to exist.
	if (name === 'avr-ld') put(bin('avr-ld'), '');
	const status = instance.callMain(args);
	if (status !== 0 && status !== undefined) {
		throw new Error(`${name} exited with ${status}:\n${log.join('\n')}`);
	}
	const produced = new Map();
	for (const dir of collect) {
		for (const entry of FS.readdir(dir)) {
			if (entry === '.' || entry === '..') continue;
			const file = path.posix.join(dir, entry);
			if (FS.isFile(FS.stat(file).mode)) produced.set(file, FS.readFile(file));
		}
	}
	return produced;
}

const WASM_NAME = { cc1: 'cc1', cc1plus: 'cc1plus', as: 'avr-as', collect2: 'avr-ld' };

async function buildWithWasm(source, work) {
	const elf = path.posix.join(work, 'wasm.elf');
	const commands = nativeCommands(source, elf);
	let files = new Map([[source, fs.readFileSync(source)]]);
	const collect = [work, '/tmp'];
	for (const [program, ...args] of commands) {
		const name = WASM_NAME[path.basename(program)];
		if (!name) throw new Error(`unexpected step in the driver's plan: ${program}`);
		console.log(`     ${name}`);
		const produced = await runWasm(name, name === 'avr-ld' ? linkerArgs(args) : args, files, collect);
		files = new Map([...files, ...produced]);
	}
	const hex = path.posix.join(work, 'wasm.hex');
	const out = await runWasm('avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', elf, hex], files, [work]);
	return Buffer.from(out.get(hex));
}

function buildNative(source, work) {
	const elf = path.join(work, 'native.elf');
	const hex = path.join(work, 'native.hex');
	const driver = source.endsWith('.cpp') ? 'avr-g++' : 'avr-gcc';
	execFileSync(bin(driver), [`-mmcu=${MCU}`, '-Os', '-o', elf, source]);
	execFileSync(bin('avr-objcopy'), ['-O', 'ihex', '-R', '.eeprom', elf, hex]);
	return fs.readFileSync(hex);
}

let failed = 0;
for (const name of fs.readdirSync(programs).sort()) {
	const source = path.join(programs, name);
	const work = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-'));
	try {
		const native = buildNative(source, work);
		const wasm = await buildWithWasm(source, work);
		if (Buffer.compare(native, wasm) === 0) {
			console.log(`ok   ${name}: ${native.length} bytes of .hex, identical`);
		} else {
			failed++;
			console.log(`FAIL ${name}: the WebAssembly build differs from the native one`);
			fs.writeFileSync(path.join(work, 'wasm.hex'), wasm);
			console.log(`     both kept in ${work}`);
		}
	} catch (error) {
		failed++;
		console.log(`FAIL ${name}: ${error.message}`);
	}
}
process.exit(failed ? 1 : 0);
