# Manual / Browser Tests

The automated `npm test` suite covers the pure cores (`averageCells`,
`transformColor`, `render`/`emitCell`, `svgBlob`). It CANNOT cover anything that
needs a real browser: canvas rasterization, file download, and "does it actually
look right" visual checks. Those live here as a re-runnable checklist.

Run these after any change that touches sampling, rendering, tinting, or export —
the unit tests passing is necessary but not sufficient. Check the box in your head,
not in the file (keep this doc clean for the next run).

How to run: `npm run dev`, open the local URL, use a real image + a real SVG.
Keep a solid-color icon (e.g. a Font Awesome `*-solid.svg`) AND a `currentColor`
icon on hand — they exercise different tint paths.

## Why these exist (don't delete the ones that caught real bugs)

Each check below either caught a real bug or guards the brief's central risk.
Annotated so nobody prunes them as "obvious":

- **B2** caught the solid-dark-icon silent failure (filter mode left black icons
  black). This is the "is it even generating?" class of bug — looks broken, no error.
- **B3-PNG** guards the brief's central export risk: canvas tainting -> toBlob
  SecurityError. Self-contained SVG never taints, but a future external-font/image
  feature would break it silently.

---

## Phase 1 — Sampling (`sample.ts`)

- **S1** Upload an image AND an SVG (nothing renders until both are present).
  Properties, from the CRT right-click menu or the Start menu, reports
  `Cells: N (cols x rows)` where N = cols × rows for the image's aspect ratio.
  Honeycomb reports about 15% more rows than grid for the same picture, because its
  rows sit closer together.
  No console errors. (Nothing logs to the console any more; the count moved
  into the UI.)
- **S1b (layout proportions)** Switch grid, brick, honeycomb on a photo with a circle
  in it: the circle stays round and the picture keeps its shape in all three.
- **S2 (transparency)** Upload a PNG with transparency. Set the canvas background
  to white FIRST: the default `#0d120d` is itself near black, so the check cannot
  otherwise tell the fixed behaviour from the bug it guards. Cells over transparent
  areas then read as the `background` color, NOT black. This is the b635034 fix:
  transparent art must not bias dark.

## Phase 2 — Render + tint (`render.ts`)

- **R1** Upload image + SVG. Mosaic renders. Blank before BOTH are present is by
  design — confirm it's blank-by-design, not blank-by-bug (no console errors).
- **R2 (solid-color icon)** Use a SOLID-color icon (e.g. Font Awesome
  `*-solid.svg`, baked `fill="#000"`). Mosaic is full-color, NOT all-black.
  ← This is B2: the regression that reads as "not generating."
- **R3 (currentColor icon)** Swap in a `currentColor` icon. It tints exactly like
  R2's did: `makeTintable` rewrites any hardcoded fill to `currentColor`, so both
  icon classes run the one tint path and neither silently refuses to tint. (There
  is no tint-MODE setting; the old filter/fill split is gone.)
- **R4 (fine grid)** At a fine grid (e.g. 50+ cols) the mosaic still renders
  quickly. Tinting is `fill=`/`color=` only, so the renderer emits no `<filter>`
  anywhere: an SVG filter per cell re-rasterized on every animation frame and was
  removed. Live mode emits no `<defs>` of its own either; the `<symbol>` block
  appears only in the exported file, one per uploaded icon however many cells
  there are. Any `<defs>`/`<filter>` you do see came from the uploaded icon.
- **R5 (cols slider)** Dragging cols re-renders live, smoothly (debounced).
- **R6 (sizeByBrightness)** Toggle on: icon sizes visibly vary by cell tone. The
  ramp should read evenly (area-linear) — no "all thin, then suddenly big" cliff.
- **R6a (rotate by brightness)** rotate → 'by brightness': icons form an
  orientation field — dark and light cells lean by different amounts. Best with a
  directional icon (arrow/slash). Crank degrees to 360 for a tone pinwheel.
- **R6b (rotate jitter)** rotate → 'random jitter': icons scatter at varied tilts,
  but the pattern is STABLE across re-renders (deterministic, not reshuffling on
  every slider nudge). 'fixed' tilts all icons identically.
- **R6c (rotation pivots in place)** Every rotated icon spins around its OWN centre
  and stays inside roughly its cell — it must NOT fling toward the canvas origin.
- **R6d (rotation × motion × layered)** With a motion (e.g. bob) AND/OR layered
  mode on, the static tilt still holds while the cell animates/splits — rotation
  composes, it doesn't fight the spin or break the channel-split blend.
