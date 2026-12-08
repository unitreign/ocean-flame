export const BOOT_FRAME_IDS = Array.from({ length: 35 }, (_, i) => i + 10);
export const BOOT_WIDTH = 480;
export const BOOT_HEIGHT = 222;
export const METADATA_ENTRY_SIZE = 108;
export const ROCK26_ENTRY_SIZE = 16;

const HEADER_SIZE = 0x200;
const GRAPHICS_OFFSET_FIELD = 0x14c;
const GRAPHICS_SIZE_FIELD = 0x150;
const HEADER_COPY_FIELD = 0x1f4;
const INDEX_START = 0x20;
const INDEX_PADDING = 0x400;
const FOOTER_SIZE = 22;
const MIB = 0x100000;
export const ECHO_DEFAULT_SLOT_BUDGET = 40 * MIB;
const INSTALLER_ROUNDING_BIAS = 0x104000;

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
	let crc = i << 24;
	for (let bit = 0; bit < 8; bit++) {
		crc = (crc << 1) ^ (crc < 0 ? 0x04c10db7 : 0);
	}
	return crc;
});

export function rockchipCrc32(bytes: Uint8Array): number {
	let crc = 0;
	for (let i = 0; i < bytes.length; i++) {
		crc = (crc << 8) ^ crcTable[(crc >>> 24) ^ bytes[i]];
	}
	return crc >>> 0;
}

export function updateEchoImageChecksum(firmware: Uint8Array): void {
	const crcOffset = firmware.length - 4;
	const view = new DataView(firmware.buffer, firmware.byteOffset, firmware.byteLength);
	view.setUint32(crcOffset, rockchipCrc32(firmware.subarray(0, crcOffset)), true);
}

