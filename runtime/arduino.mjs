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

/**
 * The Arduino Mega 2560. Its build needs install-atmega2560.tar in the
 * toolchain's installation and arduino-atmega2560.tar in the Arduino files.
 */
export const MEGA = { mcu: 'atmega2560', fCpu: '16000000L', board: 'AVR_MEGA2560', variant: 'mega' };

/** What arduino-cli passes as -DARDUINO, its runtime.ide.version. */
export const ARDUINO_VERSION = '10607';

/** Where the build puts the trees and its output in the file system the tools see. */
export const ARDUINO_ROOT = '/arduino';
export const LIBRARIES_ROOT = '/libraries';
const BUILD = '/build';
const SKETCH = `${BUILD}/sketch/sketch.ino.cpp`;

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

/** The header a preprocessor run did not find, in GCC's words. */
const MISSING = /fatal error: ([^\n]+?): No such file or directory/;

/**
 * The libraries a build needs, found the way arduino-cli finds them: each
 * source, the sketch's and then each library's, is run through the
 * preprocessor with the folders found so far, for the board. A header it does
 * not find names the library that has one by that name, which is added before
 * the source is tried again. So an #include in an #if branch the board does
 * not take selects nothing, and one in a header is followed.
 */
function findLibraries(toolchain, files, board, available, base) {
	const used = [];
	const queue = [{ source: SKETCH, own: [] }];
	while (queue.length > 0) {
		const { source, own } = queue.shift();
		for (;;) {
			const includes = [...base, ...used.map((library) => library.src), ...own];
			const result = toolchain.run(preprocessCommand(source, board, includes), { files, cwd: BUILD });
			if (result.status === 0) break;
			const missing = result.stderr.match(MISSING)?.[1];
			const library = missing && available.find((candidate) => !used.includes(candidate) && files.has(`${candidate.src}/${missing}`));
			if (!library) break; // In no library: compiling the source says what is wrong.
			used.push(library);
			queue.push(...library.sources.map((path) => ({ source: path, own: library.utility ? [library.utility] : [] })));
		}
	}
	return used;
}

function preprocessCommand(source, board, includes) {
	const [driver, ...rest] = compileCommand(source, '/dev/null', board, includes);
	// As arduino-cli does: the compile's flags and defines, with -E for -c and no outputs besides.
	const flags = rest.filter((arg) => !['-c', '-MMD', '-flto', '-fno-fat-lto-objects'].includes(arg));
	return [driver, '-E', ...flags];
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
 * The commands that build `files`' sketch, in order: what arduino-cli runs
 * for it, less the preprocessor runs that find the libraries, ctags and avr-size.
 *
 * @param {Map<string, Uint8Array>} files The sketch at /build/sketch/sketch.ino.cpp,
 *   the arduino:avr core under /arduino (cores/arduino, variants/<variant>,
 *   libraries/<name>), and any other library under /libraries/<name>.
 * @param {object[]} used
 *   The libraries, from findLibraries.
 * @param {object} [options]
 * @param {typeof UNO} [options.board]
 * @param {boolean} [options.core] Whether to build core.a; false when
 *   /build/core/core.a is already in `files`, from an earlier build for the same board.
 */
function sketchCommands(files, used, { board = UNO, core = true } = {}) {
	const sketch = SKETCH;
	const coreDir = `${ARDUINO_ROOT}/cores/arduino`;
	const variantDir = `${ARDUINO_ROOT}/variants/${board.variant}`;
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
	return commands;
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
 * @param {Map<string, Uint8Array>} [options.cache] core.a by board (its MCU, clock, name and variant), kept
 *   between builds: the core is most of the work, and the same for every sketch.
 *   It holds the core as `arduino` and `toolchain` built it: keep one cache per
 *   release, and start a new one with another.
 * @returns {{ok: boolean, hex?: string, log: string, libraries: string[]}}
 *   `log` is what the tools printed; on failure, ending with the failed command.
 */
export function buildSketch(toolchain, { sketch, arduino, libraries = new Map(), board = UNO, cache }) {
	// Everything about the board the core is compiled with.
	const key = [board.mcu, board.fCpu, board.board, board.variant].join(':');
	const cached = cache?.get(key);
	let files = new Map([...arduino, ...libraries, [SKETCH, new TextEncoder().encode(sketch)]]);
	if (cached) files.set(`${BUILD}/core/core.a`, cached);
	// Libraries of the same name: the caller's own come first, as with arduino-cli's sketchbook.
	const available = [
		...new Map([...librariesIn(files, `${ARDUINO_ROOT}/libraries`), ...librariesIn(files, LIBRARIES_ROOT)]).values()
	];
	const base = [`${ARDUINO_ROOT}/cores/arduino`, `${ARDUINO_ROOT}/variants/${board.variant}`];
	const found = findLibraries(toolchain, files, board, available, base);
	const used = found.map((library) => library.name);
	const commands = sketchCommands(files, found, { board, core: !cached });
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