- **R6e (fadeByBrightness)** Toggle on: icon opacity ramps by tone; min/max set the
  faintest/most-solid cells. In LAYERED mode the whole channel-split stack fades as
  one (the colors stay correct, just lighter) — no muddy/clipped blend.
- **R7 (background)** Change the background color input: the mosaic's backdrop AND
  the sampling composite both follow it (sample <-> display match).
  NOTE: in LAYERED mode it drives NEITHER backdrop. render() forces the page rect
  white for the subtractive styles (cmy/cmyk/ryb/halftone) and black for the
  additive ones (rgb/anaglyph), because that colour is the blend identity the inks
  resolve against; a tinted page would skew every cell's hue. There is no per-cell
  backing rect any more either. What `background` still does in layered mode is set
  the colour transparent source pixels are flattened onto in `sample()`, which is a
  real input to the ink math. See the batch-04 appends. Test the "behind the icons"
  part in SOLID mode only.

## Phase 3 — Export (`export.ts`)

- **E1 (SVG download)** Click Download SVG. File downloads, opens correctly in a
  browser/editor, looks like the on-screen mosaic. Zero console errors.
- **E2 (PNG size invariant)** Download PNG at 1x/2x/4x. The longest side is an
  ABSOLUTE base, not the SVG's own size: 1500 / 3000 / 4096 px (4x hits the
  `MAX_SIDE` clamp), aspect ratio preserved. ← guards the `exportSize` policy in
  `export.ts`. The brief's older "svg size × scale" wording predates `PNG_BASE`.
- **E3 (PNG no-taint)** PNG download succeeds and yields a valid `image/png`
  (toBlob did not throw SecurityError). ← B3-PNG, the central export risk. If this
  ever fails, an external resource crept into the SVG — check for external
  fonts/images, not the export code.
- **E4 (buttons gated)** All three export rows (SVG/PNG/GIF) are disabled until a
  render exists, and GIF stays disabled unless a motion is selected. Export never
  triggers a re-render: `exportSvg()` builds the `<symbol>`+`<use>` form on demand
  from the current grid, so there is no cached copy that can go stale.
- **E5 (GIF size cap)** Download GIF at 1x/2x/4x. Longest side is 720 / 1440 / 1440.
  4x matching 2x is deliberate: `MAX_GIF_SIDE` caps the GIF path only, because every
  frame is held as raw RGBA until the encode finishes and 2880px never completed
  (measured past a 300s timeout with no file). If you are tempted to "fix" 4x, read
  the comment above `MAX_GIF_SIDE` first. E2's base × scale sizing is PNG only.
- **E6 (GIF background)** With motion on, download a GIF with cutout set, then one at
  40 columns, honeycomb, 2x2 blocks. Holes and edges show the canvas background, not
  black. (Layered modes use white or black, like the screen.) A cutout PNG keeps its
  holes transparent.
- **E7 (GIF progress and cancel)** While a GIF is made, the top bar counts up and the
  GIF row reads "Cancel GIF". Cancelling frees the app at once and downloads nothing;
  a second export right after works. Turning motion off meanwhile keeps the cancel
  button usable.
  A slow encode runs as long as it needs; it fails only when no frame has finished
  for 30 seconds.

## Phase 4 — Layered quasi-RGB (`render.ts`) — checks for when it lands

- **L1** Toggle layered on: look switches from flat tint to the CMY stack. Off ==
  byte-for-byte the Phase 2 solid-tint look (no regression).
- **L2 (the color check)** A mid-tone photo renders as recognizable color, NOT
  greyscale/black. If grey, the multiply mechanism is broken — layers use
  `mix-blend-mode:multiply` with channel strength baked into `color=` (NOT `fill=`;
  icons are currentColor) inside a per-cell `isolation:isolate` group over white.
  See batch-04 append. (Measure: a cell should match its source color within ~2/255.)
- **L3 (near-white)** A near-white region -> inks near-white -> multiply barely
  darkens -> light cells. A dark region -> all channels subtracted -> near-black.
- **L4 (offset slider)** Offset > 0 produces the chromatic-aberration shimmer.
  Layered starts at offset 2, so turning it on visibly separates the inks. At
  offset 0 every ink stacks at full size: CMY and CMYK then look the same as solid
  colour, which is correct and not a broken toggle.
