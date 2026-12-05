// Build each program in tests/programs with the native avr-gcc and with the
// WebAssembly one, with and without LTO. The .hex files must be identical.
//
// Usage: node tests/smoke.mjs <native prefix> <dir with the .mjs/.wasm tools>

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeToolchain } from './node-toolchain.mjs';

const [nativePrefix, toolsDir] = process.argv.slice(2).map((p) => path.resolve(p));
if (!nativePrefix || !toolsDir) {
	console.error('usage: node tests/smoke.mjs <native prefix> <tools dir>');
	process.exit(2);
}
const programs = path.join(path.dirname(fileURLToPath(import.meta.url)), 'programs');
const toolchain = await nodeToolchain(nativePrefix, toolsDir);

function buildNative(driver, flags, source, work) {
	const elf = path.join(work, 'native.elf');
	const hex = path.join(work, 'native.hex');
	execFileSync(path.join(nativePrefix, 'bin', driver), [...flags, '-o', elf, source]);
	execFileSync(path.join(nativePrefix, 'bin', 'avr-objcopy'), ['-O', 'ihex', '-R', '.eeprom', elf, hex]);
	return fs.readFileSync(hex);
}

function run(argv, files) {
	const result = toolchain.run(argv, { files });
	if (result.status !== 0) {
		throw new Error(`${argv.join(' ')} exited with ${result.status}:\n${result.stderr}`);
	}
	return result.files;
}

function buildWasm(driver, flags, name, code) {
	let files = new Map([[`/work/${name}`, code]]);
	files = run([driver, ...flags, '-o', '/work/wasm.elf', `/work/${name}`], files);
	files = run(['avr-objcopy', '-O', 'ihex', '-R', '.eeprom', '/work/wasm.elf', '/work/wasm.hex'], files);
	return Buffer.from(files.get('/work/wasm.hex'));
}

let failed = 0;
for (const name of fs.readdirSync(programs).sort()) {
	const source = path.join(programs, name);
	const driver = name.endsWith('.cpp') ? 'avr-g++' : 'avr-gcc';
	// -flto=2 asks for parallel LTRANS, which runs serially under WebAssembly.
	for (const lto of [null, '-flto', '-flto=2']) {
		const flags = ['-mmcu=atmega328p', '-Os', ...(lto ? [lto] : [])];
		const label = `${name}${lto ? ` ${lto}` : ''}`;
		const work = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-'));
		try {
			const native = buildNative(driver, flags, source, work);
			const wasm = buildWasm(driver, flags, name, fs.readFileSync(source));
			if (Buffer.compare(native, wasm) === 0) {
				console.log(`ok   ${label}: ${native.length} bytes of .hex, identical`);
			} else {
				failed++;
				fs.writeFileSync(path.join(work, 'wasm.hex'), wasm);
				console.log(`FAIL ${label}: the WebAssembly build differs from the native one; both kept in ${work}`);
			}
		} catch (error) {
			failed++;
			console.log(`FAIL ${label}: ${error.message}`);
		}
	}
}
process.exit(failed ? 1 : 0);
