import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	BOOT_FRAME_IDS, BOOT_HEIGHT, BOOT_WIDTH, isEchoV200, parseEchoImageResources,
	rebuildEchoImageResources, rockchipCrc32, updateEchoImageChecksum,
	isEchoMenuTitleHidden, setEchoMenuTitleHidden,
} from '../utils/echo-image-resources';
import { buildBitmapListFromMetadata } from '../utils/metadata';
import { isEchoMenuTransitionPatched, rebuildEchoMenuTransition } from '../utils/echo-menu-transition';

const COUNT = 45;
const MIB = 0x100000;
const FRAME_BYTES = BOOT_WIDTH * BOOT_HEIGHT * 2;
const encoder = new TextEncoder();

function fixture(start = 0x2000, largeDuplicates = false) {
	const pixelsStart = 0x20 + COUNT * 16 + 1024;
	const sizes = Array.from({ length: COUNT }, (_, id) => largeDuplicates && id < 8 ? FRAME_BYTES : 12);
	const pixelBytes = sizes.reduce((sum, size) => sum + size, 0);
	const names = start + pixelsStart + pixelBytes;
	const footer = names + COUNT * 108;
	const end = footer + 22;
	const copy = Math.ceil(end / 512) * 512;
	const body = Math.floor((copy + 0x104000) / MIB) * MIB;
	const firmware = new Uint8Array(body + 4);
	const view = new DataView(firmware.buffer);
	view.setUint32(0x0c, 0x76543210, true);
	firmware.set(encoder.encode('Rockchip'), 0x10);
	firmware.set(encoder.encode('RKnanoFW'), 0x1f8);
	view.setUint32(0x14c, start, true);
	view.setUint32(0x150, end - start, true);
	view.setUint32(0x1f4, copy, true);
	firmware[0x300] = 0x5a;
	firmware.set(encoder.encode('ROCK26IMAGERES  '), start);
	view.setUint32(start + 16, COUNT, true);
	let offset = pixelsStart;
	for (const [id, size] of sizes.entries()) {
		const compact = start + 0x20 + id * 16;
		const named = names + id * 108;
		const width = size === 12 ? 3 : BOOT_WIDTH;
		const height = size === 12 ? 2 : BOOT_HEIGHT;
		view.setUint16(compact, width, true);
		view.setUint16(compact + 2, height, true);
		view.setUint16(compact + 4, id, true);
		view.setUint32(compact + 8, size, true);
		view.setUint32(compact + 12, offset, true);
		firmware.set(encoder.encode(`TEST${id}.BMP`), named);
		firmware[named + 75] = 0x7d;
		view.setUint32(named + 96, offset, true);
		view.setUint32(named + 100, width, true);
		view.setUint32(named + 104, height, true);
		firmware.fill(size === 12 ? id + 1 : 0x35, start + offset, start + offset + size);
		offset += size;
	}
	view.setUint16(footer, COUNT, true);
	view.setUint32(footer + 2, pixelBytes, true);
	firmware.fill(0x66, footer + 6, end);
	firmware.set(firmware.subarray(0, 512), copy);
	updateEchoImageChecksum(firmware);
	return firmware;
}

function fullScreenFrames() {
	return new Map(BOOT_FRAME_IDS.map(id => [id, {
		width: BOOT_WIDTH,
		height: BOOT_HEIGHT,
		data: new Uint8Array(FRAME_BYTES).fill(id),
	}]));
}

function checksum(firmware: Uint8Array) {
	return new DataView(firmware.buffer, firmware.byteOffset).getUint32(firmware.length - 4, true);
}

function expectSameBytes(before: Uint8Array, after: Uint8Array) {
	expect(Buffer.compare(before, after)).toBe(0);
}

