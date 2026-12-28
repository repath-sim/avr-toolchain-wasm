// Reads the tar files a release ships (install.tar, arduino.tar) into the
// path → bytes maps the toolchain takes. Only what `tar --format=ustar` writes:
// regular files and folders, names up to 255 bytes through the prefix field.

const BLOCK = 512;

function text(bytes, at, length) {
	const end = bytes.indexOf(0, at);
	return new TextDecoder().decode(bytes.subarray(at, end === -1 || end > at + length ? at + length : end));
}

/** An octal field, which a tar pads with spaces and ends with a NUL. An empty one is 0. */
function octal(bytes, at, length, what) {
	const digits = text(bytes, at, length).trim() || '0';
	if (!/^[0-7]+$/.test(digits)) throw new Error(`${what}: ${JSON.stringify(digits)} is not a size`);
	return parseInt(digits, 8);
}

/**
 * The regular files in `tar`, as path → bytes, each path under `root`
 * (`readTar(bytes, '/usr/local')` gives `/usr/local/bin/avr-gcc`, ...).
 * The bytes are views into `tar`. A damaged archive throws: one that is cut
 * short, a size that is not a number, or a path that leaves `root`.
 * @param {Uint8Array} tar
 * @param {string} [root]
 * @returns {Map<string, Uint8Array>}
 */
export function readTar(tar, root = '') {
	const files = new Map();
	for (let at = 0; at + BLOCK <= tar.length; ) {
		const header = tar.subarray(at, at + BLOCK);
		if (header.every((byte) => byte === 0)) break; // The end-of-archive blocks.
		const name = text(header, 0, 100);
		const type = String.fromCharCode(header[156] || 48);
		const prefix = text(header, 345, 155);
		if (!/^ustar/.test(text(header, 257, 6))) throw new Error(`not a ustar archive at byte ${at}`);
		const path = (prefix ? `${prefix}/${name}` : name).replace(/^\.\//, '');
		const size = octal(header, 124, 12, path);
		const body = at + BLOCK;
		if (body + size > tar.length) throw new Error(`${path}: the archive ends before the file does`);
		if (type === '0' && path.split('/').some((part) => part === '' || part === '.' || part === '..')) {
			throw new Error(`${path} is not a path inside the archive`);
		}
		if (type === '0') files.set(`${root}/${path}`, tar.subarray(body, body + size));
		else if (type !== '5') throw new Error(`${path}: only files and folders are read, not type ${type}`);
		at = body + Math.ceil(size / BLOCK) * BLOCK;
	}
	return files;
}
