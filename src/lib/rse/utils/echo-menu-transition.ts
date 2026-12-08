import {
	isEchoV200,
	parseEchoImageResources,
	rebuildEchoImageResources,
	updateEchoImageChecksum,
} from './echo-image-resources';

export const MENU_TRANSITION_WIDTH = 480;
export const MENU_TRANSITION_HEIGHT = 120;
export const MENU_ANIMATION_FRAME_HEIGHT = 164;
export const MENU_ANIMATION_FRAMES = 8;
export const MENU_ANIMATION_ATLAS_HEIGHT = MENU_ANIMATION_FRAME_HEIGHT * MENU_ANIMATION_FRAMES;
const menuAnimationTop = 40;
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

// ECHO V2.0.0, module 21. Eight 164-row frames begin after the final 222-row page.
// Reversing direction reuses the same frames in reverse. The final page uses the stock blitter.
// The jump at 0x83600 enters an existing diagnostic block, which the skip preserves on its normal path.
const animationOffset = 0x83544;
const diagnosticOffset = 0x83542;
const originalDiagnostic = bytes('b978');
const skipDiagnostic = bytes('4ee0');
const animationJump = bytes('fff7a0bf');
const animation = bytes(
	'234f244909ab38880a8833f810c062452dd0a1f800c0471e48bf052733f817c062450cd0471c062f08bf0027' +
	'33f817c062451cd1a4277f4240f25a5803e03846a4274ff0de0802a931f810b05846a42100910021c8f12802' +
	'4346e5f7affab844b8f1de0f03d340f2fe508045eed30a48008802a931f81000de210091002100220023e5f7' +
	'9bfa0120e4f7e7fc00f053b8d448020344280203d4480203',
);

function matchesAt(firmware: Uint8Array, offset: number, expected: Uint8Array): boolean {
	return expected.every((byte, i) => firmware[offset + i] === byte);
}

function installedTransitionHeight(firmware: Uint8Array): number {
	if (matchesAt(firmware, handlerOffset, transitionHandler)) return MENU_TRANSITION_HEIGHT;
	if (matchesAt(firmware, handlerOffset, animationJump)
		&& matchesAt(firmware, diagnosticOffset, skipDiagnostic)
		&& matchesAt(firmware, animationOffset, animation)) return MENU_ANIMATION_ATLAS_HEIGHT;
	return 0;
}

export function isEchoMenuTransitionPatched(firmware: Uint8Array): boolean {
	return isEchoV200(firmware) && installedTransitionHeight(firmware) !== 0;
}

function blendMenuFrames(from: Uint8Array, to: Uint8Array): Uint8Array {
	const frameBytes = MENU_TRANSITION_WIDTH * MENU_ANIMATION_FRAME_HEIGHT * 2;
	const start = MENU_TRANSITION_WIDTH * menuAnimationTop * 2;
	const strip = new Uint8Array(frameBytes * MENU_ANIMATION_FRAMES);
	const mix = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);
	for (let frame = 0; frame < MENU_ANIMATION_FRAMES; frame++) {
		const progress = (frame + 1) / (MENU_ANIMATION_FRAMES + 1);
		const t = progress * progress * (3 - 2 * progress);
		for (let i = 0; i < frameBytes; i += 2) {
			const a = (from[start + i] << 8) | from[start + i + 1];
			const b = (to[start + i] << 8) | to[start + i + 1];
			const pixel = (mix(a >> 11, b >> 11, t) << 11)
				| (mix((a >> 5) & 63, (b >> 5) & 63, t) << 5)
				| mix(a & 31, b & 31, t);
			const offset = frame * frameBytes + i;
			strip[offset] = pixel >> 8;
			strip[offset + 1] = pixel & 255;
		}
	}
	return strip;
}

export function rebuildEchoMenuTransition(
	firmware: Uint8Array,
	strips: readonly Uint8Array[] | 'crossfade',
	allowOversized = false,
): Uint8Array {
	if (!isEchoV200(firmware)) throw new Error('Menu transitions require SNOWSKY ECHO V2.0.0');
	const bytesPerRow = MENU_TRANSITION_WIDTH * 2;
	const stripHeight = strips === 'crossfade' ? MENU_ANIMATION_ATLAS_HEIGHT : strips[0]?.length / bytesPerRow;
	if ((stripHeight !== MENU_TRANSITION_HEIGHT && stripHeight !== MENU_ANIMATION_ATLAS_HEIGHT)
		|| (strips !== 'crossfade' && (strips.length !== menuIds.length
			|| strips.some(strip => strip.length !== bytesPerRow * stripHeight)))) {
		throw new Error('Expected six 480×120 strips or six 480×1312 animation atlases');
	}
	const installed = installedTransitionHeight(firmware);
	const multiple = stripHeight === MENU_ANIMATION_ATLAS_HEIGHT;
	if ((!installed && ![stockHandler, noTitleHandler, fullRepaintHandler].some(handler =>
		matchesAt(firmware, handlerOffset, handler)))
		|| !matchesAt(firmware, handlerOffset + transitionHandler.length, unchangedTail)
		|| (multiple && installed !== MENU_ANIMATION_ATLAS_HEIGHT
			&& !matchesAt(firmware, diagnosticOffset, originalDiagnostic))) {
		throw new Error('Unexpected main menu renderer instructions');
	}
	if (!multiple && installed === MENU_ANIMATION_ATLAS_HEIGHT) {
		throw new Error('Use an eight-frame atlas with firmware that already has an eight-frame menu animation');
	}

	const source = new DataView(firmware.buffer, firmware.byteOffset, firmware.byteLength);
	const { entries } = parseEchoImageResources(firmware);
	const replacements = new Map<number, { width: number; height: number; data: Uint8Array }>();
	const pageBytes = bytesPerRow * menuHeight;
	const atlasHeight = menuHeight + stripHeight;
	for (const [i, id] of menuIds.entries()) {
		if (source.getUint16(entryTableOffset + i * 2, true) !== id) {
			throw new Error('Unexpected main menu resource order');
		}
		for (const bank of [0, darkBank]) {
			const target = id + bank;
			const entry = entries[target];
			const next = entries[menuIds[(i + 1) % menuIds.length] + bank];
			if ([entry, next].some(page => page?.width !== MENU_TRANSITION_WIDTH || page.height !== menuHeight + installed)) {
				throw new Error(`Unexpected main menu resource dimensions for ID ${target}`);
			}
			const strip = strips === 'crossfade' ? blendMenuFrames(entry.data, next.data) : strips[i];
			const data = new Uint8Array(pageBytes + strip.length);
			data.set(entry.data.subarray(0, pageBytes));
			data.set(strip, pageBytes);
			replacements.set(target, { width: MENU_TRANSITION_WIDTH, height: atlasHeight, data });
		}
	}

	const output = rebuildEchoImageResources(firmware, replacements, allowOversized);
	if (multiple) {
		output.set(skipDiagnostic, diagnosticOffset);
		output.set(animation, animationOffset);
		output.set(animationJump, handlerOffset);
	} else {
		output.set(transitionHandler, handlerOffset);
	}
	updateEchoImageChecksum(output);
	return output;
}