- **L4b (subtractive colour)** Red, green, blue and dark areas stay recognizable in
  CMY, CMYK and halftone at offset 0 to 2. RYB is approximate (blues lean green,
  shadows lean olive), but red must stay red and yellow must stay yellow.
- **L5 (layerCount)** 2 vs 3 inks visibly differ.

## Phase 5 — Color schemes — checks for when it lands

- **C1** Each scheme (grayscale/invert/sepia/threshold/hue/posterize/duotone/
  tritone/gradient/palette) visibly changes the mosaic, in BOTH tint and layered
  modes (schemes sit upstream of both).
- **C2** Scheme `none` == prior look unchanged.
- **C3** Each scheme's disclosure inset shows/hides as its option is picked, and
  its knobs live-update the render: threshold cutoff, hue degrees, tritone's 3
  swatches, palette preset (Game Boy/CGA×2/EGA/C64/PICO-8/ZX/MSX/Teletext/amber/
  green/1-bit) vs custom 3-color, gradient preset (vaporwave/sunset/fire/ice/
  rainbow/Game Boy/matrix/mono) vs custom 4-stop.
- **C4 (preset snap)** Picking a palette preset collapses the image onto that
  machine's swatches only — e.g. Game Boy yields four greens, nothing else.
  Distinct from the `duotone` scheme (a SMOOTH 2-tone ramp over the same greens):
  duotone = infinite blended shades, palette Game Boy = 4 hard steps.
- **C4a (gradient map)** A gradient preset remaps tone onto a SMOOTH ramp:
  shadows take the first stop, highlights the last, midtones the in-between
  colors. Vaporwave on a face = dark purple shadows → cyan/cream highlights.
  Contrast with palette (hard snap) and tritone (only 3 stops).
- **C5 (permalink round-trip)** Set each new scheme, reload from the URL hash:
  the same scheme + knob values restore; a known palette/gradient preset restores
  as the named preset (not as 'custom').
- **C6 (adjust panel)** brightness/contrast/saturation/temperature each visibly
  shift the mosaic and STACK with the chosen scheme (they run before it). All at
  neutral (1/1/1/0) == no change. Saturation 0 == grey regardless of scheme.
- **C7 (solarize / channelswap)** solarize flips highlights above the cutoff
  (eerie tone reversal); channel swap orders (RBG…BGR) each recolor instantly.
- **C8 (dither)** With a QUANTISING scheme (threshold / posterize / palette),
  toggling dither breaks flat bands into the retro cross-hatch; strength scales
  the grain. With a non-quantising scheme (e.g. duotone) it has ~no effect — by
  design (hint says so). Dither pattern is stable across re-renders.
- **C9 (gradient overlay)** Pick a direction (h/v/diag/radial): a gradient wash
  blends across the WHOLE grid, independent of image content. blend mix/multiply/
  screen differ; strength 0 == off. radial centers the ramp. Confirm it composes
  over a scheme AND in layered mode (overlay runs last, on the cell color).
- **C10 (overlay permalink)** Overlay dir/preset/blend/strength round-trip via
  the URL hash.

## Phase 6 — Deploy — checks for when it lands

- **D1 (the blank-page killer)** After deploy, `https://zntznt.github.io/iconizer/`
  loads the app — NOT a blank page. Blank + asset 404s in console == `base`
  mismatch. This is the #1 Pages failure.
- **D2** Full upload -> render -> export flow works on the live URL, not just local.

## Phase 7 — Motion (`motion.ts`)

- **M1 (THE gotcha — pivot in place)** Set motion=spin. Icons rotate IN PLACE, do
  NOT fling across the canvas in a big arc. If they fly off, `transform-box:fill-box`
  is missing. Verify by measuring: a `.motion` element's screen-center stays fixed
  across animation frames (builder confirmed center {33,318} steady mid-spin).
- **M2 (ripple, not buzz)** staggerMode=ripple: a wave visibly rolls diagonally
  across the mosaic — not a uniform vibration. `none` == all in phase.
- **M3 (export survives — the free win)** Export an animated SVG, open the
  downloaded `.svg` in a fresh browser tab — STILL animated. The `<style>`/`@keyframes`
  is inside the file. This is the payoff for choosing CSS over a JS loop; don't lose it.
- **M4 (layered moves as a unit, stays COLOURED)** layered + motion: the CMY stack
  moves together AND stays in colour — it must NOT go black (that was the bug). The
  motion class is on an OUTER `<g class="motion">` that wraps the static
  `<g style="isolation:isolate">` blend group; the blended group is never animated.
  Verify: pick an animated cell, confirm it renders its source colour (±2/255), not
  black. NOTE: settings changes are debounced — wait a beat before querying the DOM.
