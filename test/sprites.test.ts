import { describe, expect, it } from 'vitest';
import {
  EMPTY_MANIFEST,
  ICON_FRAME,
  IDLE_FRAME,
  KNOWN_SPRITE_KEYS,
  POSE_SHEET_KEYS,
  WALK_FRAME,
  WORK_FRAME,
  assignWorkerVariants,
  chooseWorkerVariant,
  computePixelScale,
  directionFromDelta,
  iconsFrameSize,
  parseManifest,
  poseSheetFrameSize,
  resolveWorkerFrame,
  spriteEntries,
  spriteKeyFromFile,
  spriteSet,
  spriteWorldHeight,
  spriteWorldWidth,
  type SpriteKey,
  type WorkerVariant,
} from '../src/web/game/sprites.js';

describe('sprite manifest helpers (v5)', () => {
  it('returns an empty set for an empty or missing manifest', () => {
    expect(spriteSet(EMPTY_MANIFEST).size).toBe(0);
    expect(spriteSet({ sprites: [] }).size).toBe(0);
    expect(spriteSet(null).size).toBe(0);
    expect(spriteSet(undefined).size).toBe(0);
  });

  it('accepts v5 optional art (pvc-window, ac-side, *-idle) and ignores deleted v4 room sprites', () => {
    const manifest = parseManifest({
      sprites: [
        { file: 'pvc-window.png', width: 952, height: 112 },
        { file: 'ac-side.png', width: 90, height: 60 },
        { file: 'machine-table.png', width: 225, height: 168 },
        { file: 'tea-corner.png', width: 235, height: 176 },
        {
          file: 'worker-a-idle.png',
          width: 880,
          height: 174,
          frameWidth: 110,
          frameHeight: 174,
          baselineOffset: 4,
        },
        {
          file: 'ortaci-idle.png',
          width: 768,
          height: 175,
          frameWidth: 96,
          frameHeight: 175,
          baselineOffset: 4,
        },
        { file: 'icons.png', width: 552, height: 92, frameWidth: 92, frameHeight: 92 },
        // Deleted v4 room sprites should be ignored
        { file: 'floor.png', width: 256, height: 256 },
        { file: 'beam.png', width: 388, height: 96 },
        { file: 'toilet-door.png', width: 137, height: 216 },
        { file: 'exit-door.png', width: 213, height: 216 },
        { file: 'long-table.png', width: 220, height: 253 },
        { file: '../escape.png', width: 16, height: 16 },
      ],
    });

    const entries = spriteEntries(manifest);
    expect(entries.has('pvc-window')).toBe(true);
    expect(entries.has('ac-side')).toBe(true);
    expect(entries.has('machine-table')).toBe(true);
    expect(entries.has('tea-corner')).toBe(true);
    expect(entries.has('worker-a-idle')).toBe(true);
    expect(entries.has('ortaci-idle')).toBe(true);
    expect(entries.has('icons')).toBe(true);
    expect(entries.size).toBe(7);
  });

  it('excludes icons.png and pose sheets when their dimensions cannot be sliced', () => {
    const manifest = parseManifest({
      sprites: [
        { file: 'chair.png', width: 65, height: 116 },
        { file: 'icons.png', width: 4, height: 16 },
        { file: 'worker-a-walk.png', width: 4, height: 16 },
      ],
    });

    const keys = spriteSet(manifest);
    expect(keys.has('chair')).toBe(true);
    expect(keys.has('icons')).toBe(false);
    expect(keys.has('worker-a-walk')).toBe(false);
    expect(iconsFrameSize({ file: 'icons.png', width: 96, height: 16 })).toEqual({
      frameWidth: 16,
      frameHeight: 16,
    });
    expect(
      poseSheetFrameSize({
        file: 'worker-a-walk.png',
        width: 496,
        height: 97,
        frameWidth: 62,
        frameHeight: 97,
      }),
    ).toEqual({ frameWidth: 62, frameHeight: 97 });
  });

  it('maps all expected v5 sprite filenames and deduplicates entries', () => {
    const raw = {
      sprites: [
        ...KNOWN_SPRITE_KEYS.map((k) => ({ file: `${k}.png`, width: 480, height: 96 })),
        { file: 'chair.png', width: 65, height: 116 },
      ],
    };

    const manifest = parseManifest(raw);
    const entries = spriteEntries(manifest);
    expect(entries.size).toBe(KNOWN_SPRITE_KEYS.length);
    expect(spriteKeyFromFile('pvc-window.png')).toBe('pvc-window');
    expect(spriteKeyFromFile('toilet-door.png')).toBeNull();
    expect(ICON_FRAME.alert).toBe(0);
    expect(IDLE_FRAME.teaSeated).toBe(7);
  });

  it('uses whole-number scaling when upscaling and aspect-fit when downscaling', () => {
    expect(computePixelScale(16, 16, 48, 48)).toBe(3);
    expect(computePixelScale(128, 64, 64, 64)).toBe(0.5);
  });
});

