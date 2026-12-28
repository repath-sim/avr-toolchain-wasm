// Runs the WebAssembly AVR toolchain the way a shell runs the native one.
//
// avr-gcc starts other programs (cc1, as, collect2, which starts ld, which
// starts lto-wrapper, which starts avr-gcc again). WebAssembly has no
// processes, so the toolchain's libiberty hands each start to spawn() below:
// the child is a fresh instance of its tool, on a copy of its parent's files,
// and it runs to the end before spawn() returns. What it wrote is then copied
// back into the parent. Every tool is installed under /usr/local, where the
// build configured it to look, so the programs find each other as they would
// on Linux.
//
// The tools run synchronously, nested in their parent's call. In a browser
// that is only allowed off the main thread, so run the toolchain in a worker.

/** The tool a program path starts, by its file name. */
const TOOL_OF = {
	'avr-gcc': 'avr-gcc', gcc: 'avr-gcc', xgcc: 'avr-gcc',
	'avr-g++': 'avr-g++', 'avr-c++': 'avr-g++', 'g++': 'avr-g++', 'c++': 'avr-g++', 'xg++': 'avr-g++',
	'avr-gcc-ar': 'avr-gcc-ar', 'gcc-ar': 'avr-gcc-ar',
	cc1: 'cc1', cc1plus: 'cc1plus', lto1: 'lto1', collect2: 'collect2', 'lto-wrapper': 'lto-wrapper',
	'avr-as': 'avr-as', as: 'avr-as',
	'avr-ld': 'avr-ld', ld: 'avr-ld', 'ld.bfd': 'avr-ld', 'real-ld': 'avr-ld',
	'avr-ar': 'avr-ar', ar: 'avr-ar',
	'avr-nm': 'avr-nm', nm: 'avr-nm',
	'avr-objcopy': 'avr-objcopy', objcopy: 'avr-objcopy'
};

export const TOOLS = [...new Set(Object.values(TOOL_OF))];

/** Where the tools are installed, and the programs every run sees. */
export const PREFIX = '/usr/local';

/** What Emscripten puts in the environment unless told otherwise. */
const DEFAULT_ENV = ['USER', 'LOGNAME', 'PATH', 'PWD', 'HOME', 'LANG', '_'];

/** Emscripten's errno for a read that would block: what an empty pipe answers. */
const EAGAIN = 6;

/** A status a program killed by a signal reports, as a shell would: 128 + SIGABRT. */
const ABORTED = 134;

/**
 * How much of a program's stderr is kept, in bytes. A sketch of one line that
 * includes itself makes GCC print megabytes, which no page can show.
 */
export const MAX_STDERR = 256 * 1024;

function toolOf(program) {
	const name = program.split('/').pop().replace(/\.exe$/, '');
	return TOOL_OF[name];
}

function parentsOf(file) {
	const dirs = [];
	for (let i = file.indexOf('/', 1); i > 0; i = file.indexOf('/', i + 1)) dirs.push(file.slice(0, i));
	return dirs;
}

function makeDirs(FS, dirs) {
	for (const dir of dirs) {
		try {
			FS.mkdir(dir);
		} catch {
			// It is there already.
		}
	}
}

/**
 * Every regular file outside the installation, as path → bytes (views into
 * the instance's memory file system), and every folder.
 */
function filesOf(FS, installed) {
	const files = new Map();
	const dirs = [];
	const walk = (dir) => {
		for (const entry of FS.readdir(dir)) {
			if (entry === '.' || entry === '..') continue;
			const path = dir === '/' ? `/${entry}` : `${dir}/${entry}`;
			if (path === '/dev' || path === '/proc') continue;
			const { node } = FS.lookupPath(path);
			if (FS.isDir(node.mode)) {
				dirs.push(path);
				walk(path);
			}
			else if (FS.isFile(node.mode) && !installed.has(path)) {
				files.set(path, node.contents ? node.contents.subarray(0, node.usedBytes) : new Uint8Array(0));
			}
		}
	};
	walk('/');
	return { files, dirs };
}

function readFd(FS, fd) {
	const chunks = [];
	const stream = FS.getStream(fd);
	if (!stream) throw new Error(`no file descriptor ${fd} to read a program's input from`);
	const buffer = new Uint8Array(65536);
	for (;;) {
		let n;
		try {
			n = FS.read(stream, buffer, 0, buffer.length);
		} catch (error) {
			if (error?.errno === EAGAIN) break; // An empty pipe.
			throw error;
		}
		if (!n) break;
		chunks.push(buffer.slice(0, n));
	}
	return concat(chunks);
}

function writeFd(FS, fd, bytes) {
	if (!bytes.length) return;
	const stream = FS.getStream(fd);
	if (!stream) throw new Error(`no file descriptor ${fd} to write a program's output to`);
	FS.write(stream, bytes, 0, bytes.length);
}

function concat(chunks) {
	const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.length;
	}
	return out;
}

/**
 * @param {object} options
 * @param {Record<string, {factory: Function, module: WebAssembly.Module}>} options.tools
 *   Each tool's ES module factory and its compiled WebAssembly module, by tool name (see TOOLS).
 * @param {Iterable<[string, Uint8Array]>} options.install
 *   The installation under PREFIX: headers, libraries, linker scripts, device
 *   specs, and an empty file at the path of each program. Shared, never written.
 * @param {(line: string) => void} [options.trace] Told each program a tool starts.
 */
