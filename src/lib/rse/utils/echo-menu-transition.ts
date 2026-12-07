import {
	isEchoV200,
	parseEchoImageResources,
	rebuildEchoImageResources,
	updateEchoImageChecksum,
} from './echo-image-resources';

export const MENU_TRANSITION_WIDTH = 480;
export const MENU_TRANSITION_HEIGHT = 120;
export const MENU_TRANSITION_FILES = ['01.png', '02.png', '03.png', '04.png', '05.png', '06.png'];

const menuHeight = 222;
const menuIds = [100, 105, 104, 103, 102, 101];
const darkBank = 366;
const handlerOffset = 0x83600;
const entryTableOffset = 0x48ff0;

function bytes(hex: string): Uint8Array {
	return Uint8Array.from(hex.match(/../g)!, byte => parseInt(byte, 16));
}

const stockHandler = bytes(
	'e4f7cdfc264f27490df1240b38880a883bf8100090420ad00880b8f80000009016234ff4b67206216420e4f713fe' +
	'3988022010233bf811104ff48472cde9000106217020e4f7d0fb3e20009038880df10808002238f81000a0231146' +
	'e5f750fa85200090388800221b2338f810001146e5f746fa2120e9f75ff9',
);
const noTitleHandler = stockHandler.slice();
noTitleHandler.set(bytes('00bf00bf'), 0x2a);
noTitleHandler.set(bytes('00bf00bf'), 0x44);
const fullRepaintHandler = noTitleHandler.slice();
fullRepaintHandler.set(bytes('a0'), 0x60);
fullRepaintHandler.set(bytes('00'), 0x68);
fullRepaintHandler.set(bytes('0120e4f792fc'), 0x74);

// Module 21, 0x0307f5e4. Reuses the existing handler slot and leaves the idle branch
// at 0x0307f65e intact. Draws atlas rows 222–341 at Y=40, waits, then paints the final page.
const transitionHandler = bytes(
	'274f28490df1240b38880a883bf810309a421fd00b80431e48bf05233bf813c0624508d0431c062b08bf0023' +
	'3bf813c062450fd100e0184602a931f810007821009100214ff64a72de23e5f759fa1920e6f70efa388802a9' +
	'31f81000de210091002100220023e5f74bfa0120e4f797fc0020e4f794fcfff7b4bf',
);
const unchangedTail = bytes('0020e4f78ffcafE7');

function matchesAt(firmware: Uint8Array, offset: number, expected: Uint8Array): boolean {
	return expected.every((byte, i) => firmware[offset + i] === byte);
}

export function isEchoMenuTransitionPatched(firmware: Uint8Array): boolean {
	return isEchoV200(firmware) && matchesAt(firmware, handlerOffset, transitionHandler);
}

export function rebuildEchoMenuTransition(firmware: Uint8Array, strips: readonly Uint8Array[]): Uint8Array {
	if (!isEchoV200(firmware)) throw new Error('Menu transitions require SNOWSKY ECHO V2.0.0');
	if (strips.length !== menuIds.length ||
		strips.some(strip => strip.length !== MENU_TRANSITION_WIDTH * MENU_TRANSITION_HEIGHT * 2)) {
		throw new Error('Expected six 480×120 RGB565 transition strips');
	}
	const alreadyPatched = isEchoMenuTransitionPatched(firmware);
	if ((!alreadyPatched && ![stockHandler, noTitleHandler, fullRepaintHandler].some(handler =>
		matchesAt(firmware, handlerOffset, handler))) ||
		!matchesAt(firmware, handlerOffset + transitionHandler.length, unchangedTail)) {
		throw new Error('Unexpected main menu renderer instructions');
	}

	const source = new DataView(firmware.buffer, firmware.byteOffset, firmware.byteLength);
	const { entries } = parseEchoImageResources(firmware);
	const replacements = new Map<number, { width: number; height: number; data: Uint8Array }>();
	const pageBytes = MENU_TRANSITION_WIDTH * menuHeight * 2;
	const atlasHeight = menuHeight + MENU_TRANSITION_HEIGHT;
	for (const [i, id] of menuIds.entries()) {
		if (source.getUint16(entryTableOffset + i * 2, true) !== id) {
			throw new Error('Unexpected main menu resource order');
		}
		for (const target of [id, id + darkBank]) {
			const entry = entries[target];
			if (entry?.width !== MENU_TRANSITION_WIDTH || entry.height !== (alreadyPatched ? atlasHeight : menuHeight)) {
				throw new Error(`Unexpected main menu resource dimensions for ID ${target}`);
			}
			const data = new Uint8Array(pageBytes + strips[i].length);
			data.set(entry.data.subarray(0, pageBytes));
			data.set(strips[i], pageBytes);
			replacements.set(target, { width: MENU_TRANSITION_WIDTH, height: atlasHeight, data });
		}
	}
	const output = rebuildEchoImageResources(firmware, replacements);
	output.set(transitionHandler, handlerOffset);
	updateEchoImageChecksum(output);
	return output;
}
