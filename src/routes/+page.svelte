<script lang="ts">
  import { onMount } from "svelte";
  import DeviceMockup from "$lib/components/firmware/DeviceMockup.svelte";
  import FontGridRenderer from "$lib/components/firmware/FontGridRenderer.svelte";
  import SequenceReplacerWindow from "$lib/components/firmware/SequenceReplacerWindow.svelte";
  import BootAnimationWindow from "$lib/components/firmware/BootAnimationWindow.svelte";
  import ThemeMover from "$lib/components/firmware/ThemeMover.svelte";
  import ColorTable from "$lib/components/firmware/ColorTable.svelte";
  import ColorDetailWindow from "$lib/components/firmware/ColorDetailWindow.svelte";
  import { initDebugShortcut } from "$lib/stores";
  import {
    TreeView,
    LoadingWindow,
    WarningWindow,
    FontDebugWindow,
    TofuDebugWindow,
    FontSizeConfirmationWindow,
    ColorPicker,
  } from "$lib/components/98css";
  import { FirmwareState } from "$lib/rse/firmware-state.svelte";

  const APP_VERSION = 'v2.1';

  const fwState = new FirmwareState();

  let showSequenceReplacer = $state(false);
  let showDevice = $state(true);
  let fileInput = $state<HTMLInputElement | null>(null);
  let editFileInput = $state<HTMLInputElement | null>(null);
  let isDragOver = $state(false);
  let isImageDragOver = $state(false);
  let searchQuery = $state('');
  let showInstallModal = $state(false);
  let showBootAnimModal = $state(false);
  let showAboutModal = $state(false);
  let showThemeMover = $state(false);
  let showOpenConfirm = $state(false);

  const THEMES = [
    { id: 'reign',       label: 'reign' },
    { id: 'mocha',       label: 'catppuccin mocha' },
    { id: 'frappe',      label: 'catppuccin frappé' },
    { id: 'macchiato',   label: 'catppuccin macchiato' },
    { id: 'latte',       label: 'catppuccin latte' },
    { id: 'dark-orange', label: 'dark orange' },
    { id: 'parchment',   label: 'parchment' },
  ];
  const THEME_KEY = 'of_theme';
  let currentThemeIdx = $state(0);
  const currentTheme = $derived(THEMES[currentThemeIdx]);

  function applyTheme(idx: number) {
    currentThemeIdx = idx;
    document.documentElement.className = `theme-${THEMES[idx].id}`;
    try { localStorage.setItem(THEME_KEY, THEMES[idx].id); } catch {}
  }
  function cycleTheme() { applyTheme((currentThemeIdx + 1) % THEMES.length); }

  const DEVICE_COLORS: Record<string, string[]> = {
    echo: ['black', 'blue', 'green', 'orange'],
    mini: ['black', 'blue', 'pink'],
    unknown: [],
  };

  onMount(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      const idx = saved ? THEMES.findIndex(t => t.id === saved) : 0;
      applyTheme(idx >= 0 ? idx : 0);
    } catch { applyTheme(0); }

    initDebugShortcut();
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("paste", handlePaste);
    window.addEventListener("beforeunload", handleBeforeUnload);
    const cleanup = fwState.init();
    return () => {
      cleanup();
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("paste", handlePaste);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  });

  $effect(() => {
    document.title = fwState.originalFirmwareData ? `${fwState.loadedFileName} — oflame.reign` : "oflame.reign";
  });

  function handleKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey && e.key === "s") { e.preventDefault(); fwState.exportFirmware(); }
  }

  function handleBeforeUnload(e: BeforeUnloadEvent) {
    const hasWork = fwState.originalFirmwareData &&
      (fwState.replacedImages.length > 0 ||
       fwState.replacedSmallFontCharacters.size > 0 ||
       fwState.replacedLargeFontCharacters.size > 0);
    if (hasWork) { e.preventDefault(); }
  }

  async function handlePaste(e: ClipboardEvent) {
    if (fwState.isProcessing) return;
    const files: File[] = [];
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) { const f = items[i].getAsFile(); if (f) files.push(f); }
    if (!files.length) return;
    const fonts = files.filter(f => fwState.isFontFile(f));
    if (fonts.length) { await fwState.replaceFont(fonts[0]); return; }
    const imgs = files.filter(f => !fwState.isFontFile(f));
    if (!imgs.length) return;
    if (imgs.length === 1 && fwState.selectedNode?.type === "image" && fwState.imageData)
      await fwState.replaceCurrentlySelectedImage(imgs[0]);
    else await fwState.handlePasteFiles(imgs);
  }

  function handleFileSelect(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) fwState.loadFirmware(f);
    (e.target as HTMLInputElement).value = "";
  }

  async function handleEditFileSelect(e: Event) {
    const files = Array.from((e.target as HTMLInputElement).files ?? []);
    if (!files.length) return;
    const fonts = files.filter(f => fwState.isFontFile(f));
    if (fonts.length) await fwState.replaceFont(fonts[0]);
    else if (files.length === 1 && fwState.selectedNode?.type === "image" && fwState.imageData)
      await fwState.replaceCurrentlySelectedImage(files[0]);
    else await fwState.handlePasteFiles(files);
    (e.target as HTMLInputElement).value = "";
  }

  function handleDragOver(e: DragEvent) { e.preventDefault(); isDragOver = true; }
  function handleDragLeave(e: DragEvent) { e.preventDefault(); isDragOver = false; }
  async function handleDrop(e: DragEvent) {
    e.preventDefault(); isDragOver = false;
    const f = e.dataTransfer?.files[0]; if (f) fwState.loadFirmware(f);
  }
  function handleImageDragOver(e: DragEvent) { e.preventDefault(); if (e.dataTransfer?.types.includes("Files")) isImageDragOver = true; }
  function handleImageDragLeave(e: DragEvent) { e.preventDefault(); isImageDragOver = false; }
  async function handleImageDrop(e: DragEvent) {
    e.preventDefault(); isImageDragOver = false;
    if (!fwState.originalFirmwareData) return;
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (!files.length) return;
    const fonts = files.filter(f => fwState.isFontFile(f));
    if (fonts.length) { await fwState.replaceFont(fonts[0]); return; }
    if (files.length === 1 && fwState.selectedNode?.type === "image" && fwState.imageData)
      await fwState.replaceCurrentlySelectedImage(files[0]);
    else await fwState.handlePasteFiles(files);
  }

  function exportCurrentImage() {
    const img = fwState.imageData; if (!img) return;
    const canvas = document.createElement("canvas");
    canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext("2d")!;
    const id = ctx.createImageData(img.width, img.height);
    for (let i = 0; i < img.width * img.height; i++) {
      const o = i * 2; const px = (img.rgb565Data[o] << 8) | img.rgb565Data[o + 1];
      id.data[i*4]   = Math.round(((px>>11)&0x1f)*255/31);
      id.data[i*4+1] = Math.round(((px>>5) &0x3f)*255/63);
      id.data[i*4+2] = Math.round((px      &0x1f)*255/31);
      id.data[i*4+3] = 255;
    }
    ctx.putImageData(id, 0, 0);
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = img.name.replace(/\.BMP$/i, ".png");
    a.click();
  }

  const importLabel = $derived(fwState.selectedNode?.type === "plane" ? "import font" : "import image");
  const canExportImage = $derived(fwState.selectedNode?.type === "image" && !!fwState.imageData);
  const availableColors = $derived(DEVICE_COLORS[fwState.firmwareType] ?? []);

  const searchResults = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    return fwState.imageList
      .filter(img => img.name.toLowerCase().includes(q))
      .map((img, i) => ({ id: `search-${i}`, label: img.name, type: 'image' as const, data: img, children: [] }));
  });
