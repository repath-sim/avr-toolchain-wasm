// What runtime/tar.mjs reads and what it refuses. It needs no build.
//
// Usage: node --test tests/tar.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTar } from '../runtime/tar.mjs';

const encoder = new TextEncoder();

/** A header block, with `size` as it is written in the field. */
function header(name, size, type = '0') {
	const block = new Uint8Array(512);
	block.set(encoder.encode(name), 0);
	block.set(encoder.encode(size), 124);
	block[156] = type.charCodeAt(0);
	block.set(encoder.encode('ustar'), 257);
	return block;
}

const archive = (...blocks) => new Uint8Array(Buffer.concat([...blocks, new Uint8Array(1024)]));

test('reads files and folders', () => {
	const body = new Uint8Array(512);
	body.set(encoder.encode('hello'));
	const files = readTar(archive(header('./', '0', '5'), header('./a/b.h', '00000000005'), body, header('empty', '')), '/root');
	assert.deepEqual([...files.keys()], ['/root/a/b.h', '/root/empty']);
	assert.equal(new TextDecoder().decode(files.get('/root/a/b.h')), 'hello');
});

// A negative size once kept the reader on the same block for ever.
for (const size of ['-1000', 'zzz', '12x', '0x10']) {
	test(`refuses the size ${size}`, () => {
		assert.throws(() => readTar(archive(header('a', size))), /is not a size/);
	});
}

test('refuses an archive cut short', () => {
	assert.throws(() => readTar(header('a', '7777')), /ends before the file does/);
});

for (const path of ['../a', 'a/../../b', '/etc/a', 'a//b', 'a/./b', '..']) {
	test(`refuses the path ${path}`, () => {
		assert.throws(() => readTar(archive(header(path, '0')), '/root'), /is not a path inside the archive/);
	});
}
