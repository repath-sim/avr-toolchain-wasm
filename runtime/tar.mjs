// Reads the tar files a release ships (install.tar, arduino.tar) into the
// path → bytes maps the toolchain takes. Only what `tar --format=ustar` writes:
// regular files and folders, names up to 255 bytes through the prefix field.

const BLOCK = 512;

function text(bytes, at, length) {
	const end = bytes.indexOf(0, at);
	return new TextDecoder().decode(bytes.subarray(at, end === -1 || end > at + length ? at + length : end));
}

/**
 * The regular files in `tar`, as path → bytes, each path under `root`
 * (`readTar(bytes, '/usr/local')` gives `/usr/local/bin/avr-gcc`, ...).
 * The bytes are views into `tar`.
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
		const size = parseInt(text(header, 124, 12).trim() || '0', 8);
		const type = String.fromCharCode(header[156] || 48);
		const prefix = text(header, 345, 155);
		if (!/^ustar/.test(text(header, 257, 6))) throw new Error(`not a ustar archive at byte ${at}`);
		const path = (prefix ? `${prefix}/${name}` : name).replace(/^\.\//, '');
		const body = at + BLOCK;
		if (type === '0') files.set(`${root}/${path}`, tar.subarray(body, body + size));
		else if (type !== '5') throw new Error(`${path}: only files and folders are read, not type ${type}`);
		at = body + Math.ceil(size / BLOCK) * BLOCK;
	}
	return files;
}