</script>

<input type="file" bind:this={fileInput} hidden onchange={handleFileSelect} />
<input type="file" multiple hidden bind:this={editFileInput} onchange={handleEditFileSelect} />

{#if fwState.showLoadingWindow}
  <LoadingWindow title={fwState.loadingTitle} message={fwState.statusMessage} progress={fwState.progress} />
{/if}

<!-- landing screen -->
{#if !fwState.originalFirmwareData && !fwState.isProcessing}
  <div class="landing" class:drag-active={isDragOver}
    ondragover={handleDragOver} ondragleave={handleDragLeave} ondrop={handleDrop}>
    <div class="landing-inner">
      <button class="landing-brand" onclick={cycleTheme} title="cycle theme → {currentTheme.label}">
        oflame<span class="landing-dot">.</span>reign
      </button>
      <p class="landing-sub">firmware image editor for snowsky echo &amp; echo mini</p>
      <div class="landing-divider"></div>
      <div class="landing-cards">
        <button class="lcard" onclick={() => fileInput?.click()}>
          <div class="lcard-icon"><i class="fa-solid fa-pen-to-square"></i></div>
          <div class="lcard-title">customize firmware</div>
          <div class="lcard-desc">open a <code>.img</code> file and edit images, fonts, and colors</div>
        </button>
        <button class="lcard" onclick={() => (showThemeMover = true)}>
          <div class="lcard-icon"><i class="fa-solid fa-palette"></i></div>
          <div class="lcard-title">theme mover</div>
          <div class="lcard-desc">copy a theme from one firmware to another</div>
        </button>
      </div>
      {#if isDragOver}
        <div class="landing-drop-hint">drop to load firmware</div>
      {/if}
    </div>
    <div class="landing-footer">
      <div class="lf-sites">
        <button class="lf-link" onclick={() => window.open('https://spark.reign.fyi', '_blank', 'noopener')} title="spark — theme maker">spark.reign.fyi</button>
        <span class="lf-sep">·</span>
        <button class="lf-link" onclick={() => window.open('https://oflame.reign.fyi', '_blank', 'noopener')} title="oflame — firmware image editor">oflame.reign.fyi</button>
      </div>
      <button class="lf-link lf-kofi" onclick={() => window.open('https://ko-fi.com/U7U41U5JQ', '_blank', 'noopener')}>support on ko-fi ♥</button>
      <div class="lf-version">{APP_VERSION}</div>
    </div>
  </div>
{/if}

<!-- main app -->
{#if fwState.originalFirmwareData && fwState.treeNodes.length > 0 && !showSequenceReplacer}
  <div class="app">

    <!-- header -->
    <header class="header">
      <div class="hd-left">
        <button class="hd-brand" onclick={cycleTheme} title="cycle theme → {currentTheme.label}">
          oflame<span class="hd-dot">.</span>reign
        </button>
        <span class="hd-sep">/</span>
        <span class="hd-file">{fwState.loadedFileName}</span>
        {#if fwState.firmwareType !== 'unknown'}
          <span class="hd-badge" class:badge-echo={fwState.firmwareType==='echo'} class:badge-mini={fwState.firmwareType==='mini'}>
            {fwState.firmwareType}
          </span>
        {/if}
      </div>
      <div class="hd-center">{fwState.statusMessage}</div>
      <div class="hd-right">
        {#if fwState.replacedImages.length > 0}
          <span class="hd-changed">{fwState.replacedImages.length} changed</span>
        {/if}
      </div>
    </header>

    <!-- 3 columns -->
    <div class="body">

      <!-- col 1: tree -->
      <aside class="col col-tree">
        <div class="col-label">files</div>
        <div class="search-wrap">
          <i class="fa-solid fa-magnifying-glass search-icon"></i>
          <input class="search-input" type="text" placeholder="search images…" bind:value={searchQuery} />
          {#if searchQuery}
            <button class="search-clear" onclick={() => (searchQuery = '')}><i class="fa-solid fa-xmark"></i></button>
          {/if}
        </div>
        <div class="tree-scroll">
          {#if searchResults !== null}
            {#if searchResults.length === 0}
              <div class="tree-empty">no results for "{searchQuery}"</div>
            {:else}
              <div class="tree-count">{searchResults.length} result{searchResults.length !== 1 ? 's' : ''}</div>
              {#each searchResults as node}
                {@const selectedData = fwState.selectedNode?.data}
                <div class="tree-row" class:selected={selectedData && 'name' in selectedData && selectedData.name === node.data.name}
                  onclick={() => fwState.handleNodeClick(node)} role="button" tabindex="0"
                  onkeydown={(e) => e.key === 'Enter' && fwState.handleNodeClick(node)}>
                  {node.label}
                </div>
              {/each}
            {/if}
          {:else}
            <TreeView nodes={fwState.treeNodes} expanded={fwState.expandedNodes}
              selected={fwState.selectedNode?.id ?? ""}
              onSelect={(id) => fwState.handleSelectNode(id)}
              replacedImages={fwState.replacedImages} />
          {/if}
        </div>
      </aside>

      <!-- col 2: main view -->
      <main class="col col-main" class:drag-over={isImageDragOver}
        ondragover={handleImageDragOver} ondragleave={handleImageDragLeave}
        ondrop={handleImageDrop} role="region">

        {#if fwState.selectedNode?.type === "image" && fwState.imageData}
          {#if fwState.firmwareType !== 'unknown'}
            <div class="view-bar">
              <button class="vb-btn" class:active={showDevice} onclick={() => (showDevice = !showDevice)}>
                {#if showDevice}<i class="fa-solid fa-mobile-screen"></i> frame on
                {:else}<i class="fa-solid fa-image"></i> frame off{/if}
              </button>
              {#if showDevice && availableColors.length > 1}
                <span class="vb-sep"></span>
                {#each availableColors as color}
                  <button class="cswatch" class:active={fwState.deviceColor === color}
                    title={color} onclick={() => (fwState.deviceColor = color)}>
                    <span class="cswatch-dot" style="background:var(--swatch-{color});"></span>{color}
                  </button>
                {/each}
              {/if}
            </div>
          {/if}
          <DeviceMockup deviceType={fwState.firmwareType} deviceColor={fwState.deviceColor}
            imageData={fwState.imageData} showDevice={showDevice} />

        {:else if fwState.selectedNode?.type === "plane" && fwState.planeData}
          <div class="panel-view">
            <div class="panel-head">
              <span class="panel-title">{fwState.planeData.name}</span>
              <span class="panel-meta">U+{fwState.planeData.start.toString(16).toUpperCase()}–U+{fwState.planeData.end.toString(16).toUpperCase()} · {fwState.planeData.fonts.length} glyphs</span>
            </div>
            <div class="panel-scroll">
              <FontGridRenderer fonts={fwState.planeData.fonts} zoom={10}
                replacedSmallChars={fwState.replacedSmallFontCharacters}
                replacedLargeChars={fwState.replacedLargeFontCharacters} />
            </div>
          </div>

        {:else if fwState.selectedNode?.type === "colors" && fwState.colorData}
          {@const nodeId = fwState.selectedNode.id}
          {@const nodeData = fwState.selectedNode.data as { themeId?: number; parentType?: string } | undefined}
          <div class="panel-view">
            <div class="panel-scroll no-pad">
              {#if nodeId === 'colors-menu'}
                <ColorTable entries={fwState.colorData.menuColors} height="100%" onDoubleClick={(e) => fwState.openColorDetail(e)} />
              {:else if nodeId?.startsWith('colors-menu-theme-') && nodeData?.themeId !== undefined}
                <ColorTable entries={fwState.colorData.menuColors.filter(c => c.themeId === nodeData.themeId)} height="100%" onDoubleClick={(e) => fwState.openColorDetail(e)} />
              {:else if nodeId === 'colors-flac'}
                <ColorTable entries={fwState.colorData.flacColors} height="100%" hideProperty={true} onDoubleClick={(e) => fwState.openColorDetail(e)} />
              {:else if nodeId === 'colors-progress'}
                <ColorTable entries={fwState.colorData.progressColors} height="100%" hideProperty={true} hideSource={true} onDoubleClick={(e) => fwState.openColorDetail(e)} />
              {:else if nodeId === 'colors-marquee'}
                <ColorTable entries={fwState.colorData.marqueeColors} height="100%" hideProperty={true} hideSource={true} onDoubleClick={(e) => fwState.openColorDetail(e)} />
              {:else}
                <ColorTable entries={[...fwState.colorData.menuColors,...fwState.colorData.flacColors,...fwState.colorData.progressColors,...fwState.colorData.marqueeColors]} height="100%" onDoubleClick={(e) => fwState.openColorDetail(e)} />
              {/if}
            </div>
          </div>

        {:else}
          <div class="empty-view">
            <span class="empty-arrow">→</span>
            <span class="empty-text">select a resource from the sidebar</span>
          </div>
        {/if}
      </main>

      <!-- col 3: tools -->
      <aside class="col col-tools">
        <div class="tg" style="padding-top:16px">
          <div class="tg-label">selected</div>
          <div class="tg-filename">{fwState.imageData?.name ?? fwState.selectedNode?.label ?? '—'}</div>
        </div>

        <div class="tg">
          <div class="tg-label">edit</div>
          <button class="tbtn" onclick={() => editFileInput?.click()} disabled={fwState.isProcessing}>
            <i class="fa-solid fa-upload"></i> {importLabel}
          </button>
          <div class="import-drop" class:drag-over={isImageDragOver}
            ondragover={handleImageDragOver} ondragleave={handleImageDragLeave} ondrop={handleImageDrop}
            role="presentation">
            drop image / font here
          </div>
          <button class="tbtn" onclick={exportCurrentImage} disabled={!canExportImage}>
            <i class="fa-solid fa-download"></i> export image
          </button>
          <button class="tbtn" onclick={() => fwState.bundleImagesAsZip()} disabled={fwState.isProcessing}>
            <i class="fa-solid fa-file-zipper"></i> export zip
          </button>
        </div>

        <div class="tg">
          <div class="tg-label">tools</div>
          <button class="tbtn" onclick={() => (showSequenceReplacer = true)} disabled={fwState.imageList.length === 0}>
            <i class="fa-solid fa-arrows-rotate"></i> sequence replacer
          </button>
          <button class="tbtn" onclick={() => (showBootAnimModal = true)} disabled={fwState.isProcessing || fwState.imageList.length === 0}>
            <i class="fa-solid fa-film"></i> boot animation
          </button>
        </div>

        <div class="tg tg-save">
          <div class="tg-label">save</div>
          {#if fwState.fullScreenBoot}
            <label>
              <input type="checkbox" bind:checked={fwState.allowOversizedEcho} disabled={fwState.isProcessing}
                aria-describedby={fwState.allowOversizedEcho ? 'echo-oversized-note' : undefined} />
              allow IMG larger than 40 MiB
            </label>
            {#if fwState.allowOversizedEcho}
              <small id="echo-oversized-note">Experimental. Larger images can move the backup slot. Hardware compatibility and rollback are uncertain.</small>
            {/if}
            {#if !fwState.hasEchoMenuTransition && !fwState.menuTransitionZip && !fwState.generateMenuCrossfade}
              <label>
                <input type="checkbox" bind:checked={fwState.hideEchoMenuTitle} disabled={fwState.isProcessing} />
                hide main menu title bar
              </label>
            {/if}
            <label>
              <input type="checkbox" bind:checked={fwState.generateMenuCrossfade}
                disabled={fwState.isProcessing || !!fwState.menuTransitionZip} />
              generate 8-frame menu crossfades
            </label>
            <label class="menu-transition-option">
              <span class="tg-label">experimental menu transitions</span>
              <input type="file" accept=".zip" disabled={fwState.isProcessing}
                aria-describedby="menu-transition-format"
                onchange={(event) => {
                  fwState.menuTransitionZip = event.currentTarget.files?.[0] ?? null;
                  if (fwState.menuTransitionZip) fwState.generateMenuCrossfade = false;
                  event.currentTarget.value = '';
                }} />
            </label>
            <small id="menu-transition-format">Custom ZIP with 01.png–06.png at the root. Use 480×1312 PNGs for eight frames or 480×120 for one frame. Transitions hide the menu title bar.</small>
            {#if fwState.menuTransitionZip}
              <button class="tbtn" disabled={fwState.isProcessing} onclick={() => (fwState.menuTransitionZip = null)}>
                Remove {fwState.menuTransitionZip.name}
              </button>
            {/if}
          {/if}
          <button class="tbtn tbtn-accent tbtn-save" onclick={() => fwState.exportFirmware()} disabled={fwState.isProcessing}>
            <i class="fa-solid fa-floppy-disk"></i> download .img
          </button>
        </div>

        <div class="tg tg-footer">
          <button class="tbtn" onclick={() => (showOpenConfirm = true)}>
            <i class="fa-solid fa-folder-open"></i> open firmware
          </button>
          <div class="tg-meta">
            <button class="meta-link" onclick={() => (showInstallModal = true)}>guide</button>
            <span class="meta-sep">·</span>
            <button class="meta-link" onclick={() => (showAboutModal = true)}>about</button>
          </div>
        </div>
      </aside>
    </div>
  </div>
{/if}

<!-- install modal -->
{#if showInstallModal}
  <div class="modal-back" onclick={(e) => e.target === e.currentTarget && (showInstallModal = false)}>
    <div class="modal">
      <div class="modal-head">installation guide</div>
      <div class="modal-body">
        <div class="modal-devices">
          <span class="device-pill echo-pill">echo → <code>ECHOVxxx.img</code></span>
          <span class="device-pill mini-pill">mini → <code>HIFIECxxx.img</code></span>
        </div>
        <div class="modal-warn">copy to <strong>internal memory</strong> — not the sd card</div>
        <div class="modal-steps">
          {#each [
            'remove the sd card',
            'turn the device on',
            'connect to pc via usb',
            'enter usb data mode on the device',
            'copy the .img file to the root of internal memory',
            'safely eject from pc',
            'turn off, then back on — update screen appears automatically',
            'once restarted normally, reinsert sd card',
          ] as step, i}
            <div class="modal-step">
              <span class="step-num">{i + 1}</span>
              <span>{step}</span>
            </div>
          {/each}
        </div>
        <div class="modal-note">the upgrade may format internal memory. back up your songs first.</div>
      </div>
      <div class="modal-foot">
        <button class="mbtn" onclick={() => (showInstallModal = false)}>done</button>
      </div>
    </div>
  </div>
{/if}

<!-- about modal -->
{#if showAboutModal}
  <div class="modal-back" onclick={(e) => e.target === e.currentTarget && (showAboutModal = false)}>
    <div class="modal">
      <div class="modal-head">about oflame</div>
      <div class="modal-body">
        <div class="ab-title">oflame<span class="ab-ver">{APP_VERSION}</span></div>
        <p class="ab-desc">firmware image editor for snowsky echo and echo mini. fork of flameocean with echo (non-mini) support and a redesigned ui.</p>
        <div class="ab-links">
          <a class="ab-link" href="https://github.com/unitreign/ocean-flame" target="_blank" rel="noopener">
            <i class="fa-brands fa-github"></i>
            <div>
              <div class="ab-link-title">oflame (this fork)</div>
              <div class="ab-link-sub">github.com/unitreign/ocean-flame</div>
            </div>
          </a>
          <a class="ab-link" href="https://github.com/Losses/flame-ocean-website" target="_blank" rel="noopener">
            <i class="fa-brands fa-github"></i>
            <div>
              <div class="ab-link-title">flameocean (original — echo mini)</div>
              <div class="ab-link-sub">github.com/Losses/flame-ocean-website</div>
            </div>
          </a>
          <a class="ab-link" href="https://www.youtube.com/watch?v=p8HDWJaDaP4" target="_blank" rel="noopener">
            <i class="fa-brands fa-youtube"></i>
            <div>
              <div class="ab-link-title">basic theming guide</div>
              <div class="ab-link-sub">youtube.com/watch?v=p8HDWJaDaP4</div>
            </div>
          </a>
          <a class="ab-link ab-link-kofi" href="https://ko-fi.com/U7U41U5JQ" target="_blank" rel="noopener">
            <i class="fa-solid fa-mug-hot kofi-cup"></i>
            <div>
              <div class="ab-link-title">support on ko-fi</div>
              <div class="ab-link-sub">ko-fi.com/unitreign</div>
            </div>
          </a>
        </div>
      </div>
      <div class="modal-foot">
        <button class="mbtn" onclick={() => (showAboutModal = false)}>done</button>
      </div>
    </div>
  </div>
{/if}

{#if showBootAnimModal}
  <BootAnimationWindow
    imageList={fwState.imageList}
    fullScreen={fwState.fullScreenBoot}
    onApply={(mappings) => { fwState.handleSequenceReplace(mappings, fwState.fullScreenBoot); showBootAnimModal = false; }}
    onClose={() => (showBootAnimModal = false)}
  />
{/if}

{#if fwState.originalFirmwareData && showSequenceReplacer}
  <SequenceReplacerWindow targetImages={fwState.imageList} worker={fwState.worker!}
    onApply={(m) => fwState.handleSequenceReplace(m)} onClose={() => (showSequenceReplacer = false)} />
{/if}

{#if fwState.showWarning}
  <WarningWindow title={fwState.warningTitle} message={fwState.warningMessage}
    onconfirm={() => fwState.handleWarningConfirm()} oncancel={() => fwState.handleWarningCancel()}
    showCancel={fwState.pendingFlacUnlock} />
{/if}
{#if fwState.showFontDebug}
  <FontDebugWindow fileName={fwState.fontDebugFileName} message={fwState.fontDebugMessage}
    debugImages={fwState.fontDebugImages} onclose={() => (fwState.showFontDebug = false)} />
{/if}
{#if fwState.showTofuDebug}
  <TofuDebugWindow debugData={fwState.tofuDebugData} showConfirm={fwState.pendingReplacement !== null}
    onclose={() => fwState.pendingReplacement ? fwState.cancelFontReplacement() : (fwState.showTofuDebug = false)}
    onconfirm={() => fwState.confirmFontReplacement()} />
{/if}
{#if fwState.showFontSizeConfirmation && fwState.pendingFontConfirmation}
  <FontSizeConfirmationWindow fileName={fwState.pendingFontConfirmation.fileName}
    debugImages={fwState.pendingFontConfirmation.debugImages}
    oncancel={() => fwState.handleFontSizeCancel()} onconfirm={(t) => fwState.handleFontSizeConfirm(t)} />
{/if}
{#if fwState.showColorDetail && fwState.selectedColorDetail}
  <ColorDetailWindow detail={fwState.selectedColorDetail} onclose={() => (fwState.showColorDetail = false)}
    onedit={() => {
      const d = fwState.selectedColorDetail!;
      if (d.semantic.includes('Progress Bar')) fwState.openColorPicker('progress', d.themeId ?? 0);
      else if (d.semantic.includes('Marquee Overlay')) fwState.openColorPicker('marquee', d.themeId ?? 0);
      else if (d.semantic.includes('Codec Info') && fwState.flacPatched) fwState.openColorPicker('flac', d.themeId ?? 0);
    }}
    onunlock={() => fwState.showFlacUnlockWarning()} />
{/if}
{#if fwState.showColorPicker}
  <div class="modal-back">
    <ColorPicker onColorSelect={(rgb) => fwState.handleColorSelect(rgb)} onClose={() => fwState.closeColorPicker()} />
  </div>
{/if}

{#if showOpenConfirm}
  <div class="modal-back" onclick={(e) => e.target === e.currentTarget && (showOpenConfirm = false)}>
    <div class="modal">
      <div class="modal-head">open firmware</div>
      <div class="modal-body">
        <p class="confirm-msg">Opening a new firmware will discard all unsaved changes
          {#if fwState.replacedImages.length > 0}
            — including <strong class="confirm-count">{fwState.replacedImages.length} replaced image{fwState.replacedImages.length !== 1 ? 's' : ''}</strong>
          {/if}.
          Download the current <code>.img</code> first if you want to keep your work.
        </p>
      </div>
      <div class="modal-foot">
        <button class="mbtn" onclick={() => (showOpenConfirm = false)}>cancel</button>
        <button class="mbtn mbtn-danger" onclick={() => { showOpenConfirm = false; fileInput?.click(); }}>discard &amp; open</button>
      </div>
    </div>
  </div>
{/if}

{#if showThemeMover}
  <ThemeMover
    onComplete={(data, name) => { showThemeMover = false; fwState.loadFirmwareFromBuffer(data, name); }}
    onClose={() => (showThemeMover = false)}
  />
{/if}

<style>
  /* ── landing screen ── */
  .landing {
    position: fixed; inset: 0; display: flex; flex-direction: column;
    align-items: center; justify-content: center;
    background: var(--bg);
  }
  .landing.drag-active .landing-inner { border-color: var(--accent); }
  .landing-inner {
    border: 1px solid var(--border); border-radius: 5px; padding: 40px 48px;
    max-width: 520px; width: 100%; transition: border-color 0.2s; position: relative;
  }
  .landing-brand {
    background: none; border: none; cursor: pointer; padding: 0;
    font-family: 'DM Mono', monospace; font-size: 22px; font-weight: 500;
    color: var(--text); letter-spacing: -0.3px; transition: color 0.2s; display: block;
    margin-bottom: 8px;
  }
  .landing-brand:hover { color: var(--accent); }
  .landing-dot { color: var(--accent); }
  .landing-sub { font-size: 11px; color: var(--text-dim); margin-bottom: 20px; line-height: 1.6; }
  .landing-divider { height: 1px; background: var(--border); margin-bottom: 20px; }
  .landing-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .lcard {
    border: 1px solid var(--border); border-radius: 4px; padding: 20px 16px;
    background: none; cursor: pointer; text-align: left;
    display: flex; flex-direction: column; gap: 8px;
    font-family: 'DM Mono', monospace; transition: border-color 0.2s, background 0.15s;
  }
  .lcard:hover { border-color: var(--accent); background: var(--accent-bg); }
  .lcard-icon { font-size: 16px; color: var(--accent); opacity: 0.7; }
  .lcard-title { font-size: 13px; color: var(--text); font-weight: 500; }
  .lcard-desc { font-size: 11px; color: var(--text-dim); line-height: 1.55; }
  .lcard-desc code { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--text); background: var(--surface2); padding: 1px 4px; border-radius: 3px; border: 1px solid var(--border); }
  .landing-drop-hint {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    background: rgba(0,0,0,0.5); border-radius: 5px;
    font-size: 14px; color: var(--accent); letter-spacing: 0.5px;
  }
  .landing-footer {
    margin-top: 20px; display: flex; flex-direction: column;
    align-items: center; gap: 5px;
  }
  .lf-sites { display: flex; align-items: center; gap: 7px; }
  .lf-link {
    background: none; border: none; padding: 0; cursor: pointer;
    font-family: 'DM Mono', monospace; font-size: 11px;
    color: var(--text-faint); transition: color 0.15s;
  }
  .lf-link:hover { color: var(--accent); }
  .lf-sep { font-size: 10px; color: var(--text-faint); }
  .lf-version { font-size: 10px; color: var(--text-faint); letter-spacing: 0.5px; margin-top: 1px; }

  /* ── app ── */
  .app { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }

  /* ── header ── */
  .header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 0 20px; height: 40px;
    border-bottom: 1px solid var(--border); flex-shrink: 0;
    background: var(--bg);
  }
  .hd-left { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; }
  .hd-brand {
    background: none; border: none; cursor: pointer; padding: 0;
    font-family: 'DM Mono', monospace; font-size: 14px; font-weight: 500;
    color: var(--text); letter-spacing: -0.3px; transition: color 0.2s;
  }
  .hd-brand:hover { color: var(--accent); }
  .hd-dot { color: var(--accent); }
  .hd-sep { color: var(--text-faint); font-size: 12px; }
  .hd-file { font-size: 11px; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hd-badge {
    font-size: 9px; padding: 1px 5px; border-radius: 10px; border: 1px solid;
    letter-spacing: 0.5px; flex-shrink: 0;
  }
  .badge-echo { border-color: var(--accent); color: var(--accent); opacity: 0.8; }
  .badge-mini { border-color: var(--blue); color: var(--blue); opacity: 0.8; }
  .hd-center { font-size: 11px; color: var(--text-faint); white-space: nowrap; }
  .hd-right { display: flex; align-items: center; }
  .hd-changed {
    font-size: 9px; color: var(--accent); border: 1px solid; border-color: var(--accent);
    border-radius: 10px; padding: 1px 7px; opacity: 0.8; letter-spacing: 0.3px;
  }

  /* ── body ── */
  .body { flex: 1; display: grid; grid-template-columns: 300px 1fr 300px; overflow: hidden; min-height: 0; }

  /* ── columns ── */
  .col { display: flex; flex-direction: column; overflow: hidden; min-height: 0; background: var(--bg); }
  .col-tree { border-right: 1px solid var(--border); }
  .col-tools { border-left: 1px solid var(--border); overflow-y: auto; }

  .col-label {
    padding: 12px 16px 6px;
    font-size: 10px; text-transform: uppercase; letter-spacing: 1.4px;
    color: var(--text-dim); flex-shrink: 0;
  }

  /* ── search ── */
  .search-wrap {
    position: relative; padding: 4px 12px 8px; flex-shrink: 0;
    border-bottom: 1px solid var(--border);
  }
  .search-icon {
    position: absolute; left: 20px; top: 50%; transform: translateY(-60%);
    font-size: 10px; color: var(--text-faint); pointer-events: none;
  }
  .search-input {
    width: 100%; background: transparent; border: none; border-bottom: 1px solid var(--border);
    padding: 4px 24px 4px 20px; font-size: 12px; color: var(--text);
    outline: none; transition: border-color 0.2s;
  }
  .search-input::placeholder { color: var(--text-faint); }
  .search-input:focus { border-bottom-color: var(--accent); }
  .search-clear {
    position: absolute; right: 14px; top: 50%; transform: translateY(-60%);
    background: none; border: none; color: var(--text-faint); cursor: pointer; font-size: 10px;
    transition: color 0.2s;
  }
  .search-clear:hover { color: var(--text); }
  .tree-empty { padding: 16px; font-size: 11px; color: var(--text-faint); }
  .tree-count { padding: 8px 16px 4px; font-size: 10px; color: var(--text-faint); letter-spacing: 0.5px; }
  .tree-row {
    border-top: 1px solid var(--border); padding: 7px 16px;
    cursor: pointer; font-size: 12px; color: var(--text-dim);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    transition: background 0.15s, color 0.15s;
  }
  .tree-row:hover { background: var(--surface2); color: var(--text); }
  .tree-row.selected { color: var(--accent); background: var(--accent-bg); }

  /* ── tree view styles ── */
  .tree-scroll { flex: 1; overflow-y: auto; min-height: 0; padding: 4px 0; }
  .tree-scroll :global(.tree-view) { font-size: 12px; color: var(--text-dim); }
  .tree-scroll :global(li) { list-style: none; }
  .tree-scroll :global(.leaf-node) {
    display: block; border-top: 1px solid var(--border); padding: 7px 16px;
    cursor: pointer; color: var(--text-dim); font-size: 12px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    transition: background 0.15s, color 0.15s;
  }
  .tree-scroll :global(.leaf-node:first-child) { border-top: none; }
  .tree-scroll :global(.leaf-node:hover) { background: var(--surface2); color: var(--text); }
  .tree-scroll :global(.leaf-node.selected) { color: var(--accent); background: var(--accent-bg); }
  .tree-scroll :global(.leaf-node.replaced) { color: var(--blue); }
  .tree-scroll :global(summary) {
    padding: 8px 16px 4px; cursor: pointer;
    font-size: 10px; text-transform: uppercase; letter-spacing: 1.4px;
    color: var(--text-dim); list-style: none; display: flex; align-items: center; gap: 6px;
    user-select: none; transition: color 0.15s;
  }
  .tree-scroll :global(summary:hover) { color: var(--text); }
  .tree-scroll :global(summary::marker), .tree-scroll :global(summary::-webkit-details-marker) { display: none; }
  .tree-scroll :global(summary::before) {
    content: '→'; font-size: 10px; transition: transform 0.15s;
    display: inline-block; width: 12px; color: var(--accent); flex-shrink: 0;
  }
  .tree-scroll :global(details[open] > summary::before) { transform: rotate(90deg); }
  .tree-scroll :global(details > ul) { padding-left: 10px; border-left: 1px solid var(--border); margin-left: 10px; }
  .tree-scroll :global(details > ul .leaf-node) { padding-left: 16px !important; }

  /* ── main col ── */
  .col-main {
    background: var(--bg); overflow: hidden; display: flex; flex-direction: column;
    position: relative; min-height: 0;
  }
  .col-main.drag-over { outline: 1px dashed var(--accent); outline-offset: -4px; }

  .view-bar {
    display: flex; align-items: center; gap: 8px; padding: 8px 16px;
    border-bottom: 1px solid var(--border); flex-shrink: 0;
  }
  .vb-btn {
    display: flex; align-items: center; gap: 6px; padding: 3px 0;
    background: none; border: none; border-bottom: 1px solid transparent;
    color: var(--text-dim); font-size: 11px; cursor: pointer;
    font-family: 'DM Mono', monospace; transition: color 0.15s, border-color 0.15s;
  }
  .vb-btn:hover { color: var(--text); }
  .vb-btn.active { color: var(--accent); border-bottom-color: var(--accent); }
  .vb-sep { width: 1px; height: 12px; background: var(--border); margin: 0 2px; }
  .cswatch {
    display: flex; align-items: center; gap: 5px; padding: 3px 0;
    border: none; border-bottom: 1px solid transparent; background: transparent;
    color: var(--text-dim); font-size: 11px; cursor: pointer;
    font-family: 'DM Mono', monospace; transition: color 0.15s, border-color 0.15s;
  }
  .cswatch:hover { color: var(--text); }
  .cswatch.active { color: var(--accent); border-bottom-color: var(--accent); }
  .cswatch-dot { width: 8px; height: 8px; border-radius: 50%; border: 1px solid var(--border2); flex-shrink: 0; }

  .panel-view { display: flex; flex-direction: column; height: 100%; overflow: hidden; }
  .panel-head {
    display: flex; align-items: baseline; gap: 12px; padding: 12px 20px;
    border-bottom: 1px solid var(--border); flex-shrink: 0;
  }
  .panel-title { font-size: 13px; font-weight: 500; color: var(--text); }
  .panel-meta { font-size: 11px; color: var(--text-dim); }
  .panel-scroll { flex: 1; overflow: auto; padding: 16px; min-height: 0; }
  .panel-scroll.no-pad { padding: 0; }

  .empty-view { flex: 1; display: flex; align-items: center; justify-content: center; gap: 8px; }
  .empty-arrow { color: var(--accent); font-size: 12px; }
  .empty-text { font-size: 12px; color: var(--text-faint); }

  /* ── tools col ── */
  .tg { padding: 12px 16px; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 5px; }
  .tg-footer { border-bottom: none; }
  .tg-save { border-top: 1px solid var(--border2); margin-top: auto; }
  .tg-label { font-size: 10px; text-transform: uppercase; letter-spacing: 1.4px; color: var(--text-dim); margin-bottom: 3px; }
  .tg-filename {
    font-size: 11px; color: var(--text-dim); padding: 5px 0;
    border-bottom: 1px solid var(--border); white-space: nowrap;
    overflow: hidden; text-overflow: ellipsis;
  }
  .tg-meta { display: flex; align-items: center; gap: 6px; padding-top: 2px; }
  .meta-link {
    background: none; border: none; padding: 0; cursor: pointer;
    font-family: 'DM Mono', monospace; font-size: 11px; color: var(--text-faint);
    transition: color 0.15s;
  }
  .meta-link:hover { color: var(--text-dim); }
  .meta-sep { color: var(--text-faint); font-size: 10px; }

  .tbtn {
    display: flex; align-items: center; gap: 8px; padding: 7px 0;
    background: none; border: none; border-bottom: 1px solid var(--border);
    color: var(--text-dim); font-size: 12px; cursor: pointer;
    font-family: 'DM Mono', monospace; text-align: left; width: 100%;
    transition: color 0.15s, border-color 0.15s;
  }
  .tbtn:hover:not(:disabled) { color: var(--text); border-bottom-color: var(--text-dim); }
  .tbtn:disabled { opacity: 0.3; cursor: not-allowed; }
  .tbtn i { width: 14px; text-align: center; flex-shrink: 0; color: var(--text-faint); transition: color 0.15s; }
  .tbtn:hover:not(:disabled) i { color: var(--accent); }
  .tbtn-accent { color: var(--accent); border-bottom-color: var(--accent); opacity: 0.9; }
  .tbtn-accent:hover:not(:disabled) { opacity: 1; }
  .tbtn-sm { font-size: 11px; justify-content: center; border: 1px solid var(--border); border-radius: 3px; padding: 5px 8px; }
  .tbtn-sm:hover:not(:disabled) { border-color: var(--text-dim); }
  .tbtn-save { font-size: 13px; padding: 10px 0; letter-spacing: 0.2px; }
  .menu-transition-option { display: grid; gap: 5px; }
  .menu-transition-option input { width: 100%; }

  .import-drop {
    border: 1px dashed var(--border); border-radius: 3px; padding: 8px 10px;
    font-size: 11px; color: var(--text-faint); text-align: center;
    transition: border-color 0.2s, color 0.2s, background 0.2s;
    cursor: default; user-select: none;
  }
  .import-drop.drag-over {
    border-color: var(--accent); color: var(--accent); background: var(--accent-bg);
  }

  /* ── modals ── */
  .modal-back {
    position: fixed; inset: 0; background: rgba(0,0,0,0.6);
    display: flex; align-items: center; justify-content: center; z-index: 10000;
  }
  .modal {
    background: var(--bg); border: 1px solid var(--border2);
    border-radius: 5px; width: 460px; max-height: 80vh;
    overflow: hidden; display: flex; flex-direction: column;
  }
  .modal-head {
    padding: 14px 20px; border-bottom: 1px solid var(--border);
    font-size: 10px; text-transform: uppercase; letter-spacing: 1.4px; color: var(--text-dim);
    flex-shrink: 0;
  }
  .modal-body { flex: 1; overflow-y: auto; padding: 20px; display: flex; flex-direction: column; gap: 14px; }
  .modal-foot {
    padding: 12px 20px; border-top: 1px solid var(--border);
    display: flex; justify-content: flex-end; flex-shrink: 0;
  }
  .mbtn {
    background: none; border: none; border-bottom: 1px solid var(--accent);
    color: var(--accent); font-family: 'DM Mono', monospace; font-size: 12px;
    padding: 3px 0; cursor: pointer; transition: opacity 0.15s;
  }
  .mbtn:hover { opacity: 0.7; }
  .mbtn-danger { color: var(--danger); border-bottom-color: var(--danger); }
  .confirm-msg { font-size: 12px; color: var(--text-dim); line-height: 1.65; }
  .confirm-msg code { font-family: 'DM Mono', monospace; font-size: 11px; color: var(--text); background: var(--surface2); padding: 1px 4px; border-radius: 3px; border: 1px solid var(--border); }
  .confirm-count { color: var(--accent); font-weight: 500; }

  /* install guide */
  .modal-devices { display: flex; gap: 10px; flex-wrap: wrap; }
  .device-pill { font-size: 11px; padding: 3px 8px; border-radius: 10px; border: 1px solid; }
  .echo-pill { border-color: var(--accent); color: var(--accent); opacity: 0.8; }
  .mini-pill { border-color: var(--blue); color: var(--blue); opacity: 0.8; }
  .device-pill code { font-family: 'DM Mono', monospace; font-size: 10px; }
  .modal-warn {
    font-size: 12px; color: var(--text-dim); padding: 8px 12px;
    border-left: 2px solid var(--accent);
  }
  .modal-warn strong { color: var(--text); }
  .modal-steps { display: flex; flex-direction: column; gap: 0; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
  .modal-step {
    display: flex; align-items: flex-start; gap: 12px; padding: 8px 0;
    border-bottom: 1px solid var(--border); font-size: 12px; color: var(--text-dim);
  }
  .modal-step:last-child { border-bottom: none; }
  .step-num {
    font-size: 10px; color: var(--text-faint); min-width: 16px;
    flex-shrink: 0; padding-top: 1px;
  }
  .modal-note { font-size: 11px; color: var(--text-faint); }

  /* about */
  .ab-title { font-size: 18px; font-weight: 500; color: var(--text); letter-spacing: -0.3px; }
  .ab-ver { font-size: 12px; color: var(--text-dim); font-weight: 400; margin-left: 8px; }
  .ab-desc { font-size: 12px; color: var(--text-dim); line-height: 1.65; }
  .ab-links { display: flex; flex-direction: column; gap: 0; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
  .ab-link {
    display: flex; align-items: center; gap: 12px; padding: 10px 0;
    border-bottom: 1px solid var(--border); text-decoration: none;
    color: var(--text-dim); transition: color 0.15s;
  }
  .ab-link:last-child { border-bottom: none; }
  .ab-link:hover { color: var(--accent); }
  .ab-link-kofi { border-color: var(--accent); opacity: 0.8; }
  .ab-link-kofi:hover { opacity: 1; border-color: var(--accent2); }
  .kofi-cup {
    width: 22px; height: 15px; flex-shrink: 0;
    animation: kofi-wiggle 3s infinite;
  }
  @keyframes kofi-wiggle {
    0%,60%,100% { transform: rotate(0) scale(1); }
    75%          { transform: rotate(0) scale(1.12); }
    80%          { transform: rotate(0) scale(1.1); }
    84%          { transform: rotate(-10deg) scale(1.1); }
    88%          { transform: rotate(10deg) scale(1.1); }
    92%          { transform: rotate(-10deg) scale(1.1); }
    96%          { transform: rotate(10deg) scale(1.1); }
  }
  .ab-link-title { font-size: 12px; color: var(--text); margin-bottom: 2px; }
  .ab-link:hover .ab-link-title { color: var(--accent); }
  .ab-link-sub { font-size: 10px; color: var(--text-faint); }
</style>
