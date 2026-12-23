/** Build the Blob for an SVG string. Factored out so it's testable headlessly. */
export function svgBlob(svg: string): Blob {
  return new Blob([svg], { type: 'image/svg+xml' });
}

/** Trigger a browser download of a Blob via a temporary <a download>. */
function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  // Append before click: some WebViews (iOS Safari) ignore a detached anchor.
  // Defer the revoke a tick: revoking synchronously can kill the blob before
  // Safari finishes the download handoff.
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 0);
}

/** Download the rendered mosaic as a standalone .svg file. */
export function downloadSvg(svg: string, filename = 'iconizer.svg'): void {
  downloadBlob(svgBlob(svg), filename);
}

/** Pull "0 0 W H" or width/height off the root <svg> tag. Plain regex — the
 *  string is our own render() output, not arbitrary SVG. */
function svgSize(svg: string): { w: number; h: number } {
  const w = svg.match(/<svg[^>]*\bwidth="([\d.]+)"/)?.[1];
  const h = svg.match(/<svg[^>]*\bheight="([\d.]+)"/)?.[1];
  return { w: Number(w) || 0, h: Number(h) || 0 };
}

// The SVG's nominal size is small (cols*16 ≈ 512px), but it's VECTOR — it
// rasterizes crisp at any size. So exports target an absolute base resolution
// instead of the tiny native size, keeping aspect ratio. scale multiplies it.
const PNG_BASE = 1500; // sharp default for PNG/SVG (the longest side)
const GIF_BASE = 720; // capped so animated GIFs stay shareable in size
// iOS Safari blanks/nulls a canvas past ~4096px per side (and ~16.7M px total).
// Clamp the longest side here so a high scale (1500×4 = 6000) doesn't produce a
// blank export. Conservative enough to also cover the area cap for any ratio.
const MAX_SIDE = 4096;

// GIF needs its OWN, much tighter ceiling, for a different reason than MAX_SIDE:
// the limit is memory across frames, not one canvas. gif.js keeps every frame's
// raw RGBA alive on the main thread for the whole encode (its `frames` array is
// never freed), and postMessage CLONES a second full copy into each busy worker,
// which holds an RGB and an indexed buffer beside it. Peak lands around
// frames*px*4 + workers*px*8, and workers scales with core count, so a 2880px
// square at 20 frames reaches the better part of 2GB. Measured on the 4× setting:
// the export simply never finished. 1440 keeps the worst case near 500MB, and it
// is the largest value that leaves 1× and 2× exactly as they were.
const MAX_GIF_SIDE = 1440;

/** Export pixel dimensions: scale the SVG to `base` on its longest side (× scale),
 *  preserving aspect ratio, then clamp. `maxSide` is an optional per-format ceiling;
 *  MAX_SIDE applies on top of it regardless, so no caller can widen its way past the
 *  mobile canvas limit. */
