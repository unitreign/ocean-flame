<script lang="ts">
  import type { BitmapFileInfo } from '../../rse/types';
  import { BOOT_FRAME_IDS, BOOT_WIDTH, BOOT_HEIGHT } from '../../rse/utils/echo-image-resources';
  import { extractFrames } from '../../rse/utils/video-extractor';
  import { onDestroy } from 'svelte';
  import LoadingWindow from '../98css/LoadingWindow.svelte';

  interface Props {
    imageList: BitmapFileInfo[];
    fullScreen: boolean;
    onApply: (mappings: { target: BitmapFileInfo; source: File; dimensions?: { width: number; height: number } }[]) => void;
    onClose: () => void;
  }

  let { imageList, fullScreen, onApply, onClose }: Props = $props();

  const ZONES = [
    { id: 'center76',  label: 'true center 76×76',       x: 202, y: 73, w: 76,  h: 76  },
    { id: 'tl149sq',   label: 'safe square 149×149', x: 0,   y: 0,  w: 149, h: 149 },
    { id: 'tl294rect', label: 'full safe 294×149',  x: 0,   y: 0,  w: 294, h: 149 },
    { id: 'centered108', label: 'mirrored safe 108×149', x: 186, y: 0,  w: 108, h: 149 },
  ];
  let selectedZoneId = $state('center76');
  const fullScreenZone = { x: 0, y: 0, w: BOOT_WIDTH, h: BOOT_HEIGHT };
  const zone = $derived(fullScreen ? fullScreenZone : ZONES.find(z => z.id === selectedZoneId) ?? ZONES[0]);

  interface Placement { x: number; y: number; size: number; stretch: boolean; }
  let sharedPlacement = $state<Placement>({ x: 0, y: 0, size: 100, stretch: false });
  let framePlacements = $state<Record<number, Placement>>({});
  let editFrame = $state(-1);
  let srcAspect = $state(1);
  const placement = $derived(framePlacements[editFrame] ?? sharedPlacement);
  const content = $derived(placementRect(placement));

  function contentSize(size: number, stretch: boolean) {
    const fitWidth = stretch ? zone.w : Math.min(zone.w, zone.h * srcAspect);
    const fitHeight = stretch ? zone.h : Math.min(zone.h, zone.w / srcAspect);
    return { w: Math.max(1, Math.round(fitWidth * size / 100)), h: Math.max(1, Math.round(fitHeight * size / 100)) };
  }

  function placementRect(value: Placement) {
    const { w, h } = contentSize(value.size, value.stretch);
    return {
      x: Math.max(0, Math.min(zone.w - w, value.x)),
      y: Math.max(0, Math.min(zone.h - h, value.y)),
      w, h,
    };
  }

  function updatePlacement(changes: Partial<Placement>) {
    const next = { ...placement, ...changes };
    const { x, y } = placementRect(next);
    if (editFrame < 0) sharedPlacement = { ...next, x, y };
    else framePlacements[editFrame] = { ...next, x, y };
  }

  function fitToZone(stretch = placement.stretch) {
    const { w, h } = contentSize(100, stretch);
    updatePlacement({ size: 100, stretch, x: Math.round((zone.w - w) / 2), y: Math.round((zone.h - h) / 2) });
  }

  function initFromBitmap(bitmap: ImageBitmap) {
    srcAspect = bitmap.width / bitmap.height;
    framePlacements = {};
    editFrame = -1;
    fitToZone();
  }

  let dragStart: { mx: number; my: number; x: number; y: number } | null = null;
  const EDITOR_PAD = 3;
  const EDITOR_WIDTH = 226;
  const editorScale = $derived((EDITOR_WIDTH - EDITOR_PAD * 2) / zone.w);
  const editorPxH = $derived(Math.round(zone.h * editorScale) + EDITOR_PAD * 2);

  function onEditorPointerDown(e: PointerEvent) {
    e.preventDefault();
    dragStart = { mx: e.clientX, my: e.clientY, x: content.x, y: content.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onEditorPointerMove(e: PointerEvent) {
    if (!dragStart) return;
    updatePlacement({
      x: Math.round(dragStart.x + (e.clientX - dragStart.mx) / editorScale),
      y: Math.round(dragStart.y + (e.clientY - dragStart.my) / editorScale),
    });
  }

  function onEditorPointerUp() { dragStart = null; }

  type Mode = 'gif' | 'video' | 'images';
  let mode = $state<Mode>('gif');
  let bgColor = $state('#000000');

  // Source bitmaps (one per slot, max 35)
  let sourceBitmaps = $state<ImageBitmap[]>([]);

  // 35-images mode: ordered list of {bitmap, filename}
  interface ImageSlot { bitmap: ImageBitmap; name: string; url: string; }
  let imageSlots = $state<ImageSlot[]>([]);
  let dragSrcIdx = $state<number | null>(null);

  // UI state
  let isDragOver = $state(false);
  let isProcessing = $state(false);
  let progress = $state(0);
  let statusMsg = $state('');
  let error = $state('');
  let showPreview = $state(false);
  let previewCanvas = $state<HTMLCanvasElement>();
  let previewPlaying = $state(false);
  let previewFrameIdx = $state(0);
  let previewTimer: ReturnType<typeof setTimeout> | null = null;

  let fileInputRef: HTMLInputElement;

  const targets = $derived(BOOT_FRAME_IDS.map(id => {
    const prefix = 'IMG_' + String(id).padStart(4, '0') + '_';
    return imageList.find(img => img.name.startsWith(prefix));
  }));
  const allTargetsFound = $derived(targets.every(Boolean));
  const effectiveBitmaps = $derived(mode === 'images' ? imageSlots.map(s => s.bitmap) : sourceBitmaps);
  const framePlan = $derived(effectiveBitmaps.length ? targets.map((target, i) => ({
    target,
    width: fullScreen ? BOOT_WIDTH : target?.width ?? BOOT_WIDTH,
    height: fullScreen ? BOOT_HEIGHT : target?.height ?? BOOT_HEIGHT,
    bitmap: effectiveBitmaps[Math.floor(i * effectiveBitmaps.length / BOOT_FRAME_IDS.length)],
    placement: framePlacements[i] ?? sharedPlacement,
  })) : []);

  function drawFrame(ctx: CanvasRenderingContext2D, frame: (typeof framePlan)[number]) {
    const { x, y, w, h } = placementRect(frame.placement);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, frame.width, frame.height);
    ctx.clip();
    ctx.fillStyle = '#000000';
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, frame.width, frame.height);
    ctx.drawImage(frame.bitmap, zone.x + x, zone.y + y, w, h);
    ctx.restore();
  }

  $effect(() => {
    const ctx = previewCanvas?.getContext('2d');
    if (!ctx || !framePlan.length) return;
    ctx.clearRect(0, 0, BOOT_WIDTH, BOOT_HEIGHT);
    for (let i = fullScreen ? previewFrameIdx : 0; i <= previewFrameIdx; i++) {
      drawFrame(ctx, framePlan[i]);
    }
  });

  // ── GIF ──
  async function processGif(file: File) {
    isProcessing = true; progress = 0; statusMsg = 'Decoding GIF…'; error = '';
    try {
      const gifDecoderUrl = 'https://esm.run/gifuct-js';
      const { parseGIF, decompressFrames } = await import(/* @vite-ignore */ gifDecoderUrl);
      const buffer = await file.arrayBuffer();
      const gif = parseGIF(new Uint8Array(buffer));
      const frames = decompressFrames(gif, true);
      if (frames.length === 0) { error = 'No frames found in GIF.'; return; }
      statusMsg = `${frames.length} frames → mapping to 35 slots…`; progress = 20;
      const bitmaps: ImageBitmap[] = [];
      for (let i = 0; i < 35; i++) {
        const srcIdx = Math.floor(i * frames.length / 35);
        const f = frames[srcIdx];
        bitmaps.push(await createImageBitmap(new ImageData(new Uint8ClampedArray(f.patch), f.dims.width, f.dims.height)));
        progress = 20 + Math.round((i / 35) * 60);
      }
      sourceBitmaps = bitmaps;
      if (bitmaps.length > 0) initFromBitmap(bitmaps[0]);
      showPreview = true;
      previewFrameIdx = 0;
      statusMsg = 'Done'; progress = 100;
    } catch (e) { error = `GIF decode failed: ${e instanceof Error ? e.message : String(e)}`; }
    finally { isProcessing = false; }
  }

  // ── Video ──
  async function processVideo(file: File) {
    isProcessing = true; progress = 0; statusMsg = 'Extracting frames…'; error = '';
    try {
      const files = await extractFrames(file, 35, p => { progress = Math.round(p * 80); });
      const bitmaps: ImageBitmap[] = [];
      for (const f of files) { bitmaps.push(await createImageBitmap(f)); progress = 80 + Math.round((bitmaps.length/35)*20); }
      sourceBitmaps = bitmaps;
      if (bitmaps.length > 0) initFromBitmap(bitmaps[0]);
      showPreview = true;
      previewFrameIdx = 0;
      statusMsg = 'Done'; progress = 100;
    } catch (e) { error = `Video extract failed: ${e instanceof Error ? e.message : String(e)}`; }
    finally { isProcessing = false; }
  }

  // ── Images: add files (accumulative) ──
  async function addImageFiles(files: File[]) {
    const sorted = [...files].sort((a,b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const newSlots: ImageSlot[] = [];
    for (const f of sorted) {
      try {
        const bitmap = await createImageBitmap(f);
        const url = URL.createObjectURL(f);
        newSlots.push({ bitmap, name: f.name, url });
      } catch {}
    }
    imageSlots = [...imageSlots, ...newSlots].slice(0, 35);
    if (newSlots.length > 0 && imageSlots.length === newSlots.length) initFromBitmap(newSlots[0].bitmap);
    showPreview = true;
    previewFrameIdx = 0;
    if (imageSlots.length > 35) error = 'Max 35 images. Extra files were ignored.';
    else error = '';
  }

  function removeSlot(i: number) {
    URL.revokeObjectURL(imageSlots[i].url);
    imageSlots = imageSlots.filter((_, idx) => idx !== i);
    if (imageSlots.length === 0) stopPlayback();
  }

  function moveSlot(from: number, to: number) {
    const arr = [...imageSlots];
    const [item] = arr.splice(from, 1);
    arr.splice(to, 0, item);
    imageSlots = arr;
  }

  // Drag sort
  function onDragStart(i: number) { dragSrcIdx = i; }
  function onDragOver(e: DragEvent, i: number) {
    e.preventDefault();
    if (dragSrcIdx !== null && dragSrcIdx !== i) moveSlot(dragSrcIdx, i), dragSrcIdx = i;
  }
  function onDragEnd() { dragSrcIdx = null; }

  // Drop zone
  async function handleDrop(e: DragEvent) {
    e.preventDefault(); isDragOver = false;
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const arr = Array.from(files);
    if (mode === 'gif') { const g = arr.find(f => f.name.toLowerCase().endsWith('.gif')); if (g) await processGif(g); }
    else if (mode === 'video') { const v = arr.find(f => f.type.startsWith('video/')); if (v) await processVideo(v); }
    else await addImageFiles(arr);
  }

  function handleFileInput(e: Event) {
    const input = e.target as HTMLInputElement;
    if (!input.files) return;
    const arr = Array.from(input.files);
    if (mode === 'gif') processGif(arr[0]);
    else if (mode === 'video') processVideo(arr[0]);
    else addImageFiles(arr);
    input.value = '';
  }

  function clearAll() {
    stopPlayback();
    imageSlots.forEach(s => URL.revokeObjectURL(s.url));
    imageSlots = [];
    sourceBitmaps = [];
    showPreview = false;
    previewFrameIdx = 0;
    error = '';
    statusMsg = '';
  }

  function togglePreview() {
    showPreview = !showPreview;
    if (!showPreview) stopPlayback();
  }

  function startPlayback() {
    stopPlayback();
    previewPlaying = true;
    function nextFrame() {
      const delay = !fullScreen ? 80
        : previewFrameIdx === 0 ? 200
        : previewFrameIdx === BOOT_FRAME_IDS.length - 1 ? 30 + 36 * 30
        : 30;
      previewTimer = setTimeout(() => {
        previewFrameIdx = (previewFrameIdx + 1) % BOOT_FRAME_IDS.length;
        nextFrame();
      }, delay);
    }
    nextFrame();
  }

  function stopPlayback() {
    if (previewTimer !== null) clearTimeout(previewTimer);
    previewTimer = null;
    previewPlaying = false;
  }

  onDestroy(() => {
    if (previewTimer !== null) clearTimeout(previewTimer);
    imageSlots.forEach(s => URL.revokeObjectURL(s.url));
  });

  async function apply() {
    if (!framePlan.length || !allTargetsFound) return;
    stopPlayback();
    isProcessing = true; progress = 0; statusMsg = 'Compositing frames…';
    try {
      const mappings: Parameters<Props['onApply']>[0] = [];
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      for (const [i, frame] of framePlan.entries()) {
        const { target, width, height } = frame;
        if (!target) throw new Error('Missing boot frame');
        canvas.width = width;
        canvas.height = height;
        drawFrame(ctx, frame);
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('Could not encode boot frame');
        mappings.push({
          target,
          source: new File([blob], 'frame.png', { type: 'image/png' }),
          ...(fullScreen && { dimensions: { width, height } }),
        });
        progress = Math.round(((i + 1) / BOOT_FRAME_IDS.length) * 100);
      }
      onApply(mappings);
    } catch (e) { error = 'Apply failed: ' + (e instanceof Error ? e.message : String(e)); }
    finally { isProcessing = false; }
  }

  const canApply = $derived(framePlan.length > 0 && allTargetsFound && !isProcessing);
  const canPreview = $derived(framePlan.length > 0 && !isProcessing);

  function acceptAttr(): string {
    if (mode === 'gif') return '.gif,image/gif';
    if (mode === 'video') return 'video/*';
    return 'image/*';
  }
</script>

<div class="baw-backdrop">
  <div class="baw">
    <div class="baw-head">
      <span class="baw-title">boot animation</span>
      <button class="baw-close" aria-label="Close boot animation" onclick={onClose}><i class="fa-solid fa-xmark"></i></button>
    </div>

    <div class="baw-body">
      <!-- Left: controls -->
      <div class="baw-left">

        <!-- Mode tabs -->
        <div class="cg">
          <div class="cl">source</div>
          <div class="mode-tabs">
            <button class="mode-tab" class:active={mode==='gif'} onclick={() => { mode='gif'; clearAll(); }}>gif</button>
            <button class="mode-tab" class:active={mode==='video'} onclick={() => { mode='video'; clearAll(); }}>video</button>
            <button class="mode-tab" class:active={mode==='images'} onclick={() => { mode='images'; clearAll(); }}>images</button>
          </div>
        </div>

        <!-- Hint per mode -->
        {#if mode === 'gif'}
          <div class="hint">
            <i class="fa-solid fa-circle-info hint-icon"></i>
            <div>
              For best results, split your GIF into exactly 35 frames using ezgif first, then upload them as 35 images instead.
              <a class="hint-link" href="https://ezgif.com/split" target="_blank" rel="noopener">ezgif.com/split <i class="fa-solid fa-arrow-up-right-from-square"></i></a>
            </div>
          </div>
        {:else if mode === 'video'}
          <div class="hint">
            <i class="fa-solid fa-triangle-exclamation hint-icon"></i>
            <div>Frame extraction may not be accurate. For best results, export your animation as a GIF, split to 35 frames on ezgif, then use the images mode.</div>
          </div>
        {:else}
          <div class="hint">
            <i class="fa-solid fa-circle-info hint-icon"></i>
            <div>Name files in order (1.png, 2.png… or frame_001.png…). Files are sorted by filename automatically. Add one at a time or all at once.</div>
          </div>
        {/if}

        <!-- BG color -->
        <div class="cg">
          <div class="cl">background color</div>
          <div class="bg-row">
            <input class="bg-swatch" type="color" bind:value={bgColor} />
            <input class="bg-hex" type="text" bind:value={bgColor} maxlength="7" spellcheck="false" placeholder="#000000" />
          </div>
          <div class="cn">fills the area outside the image</div>
        </div>

        <!-- Drop zone (for gif/video, or add more for images) -->
        <div class="cg">
          <div class="cl">
            {#if mode === 'images'}
              upload images <span class="cl-count">({imageSlots.length}/35)</span>
            {:else}
              upload
            {/if}
          </div>
          <div class="dropzone" class:over={isDragOver}
            ondragover={(e) => { e.preventDefault(); isDragOver = true; }}
            ondragleave={() => (isDragOver = false)}
            ondrop={handleDrop}
            onclick={() => fileInputRef?.click()}
            onkeydown={(e) => (e.key==='Enter'||e.key===' ') && fileInputRef?.click()}
            role="button" tabindex="0">
            <input bind:this={fileInputRef} type="file"
              accept={acceptAttr()} multiple={mode === 'images'} hidden onchange={handleFileInput} />
            <i class="fa-solid fa-folder-open dz-icon"></i>
            <span class="dz-text">
              {#if mode === 'gif'}drop .gif or click{:else if mode === 'video'}drop video or click{:else}drop image(s) or click to add{/if}
            </span>
          </div>
          {#if error}<div class="dz-error"><i class="fa-solid fa-triangle-exclamation"></i> {error}</div>{/if}
        </div>

        <!-- Images mode: sortable list -->
        {#if mode === 'images' && imageSlots.length > 0}
          <div class="cg">
            <div class="cl">frame order <span class="cn-inline">drag to reorder</span></div>
            <div class="img-list" role="list">
              {#each imageSlots as slot, i (slot.url)}
                <div class="img-row" role="listitem" class:dragging={dragSrcIdx === i}
                  draggable="true"
                  ondragstart={() => onDragStart(i)}
                  ondragover={(e) => onDragOver(e, i)}
                  ondragend={onDragEnd}>
                  <i class="fa-solid fa-grip-vertical drag-handle"></i>
                  <img class="img-thumb" src={slot.url} alt={slot.name} />
                  <div class="img-info">
                    <span class="img-frame">frame {(10 + i).toString().padStart(4,'0')}</span>
                    <span class="img-name">{slot.name}</span>
                  </div>
                  <button class="img-del" aria-label={`Remove ${slot.name}`} onclick={() => removeSlot(i)}><i class="fa-solid fa-xmark"></i></button>
                </div>
              {/each}
            </div>
          </div>
        {/if}

        <!-- Spacer -->
        <div class="cg-spacer"></div>

        <!-- Actions -->
        <div class="cg">
          <div class="action-row">
            <button class="abtn abtn-preview" onclick={togglePreview} disabled={!canPreview}>
              <i class="fa-solid fa-eye"></i> {showPreview ? 'hide' : 'preview'}
            </button>
            <button class="abtn abtn-apply" onclick={apply} disabled={!canApply}>
              <i class="fa-solid fa-floppy-disk"></i> apply
            </button>
          </div>
          {#if !allTargetsFound}
            <div class="cn-warn"><i class="fa-solid fa-triangle-exclamation"></i> {targets.filter(Boolean).length}/35 boot frames found in firmware.</div>
          {/if}
        </div>
      </div>

      <!-- Center: preview panel -->
      <div class="baw-center">
        <div class="preview-head">
          <span class="cl">device preview</span>
          {#if showPreview && framePlan.length > 0}
            <div class="playback-row">
              <button class="play-btn" aria-label={previewPlaying ? 'Pause' : 'Play'} onclick={() => previewPlaying ? stopPlayback() : startPlayback()}>
                <i class="fa-solid {previewPlaying ? 'fa-pause' : 'fa-play'}"></i>
              </button>
              <span class="frame-counter">{previewFrameIdx + 10} / 44</span>
              <input class="frame-scrub" aria-label="Preview frame" type="range" min="0" max={BOOT_FRAME_IDS.length - 1}
                bind:value={previewFrameIdx} oninput={stopPlayback} />
            </div>
          {/if}
        </div>

        <div class="preview-body">
          {#if showPreview && framePlan.length > 0}
            <div class="preview-device">
              <canvas class="preview-frame" bind:this={previewCanvas} width={BOOT_WIDTH} height={BOOT_HEIGHT} aria-label="Boot frame preview"></canvas>

            </div>
            <div class="preview-note">{fullScreen ? '480×222' : 'Accumulated render at (0,0)'}</div>
          {:else if showPreview}
            <div class="preview-empty"><i class="fa-solid fa-spinner fa-spin"></i></div>
          {:else}
            <div class="preview-empty">
              <i class="fa-solid fa-eye"></i>
              <span>click preview to see the animation</span>
            </div>
          {/if}
        </div>
      </div>

      <!-- Right: zone + placement -->
      <div class="baw-right">
        <div class="baw-right-head">
          <span class="cl">{fullScreen ? 'full-screen placement' : 'content zone'}</span>
        </div>
        <div class="baw-right-body">
          {#if fullScreen}
            <label class="cl-sub">
              Edit placement
              <select value={editFrame} onchange={(e) => {
                editFrame = Number(e.currentTarget.value);
                if (editFrame >= 0) {
                  stopPlayback();
                  previewFrameIdx = editFrame;
                  showPreview = true;
                }
              }}>
                <option value={-1}>All frames</option>
                {#each BOOT_FRAME_IDS as id, i (id)}
                  <option value={i}>Frame {id}</option>
                {/each}
              </select>
            </label>
          {:else}
            <div class="cg">
              <div class="cl-sub">zone preset</div>
              <div class="zone-tabs">
                {#each ZONES as z (z.id)}
                  <button class="zone-tab" class:active={selectedZoneId === z.id}
                    onclick={() => { selectedZoneId = z.id; fitToZone(); }}>
                    {z.label}
                  </button>
                {/each}
              </div>
            </div>
          {/if}
          <div class="cg">
            <div class="cl-sub">
              placement
              <label class="stretch-toggle">
                <input type="checkbox" checked={placement.stretch} onchange={(e) => fitToZone(e.currentTarget.checked)} />
                stretch
              </label>
            </div>
            <div class="placement-editor"
              style="width:{EDITOR_WIDTH}px;height:{editorPxH}px;">
              <div class="pe-content" role="group" aria-label="Drag to position the frame content"
                style="left:{EDITOR_PAD + content.x * editorScale}px;top:{EDITOR_PAD + content.y * editorScale}px;width:{content.w * editorScale}px;height:{content.h * editorScale}px;"
                onpointerdown={onEditorPointerDown}
                onpointermove={onEditorPointerMove}
                onpointerup={onEditorPointerUp}
                onpointercancel={onEditorPointerUp}>
              </div>

            </div>
            <div class="resize-sliders">
              <div class="rs-group">
                <div class="rs-header">
                  <span class="rs-label">size</span>
                  <span class="rs-val">{placement.size}%</span>
                </div>
                <input class="rs-range" type="range" min="5" max="100"
                  aria-label="Content size" value={placement.size}
                  oninput={(e) => updatePlacement({ size: Number(e.currentTarget.value) })} />
              </div>
            </div>
            <div class="cn position-fields">
              <label>X <input type="number" min="0" max={zone.w - content.w} value={content.x}
                onchange={(e) => updatePlacement({ x: Number(e.currentTarget.value) })} /></label>
              <label>Y <input type="number" min="0" max={zone.h - content.h} value={content.y}
                onchange={(e) => updatePlacement({ y: Number(e.currentTarget.value) })} /></label>
              {content.w}×{content.h}px
              <button class="cn-reset" onclick={() => fitToZone()}>reset</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>

{#if isProcessing}
  <LoadingWindow title="boot animation" message={statusMsg} progress={progress} />
{/if}

<style>
  .baw-backdrop {
    position: fixed; inset: 0; background: rgba(0,0,0,0.75);
    display: flex; align-items: center; justify-content: center;
    z-index: 9997; padding: 24px;
  }
  .baw {
    background: var(--bg); border: 1px solid var(--border2);
    border-radius: 5px; width: 100%; max-width: 1100px; max-height: 88vh;
    display: flex; flex-direction: column; overflow: hidden;
  }

  .baw-head {
    display: flex; align-items: center; justify-content: space-between;
    padding: 12px 20px; border-bottom: 1px solid var(--border); flex-shrink: 0;
  }
  .baw-title { font-size: 10px; text-transform: uppercase; letter-spacing: 1.4px; color: var(--text-dim); }
  .baw-close { background: none; border: none; color: var(--text-faint); cursor: pointer; font-size: 12px; transition: color 0.15s; }
  .baw-close:hover { color: var(--text); }

  .baw-body { display: grid; grid-template-columns: 220px 1fr 260px; overflow: hidden; flex: 1; min-height: 0; }

  /* Left */
  .baw-left {
    border-right: 1px solid var(--border); overflow-y: auto;
    display: flex; flex-direction: column; gap: 14px; padding: 16px;
  }
  .cg { display: flex; flex-direction: column; gap: 6px; }
  .cg-spacer { flex: 1; }
  .cl { font-size: 10px; text-transform: uppercase; letter-spacing: 1.4px; color: var(--text-dim); display: flex; align-items: center; gap: 6px; }
  .cl-count { color: var(--text-faint); font-size: 9px; text-transform: none; letter-spacing: 0; }
  .cn { font-size: 10px; color: var(--text-faint); line-height: 1.5; }
  .cn-inline { font-size: 9px; color: var(--text-faint); text-transform: none; letter-spacing: 0; font-weight: 400; }
  .cn-warn { font-size: 10px; color: #a07040; display: flex; align-items: flex-start; gap: 5px; }

  /* Placement editor */
  .placement-editor {
    position: relative; background: var(--surface); border: 1px solid var(--border2);
    border-radius: 3px; overflow: hidden; box-sizing: border-box;
  }
  .pe-content {
    position: absolute;
    box-shadow: inset 0 0 0 1px var(--accent);
    background: rgba(155,111,212,0.15); cursor: move;
    box-sizing: border-box;
  }

  .resize-sliders { display: flex; flex-direction: column; gap: 6px; width: 100%; }
  .position-fields input { width: 4em; }
  .rs-label { font-size: 10px; text-transform: uppercase; letter-spacing: 1px; color: var(--text-faint); width: 10px; flex-shrink: 0; }
  .rs-range { width: 100%; display: block; -webkit-appearance: none; appearance: none; height: 2px; background: var(--border2); outline: none; cursor: pointer; border-radius: 1px; }
  .rs-range::-webkit-slider-thumb { -webkit-appearance: none; width: 10px; height: 10px; border-radius: 50%; background: var(--accent); cursor: pointer; }
  .rs-val { font-size: 10px; color: var(--text-faint); font-family: "DM Mono", monospace; width: 24px; text-align: right; flex-shrink: 0; }

  .stretch-toggle {
    display: flex; align-items: center; gap: 5px;
    font-size: 10px; color: var(--text-faint); cursor: pointer;
    text-transform: none; letter-spacing: 0; font-weight: 400; margin-left: auto;
  }
  .stretch-toggle input { cursor: pointer; accent-color: var(--accent); }
  .cn-reset {
    background: none; border: none; font-family: 'DM Mono', monospace;
    font-size: 10px; color: var(--accent); cursor: pointer; padding: 0;
    margin-left: 6px; opacity: 0.8; transition: opacity 0.15s;
  }
  .cn-reset:hover { opacity: 1; }

  .zone-tabs { display: flex; flex-direction: column; gap: 2px; }
  .zone-tab {
    background: none; border: none; border-bottom: 1px solid var(--border);
    padding: 5px 0; font-family: 'DM Mono', monospace; font-size: 11px;
    color: var(--text-dim); cursor: pointer; text-align: left;
    transition: color 0.15s, border-color 0.15s;
  }
  .zone-tab:hover { color: var(--text); }
  .zone-tab.active { color: var(--accent); border-bottom-color: var(--accent); }
  .mode-tab {
    flex: 1; background: none; border: none; border-bottom: 2px solid transparent;
    padding: 5px 0; font-family: 'DM Mono', monospace; font-size: 11px;
    color: var(--text-dim); cursor: pointer; transition: color 0.15s, border-color 0.15s;
    margin-bottom: -1px;
  }
  .mode-tab:hover { color: var(--text); }
  .mode-tab.active { color: var(--accent); border-bottom-color: var(--accent); }

  /* Hint */
  .hint {
    display: flex; gap: 8px; align-items: flex-start;
    border-left: 2px solid var(--border2); padding-left: 10px;
    font-size: 11px; color: var(--text-faint); line-height: 1.55;
  }
  .hint-icon { margin-top: 1px; flex-shrink: 0; color: var(--accent); font-size: 11px; }
  .hint-link { color: var(--accent); text-decoration: none; display: inline-flex; align-items: center; gap: 4px; margin-top: 4px; opacity: 0.8; transition: opacity 0.15s; }
  .hint-link:hover { opacity: 1; }
  .hint-link i { font-size: 9px; }

  /* BG color */
  .bg-row { display: flex; align-items: center; gap: 8px; }
  .bg-swatch { width: 26px; height: 26px; border: 1px solid var(--border2); border-radius: 3px; cursor: pointer; padding: 0; flex-shrink: 0; background: none; }
  .bg-hex { flex: 1; background: transparent; border: none; border-bottom: 1px solid var(--border); padding: 3px 0; font-family: 'DM Mono', monospace; font-size: 12px; color: var(--text-dim); outline: none; text-transform: uppercase; }
  .bg-hex:focus { border-bottom-color: var(--accent); color: var(--text); }

  /* Drop zone */
  .dropzone {
    border: 1px dashed var(--border2); border-radius: 3px; padding: 14px 12px;
    display: flex; align-items: center; justify-content: center; gap: 8px;
    cursor: pointer; transition: border-color 0.15s; outline: none; text-align: center;
  }
  .dropzone:hover, .dropzone.over { border-color: var(--accent); }
  .dz-icon { font-size: 14px; color: var(--text-faint); transition: color 0.15s; }
  .dropzone:hover .dz-icon, .dropzone.over .dz-icon { color: var(--accent); }
  .dz-text { font-size: 12px; color: var(--text-dim); }
  .dz-error { font-size: 11px; color: #c06050; display: flex; align-items: flex-start; gap: 6px; line-height: 1.5; }

  /* Image list */
  .img-list { display: flex; flex-direction: column; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); max-height: 220px; overflow-y: auto; }
  .img-row {
    display: flex; align-items: center; gap: 8px; padding: 5px 0;
    border-bottom: 1px solid var(--border); cursor: grab;
    transition: background 0.1s;
  }
  .img-row:last-child { border-bottom: none; }
  .img-row:hover { background: var(--surface2); }
  .img-row.dragging { opacity: 0.5; }
  .drag-handle { color: var(--text-faint); font-size: 10px; flex-shrink: 0; cursor: grab; }
  .img-thumb { width: 32px; height: 20px; object-fit: cover; border-radius: 2px; border: 1px solid var(--border); flex-shrink: 0; image-rendering: pixelated; }
  .img-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .img-frame { font-size: 9px; color: var(--text-faint); font-family: 'DM Mono', monospace; }
  .img-name { font-size: 11px; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .img-del { background: none; border: none; color: var(--text-faint); cursor: pointer; font-size: 10px; flex-shrink: 0; padding: 2px; transition: color 0.15s; }
  .img-del:hover { color: var(--danger); }

  /* Actions */
  .action-row { display: flex; gap: 8px; }
  .abtn {
    flex: 1; display: flex; align-items: center; justify-content: center; gap: 7px;
    background: none; border: none; border-bottom: 1px solid var(--border2);
    font-family: 'DM Mono', monospace; font-size: 12px; padding: 6px 0;
    cursor: pointer; transition: color 0.15s, border-color 0.15s; color: var(--text-dim);
  }
  .abtn:hover:not(:disabled) { color: var(--text); border-bottom-color: var(--text-dim); }
  .abtn:disabled { opacity: 0.3; cursor: not-allowed; }
  .abtn-preview { color: var(--text-dim); }
  .abtn-apply { color: var(--accent); border-bottom-color: var(--accent); }
  .abtn-apply:hover:not(:disabled) { opacity: 0.7; }

  /* Center preview */
  .baw-center { display: flex; flex-direction: column; overflow: hidden; min-height: 0; }

  /* Right: zone + placement */
  .baw-right { border-left: 1px solid var(--border); display: flex; flex-direction: column; overflow: hidden; min-height: 0; }
  .baw-right-head { padding: 10px 16px; border-bottom: 1px solid var(--border); flex-shrink: 0; }
  .baw-right-body { flex: 1; overflow-y: auto; padding: 14px 16px; display: flex; flex-direction: column; gap: 14px; }
  .cl-sub { font-size: 10px; text-transform: uppercase; letter-spacing: 1.4px; color: var(--text-dim); display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
  .preview-head {
    display: flex; align-items: center; justify-content: space-between;
    padding: 10px 16px; border-bottom: 1px solid var(--border); flex-shrink: 0; gap: 12px;
  }
  .playback-row { display: flex; align-items: center; gap: 10px; }
  .play-btn { background: none; border: none; color: var(--text-dim); cursor: pointer; font-size: 12px; transition: color 0.15s; padding: 2px; }
  .play-btn:hover { color: var(--accent); }
  .frame-counter { font-size: 10px; color: var(--text-faint); font-family: 'DM Mono', monospace; white-space: nowrap; }
  .frame-scrub { -webkit-appearance: none; appearance: none; width: 120px; height: 2px; background: var(--border2); outline: none; cursor: pointer; border-radius: 1px; }
  .frame-scrub::-webkit-slider-thumb { -webkit-appearance: none; width: 10px; height: 10px; border-radius: 50%; background: var(--accent); cursor: pointer; }

  .preview-body { flex: 1; overflow: auto; display: flex; flex-direction: column; align-items: center; justify-content: flex-start; padding: 12px; gap: 10px; min-height: 0; }
  .preview-device { position: relative; display: block; line-height: 0; width: 100%; }
  .preview-frame { width: 100%; height: auto; border: 1px solid var(--border); border-radius: 3px; image-rendering: pixelated; display: block; }

  .preview-note { font-size: 10px; color: var(--text-faint); text-align: center; }
  .preview-empty { display: flex; flex-direction: column; align-items: center; gap: 10px; color: var(--text-faint); font-size: 12px; }
  .preview-empty i { font-size: 22px; opacity: 0.3; }
</style>