describe('ECHO ROCK26IMAGERES rebuilding', () => {
	it.skipIf(!process.env.EMB_ECHO_V200_IMG)('builds and updates eight-frame menu atlases while keeping both final theme pages', () => {
		const original = readFileSync(process.env.EMB_ECHO_V200_IMG!);
		const before = parseEchoImageResources(original);
		const strips = Array.from({ length: 6 }, (_, index) => new Uint8Array(480 * 1312 * 2).fill(index + 1));
		const rebuilt = rebuildEchoMenuTransition(original, strips, true);
		expect(isEchoMenuTransitionPatched(rebuilt)).toBe(true);
		const { entries } = parseEchoImageResources(rebuilt);
		for (const [index, id] of [100, 105, 104, 103, 102, 101].entries()) {
			for (const target of [id, id + 366]) {
				expect(entries[target]).toMatchObject({ width: 480, height: 1534 });
				expectSameBytes(entries[target].data.subarray(0, FRAME_BYTES), before.entries[target].data);
				expectSameBytes(entries[target].data.subarray(FRAME_BYTES), strips[index]);
			}
		}
		expectSameBytes(rebuilt, rebuildEchoMenuTransition(rebuilt, strips, true));
		const crossfade = rebuildEchoMenuTransition(rebuilt, 'crossfade', true);
		expect(checksum(crossfade)).toBe(rockchipCrc32(crossfade.subarray(0, -4)));
		const generated = parseEchoImageResources(crossfade).entries[100].data;
		expectSameBytes(generated.subarray(0, FRAME_BYTES), before.entries[100].data);
		expect(Buffer.compare(generated.subarray(FRAME_BYTES), strips[0])).not.toBe(0);
		expect(() => rebuildEchoMenuTransition(crossfade, [], true)).toThrow('Expected six');
	});

	it.skipIf(!process.env.EMB_ECHO_V200_IMG)('appends six menu strips and installs the guarded V2 render hook', () => {
		const original = readFileSync(process.env.EMB_ECHO_V200_IMG!);
		const strips = Array.from({ length: 6 }, (_, index) => new Uint8Array(480 * 120 * 2).fill(index + 1));
		const before = parseEchoImageResources(original);
		const rebuilt = rebuildEchoMenuTransition(original, strips);
		const after = parseEchoImageResources(rebuilt);
		const patched = new Set<number>();
		for (const [i, id] of [100, 105, 104, 103, 102, 101].entries()) {
			for (const target of [id, id + 366]) {
				patched.add(target);
				const entry = after.entries[target];
				expect(entry).toMatchObject({ width: 480, height: 342 });
				expectSameBytes(before.entries[target].data, entry.data.subarray(0, FRAME_BYTES));
				expectSameBytes(strips[i], entry.data.subarray(FRAME_BYTES));
			}
		}
		for (const [id, entry] of after.entries.entries()) {
			if (!patched.has(id)) expectSameBytes(before.entries[id].data, entry.data);
		}
		expect(isEchoMenuTransitionPatched(rebuilt)).toBe(true);
		expectSameBytes(original.subarray(0x8367a, before.graphicsStart),
			rebuilt.subarray(0x8367a, after.graphicsStart));
		expect(checksum(rebuilt)).toBe(rockchipCrc32(rebuilt.subarray(0, -4)));
		expectSameBytes(rebuilt, rebuildEchoMenuTransition(rebuilt, strips));
		const unexpected = rebuilt.slice();
		unexpected[0x8367a] ^= 1;
		expect(() => rebuildEchoMenuTransition(unexpected, strips)).toThrow('Unexpected main menu renderer instructions');
	});

	it.skipIf(!process.env.EMB_ECHO_V200_IMG)('hides the V2 main menu title and redraws its background, then restores stock', () => {
		const original = readFileSync(process.env.EMB_ECHO_V200_IMG!);
		const edited = new Uint8Array(original);
		expect(isEchoMenuTitleHidden(edited)).toBe(false);
		setEchoMenuTitleHidden(edited, true);
		expect(isEchoMenuTitleHidden(edited)).toBe(true);
		expect(checksum(edited)).toBe(rockchipCrc32(edited.subarray(0, -4)));
		for (const [start, end] of [[0, 0x8362a], [0x8362e, 0x83644], [0x83648, 0x83660], [0x83661, 0x83668], [0x83669, 0x83674], [0x8367a, -4]]) {
			expectSameBytes(original.subarray(start, end), edited.subarray(start, end));
		}
		setEchoMenuTitleHidden(edited, false);
		expectSameBytes(original, edited);
		edited[0x83644] ^= 1;
		expect(() => setEchoMenuTitleHidden(edited, true)).toThrow('Unexpected main menu instructions');
		expectSameBytes(original.subarray(0x8362a, 0x8362e), edited.subarray(0x8362a, 0x8362e));
	});

	it('rebuilds both indices and the container when a resource changes dimensions', () => {
		const original = fixture();
		const before = parseEchoImageResources(original);
		const pixels = new Uint8Array(24).fill(0xfe);
		const rebuilt = rebuildEchoImageResources(original, new Map([[10, { width: 4, height: 3, data: pixels }]]));
		const after = parseEchoImageResources(rebuilt);
		expect(after.entries).toHaveLength(COUNT);
		expect(after.entries[10]).toMatchObject({ width: 4, height: 3, offset: before.entries[10].offset });
		expectSameBytes(pixels, after.entries[10].data);
		expect(after.entries[11].offset).toBe(before.entries[11].offset + 12);
		const listed = buildBitmapListFromMetadata(rebuilt, true);
		expect(listed[10]).toMatchObject({ width: 4, height: 3, size: 24, offset: after.entries[10].offset });
		expect(after.namesStart - before.namesStart).toBe(12);
		expect(after.graphicsEnd - before.graphicsEnd).toBe(12);
		expectSameBytes(original.subarray(512, before.graphicsStart), rebuilt.subarray(512, after.graphicsStart));
		expectSameBytes(original.subarray(before.graphicsEnd - 16, before.graphicsEnd),
			rebuilt.subarray(after.graphicsEnd - 16, after.graphicsEnd));
		for (let id = 0; id < COUNT; id++) {
			const oldNamed = before.namesStart + id * 108;
			const newNamed = after.namesStart + id * 108;
			expectSameBytes(original.subarray(oldNamed, oldNamed + 96), rebuilt.subarray(newNamed, newNamed + 96));
			if (id !== 10) expectSameBytes(before.entries[id].data, after.entries[id].data);
		}
		expect(before.entries[10].data[0]).toBe(11);
		expect(checksum(rebuilt)).toBe(rockchipCrc32(rebuilt.subarray(0, -4)));
	});

	it('fits 35 distinct full-screen frames in the copy budget and detaches shared resources on edit', () => {
		const original = fixture(32 * MIB, true);
		const replacements = fullScreenFrames();
		const rebuilt = rebuildEchoImageResources(original, replacements);
		expect(rebuilt.length).toBe(40 * MIB + 4);
		const { entries } = parseEchoImageResources(rebuilt);
		for (const [id, frame] of replacements) {
			expect(entries[id]).toMatchObject({ width: BOOT_WIDTH, height: BOOT_HEIGHT });
			expectSameBytes(frame.data, entries[id].data);
		}
		expect(entries[0].offset).toBe(entries[1].offset);
		const changed = rebuildEchoImageResources(rebuilt, new Map([[1, {
			width: BOOT_WIDTH, height: BOOT_HEIGHT, data: new Uint8Array(FRAME_BYTES).fill(0xee),
		}]]));
		const updated = parseEchoImageResources(changed).entries;
		expect(updated[1].offset).not.toBe(updated[0].offset);
		expect(updated[1].data[0]).toBe(0xee);
		expectSameBytes(entries[0].data, updated[0].data);
	});

	it('rejects invalid metadata, incorrect pixel sizes and images beyond the slot budget', () => {
		const original = fixture(34 * MIB, true);
		expect(() => rebuildEchoImageResources(original, fullScreenFrames())).toThrow('slot budget');
		expect(() => rebuildEchoImageResources(original, new Map([[10, {
			width: 480, height: 222, data: new Uint8Array(12),
		}]]))).toThrow('Invalid replacement pixels');
		const { namesStart } = parseEchoImageResources(original);
		original[namesStart + 0x60] ^= 1;
		expect(() => parseEchoImageResources(original)).toThrow('resource 0');
	});

	it('rebuilds and parses a larger image when the experimental export is enabled', () => {
		const original = fixture(34 * MIB, true);
		const replacements = fullScreenFrames();
		const rebuilt = rebuildEchoImageResources(original, replacements, true);
		expect(rebuilt.length).toBeGreaterThan(40 * MIB + 4);
		const { entries } = parseEchoImageResources(rebuilt);
		expect(entries).toHaveLength(COUNT);
		for (const [id, replacement] of replacements) {
			expectSameBytes(entries[id].data, replacement.data);
		}
		expect(checksum(rebuilt)).toBe(rockchipCrc32(rebuilt.subarray(0, -4)));
	});

	it.skipIf(!process.env.EMB_ECHO_V200_IMG)('round-trips the original V2.0.0 IMG with 35 distinct frames', () => {
		const original = readFileSync(process.env.EMB_ECHO_V200_IMG!);
		const originalHash = createHash('sha256').update(original).digest('hex');
		expect(originalHash).toBe('c6a3b6c86b141c0a428771f8a611fbd44cc12d561acb033a98640b0bf24f8d57');
		expect(isEchoV200(original)).toBe(true);
		expect(checksum(original)).toBe(0xd571ad35);
		expect(rockchipCrc32(original.subarray(0, -4))).toBe(checksum(original));
		const before = parseEchoImageResources(original);
		expect(before.entries).toHaveLength(825);
		expect(before.entries[11]).toMatchObject({ width: 312, height: 171, offset: 0x23fd30 });
		const replacements = fullScreenFrames();
		const rebuilt = rebuildEchoImageResources(original, replacements);
		const after = parseEchoImageResources(rebuilt);
		expect(isEchoV200(rebuilt)).toBe(true);
		expect(rebuilt.length).toBe(40 * MIB + 4);
		expect(after.graphicsEnd).toBe(0x27295fe);
		expect(after.entries).toHaveLength(before.entries.length);
		expect(buildBitmapListFromMetadata(rebuilt, true)[11]).toMatchObject({
			name: 'IMG_0011_480x222.BMP', size: FRAME_BYTES, offset: after.entries[11].offset,
		});
		for (const [id, entry] of after.entries.entries()) {
			const expected = replacements.get(id) ?? before.entries[id];
			expect([entry.width, entry.height]).toEqual([expected.width, expected.height]);
			expectSameBytes(expected.data, entry.data);
		}
		expectSameBytes(original.subarray(512, before.graphicsStart), rebuilt.subarray(512, after.graphicsStart));
		expect(checksum(rebuilt)).toBe(rockchipCrc32(rebuilt.subarray(0, -4)));
		expect(createHash('sha256').update(original).digest('hex')).toBe(originalHash);
	});
});