export function createToolchain({ tools, install, trace }) {
	const installed = new Map(install);
	const installDirs = [...new Set([...installed.keys()].flatMap(parentsOf))].sort();

	/**
	 * Run one program to the end, on a fresh instance holding `files`.
	 * @returns {{status: number, stdout: Uint8Array, stderr: Uint8Array, files: Map<string, Uint8Array>}}
	 */
	function start(tool, { argv, env, cwd, files, dirs = [], stdin }) {
		const { factory, module } = tools[tool];
		const stdout = [];
		const stderr = [];
		let cut = false;
		let input = 0;
		const instance = {
			noInitialRun: true,
			thisProgram: argv[0],
			instantiateWasm(imports, done) {
				const wasm = new WebAssembly.Instance(module, imports);
				done(wasm, module);
				return wasm.exports;
			},
			stdin: () => (input < stdin.length ? stdin[input++] : null),
			stdout: (byte) => stdout.push(byte),
			stderr: (byte) => {
				if (stderr.length < MAX_STDERR) stderr.push(byte);
				else cut = true;
			},
			preRun: [
				(m) => {
					for (const name of DEFAULT_ENV) m.ENV[name] = undefined;
					Object.assign(m.ENV, env);
				}
			],
			spawn: (request) => spawn(instance, request)
		};
		factory(instance);
		if (!instance.callMain) throw new Error(`${tool} did not start synchronously; was it built for web,worker?`);

		const { FS } = instance;
		makeDirs(FS, installDirs);
		// Executable, as the drivers look programs up with access(X_OK).
		for (const [path, data] of installed) FS.writeFile(path, data, { canOwn: true, mode: 0o755 });
		makeDirs(FS, [...new Set([...files.keys(), ...dirs.map((dir) => `${dir}/.`), `${cwd}/.`].flatMap(parentsOf))].sort());
		for (const [path, data] of files) FS.writeFile(path, data.slice());
		FS.chdir(cwd);

		let status;
		try {
			status = instance.callMain(argv.slice(1)) ?? 0;
		} catch (error) {
			status = ABORTED;
			if (cut) stderr.push(10);
			stderr.push(...new TextEncoder().encode(`${tool}: ${error?.stack ?? error}\n`));
		}
		if (cut) stderr.push(...new TextEncoder().encode('\n[The rest of the messages is left out.]\n'));
		return {
			status,
			stdout: Uint8Array.from(stdout),
			stderr: Uint8Array.from(stderr),
			files: filesOf(FS, installed).files
		};
	}

	/** libiberty's request to start a program, from inside `parent`. */
	function spawn(parent, { executable, argv, env, stdin, stdout, stderr }) {
		const tool = toolOf(executable);
		trace?.(`spawn ${executable} -> ${tool ?? 'none'}: ${argv.join(' ')}`);
		if (!tool || !tools[tool]) return -1;
		const { FS } = parent;
		// Empty folders too: the child may write into one its parent made.
		const { files: before, dirs } = filesOf(FS, installed);
		const child = start(tool, {
			argv,
			env: Object.fromEntries(env.map((entry) => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)])),
			cwd: FS.cwd(),
			files: before,
			dirs,
			stdin: stdin === 0 ? new Uint8Array(0) : readFd(FS, stdin)
		});
		for (const [path, data] of child.files) {
			const old = before.get(path);
			if (old && old.length === data.length && old.every((byte, i) => byte === data[i])) continue;
			makeDirs(FS, parentsOf(path));
			FS.writeFile(path, data.slice());
		}
		for (const path of before.keys()) if (!child.files.has(path)) FS.unlink(path);
		writeFd(FS, stdout, child.stdout);
		writeFd(FS, stderr, child.stderr);
		return child.status;
	}

	return {
		/**
		 * Run a command line, as a shell would: `argv[0]` is the program, by
		 * name (avr-gcc) or by path.
		 * @param {string[]} argv
		 * @param {object} [options]
		 * @param {Map<string, Uint8Array>} [options.files] Absolute path → contents, the files the command sees besides the installation.
		 * @param {string[]} [options.dirs] Empty folders to make besides those of `files`, such as
		 *   where the command writes: a build tool makes them before it runs the compiler.
		 * @param {string} [options.cwd] The working directory.
		 * @param {Record<string, string>} [options.env] Added to PATH, HOME and LANG.
		 * @returns {{status: number, stdout: string, stderr: string, files: Map<string, Uint8Array>}}
		 *   `stderr` is cut after MAX_STDERR bytes, and says so.
		 *   `files` is every file outside the installation when the command ended.
		 */
		run(argv, { files = new Map(), dirs = [], cwd = '/work', env = {} } = {}) {
			const tool = toolOf(argv[0]);
			if (!tool || !tools[tool]) throw new Error(`no such tool: ${argv[0]}`);
			// The installation is the same for every program of the command.
			for (const path of files.keys()) {
				// Only canonical paths, so that /usr/local/./x cannot pass for another file than /usr/local/x.
				if (!path.startsWith('/') || path.split('/').slice(1).some((part) => part === '' || part === '.' || part === '..')) {
					throw new Error(`${path} is not an absolute path without . or .. parts`);
				}
				if (installed.has(path)) throw new Error(`${path} is part of the installation; it cannot be replaced`);
				if (/^\/(dev|proc)\//.test(path)) throw new Error(`${path} is in a system folder, which programs do not pass on`);
			}
			const program = argv[0].includes('/') ? argv[0] : `${PREFIX}/bin/${argv[0]}`;
			const result = start(tool, {
				argv: [program, ...argv.slice(1)],
				env: { PATH: `${PREFIX}/bin`, HOME: '/home', LANG: 'C', ...env },
				cwd,
				files,
				dirs,
				stdin: new Uint8Array(0)
			});
			const text = new TextDecoder();
			return {
				status: result.status,
				stdout: text.decode(result.stdout),
				stderr: text.decode(result.stderr),
				files: new Map([...result.files].map(([path, data]) => [path, data.slice()]))
			};
		}
	};
}