- **M4b (perf — was janky)** layered + motion at a fine grid stays smooth (~60fps).
  If it janks, the blend is being re-computed per frame — check the blend group is
  static and only the outer `<g>` carries the transform.
- **M5 (reduce-motion)** OS reduce-motion ON (System Settings > Accessibility >
  Display > Reduce motion) -> mosaic is static. The guard is always emitted when
  motion is active; this confirms it's honored.
- **M6 (perf)** Fine grid (50+ cols, thousands of `<use>`) animates smoothly
  (~60fps). If it janks: `will-change:transform` on `.motion` is the first lever,
  capping animated cell count the fallback. ponytail the ceiling if hit.

## Phase 7b — REMOVED

Per-layer 'apart' CMY motion was built then removed (commit 3f139a8) — animating
individual CMY layers breaks the multiply blend (black-out + jank). The MB1-MB6
checks that were here are deleted. Layered motion is covered by M4/M4b above
(animates as one unit, stays coloured, stays smooth).

## Demo path (`demo.ts` + drop-well buttons)

Browser-only (canvas + DOMParser), so no unit tests — re-run after touching the
drop-well, `demo.ts`, or the load pipeline:

- **D1 (one click)** Fresh load -> "PLAY DEMO" -> a mosaic renders immediately
  (test card bars + ramp in hearts), windows cascade in, header says
  "testcard (built-in)". No file picker should open from the button click.
- **D2 (starters)** Fresh load -> upload an image -> stage 2 shows ♥ ★ ⚡ -> each
  adds an icon + renders; clicking a starter must NOT open the file picker.
- **D2b (stays windowed)** The demo and starter buttons sit inside the clickable
  screen. Clicking one, or pressing Enter / Space on it, must render WITHOUT
  maximizing. Clicking the mosaic afterwards still maximizes, Esc restores.
- **D2c (idle layout)** Fresh load at 1440, 800x600 and 390 wide: the invader and
  the demo button sit fully inside the screen, the webring is no wider than the
  page, and nothing scrolls.
- **D2d (Start menu)** All four hold checkboxes and their emoji sit inside the menu
  at desktop and phone widths. "My Pic (See?)" opens Properties by click, Enter and
  Space.
- **D2e (phone taskbar)** At 360 to 430 wide the taskbar shows all five window
  buttons as emoji without scrolling, and a screen reader still reads their names.
  At 320 the strip scrolls sideways.
- **D2f (taskbar tap)** On a phone, scroll to the top and tap a taskbar button: the
  page scrolls to that window. Tap again: it minimizes. Tap again: it comes back in
  view. With the screen maximized over the windows, a tap closes it and shows the
  window. On a desktop, a visible window still minimizes on the first click.
- **D2g (dialogs hold focus)** Open Properties, then the heavy combo warning: Tab
  and Shift+Tab never land on a page control behind the dialog. In Properties, OK, ×
  (click or Enter), Esc and the backdrop all close it, and focus returns to Start or
  to the screen, whichever opened it. Afterwards every control works again.
- **D2h (sideways phone)** Fresh load at 844x390 and 568x320: the whole start screen
  shows above the taskbar with no scrolling, before and after picking a picture. The
  webring is hidden there and comes back with the first mosaic.
- **D3 (still swappable)** After the demo, uploading a real image replaces the
  test card (resample path), and added SVGs join the built-in heart in the list.
- **D4 (ramp packs)** PLAY DEMO -> each ramp button (moon/signal/shades) replaces
  the icon list with the ordered pack and re-renders; on the test card's ramp
  strip the phases/bars/shades must run dense (dark) -> sparse (light).
- **D5 (3D poster)** PLAY DEMO -> "3D POSTER MODE" -> red/cyan ghost pairs at
  offset 2, controls sync (layered on, style anaglyph); with motion already on,
  the heavy-combo modal must appear first. Focus lands on the cancel button;
  Esc, × and cancel all close it, change nothing, and return focus.
- **D6 (mirror mode)** MIRROR MODE -> browser asks for camera -> the mosaic is
  you, live (~7fps), horizontally flipped like a mirror; STOP freezes the last
  frame and sliders/exports work on it. Deny the camera -> "NO SIGNAL" in the
  status bar, no crash. (Automated checks used a captureStream stub; the real
  permission prompt + camera path needs a human once.)
