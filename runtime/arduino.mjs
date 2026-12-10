// Builds a sketch the way arduino-cli does for an AVR board of the arduino:avr
// core: the recipes of its platform.txt, the libraries found through the
// sketch's #include lines, the core archived into core.a, an LTO link. The
// sketch comes in as C++, after the .ino has had Arduino.h and its prototypes
// added: that step is the editor's, not the compiler's.
//
// tests/arduino.mjs builds sketches with this and with arduino-cli itself and
// checks that the .hex files are identical.

/** The Arduino Uno, from the arduino:avr core's boards.txt. */
export const UNO = { mcu: 'atmega328p', fCpu: '16000000L', board: 'AVR_UNO', variant: 'standard' };

/** What arduino-cli passes as -DARDUINO, its runtime.ide.version. */
export const ARDUINO_VERSION = '10607';

/** Where the build puts the trees and its output in the file system the tools see. */
export const ARDUINO_ROOT = '/arduino';
export const LIBRARIES_ROOT = '/libraries';
const BUILD = '/build';

const SOURCE = /\.(c|cpp|S)$/;

// platform.txt's compiler.*.flags, with compiler.warning_flags at its default, -w.
const C_FLAGS = ['-c', '-g', '-Os', '-w', '-std=gnu11', '-ffunction-sections', '-fdata-sections', '-MMD', '-flto', '-fno-fat-lto-objects'];
const CPP_FLAGS = [
	'-c', '-g', '-Os', '-w', '-std=gnu++11', '-fpermissive', '-fno-exceptions', '-ffunction-sections',
	'-fdata-sections', '-fno-threadsafe-statics', '-Wno-error=narrowing', '-MMD', '-flto'
];
const S_FLAGS = ['-c', '-g', '-x', 'assembler-with-cpp', '-flto', '-MMD'];
const ELF_FLAGS = ['-w', '-Os', '-g', '-flto', '-fuse-linker-plugin', '-Wl,--gc-sections'];

/**
 * The libraries under `dir` in `files`, by name, each with the folder its
 * headers are in and its sources, as arduino-cli reads them: a library with a
 * src/ folder (the 1.5 format) is everything under src/; one without (the
 * legacy format) is its own folder and its utility/ folder.
 */
function librariesIn(files, dir) {
	const byName = new Map();
	for (const path of files.keys()) {
		if (!path.startsWith(`${dir}/`)) continue;
		const name = path.slice(dir.length + 1).split('/')[0];
		if (!byName.has(name)) byName.set(name, []);
		byName.get(name).push(path);
	}
	const libraries = new Map();
	for (const [name, paths] of byName) {
		const root = `${dir}/${name}`;
		const modern = paths.some((path) => path.startsWith(`${root}/src/`));
		const src = modern ? `${root}/src` : root;
		const utility = modern ? null : `${root}/utility`;
		const sources = paths
			.filter((path) =>
				SOURCE.test(path) &&
				(modern
					? path.startsWith(`${src}/`)
					: path.lastIndexOf('/') === root.length || path.startsWith(`${utility}/`))
			)
			.sort();
		libraries.set(name, { name, src, utility: utility && paths.some((path) => path.startsWith(`${utility}/`)) ? utility : null, sources });
	}
	return libraries;
}