function matchesAscii(bytes: Uint8Array, offset: number, text: string): boolean {
	return Array.from(text).every((char, i) => bytes[offset + i] === char.charCodeAt(0));
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
	return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

function installerCopyLength(headerCopy: number): number {
	return Math.floor((headerCopy + INSTALLER_ROUNDING_BIAS) / MIB) * MIB;
}

// Check the build and its unchanged boot routine. A whole-image hash changes after export.
export function isEchoV200(firmware: Uint8Array): boolean {
	if (firmware.length < 0x9af65e) return false;
	const header = new DataView(firmware.buffer, firmware.byteOffset, firmware.byteLength);
	const graphicsStart = header.getUint32(GRAPHICS_OFFSET_FIELD, true);
	return header.getUint32(0, true) === 0x10282026
		&& graphicsStart >= 0x9af63e && graphicsStart + INDEX_START <= firmware.length
		&& matchesAscii(firmware, graphicsStart, 'ROCK26IMAGERES  ')
		&& header.getUint32(graphicsStart + 0x10, true) === 825
		&& rockchipCrc32(firmware.subarray(0x2de80, 0x2def4)) === 0x6283ca45;
}

const menuTitleCalls = [
	{ offset: 0x8362a, original: Uint8Array.of(0xe4, 0xf7, 0x13, 0xfe) },
	{ offset: 0x83644, original: Uint8Array.of(0xe4, 0xf7, 0xd0, 0xfb) },
];
const skippedCall = Uint8Array.of(0x00, 0xbf, 0x00, 0xbf);
// Extend the menu redraw through the stock title box and retain the status refresh.
const menuTitleBackground = [
	{ offset: 0x83660, original: Uint8Array.of(0x85), hidden: Uint8Array.of(0xa0) },
	{ offset: 0x83668, original: Uint8Array.of(0x1b), hidden: Uint8Array.of(0x00) },
	{ offset: 0x83674, original: Uint8Array.of(0x21, 0x20, 0xe9, 0xf7, 0x5f, 0xf9),
		hidden: Uint8Array.of(0x01, 0x20, 0xe4, 0xf7, 0x92, 0xfc) },
];

export function isEchoMenuTitleHidden(firmware: Uint8Array): boolean {
	return isEchoV200(firmware) && menuTitleCalls.every(({ offset }) =>
		equalBytes(firmware.subarray(offset, offset + 4), skippedCall));
}

export function setEchoMenuTitleHidden(firmware: Uint8Array, hidden: boolean): void {
	if (!isEchoV200(firmware)) throw new Error('Main menu title editing requires SNOWSKY ECHO V2.0.0');
	const currentlyHidden = isEchoMenuTitleHidden(firmware);
	if (!currentlyHidden && !menuTitleCalls.every(({ offset, original }) =>
		equalBytes(firmware.subarray(offset, offset + 4), original))) {
		throw new Error('Unexpected main menu instructions');
	}
	const matchesBackground = (useHidden: boolean) => menuTitleBackground.every(({ offset, original, hidden: replacement }) =>
		equalBytes(firmware.subarray(offset, offset + original.length), useHidden ? replacement : original));
	const backgroundHidden = matchesBackground(true);
	if (!matchesBackground(false) && !(currentlyHidden && backgroundHidden)) {
		throw new Error('Unexpected main menu background instructions');
	}
	if (hidden === currentlyHidden && hidden === backgroundHidden) return;
	for (const { offset, original } of menuTitleCalls) {
		firmware.set(hidden ? skippedCall : original, offset);
	}
	for (const { offset, original, hidden: replacement } of menuTitleBackground) {
		firmware.set(hidden ? replacement : original, offset);
	}
	updateEchoImageChecksum(firmware);
}

interface ResourcePixels {
	width: number;
	height: number;
	data: Uint8Array;
}

// Both V2 indices address pixels relative to the graphics section.
export function parseEchoImageResources(firmware: Uint8Array) {
	const view = new DataView(firmware.buffer, firmware.byteOffset, firmware.byteLength);
	const invalid = (detail: string) => new Error(`Invalid ECHO resource layout: ${detail}`);
	if (firmware.length < HEADER_SIZE || view.getUint32(0x0c, true) !== 0x76543210
		|| !matchesAscii(firmware, 0x10, 'Rockchip') || !matchesAscii(firmware, 0x1f8, 'RKnanoFW')) {
		throw invalid('container header');
	}
	const graphicsStart = view.getUint32(GRAPHICS_OFFSET_FIELD, true);
	const graphicsEnd = graphicsStart + view.getUint32(GRAPHICS_SIZE_FIELD, true);
	const headerCopy = view.getUint32(HEADER_COPY_FIELD, true);
	const bodyEnd = firmware.length - 4;
	if (graphicsStart < HEADER_SIZE || graphicsStart % 2 || graphicsEnd > headerCopy
		|| headerCopy % HEADER_SIZE || headerCopy + HEADER_SIZE > bodyEnd
		|| headerCopy + INSTALLER_ROUNDING_BIAS > 0xffffffff
		|| bodyEnd !== installerCopyLength(headerCopy)
		|| !equalBytes(firmware.subarray(0, HEADER_SIZE), firmware.subarray(headerCopy, headerCopy + HEADER_SIZE))
		|| firmware.subarray(graphicsEnd, headerCopy).some(byte => byte !== 0)
		|| firmware.subarray(headerCopy + HEADER_SIZE, bodyEnd).some(byte => byte !== 0)
		|| graphicsStart + INDEX_START + FOOTER_SIZE > graphicsEnd
		|| !matchesAscii(firmware, graphicsStart, 'ROCK26IMAGERES  ')) {
		throw invalid('section bounds or duplicate header');
	}

	const count = view.getUint32(graphicsStart + 0x10, true);
	const pixelsStart = INDEX_START + count * ROCK26_ENTRY_SIZE + INDEX_PADDING;
	const footer = graphicsEnd - FOOTER_SIZE;
	const namesStart = footer - count * METADATA_ENTRY_SIZE;
	if (!count || graphicsStart + pixelsStart > namesStart
		|| view.getUint16(footer, true) !== count
		|| view.getUint32(footer + 2, true) !== namesStart - graphicsStart - pixelsStart) {
		throw invalid('index or pixel area length');
	}

	const unique = new Map<number, ResourcePixels>();
	const entries = Array.from({ length: count }, (_, id) => {
		const compact = graphicsStart + INDEX_START + id * ROCK26_ENTRY_SIZE;
		const named = namesStart + id * METADATA_ENTRY_SIZE;
		const width = view.getUint16(compact, true);
		const height = view.getUint16(compact + 2, true);
		const size = view.getUint32(compact + 8, true);
		const offset = view.getUint32(compact + 12, true);
		if (!width || !height || size !== width * height * 2 || offset % 2
			|| offset < pixelsStart || graphicsStart + offset + size > namesStart
			|| view.getUint32(named + 0x60, true) !== offset
			|| view.getUint32(named + 0x64, true) !== width
			|| view.getUint32(named + 0x68, true) !== height) {
			throw invalid(`resource ${id}`);
		}
		let pixels = unique.get(offset);
		if (pixels && (pixels.width !== width || pixels.height !== height)) {
			throw invalid(`incompatible shared resource ${id}`);
		}
		if (!pixels) {
			pixels = { width, height, data: firmware.subarray(graphicsStart + offset, graphicsStart + offset + size) };
			unique.set(offset, pixels);
		}
		return { ...pixels, offset };
	});

	let end = pixelsStart;
	for (const [offset, { data }] of [...unique].sort(([a], [b]) => a - b)) {
		if (offset !== end) throw invalid('gap or overlap in pixel area');
		end += data.length;
	}
	if (graphicsStart + end !== namesStart) throw invalid('unindexed pixel data');
	return { graphicsStart, graphicsEnd, pixelsStart, namesStart, headerCopy, entries };
}

export function rebuildEchoImageResources(
	firmware: Uint8Array,
	replacements: ReadonlyMap<number, ResourcePixels>,
	allowOversized = false,
): Uint8Array {
	const source = parseEchoImageResources(firmware);
	const { graphicsStart, graphicsEnd, pixelsStart, namesStart, entries } = source;
	for (const [id, { width, height, data }] of replacements) {
		if (!entries[id] || !Number.isInteger(width) || !Number.isInteger(height)
			|| width < 1 || height < 1 || width > 10000 || height > 10000
			|| width * height * 2 !== data.length) {
			throw new Error(`Invalid replacement pixels for resource ${id}`);
		}
	}

	function plan(deduplicate: 'none' | 'replacements' | 'all') {
		const payloads = new Map<Uint8Array, number>();
		const matches = new Map<string, Uint8Array[]>();
		let cursor = pixelsStart;
		const records = entries.map((entry, id) => {
			const replacement = replacements.get(id);
			const { width, height } = replacement ?? entry;
			const data = replacement ? replacement.data.subarray() : entry.data;
			let payload = data;
			if ((deduplicate === 'all' || (deduplicate === 'replacements' && replacement)) && !payloads.has(data)) {
				const key = `${width}x${height}:${rockchipCrc32(data)}`;
				const candidates = matches.get(key) ?? [];
				payload = candidates.find(candidate => equalBytes(candidate, data)) ?? data;
				if (payload === data) {
					candidates.push(data);
					matches.set(key, candidates);
				}
			}
			let offset = payloads.get(payload);
			if (offset === undefined) {
				offset = cursor;
				payloads.set(payload, offset);
				cursor += payload.length;
			}
			return { width, height, size: data.length, offset };
		});
		const newNamesStart = graphicsStart + cursor;
		const newGraphicsEnd = newNamesStart + graphicsEnd - namesStart;
		const headerCopy = Math.max(source.headerCopy, Math.ceil(newGraphicsEnd / HEADER_SIZE) * HEADER_SIZE);
		const copyLength = installerCopyLength(headerCopy);
		return { payloads, records, newNamesStart, newGraphicsEnd, headerCopy, copyLength };
	}

	let layout = plan('none');
	if (layout.copyLength > ECHO_DEFAULT_SLOT_BUDGET) layout = plan('replacements');
	if (layout.copyLength > ECHO_DEFAULT_SLOT_BUDGET) layout = plan('all');
	if (layout.copyLength > ECHO_DEFAULT_SLOT_BUDGET && !allowOversized) {
		throw new Error('Rebuilt ECHO firmware exceeds the 40 MiB slot budget. Enable oversized IMG export in Save to continue.');
	}

	const { payloads, records, newNamesStart, newGraphicsEnd, headerCopy, copyLength } = layout;
	if (headerCopy + INSTALLER_ROUNDING_BIAS > 0xffffffff) {
		throw new Error('Rebuilt ECHO firmware exceeds the installer’s 32-bit length field');
	}
	const output = new Uint8Array(copyLength + 4);
	const view = new DataView(output.buffer);
	output.set(firmware.subarray(0, graphicsStart + pixelsStart));
	for (const [data, offset] of payloads) output.set(data, graphicsStart + offset);
	output.set(firmware.subarray(namesStart, graphicsEnd), newNamesStart);

	for (const [id, { width, height, size, offset }] of records.entries()) {
		const compact = graphicsStart + INDEX_START + id * ROCK26_ENTRY_SIZE;
		const named = newNamesStart + id * METADATA_ENTRY_SIZE;
		view.setUint16(compact, width, true);
		view.setUint16(compact + 2, height, true);
		view.setUint32(compact + 8, size, true);
		view.setUint32(compact + 12, offset, true);
		view.setUint32(named + 0x60, offset, true);
		view.setUint32(named + 0x64, width, true);
		view.setUint32(named + 0x68, height, true);
	}
	view.setUint32(newGraphicsEnd - FOOTER_SIZE + 2, newNamesStart - graphicsStart - pixelsStart, true);
	view.setUint32(GRAPHICS_SIZE_FIELD, newGraphicsEnd - graphicsStart, true);
	view.setUint32(HEADER_COPY_FIELD, headerCopy, true);
	output.set(output.subarray(0, HEADER_SIZE), headerCopy);
	updateEchoImageChecksum(output);
	return output;
}
