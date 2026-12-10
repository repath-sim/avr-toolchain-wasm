// Compiles sketches for the Uno in a worker, from an unpacked release served
// over HTTP. The tools run synchronously, nested in each other, which a
// browser allows only off the main thread: hence the worker.
//
// Messages in:  { id, release, sketch }  release: the release folder's URL, ending in /,
//                                        on the page's own origin;
//                                        sketch: C++, Arduino.h included, prototypes added.
// Messages out: { id, ok: true, hex, log, seconds } or { id, ok: false, log }

let loading;
let toolchain;
let arduino;
let buildSketch;
/** core.a by board and clock, kept for the next sketch. */
const cache = new Map();

async function load(release) {
	// The release's runtime and tools run here with the page's rights: only the page's own origin.
	if (new URL(release).origin !== self.location.origin) throw new Error(`${release} is not on this page's origin`);
	const [{ createToolchain, PREFIX, TOOLS }, { readTar }, arduinoModule] = await Promise.all([
		import(`${release}runtime/toolchain.mjs`),
		import(`${release}runtime/tar.mjs`),
		import(`${release}runtime/arduino.mjs`)
	]);
	const bytes = async (path) => {
		const response = await fetch(`${release}${path}`);
		if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
		return new Uint8Array(await response.arrayBuffer());
	};
	const tools = Object.fromEntries(
		await Promise.all(
			TOOLS.map(async (name) => {
				const [module, factory] = await Promise.all([
					WebAssembly.compile(await bytes(`tools/${name}.wasm`)),
					import(`${release}tools/${name}.mjs`).then((m) => m.default)
				]);
				return [name, { factory, module }];
			})
		)
	);
	const [install, core] = await Promise.all([bytes('install.tar'), bytes('arduino.tar')]);
	toolchain = createToolchain({ tools, install: readTar(install, PREFIX) });
	arduino = readTar(core, arduinoModule.ARDUINO_ROOT);
	buildSketch = arduinoModule.buildSketch;
}

self.onmessage = async ({ data: { id, release, sketch } }) => {
	try {
		loading ??= load(release);
		await loading;
		const started = performance.now();
		const result = buildSketch(toolchain, { sketch, arduino, cache });
		const seconds = (performance.now() - started) / 1000;
		self.postMessage(result.ok ? { id, ok: true, hex: result.hex, log: result.log, seconds } : { id, ok: false, log: result.log });
	} catch (error) {
		// Load again on the next message, from nothing: the core kept belongs to the release loaded before.
		loading = undefined;
		cache.clear();
		self.postMessage({ id, ok: false, log: String(error?.stack ?? error) });
	}
};
