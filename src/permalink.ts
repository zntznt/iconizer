import { defaults, type Settings } from './settings.ts';
import { PALETTES, GRADIENTS, NEUTRAL_ADJUST, type Scheme } from './color.ts';
import type { Motion, StaggerMode } from './motion.ts';

/**
 * Settings <-> URL hash. JSON + base64, schema-free: new settings serialize
 * automatically, and parse merges over `defaults` so old links missing a newer
 * field still load (the field just takes its default). The image/icons are NOT
 * encoded (too big) — a shared link reopens the controls; the recipient adds
 * their own image.
 */
export function encodeSettings(s: Settings): string {
  // btoa needs latin1; settings are all ASCII (numbers, hex, enum strings).
  return btoa(JSON.stringify(s));
}

export function decodeSettings(hash: string): Settings | null {
  const raw = hash.replace(/^#/, '');
  if (!raw) return null;
  try {
    // ponytail: a cast, not validation. A hand-crafted hash with wrong field
    // types gets through; fine for a toy permalink, schema-check if it bites.
    const parsed = JSON.parse(atob(raw)) as Partial<Settings>;
    return { ...defaults, ...parsed }; // forward/backward compatible
  } catch {
    return null; // garbage hash -> ignore, use defaults
  }
}

/** Write the current settings into location.hash without adding history entries. */
export function syncUrl(s: Settings): void {
  history.replaceState(null, '', `#${encodeSettings(s)}`);
}

/** Read settings from the current URL hash, or null if absent/invalid. */
export function settingsFromUrl(): Settings | null {
  return decodeSettings(location.hash);
}

// --- "Surprise me" ---------------------------------------------------------

const MOTIONS: Motion[] = ['none', 'wiggle', 'swing', 'spin', 'pulse', 'bob', 'shimmer', 'shake', 'flip', 'huecycle'];
const STAGGERS: StaggerMode[] = ['none', 'ripple', 'radial', 'sweep', 'brightness', 'random'];
const LAYER_STYLES = ['cmy', 'cmyk', 'ryb', 'rgb', 'anaglyph', 'halftone'] as const;
const SCHEMES = ['none', 'grayscale', 'invert', 'sepia', 'threshold', 'hue',
  'posterize', 'duotone', 'tritone', 'gradient', 'solarize', 'channelswap', 'palette'] as const;
const PALETTE_NAMES = Object.keys(PALETTES);
const GRADIENT_NAMES = Object.keys(GRADIENTS);
const SWAP_ORDERS = ['rbg', 'grb', 'gbr', 'brg', 'bgr'] as const;
const randHex = (pick: (n: number) => number) =>
  '#' + [0, 0, 0].map(() => pick(256).toString(16).padStart(2, '0')).join('');

/**
 * A random-but-sensible Settings. `rnd` is an injectable [0,1) source so this is
 * testable deterministically (defaults to Math.random in the browser).
 */
export function rollRandom(rnd: () => number = Math.random): Settings {
  const pick = (n: number) => Math.floor(rnd() * n);
  const choose = <T>(arr: readonly T[]): T => arr[pick(arr.length)];

  let scheme: Scheme;
  const kind = choose(SCHEMES);
  if (kind === 'posterize') scheme = { kind, levels: 2 + pick(6) };
  else if (kind === 'threshold') scheme = { kind, cutoff: +(0.2 + rnd() * 0.6).toFixed(2) };
  else if (kind === 'hue') scheme = { kind, deg: pick(72) * 5 }; // 0..355 in 5° steps
  else if (kind === 'duotone') scheme = { kind, dark: rgb(randHex(pick)), light: rgb(randHex(pick)) };
  else if (kind === 'tritone') scheme = { kind, dark: rgb(randHex(pick)), mid: rgb(randHex(pick)), light: rgb(randHex(pick)) };
  else if (kind === 'gradient') scheme = { kind, stops: GRADIENTS[choose(GRADIENT_NAMES)] };
  else if (kind === 'solarize') scheme = { kind, cutoff: +(0.3 + rnd() * 0.5).toFixed(2) };
  else if (kind === 'channelswap') scheme = { kind, order: choose(SWAP_ORDERS) };
  else if (kind === 'palette') scheme = { kind, colors: PALETTES[choose(PALETTE_NAMES)] };
  else scheme = { kind }; // none | grayscale | invert | sepia, all payload-free

  // layered + motion together is the heavy combo (we warn about it) — so a roll
  // picks AT MOST ONE of them: a 'flavor' of layered, motion, or plain.
  const flavor = choose(['layered', 'motion', 'plain'] as const);
  const layered = flavor === 'layered';
  const ANIMS = MOTIONS.filter((m) => m !== 'none');
  const motion = flavor === 'motion' ? choose(ANIMS) : 'none';

  // Rotation is cheap (static), so a roll can sprinkle it freely. Half the time
  // upright; otherwise a tilt mode with a sensible angle for that mode.
  const rotate = rnd() < 0.5 ? 'none' : choose(['brightness', 'jitter', 'fixed'] as const);
  const rotateDeg = rotate === 'fixed' ? pick(72) * 5 // 0..355 (any angle)
    : 15 + pick(34) * 5; // 15..180 sweep for field/jitter — readable, not a blur

  return {
    ...defaults,
    cols: 12 + pick(64), // 12..75 — keeps it legible, not absurdly fine
    blockSize: 1 + pick(3), // 1..3
    iconScale: +(0.6 + rnd() * 1.8).toFixed(1), // 0.6..2.4
    sizeByBrightness: rnd() < 0.5,
    rotate,
    rotateDeg,
    fadeByBrightness: rnd() < 0.35,
    layout: rnd() < 0.65 ? 'grid' as const : choose(['brick', 'hex'] as const),
    // occasional sticker mode; cutoff high enough that a subject survives.
    cutout: rnd() < 0.2 ? +(0.5 + rnd() * 0.35).toFixed(2) : 0,
    // adjust: usually leave tone alone; sometimes a mild graded push.
    adjust: rnd() < 0.55 ? { ...NEUTRAL_ADJUST } : {
      brightness: +(0.85 + rnd() * 0.4).toFixed(2),
      contrast: +(0.85 + rnd() * 0.5).toFixed(2),
      saturation: +(0.5 + rnd() * 1.2).toFixed(2),
      temperature: +((rnd() * 2 - 1) * 0.5).toFixed(2),
    },
    dither: rnd() < 0.3,
    ditherStrength: +(0.3 + rnd() * 0.5).toFixed(2),
    // colour jitter: usually off; a quarter of the time a mild-to-loud sticker-bomb.
    colorJitter: rnd() < 0.25 ? +(0.2 + rnd() * 0.6).toFixed(2) : 0,
    // hue-pick is only interesting with 2+ icons (the roll doesn't know how many),
    // so keep it rare; with one icon it has no visible effect anyway.
    iconMetric: rnd() < 0.2 ? 'hue' : 'brightness',
    overlay: rnd() < 0.3
      ? { dir: choose(['h', 'v', 'diag', 'radial'] as const), preset: choose(GRADIENT_NAMES),
        blend: choose(['mix', 'multiply', 'screen'] as const), strength: +(0.2 + rnd() * 0.5).toFixed(2) }
      : { dir: 'none' as const, preset: 'vaporwave', blend: 'mix' as const, strength: 0.5 },
    background: rnd() < 0.7 ? '#ffffff' : randHex(pick),
    layered,
    layerStyle: choose(LAYER_STYLES),
    layerOffset: 1 + pick(4), // 1..4: at 0 the inks stack up and Layered looks off
    // per-channel icons only bites with 2+ icons (the roll can't know how many) and
    // is a wilder look, so keep it rare; with one icon it has no visible effect.
    perChannelIcons: rnd() < 0.2,
    scheme,
    motion,
    motionSpeed: +(0.5 + rnd() * 3).toFixed(1), // 0.5..3.5
    staggerMode: choose(STAGGERS),
    motionReactive: rnd() < 0.4, // "react to image" is a fun default-ish twist
  };
}

const rgb = (h: string) => ({
  r: parseInt(h.slice(1, 3), 16),
  g: parseInt(h.slice(3, 5), 16),
  b: parseInt(h.slice(5, 7), 16),
});

// --- Surprise with locks -----------------------------------------------------

/** Which Settings keys each lockable window owns. A locked window keeps its keys
 *  on a reroll; unlocked windows take the rolled values. */
export const LOCK_GROUPS: Record<string, (keyof Settings)[]> = {
  grid: ['cols', 'blockSize', 'iconScale', 'background', 'sizeByBrightness', 'sizeRange',
    'rotate', 'rotateDeg', 'fadeByBrightness', 'fadeRange', 'adjust', 'dither', 'ditherStrength',
    'overlay', 'colorJitter', 'iconMetric'],
  layer: ['layered', 'layerStyle', 'layerCount', 'layerOffset', 'perChannelIcons'],
  scheme: ['scheme'],
  motion: ['motion', 'motionSpeed', 'staggerMode', 'motionReactive'],
};

/** Merge a fresh `roll` into `current`, taking only the UNLOCKED groups' keys, then
 *  enforce the no-heavy-combo invariant: a lock can pin layered-on while the layer
 *  reroll lands motion-on (or vice versa), recreating the combo rollRandom avoids
 *  on its own. When both end up on, drop the UNLOCKED side so a held reel never
 *  forces the heavy state. Pure: returns a new Settings, mutates nothing. */
export function rollWithLocks(current: Settings, roll: Settings, locks: Set<string>): Settings {
  const out: Settings = { ...current };
  for (const [group, keys] of Object.entries(LOCK_GROUPS)) {
    if (locks.has(group)) continue;
    // write through a keyed record: k is keyof Settings but TS can't prove the
    // value type matches per-key, and `any` is banned. Runtime shape is safe
    // because k and roll[k] come from the same Settings.
    for (const k of keys) (out as Record<keyof Settings, unknown>)[k] = roll[k];
  }
  if (out.layered && out.motion !== 'none') {
    if (!locks.has('motion')) out.motion = 'none';
    else out.layered = false; // motion locked on -> the unlocked side is layer
  }
  return out;
}