describe('worker variant choice and frame mapping', () => {
  const allSheets = new Set<SpriteKey>(POSE_SHEET_KEYS);

  it('assigns variants stably and balances across machinists', () => {
    const v1 = chooseWorkerVariant('session:/work/app:s1', false, allSheets);
    expect(chooseWorkerVariant('session:/work/app:s1', false, allSheets)).toBe(v1);
    expect(chooseWorkerVariant('orch', true, allSheets)).toBe('ortaci');

    const fiveWorkers = Array.from({ length: 5 }, (_, i) => ({ id: `w${i}`, isOrtaci: false }));
    const assigned = assignWorkerVariants(fiveWorkers, new Map<string, WorkerVariant>(), allSheets);
    expect(assigned.size).toBe(5);
    expect(new Set(assigned.values()).size).toBe(4);

    const m = parseManifest({
      scale: 2,
      sprites: [{ file: 'machine-table.png', width: 156, height: 116 }],
    });
    expect(spriteWorldWidth(m.sprites[0]!)).toBe(78);
    expect(spriteWorldHeight(m.sprites[0]!)).toBe(58);
  });

  it('assigns different variants to close neighbours when positions are provided', () => {
    const closeWorkers = [
      { id: 'w-a', isOrtaci: false, x: 300, y: 500 },
      { id: 'w-b', isOrtaci: false, x: 380, y: 510 },
      { id: 'w-c', isOrtaci: false, x: 340, y: 560 },
      { id: 'w-d', isOrtaci: false, x: 420, y: 560 },
    ];
    const assigned = assignWorkerVariants(closeWorkers, new Map<string, WorkerVariant>(), allSheets);
    expect(new Set(assigned.values()).size).toBe(4);
  });

  it('uses idle sheets when present for ironing, loitering, and seated tea, and falls back cleanly', () => {
    // Ironing without idle sheet -> front-facing work ironing frame (frame 4)
    expect(resolveWorkerFrame({ variant: 'b', pose: 'ironing', hasIdleSheet: false })).toEqual({
      sheetKey: 'worker-b-work',
      frame: WORK_FRAME.ironing,
      flipX: false,
    });
    // Ironing with idle sheet -> ironSide1/ironSide2
    expect(
      resolveWorkerFrame({ variant: 'b', pose: 'ironing', hasIdleSheet: true, walkStep: 1 }),
    ).toEqual({
      sheetKey: 'worker-b-idle',
      frame: IDLE_FRAME.ironSide2,
      flipX: false,
    });
    // Seated tea with idle sheet -> teaSeated, without -> work tea
    expect(
      resolveWorkerFrame({ variant: 'a', pose: 'tea', seatedTea: true, hasIdleSheet: true }),
    ).toEqual({
      sheetKey: 'worker-a-idle',
      frame: IDLE_FRAME.teaSeated,
      flipX: false,
    });
    expect(
      resolveWorkerFrame({ variant: 'a', pose: 'tea', seatedTea: true, hasIdleSheet: false }),
    ).toEqual({
      sheetKey: 'worker-a-work',
      frame: WORK_FRAME.tea,
      flipX: false,
    });
    // Loiter poses
    expect(
      resolveWorkerFrame({ variant: 'c', pose: 'loiter-chat', hasIdleSheet: true }),
    ).toEqual({
      sheetKey: 'worker-c-idle',
      frame: IDLE_FRAME.chatting,
      flipX: false,
    });
    expect(directionFromDelta(20, 5)).toBe('right');
    expect(directionFromDelta(-20, 5)).toBe('left');
  });
});