/** The headers a source names in #include lines, in order. */
function includesOf(bytes) {
	const source = new TextDecoder().decode(bytes).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ');
	return [...source.matchAll(/^[ \t]*#[ \t]*include[ \t]*[<"]([^>"\n]+)[>"]/gm)].map((match) => match[1]);
}

/**
 * The libraries a build needs, in the order arduino-cli finds them: through
 * the sketch's #include lines, then those of each library's sources, for a
 * header that is in none of the folders already searched.
 */
function librariesFor(sketch, files, libraries, searched) {
	const used = [];
	const queue = [sketch];
	const found = (name, from) =>
		files.has(`${from.slice(0, from.lastIndexOf('/'))}/${name}`) ||
		searched.some((dir) => files.has(`${dir}/${name}`)) ||
		used.some((library) => files.has(`${library.src}/${name}`));
	while (queue.length > 0) {
		const path = queue.shift();
		for (const name of includesOf(files.get(path))) {
			if (found(name, path)) continue;
			const library = [...libraries.values()].find((candidate) => files.has(`${candidate.src}/${name}`));
			if (!library) continue; // The toolchain's (avr/io.h, stdlib.h), or missing: the compiler says so.
			used.push(library);
			queue.push(...library.sources);
		}
	}
	return used;
}

function compileCommand(source, object, board, includes) {
	const defines = [
		`-mmcu=${board.mcu}`,
		`-DF_CPU=${board.fCpu}`,
		`-DARDUINO=${ARDUINO_VERSION}`,
		`-DARDUINO_${board.board}`,
		'-DARDUINO_ARCH_AVR'
	];
	const flags = source.endsWith('.S') ? S_FLAGS : source.endsWith('.c') ? C_FLAGS : CPP_FLAGS;
	const driver = source.endsWith('.cpp') ? 'avr-g++' : 'avr-gcc';
	return [driver, ...flags, ...defines, ...includes.map((dir) => `-I${dir}`), source, '-o', object];
}

/**
 * The commands that build `files`' sketch, in order, with the file each
 * writes: what arduino-cli runs for it, less ctags and avr-size.
 *
 * @param {Map<string, Uint8Array>} files The sketch at /build/sketch/sketch.ino.cpp,
 *   the arduino:avr core under /arduino (cores/arduino, variants/<variant>,
 *   libraries/<name>), and any other library under /libraries/<name>.
 * @param {object} [options]
 * @param {typeof UNO} [options.board]
 * @param {boolean} [options.core] Whether to build core.a; false when
 *   /build/core/core.a is already in `files`, from an earlier build for the same board.
 */
export function sketchCommands(files, { board = UNO, core = true } = {}) {
	const sketch = `${BUILD}/sketch/sketch.ino.cpp`;
	if (!files.has(sketch)) throw new Error(`no sketch at ${sketch}`);
	const coreDir = `${ARDUINO_ROOT}/cores/arduino`;
	const variantDir = `${ARDUINO_ROOT}/variants/${board.variant}`;
	// Libraries of the same name: the user's own come first, as with arduino-cli's sketchbook.
	const libraries = new Map([...librariesIn(files, `${ARDUINO_ROOT}/libraries`), ...librariesIn(files, LIBRARIES_ROOT)]);
	const used = librariesFor(sketch, files, libraries, [coreDir, variantDir]);
	const includes = [coreDir, variantDir, ...used.map((library) => library.src)];

	const commands = [];
	const objectOf = (source, from, to) => `${to}/${source.slice(from.length + 1)}.o`;

	const sketchObject = `${sketch}.o`;
	commands.push(compileCommand(sketch, sketchObject, board, includes));

	const libraryObjects = [];
	for (const library of used) {
		const own = library.utility ? [...includes, library.utility] : includes;
		const objects = library.sources.map((source) => {
			const object = objectOf(source, library.src, `${BUILD}/libraries/${library.name}`);
			commands.push(compileCommand(source, object, board, own));
			return object;
		});
		libraryObjects.push(...objects.sort());
	}

	const archive = `${BUILD}/core/core.a`;
	if (core) {
		const sources = [...files.keys()].filter((path) => path.startsWith(`${coreDir}/`) && SOURCE.test(path));
		const objects = sources.map((source) => {
			const object = objectOf(source, coreDir, `${BUILD}/core`);
			commands.push(compileCommand(source, object, board, [coreDir, variantDir]));
			return object;
		});
		for (const object of objects.sort()) commands.push(['avr-gcc-ar', 'rcs', archive, object]);
	}

	const elf = `${BUILD}/sketch.elf`;
	commands.push([
		'avr-gcc', ...ELF_FLAGS, `-mmcu=${board.mcu}`, '-o', elf,
		sketchObject, ...libraryObjects, archive, `-L${BUILD}`, '-lm'
	]);
	commands.push(['avr-objcopy', '-O', 'ihex', '-R', '.eeprom', elf, `${BUILD}/sketch.hex`]);
	return { commands, libraries: used.map((library) => library.name) };
}

/**
 * Build a sketch for `board` on `toolchain` (runtime/toolchain.mjs).
 *
 * @param {ReturnType<import('./toolchain.mjs').createToolchain>} toolchain
 * @param {object} options
 * @param {string} options.sketch The sketch as C++: Arduino.h included, prototypes added.
 * @param {Map<string, Uint8Array>} options.arduino The arduino:avr core, under /arduino.
 * @param {Map<string, Uint8Array>} [options.libraries] Other libraries, under /libraries/<name>.
 * @param {typeof UNO} [options.board]
 * @param {Map<string, Uint8Array>} [options.cache] core.a by board and clock, kept
 *   between builds: the core is most of the work, and the same for every sketch.
 * @returns {{ok: boolean, hex?: string, log: string, libraries: string[]}}
 *   `log` is what the tools printed; on failure, ending with the failed command.
 */
export function buildSketch(toolchain, { sketch, arduino, libraries = new Map(), board = UNO, cache }) {
	const key = `${board.mcu}:${board.fCpu}`;
	const cached = cache?.get(key);
	let files = new Map([...arduino, ...libraries, [`${BUILD}/sketch/sketch.ino.cpp`, new TextEncoder().encode(sketch)]]);
	if (cached) files.set(`${BUILD}/core/core.a`, cached);
	const { commands, libraries: used } = sketchCommands(files, { board, core: !cached });
	let log = '';
	for (const argv of commands) {
		// The folder of what it writes, which arduino-cli makes before it runs a tool.
		const at = argv.indexOf('-o');
		const output = at !== -1 ? argv[at + 1] : argv[0] === 'avr-gcc-ar' ? argv[2] : argv[argv.length - 1];
		const dirs = [output.slice(0, output.lastIndexOf('/'))];
		const result = toolchain.run(argv, { files, dirs, cwd: BUILD });
		log += result.stdout + result.stderr;
		if (result.status !== 0) {
			return { ok: false, log: `${log}${argv.join(' ')}: exit status ${result.status}\n`, libraries: used };
		}
		files = result.files;
	}
	if (!cached && cache) cache.set(key, files.get(`${BUILD}/core/core.a`));
	return { ok: true, hex: new TextDecoder().decode(files.get(`${BUILD}/sketch.hex`)), log, libraries: used };
}