export function exportSize(svg: string, base: number, scale: number, maxSide = MAX_SIDE): { w: number; h: number } {
  const { w, h } = svgSize(svg);
  const k = Math.min(base * scale, maxSide, MAX_SIDE) / Math.max(w, h);
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

/** The GIF path's size policy in one place: base 720 per scale step, capped at
 *  MAX_GIF_SIDE. Named (rather than passing both constants at the call site) so
 *  there is exactly one thing that can forget the cap, and so a self-check can
 *  assert the real policy instead of "a cap I passed in was applied". */
export const gifExportSize = (svg: string, scale: number) =>
  exportSize(svg, GIF_BASE, scale, MAX_GIF_SIDE);

/** A 2d context with high-quality image smoothing (the default is "low").
 *  `readback`=true sets willReadFrequently so repeated getImageData (the GIF
 *  frame loop) uses the CPU-backed canvas path instead of round-tripping the GPU. */
function hqContext(canvas: HTMLCanvasElement, readback = false): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', readback ? { willReadFrequently: true } : undefined);
  if (!ctx) throw new Error('2d canvas context unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

/** Decode one SVG string to an <img> (the expensive, parallelizable step). The
 *  caller owns the returned object URL until the image is drawn — revoke after. */
function decodeSvg(svg: string): { img: HTMLImageElement; url: string; done: Promise<void> } {
  const url = URL.createObjectURL(svgBlob(svg));
  const img = new Image();
  img.src = url;
  return { img, url, done: img.decode() };
}

/**
 * Rasterize the SVG to PNG via canvas and download it.
 * Invariant: output PNG size = svg size * scale.
 *
 * ponytail: PNG export verified manually (depends on real browser canvas).
 * Not unit-tested — jsdom has no canvas and a polyfill isn't worth a dep.
 */
export async function renderPngBlob(svg: string, scale = 1): Promise<Blob> {
  const { w, h } = exportSize(svg, PNG_BASE, scale); // sharp absolute resolution
  const url = URL.createObjectURL(svgBlob(svg));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = hqContext(canvas);
    // ponytail: never taints — our render() SVG is fully self-contained (inline
    // symbol/use, no external image/font/CSS refs). If a later phase lets SVGs
    // pull external fonts/images, toBlob() can throw SecurityError; inline them then.
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    return await new Promise((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Rasterize the SVG to PNG and download it. */
export async function downloadPng(svg: string, scale = 1, filename = 'iconizer.png'): Promise<void> {
  downloadBlob(await renderPngBlob(svg, scale), filename);
}

/** Whether copy-image-to-clipboard is supported (ClipboardItem + clipboard.write).
 *  Safari/Firefox gating varies, so the UI feature-detects with this. */
export const canCopyImage = (): boolean =>
  typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;

/** Copy the rendered mosaic to the clipboard as a PNG — the clean image itself,
 *  none of the CRT chrome (scanlines/bezel are CSS on the wrapper, never in the
 *  SVG). Same rasterize as the PNG download, ending in clipboard.write. */
export async function copyPng(svg: string, scale = 1): Promise<void> {
  const blob = await renderPngBlob(svg, scale);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

/** The CSS `.motion{...}` body that freezes the animation at phase p (0..1).
 *  `transform-box:fill-box; transform-origin:center` makes it pivot IN PLACE even
 *  in a static SVG image (verified). One rule covers ALL cells -> O(1) per frame,
 *  no per-element work. Math mirrors motion.ts's keyframes + ease-in-out. */
function motionRuleAt(motion: string, p: number, amp = 1): string {
  const pivot = 'transform-box:fill-box;transform-origin:center';
  const ease = (x: number) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
  const tri = ease(1 - Math.abs(1 - 2 * p)); // 0->1->0 eased (symmetric keyframes)
  // amp scales the amplitude motions (react-to-image); spin/shimmer ignore it,
  // mirroring motion.ts's var(--amp,1) folded into the same magnitudes.
  switch (motion) {
    case 'spin': return `transform:rotate(${(360 * p).toFixed(1)}deg);${pivot}`;
    case 'wiggle': return `transform:rotate(${(-6 + 12 * tri) * amp}deg);${pivot}`;
    case 'swing': return `transform:rotate(${(-12 + 24 * tri) * amp}deg);transform-box:fill-box;transform-origin:top center`;
    case 'pulse': return `transform:scale(${(1 + 0.2 * tri * amp).toFixed(3)});${pivot}`;
    case 'bob': return `transform:translateY(${(-30 * tri * amp).toFixed(1)}%);${pivot}`;
    case 'shimmer': return `opacity:${(1 - 0.6 * tri).toFixed(3)}`;
    // shake: a circular jitter (x = -8%..8%, y = -6%..6%) that loops seamlessly; reads
    // as the same nervous shake as motion.ts's 4-step keyframes, amplitude-scaled.
    case 'shake': {
      const a = 2 * Math.PI * p;
      return `transform:translate(${(-8 * Math.cos(a) * amp).toFixed(1)}%,${(6 * Math.sin(a) * amp).toFixed(1)}%) rotate(${(2 * Math.sin(a) * amp).toFixed(2)}deg);${pivot}`;
    }
    // flip/huecycle are LINEAR (continuous), so use p directly, not the eased tri.
    case 'flip': return `transform:perspective(220px) rotateY(${(360 * p).toFixed(1)}deg);${pivot}`;
    case 'huecycle': return `filter:hue-rotate(${(360 * p).toFixed(1)}deg)`; // O(1): one filter rule, all cells
    default: return '';
  }
}

/**
 * Export the ANIMATED mosaic as a looping .gif.
 *
 * Fast path: for each frame, replace the live `.motion{animation:...}` rule in the
 * SVG's <style> with a STATIC `.motion{transform:<phase>}` rule and rasterize. A
 * single CSS rule freezes ALL cells at that phase — O(1) per frame, not O(cells).
 * (The earlier per-element approach forced a getComputedStyle reflow per cell per
 * frame -> hung at 1000+ cells.) transform-box:fill-box pivots in place even in a
 * static SVG image (verified). N frames over one cycle -> seamless loop.
 *
 * @param motion the active motion key; @param periodSec the cycle length.
 * @param page colour painted behind every frame. The encoder has no transparency, so
 *   see-through pixels (cutout holes, uneven block edges) would come out black.
 * @param signal aborting it rejects at once and downloads nothing.
 * @param onProgress called with 0..1 after every frame drawn, then every frame encoded.
 * ponytail: gif.js is the one runtime dep; hand-rolling GIF89a/LZW isn't worth it.
 */
export async function downloadGif(
  svg: string, motion: string, periodSec: number, page: string,
  signal: AbortSignal, onProgress: (done: number) => void, scale = 1, frames = 20, filename = 'iconizer.gif',
): Promise<void> {
  // Raced against each slow step, so a cancel never waits for the frame in hand.
  const cancelled = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('gif export cancelled')), { once: true });
  });
  cancelled.catch(() => {}); // it may fire between two races, when nobody is listening
  let stuck: ReturnType<typeof setTimeout> | undefined;
  const DRAW_SHARE = 0.6; // drawing takes a little over half the time, encoding the rest
  // GIF caps at a smaller base than PNG so animated files stay shareable, and at a
  // smaller SIDE because every frame is held in memory at once (see MAX_GIF_SIDE).
  // ponytail: past 2× the cap binds, so the scale select's 4× yields the same GIF
  // as 2×. Accepted: the alternative today is an export that never returns. The
  // upgrade path is a per-format scale control, or a size readout in the save menu.
  const { w: W, h: H } = gifExportSize(svg, scale);
  const delayMs = Math.max(20, Math.round((periodSec * 1000) / frames));

  // gif.js worker inlined via ?raw -> blob URL (works in dev and build; ?url+fetch
  // failed in dev and hung render forever).
  const [{ default: GIF }, { default: workerSrc }] = await Promise.all([
    import('gif.js'),
    import('gif.js/dist/gif.worker.js?raw'),
  ]);
  const workerBlobUrl = URL.createObjectURL(new Blob([workerSrc], { type: 'application/javascript' }));
  // The LZW encode is the dominant cost (~3s of a ~5s export) and gif.js shards
  // it one-frame-per-worker. Scale workers with cores (was a fixed 2), capped at
  // the frame count and leaving a core for the main thread. quality: lower=better.
  const workers = Math.max(2, Math.min(frames, (navigator.hardwareConcurrency || 4) - 1));
  const gif = new GIF({ workers, quality: 5, width: W, height: H, workerScript: workerBlobUrl, repeat: 0 });

  // Drop the live <style> (its animation/reduce-motion rules are inert in a static
  // image and would conflict). We bake a PER-CELL static transform instead — each
  // motion element carries its own `animation-delay` (the stagger), so it must be
  // frozen at ITS phase, not a global one, or the GIF loses the ripple/wave look.
  const styleStripped = svg.replace(/<style>.*?<\/style>/s, '');
  // matches a motion element's class attr + its optional inline style (which may hold
  // animation-delay, --amp, or both); we parse the delay + amp out of the captured text.
  const motionElRe = /class="motion"(?:\s+style="([^"]*)")?/g;
  const period = periodSec;

  // Split the markup ONCE. Only a cell's PHASE changes between frames; the text
  // between motion elements, and each cell's delay and amp, are the same for all
  // of them. Re-running the regex over the whole (multi-megabyte) string 20 times,
  // re-parsing every cell's style attribute each pass, froze the UI for hundreds
  // of milliseconds on a big grid before a single frame was drawn.
  const statics: string[] = []; // text before each motion element, then the tail
  const delays: number[] = [];
  const amps: number[] = [];
  let cut = 0, m: RegExpExecArray | null;
  while ((m = motionElRe.exec(styleStripped)) !== null) {
    statics.push(styleStripped.slice(cut, m.index));
    cut = m.index + m[0].length;
    const styleStr = m[1] as string | undefined;
    const delayM = styleStr ? /animation-delay:([\d.-]+)s/.exec(styleStr) : null;
    const ampM = styleStr ? /--amp:([\d.-]+)/.exec(styleStr) : null;
    delays.push(delayM ? parseFloat(delayM[1]) : 0);
    amps.push(ampM ? parseFloat(ampM[1]) : 1);
  }
  statics.push(styleStripped.slice(cut));

  const frameSvgAt = (i: number) => {
    const t = (period * i) / frames; // global time within one cycle
    // Cells that share a phase share a rule, and with stagger off EVERY cell does,
    // so remember the last one rather than re-deriving the same string per cell.
    let lastP = NaN, lastAmp = NaN, lastRule = '';
    let out = statics[0];
    for (let c = 0; c < delays.length; c++) {
      // CSS: effective phase = ((t - delay) / period) wrapped to [0,1).
      let p = ((t - delays[c]) / period) % 1;
      if (p < 0) p += 1;
      const amp = amps[c];
      if (p !== lastP || amp !== lastAmp) {
        lastP = p; lastAmp = amp;
        lastRule = motionRuleAt(motion, p, amp);
      }
      // bake this cell's transform inline; class removed so nothing re-animates.
      out += `style="${lastRule}"` + statics[c + 1];
    }
    return out;
  };

  try {
    // Draw each frame on ONE reused readback canvas (no 20 separate canvas
    // allocations; willReadFrequently makes the per-frame getImageData a CPU read,
    // not a GPU round-trip). Decode SERIALLY — decoding all frames at once makes
    // Image.decode() reject (EncodingError) under Chrome's concurrent-decode limit.
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = hqContext(canvas, /* readback */ true);
    for (let i = 0; i < frames; i++) {
      const { img, url, done } = decodeSvg(frameSvgAt(i));
      try {
        await Promise.race([done, cancelled]);
        ctx.fillStyle = page;
        ctx.fillRect(0, 0, W, H);
        ctx.drawImage(img, 0, 0, W, H);
      } finally {
        URL.revokeObjectURL(url);
      }
      gif.addFrame(ctx.getImageData(0, 0, W, H), { delay: delayMs });
      onProgress(DRAW_SHARE * (i + 1) / frames);
    }
    const encoded = new Promise<Blob>((resolve, reject) => {
      gif.on('finished', resolve);
      // Give up only when no frame has finished for 30s: a slow encode is fine, a
      // stuck one is not. render() reports 0 straight away, which starts the clock.
      gif.on('progress', (p) => {
        clearTimeout(stuck);
        stuck = setTimeout(() => reject(new Error('gif encode stuck')), 30000);
        onProgress(DRAW_SHARE + (1 - DRAW_SHARE) * Number(p));
      });
      gif.on('abort', () => reject(new Error('gif encode aborted')));
      gif.render();
    });
    downloadBlob(await Promise.race([encoded, cancelled]), filename);
  } finally {
    // done, cancelled or failed: leave no timer or worker behind
    clearTimeout(stuck);
    gif.abort();
    gif.freeWorkers.forEach((w) => w.terminate());
    URL.revokeObjectURL(workerBlobUrl);
  }
}
