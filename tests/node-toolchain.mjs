// The WebAssembly toolchain under Node, installed from a native avr-gcc
// install tree or from a release: what the tests run.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readTar } from '../runtime/tar.mjs';
import { createToolchain, PREFIX, TOOLS } from '../runtime/toolchain.mjs';

/** Parts of the install tree a build reads; the rest is for people (share/) or GCC plugins. */
const KEPT = ['bin', 'avr', 'lib/gcc/avr', 'libexec/gcc/avr'];
const SKIPPED = /^lib\/gcc\/avr\/[^/]+\/plugin\//;
/** Programs: installed as empty files, which is all the tools look for. */
const PROGRAM = /^(bin|avr\/bin|libexec)\//;

function* walk(dir) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		const stat = fs.statSync(full, { throwIfNoEntry: false });
		if (!stat) continue; // A dangling link.
		if (stat.isDirectory()) yield* walk(full);
		else yield full;
	}
}

/** The installation under PREFIX, from a native install tree. */
export function installFrom(nativePrefix) {
	const files = new Map();
	for (const top of KEPT) {
		const dir = path.join(nativePrefix, top);
		if (!fs.existsSync(dir)) continue;
		for (const file of walk(dir)) {
			const relative = path.relative(nativePrefix, file).split(path.sep).join('/');
			if (SKIPPED.test(relative)) continue;
			files.set(`${PREFIX}/${relative}`, PROGRAM.test(relative) ? new Uint8Array(0) : fs.readFileSync(file));
		}
	}
	return files;
}

/** Load every tool in `toolsDir` and set the toolchain up on the native install tree. */
export async function nodeToolchain(nativePrefix, toolsDir) {
	return createToolchain({ tools: await loadTools(toolsDir), install: installFrom(nativePrefix), trace: tracer() });
}

/**
 * The toolchain as a release ships it: its tools/ and install.tar, as a page
 * would load them, with the other tars of the installation a board needs.
 */
export async function releaseToolchain(releaseDir, extra = []) {
	const install = ['install.tar', ...extra].flatMap((tar) => [...readTar(fs.readFileSync(path.join(releaseDir, tar)), PREFIX)]);
	return createToolchain({
		tools: await loadTools(path.join(releaseDir, 'tools')),
		install: new Map(install),
		trace: tracer()
	});
}

function tracer() {
	return process.env.TOOLCHAIN_TRACE ? (line) => console.error(line) : undefined;
}

async function loadTools(toolsDir) {
	const tools = {};
	for (const name of TOOLS) {
		const base = path.join(toolsDir, name);
		if (!fs.existsSync(`${base}.wasm`)) continue;
		tools[name] = {
			factory: (await import(pathToFileURL(`${base}.mjs`).href)).default,
			module: await WebAssembly.compile(fs.readFileSync(`${base}.wasm`))
		};
	}
	return tools;
}
