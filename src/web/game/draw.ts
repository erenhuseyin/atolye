import Phaser from 'phaser';
import type { FlowPose } from './flow.js';
import {
  truncateProjectName,
  type BundleStackLayout,
  type HangingCoatLayout,
  type IronStationLayout,
  type LongTableLayout,
  type MachineSeatLayout,
  type QcCoatLayout,
  type WallTableLayout,
  type WorkshopLayout,
} from './layout.js';
import {
  AC_LEFT_WALL_TS,
  AC_LEFT_WALL_YS,
  CEILING_BEAM_TS,
  CEILING_LAMP_SPANS,
  LEDGER_U0,
  LEDGER_U1,
  LEDGER_Y0,
  LEDGER_Y1,
  CEILING_LAMP_US,
  SEATED_WORKER_LIFT_WORLD_Y,
  TABLE_HEIGHT,
  loiterNameFontPx,
  type Point2D,
  type RoomGeometry,
} from './room.js';
import {
  ICON_FRAME,
  chooseWorkerVariant,
  entryScale,
  resolveWorkerFrame,
  spriteWorldBaselineOffset,
  spriteWorldFrameHeight,
  spriteWorldHeight,
  spriteWorldWidth,
  variantSheetKey,
  type SpriteKey,
  type SpriteManifestEntry,
  type WalkDirection,
  type WorkerVariant,
} from './sprites.js';
import type { BubbleKind } from './station.js';

export interface MachineSeatVisual {
  rowContainer: Phaser.GameObjects.Container;
  machineContainer: Phaser.GameObjects.Container;
  chairContainer: Phaser.GameObjects.Container;
  hitArea: Phaser.GameObjects.Rectangle | null;
  labelText: Phaser.GameObjects.Text | null;
  fullHoverLabel: Phaser.GameObjects.Container | null;
}

export interface BundleVisual {
  container: Phaser.GameObjects.Container;
  hitArea: Phaser.GameObjects.Rectangle;
  hoverLabel: Phaser.GameObjects.Container;
}

export interface HangingCoatVisual {
  container: Phaser.GameObjects.Container;
  hitArea: Phaser.GameObjects.Rectangle;
  hoverLabel: Phaser.GameObjects.Container;
}

export interface ClockVisual {
  hourHand: Phaser.GameObjects.Line;
  minuteHand: Phaser.GameObjects.Line;
}

export interface WorkerDrawInput {
  id: string;
  displayName: string;
  title: string;
  colorHex: number;
  projectColorHex: number;
  pose: FlowPose;
  handUp: boolean;
  x: number;
  y: number;
  scale: number;
  footLabelFontPx?: number;
  footLabelMaxChars?: number;
  footLabelOffsetX?: number;
  carrying?: boolean;
  carryingColorHex?: number;
  isOrchestratorMain?: boolean;
  showFootLabel?: boolean;
  seatedAtDesk?: boolean;
  variant?: WorkerVariant | null;
  direction?: WalkDirection;
  walkStep?: 0 | 1;
}

export interface WorkerVisual {
  container: Phaser.GameObjects.Container;
  bodyGroup: Phaser.GameObjects.Container;
  spriteImage: Phaser.GameObjects.Image | null;
  carryProp: Phaser.GameObjects.Container | null;
  footLabel: Phaser.GameObjects.Container | null;
  hitArea: Phaser.GameObjects.Rectangle;
  hoverLabel: Phaser.GameObjects.Container;
  hoverLabelOffsetY: number;
  bubbleOffsetX: number;
  bubbleOffsetY: number;
  effectOffsetY: number;
  baseSeatLift: number;
  variant: WorkerVariant | null;
}

export const FLOOR_BG_HEX = '#20252c';
export const SPRITE_MANIFEST_REGISTRY_KEY = 'spriteManifest';
export const DEPTH_OFFSET_Y = 100;
export const EFFECT_DEPTH = 5000;
export const LABEL_DEPTH = 8500;
export const BUBBLE_DEPTH = 9100;
export const HOVER_DEPTH = 10000;

export const UI_FONT_FAMILY =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

export function formatSeatHoverLabel(displayName: string, sessionTitle?: string): string {
  const trimmed = sessionTitle?.trim();
  if (trimmed && trimmed !== displayName) {
    return `${displayName} · ${trimmed}`;
  }
  return displayName;
}

export function shouldShowBubble(
  kind: BubbleKind | null,
  walking: boolean,
  hidden: boolean,
): boolean {
  if (!kind || hidden) return false;
  if (kind === 'waiting_approval') return true;
  return !walking;
}

export function depthForY(y: number): number {
  return DEPTH_OFFSET_Y + y;
}

function darkenHex(hex: number, factor = 0.65): number {
  const r = Math.max(0, Math.min(255, Math.round(((hex >> 16) & 0xff) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((hex >> 8) & 0xff) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((hex & 0xff) * factor)));
  return (r << 16) | (g << 8) | b;
}

export function lightenTintColor(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  const targetMinLuma = 148;
  if (luma >= targetMinLuma) return hex;
  const blend = Math.min(0.46, ((targetMinLuma - luma) / targetMinLuma) * 0.54);
  const nr = Math.min(255, Math.round(r + (255 - r) * blend));
  const ng = Math.min(255, Math.round(g + (255 - g) * blend));
  const nb = Math.min(255, Math.round(b + (255 - b) * blend));
  return (nr << 16) | (ng << 8) | nb;
}

function fillAndStrokePoly(
  g: Phaser.GameObjects.Graphics,
  pts: readonly Point2D[],
  fillColor: number,
  fillAlpha = 1,
  strokeColor = 0x59636f,
  strokeWidth = 1.4,
  strokeAlpha = 1,
): void {
  if (pts.length < 3) return;
  g.fillStyle(fillColor, fillAlpha);
  g.beginPath();
  g.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) {
    g.lineTo(pts[i]!.x, pts[i]!.y);
  }
  g.closePath();
  g.fillPath();
  if (strokeWidth > 0 && strokeAlpha > 0) {
    g.lineStyle(strokeWidth, strokeColor, strokeAlpha);
    g.strokePath();
  }
}

export function createHoverPill(
  scene: Phaser.Scene,
  x: number,
  y: number,
  text: string,
  dotColorHex?: number,
): Phaser.GameObjects.Container {
  const padX = 9;
  const padY = 4;
  const hasDot = dotColorHex !== undefined;
  const dotSpace = hasDot ? 11 : 0;

  const txt = scene.add
    .text(hasDot ? dotSpace / 2 : 0, 0, text, {
      fontFamily: UI_FONT_FAMILY,
      fontSize: '13px',
      fontStyle: '500',
      color: '#f8fafc',
    })
    .setOrigin(0.5, 0.5);

  const pillW = Math.ceil(txt.width + padX * 2 + dotSpace);
  const pillH = Math.ceil(txt.height + padY * 2);

  const bg = scene.add.graphics();
  bg.fillStyle(0x141920, 0.92);
  bg.fillRoundedRect(-pillW / 2, -pillH / 2, pillW, pillH, 5);
  bg.lineStyle(1, 0x3b4656, 0.9);
  bg.strokeRoundedRect(-pillW / 2, -pillH / 2, pillW, pillH, 5);

  const items: Phaser.GameObjects.GameObject[] = [bg, txt];
  if (hasDot && dotColorHex !== undefined) {
    const dot = scene.add.circle(-pillW / 2 + padX + 3, 0, 3.5, dotColorHex, 1);
    items.push(dot);
  }
  return scene.add.container(Math.round(x), Math.round(y), items);
}

export function spriteDrawScale(scene: Phaser.Scene, key: SpriteKey): number {
  return 1 / entryScale(getManifestEntry(scene, key));
}

export function hasTexture(scene: Phaser.Scene, key: SpriteKey): boolean {
  return scene.textures.exists(key);
}

function hasIconFrame(scene: Phaser.Scene, frame: number): boolean {
  if (!scene.textures.exists('icons')) return false;
  return scene.textures.get('icons').has(String(frame));
}

function getManifestMap(
  scene: Phaser.Scene,
): ReadonlyMap<SpriteKey, SpriteManifestEntry> | undefined {
  return scene.registry.get(SPRITE_MANIFEST_REGISTRY_KEY) as
    | Map<SpriteKey, SpriteManifestEntry>
    | undefined;
}

function getManifestEntry(
  scene: Phaser.Scene,
  key: SpriteKey,
): SpriteManifestEntry | undefined {
  return getManifestMap(scene)?.get(key);
}

function getAvailableSpriteSet(scene: Phaser.Scene): Set<SpriteKey> {
  const map = getManifestMap(scene);
  const set = new Set<SpriteKey>();
  if (map) {
    for (const key of map.keys()) {
      if (scene.textures.exists(key)) set.add(key);
    }
  }
  return set;
}

export function hasAnyWorkerPoseSheet(scene: Phaser.Scene): boolean {
  const avail = getAvailableSpriteSet(scene);
  return (
    avail.has('worker-a-work') ||
    avail.has('worker-b-work') ||
    avail.has('worker-c-work') ||
    avail.has('worker-d-work') ||
    avail.has('ortaci-work')
  );
}

/**
 * Single perspective table renderer used by every table in the shop:
 * QC table, Ortacı table, brown side tables, white machine tables, continuous wall table,
 * and left-wall light-blue ironing tables.
 */
export function drawPerspectiveTableGraphics(
  g: Phaser.GameObjects.Graphics,
  room: RoomGeometry,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  colors: {
    top: number;
    front: number;
    side?: number;
    legs?: number;
  },
  options?: { height?: number; showSideFace?: boolean },
): void {
  const q = room.tableQuads(u0, u1, y0, y1, {
    height: options?.height ?? TABLE_HEIGHT,
    showSideFace: options?.showSideFace ?? false,
  });
  const legColor = colors.legs ?? 0x97a1ac;
  const sideColor = colors.side ?? darkenHex(colors.front, 0.9);

  // Soft floor shadow
  fillAndStrokePoly(g, q.shadow, 0x161b22, 0.14, 0, 0, 0);

  // Inner side face (visible towards center line on long tables & ironing tables)
  if (q.innerSideFace) {
    fillAndStrokePoly(g, q.innerSideFace, sideColor, 1, 0x59636f, 1.3);
  }

  // Front legs & apron panel
  fillAndStrokePoly(g, q.leftLeg, legColor, 1, 0x59636f, 1.3);
  fillAndStrokePoly(g, q.rightLeg, legColor, 1, 0x59636f, 1.3);
  fillAndStrokePoly(g, q.frontPanel, colors.front, 1, 0x59636f, 1.3);

  // Tabletop & front edge
  fillAndStrokePoly(g, q.top, colors.top, 1, 0x59636f, 1.5);
  fillAndStrokePoly(g, q.frontEdge, colors.front, 1, 0x59636f, 1.4);
}

/**
 * Draws the entire static perspective room: ceiling with 3 beams & 3 rows of fluorescents,
 * back wall with continuous PVC window band, clock & calendar, side walls with skirting &
 * left-wall air conditioners, perspective floor grid, tea corner, back coat rail, and quiet
 * section labels.
 */
export function drawRoom(
  scene: Phaser.Scene,
  layout: WorkshopLayout,
): { container: Phaser.GameObjects.Container; clock: ClockVisual } {
  const room = layout.room;
  const { width: W, height: H, cx, backY, frontY, ceilY, backHalfW } = room;
  const container = scene.add.container(0, 0);
  container.setDepth(0);

  const g = scene.add.graphics();

  // Outer backdrop
  g.fillStyle(0x20252c, 1);
  g.fillRect(0, 0, W, H);

  // Ceiling
  fillAndStrokePoly(
    g,
    [
      { x: 0, y: 0 },
      { x: W, y: 0 },
      { x: cx + backHalfW, y: ceilY },
      { x: cx - backHalfW, y: ceilY },
    ],
    0xd9dde0,
    1,
    0x59636f,
    1.5,
  );

  // Left & right side walls (slightly darker tone than back wall)
  fillAndStrokePoly(
    g,
    [
      { x: 0, y: 0 },
      { x: cx - backHalfW, y: ceilY },
      { x: cx - backHalfW, y: backY },
      { x: 0, y: frontY },
    ],
    0xe6e0d0,
    1,
    0x59636f,
    1.5,
  );
  fillAndStrokePoly(
    g,
    [
      { x: W, y: 0 },
      { x: cx + backHalfW, y: ceilY },
      { x: cx + backHalfW, y: backY },
      { x: W, y: frontY },
    ],
    0xe6e0d0,
    1,
    0x59636f,
    1.5,
  );

  // Side wall grey skirting
  const skirtBackH = 12;
  const skirtFrontH = 20;
  fillAndStrokePoly(
    g,
    [
      { x: cx - backHalfW, y: backY - skirtBackH },
      { x: cx - backHalfW, y: backY },
      { x: 0, y: frontY },
      { x: 0, y: frontY - skirtFrontH },
    ],
    0xb7c1cb,
    1,
    0x6e7885,
    1,
  );
  fillAndStrokePoly(
    g,
    [
      { x: cx + backHalfW, y: backY - skirtBackH },
      { x: cx + backHalfW, y: backY },
      { x: W, y: frontY },
      { x: W, y: frontY - skirtFrontH },
    ],
    0xb7c1cb,
    1,
    0x6e7885,
    1,
  );

  // Back wall (cream) + thin grey skirting
  fillAndStrokePoly(
    g,
    [
      { x: cx - backHalfW, y: ceilY },
      { x: cx + backHalfW, y: ceilY },
      { x: cx + backHalfW, y: backY },
      { x: cx - backHalfW, y: backY },
    ],
    0xf0ebdd,
    1,
    0x59636f,
    1.5,
  );
  fillAndStrokePoly(
    g,
    [
      { x: cx - backHalfW, y: backY - skirtBackH },
      { x: cx + backHalfW, y: backY - skirtBackH },
      { x: cx + backHalfW, y: backY },
      { x: cx - backHalfW, y: backY },
    ],
    0xb7c1cb,
    1,
    0x7c8692,
    1,
  );

  // Floor polygon
  fillAndStrokePoly(
    g,
    [
      { x: cx - backHalfW, y: backY },
      { x: cx + backHalfW, y: backY },
      { x: W, y: frontY },
      { x: 0, y: frontY },
    ],
    0xcdc6bb,
    1,
    0x59636f,
    1.5,
  );

  // Floor concrete/tile perspective grid (low contrast)
  g.lineStyle(1, 0xb3aa9d, 0.65);
  for (let i = -10; i <= 10; i++) {
    const u = i / 10;
    g.lineBetween(room.x(u, backY), backY, room.x(u, frontY), frontY);
  }
  for (let y = backY; y < frontY; ) {
    g.lineBetween(room.x(-1, y), y, room.x(1, y), y);
    y += 70 * room.scale(y);
  }

  // Very soft light glow on floor under the three fluorescent rows
  for (const u of CEILING_LAMP_US) {
    for (const fy of [520, 790]) {
      const fx = room.x(u, fy);
      const s = room.scale(fy);
      g.fillStyle(0xfffef4, 0.08);
      g.fillEllipse(fx, fy, 180 * s, 110 * s);
    }
  }

  // Ceiling fluorescent panels (between beams)
  for (const u of CEILING_LAMP_US) {
    for (const [ta, tb] of CEILING_LAMP_SPANS) {
      const w = 0.036;
      const ya = room.ceilingY(ta) + 6;
      const yb = room.ceilingY(tb) + 9;
      const ha = room.ceilingHalf(ta);
      const hb = room.ceilingHalf(tb);
      // Soft ceiling glow
      fillAndStrokePoly(
        g,
        [
          { x: cx + (u - w * 1.45) * ha, y: ya - 1 },
          { x: cx + (u + w * 1.45) * ha, y: ya - 1 },
          { x: cx + (u + w * 1.45) * hb, y: yb + 2 },
          { x: cx + (u - w * 1.45) * hb, y: yb + 2 },
        ],
        0xffffff,
        0.22,
        0,
        0,
        0,
      );
      fillAndStrokePoly(
        g,
        [
          { x: cx + (u - w) * ha, y: ya },
          { x: cx + (u + w) * ha, y: ya },
          { x: cx + (u + w) * hb, y: yb },
          { x: cx + (u - w) * hb, y: yb },
        ],
        0xffffff,
        0.96,
        0x9fb0bd,
        1.2,
      );
    }
  }

  // 3 ceiling cross beams (no columns): soft shadow on ceiling & side wall tops, darker face, lit bottom edge
  for (const t of CEILING_BEAM_TS) {
    const by = room.ceilingY(t);
    const bh = room.ceilingHalf(t);
    const d = 9 + 10 * t;
    // Soft shadow on ceiling behind beam
    fillAndStrokePoly(
      g,
      [
        { x: cx - bh, y: by - 4 },
        { x: cx + bh, y: by - 4 },
        { x: cx + bh, y: by + d + 5 },
        { x: cx - bh, y: by + d + 5 },
      ],
      0x1e252e,
      0.09,
      0,
      0,
      0,
    );
    // Main beam face
    fillAndStrokePoly(
      g,
      [
        { x: cx - bh, y: by },
        { x: cx + bh, y: by },
        { x: cx + bh, y: by + d },
        { x: cx - bh, y: by + d },
      ],
      0xb9c0c6,
      1,
      0x59636f,
      1.3,
    );
    // Lit bottom edge
    fillAndStrokePoly(
      g,
      [
        { x: cx - bh, y: by + d - 2.5 },
        { x: cx + bh, y: by + d - 2.5 },
        { x: cx + bh, y: by + d },
        { x: cx - bh, y: by + d },
      ],
      0xdce2e8,
      0.9,
      0,
      0,
      0,
    );
  }

  // Back wall continuous wide PVC window band
  const winX0 = cx - backHalfW + 24;
  const winX1 = cx + backHalfW - 24;
  const winY0 = ceilY + 18;
  const winY1 = ceilY + 18 + 112;
  const items: Phaser.GameObjects.GameObject[] = [g];

  if (hasTexture(scene, 'pvc-window')) {
    const winImg = scene.add
      .image(cx, (winY0 + winY1) / 2, 'pvc-window')
      .setOrigin(0.5, 0.5)
      .setDisplaySize(winX1 - winX0, winY1 - winY0);
    items.push(winImg);
  } else {
    fillAndStrokePoly(
      g,
      [
        { x: winX0, y: winY0 },
        { x: winX1, y: winY0 },
        { x: winX1, y: winY1 },
        { x: winX0, y: winY1 },
      ],
      0xffffff,
      1,
      0x8d98a3,
      2,
    );
    const panes = 9;
    const pw = (winX1 - winX0 - 6) / panes;
    for (let i = 0; i < panes; i++) {
      const px0 = winX0 + 6 + i * pw;
      const px1 = winX0 + (i + 1) * pw;
      fillAndStrokePoly(
        g,
        [
          { x: px0, y: winY0 + 6 },
          { x: px1, y: winY0 + 6 },
          { x: px1, y: winY1 - 6 },
          { x: px0, y: winY1 - 6 },
        ],
        0xcfe8f5,
        1,
        0xa9b7c3,
        1,
      );
      // Subtle diagonal sky reflection
      fillAndStrokePoly(
        g,
        [
          { x: px0 + 4, y: winY0 + 10 },
          { x: px0 + Math.min(28, pw * 0.4), y: winY0 + 10 },
          { x: px0 + 4, y: winY0 + 42 },
        ],
        0xffffff,
        0.28,
        0,
        0,
        0,
      );
    }
    // Window sill
    fillAndStrokePoly(
      g,
      [
        { x: winX0 - 6, y: winY1 },
        { x: winX1 + 6, y: winY1 },
        { x: winX1 + 6, y: winY1 + 7 },
        { x: winX0 - 6, y: winY1 + 7 },
      ],
      0xf7f7f5,
      1,
      0x59636f,
      1.3,
    );
  }

  // Small round wall clock + wall calendar on the back wall band below the window (right of coat rail)
  const clockX = Math.round(room.x(0.56, backY));
  const clockY = Math.round(winY1 + 36);
  const clockR = 16;
  g.fillStyle(0xffffff, 1);
  g.fillCircle(clockX, clockY, clockR);
  g.lineStyle(2, 0x4b5563, 1);
  g.strokeCircle(clockX, clockY, clockR);
  for (let m = 0; m < 12; m++) {
    const ang = (m / 12) * Math.PI * 2;
    const x1 = clockX + Math.cos(ang) * (clockR - 4);
    const y1 = clockY + Math.sin(ang) * (clockR - 4);
    const x2 = clockX + Math.cos(ang) * (clockR - 1.5);
    const y2 = clockY + Math.sin(ang) * (clockR - 1.5);
    g.lineStyle(1, 0x6b7280, 1);
    g.lineBetween(x1, y1, x2, y2);
  }
  const hourHand = scene.add.line(clockX, clockY, 0, 0, 0, -8, 0x1f2937, 1).setOrigin(0, 0);
  hourHand.setLineWidth(2);
  const minuteHand = scene.add.line(clockX, clockY, 0, 0, 10, 0, 0x374151, 1).setOrigin(0, 0);
  minuteHand.setLineWidth(1.4);
  const clockPin = scene.add.circle(clockX, clockY, 2, 0xb91c1c, 1);
  items.push(hourHand, minuteHand, clockPin);

  // Small wall calendar next to the clock
  const calX = clockX + 34;
  const calY = clockY - 14;
  g.fillStyle(0xffffff, 1);
  g.fillRect(calX, calY, 22, 28);
  g.fillStyle(0xc0392b, 1);
  g.fillRect(calX, calY, 22, 8);
  g.lineStyle(1.2, 0x59636f, 1);
  g.strokeRect(calX, calY, 22, 28);
  const dayNum = String(new Date().getDate());
  const calText = scene.add
    .text(calX + 11, calY + 18, dayNum, {
      fontFamily: UI_FONT_FAMILY,
      fontSize: '11px',
      fontStyle: '700',
      color: '#1f2937',
    })
    .setOrigin(0.5, 0.5);
  items.push(calText);

  // Drawn air conditioners: the art slopes with the ceiling line, so hang them high on the left wall
  const hasAcArt = hasTexture(scene, 'ac-side');
  if (hasAcArt) {
    for (const depthT of AC_LEFT_WALL_TS) {
      const halfAtDepth = room.ceilingHalf(depthT);
      const ceilAtDepth = room.ceilingY(depthT);
      const floorAtDepth = backY + depthT * (frontY - backY);
      const s = halfAtDepth / room.frontHalfW;
      items.push(
        scene.add
          .image(cx - halfAtDepth, ceilAtDepth + 0.2 * (floorAtDepth - ceilAtDepth), 'ac-side')
          .setOrigin(0.5, 0.5)
          .setScale(spriteDrawScale(scene, 'ac-side') * s * 0.95),
      );
    }
  }

  // Air conditioners on the left wall above the ironers, parallel to the wall
  for (const acY of hasAcArt ? [] : AC_LEFT_WALL_YS) {
    const s = room.scale(acY);
    const xBack = room.x(-1, acY - 50 * s);
    const xFront = room.x(-1, acY + 50 * s);
    const yBackTop = acY - 335 * s;
    const yFrontTop = acY + 50 * s - 335 * room.scale(acY + 50 * s);

    const depth = 22 * s;
    const bodyH = 34 * s;
    // Soft shadow on left wall
    fillAndStrokePoly(
      g,
      [
        { x: xBack, y: yBackTop + bodyH },
        { x: xFront, y: yFrontTop + bodyH },
        { x: xFront + 8 * s, y: yFrontTop + bodyH + 14 * s },
        { x: xBack + 6 * s, y: yBackTop + bodyH + 12 * s },
      ],
      0x161b22,
      0.12,
      0,
      0,
      0,
    );
    // Top surface
    fillAndStrokePoly(
      g,
      [
        { x: xBack, y: yBackTop },
        { x: xBack + depth, y: yBackTop + 5 * s },
        { x: xFront + depth, y: yFrontTop + 5 * s },
        { x: xFront, y: yFrontTop },
      ],
      0xf6f9fb,
      1,
      0x59636f,
      1.2,
    );
    // Long front-facing side along the left wall
    fillAndStrokePoly(
      g,
      [
        { x: xBack + depth, y: yBackTop + 5 * s },
        { x: xFront + depth, y: yFrontTop + 5 * s },
        { x: xFront + depth, y: yFrontTop + 5 * s + bodyH },
        { x: xBack + depth, y: yBackTop + 5 * s + bodyH },
      ],
      0xeaf0f4,
      1,
      0x59636f,
      1.2,
    );
    // Front end cap
    fillAndStrokePoly(
      g,
      [
        { x: xFront, y: yFrontTop },
        { x: xFront + depth, y: yFrontTop + 5 * s },
        { x: xFront + depth, y: yFrontTop + 5 * s + bodyH },
        { x: xFront, y: yFrontTop + bodyH },
      ],
      0xd6dfe6,
      1,
      0x59636f,
      1.2,
    );
    // Grey louver line along the long face
    g.lineStyle(2 * s, 0x8795a3, 1);
    g.lineBetween(
      xBack + depth + 0.5,
      yBackTop + 5 * s + bodyH * 0.72,
      xFront + depth - 0.5,
      yFrontTop + 5 * s + bodyH * 0.72,
    );
  }

  // Short coat rail against the back wall between tea corner and machines
  const railX0 = room.x(layout.coatRail.u0, layout.coatRail.y);
  const railX1 = room.x(layout.coatRail.u1, layout.coatRail.y);
  const railS = room.scale(layout.coatRail.y);
  const railTopY = layout.coatRail.y - 76 * railS;
  g.fillStyle(0x47505c, 1);
  g.fillRect(railX0 - 4, railTopY, 5, 76 * railS);
  g.fillRect(railX1 - 1, railTopY, 5, 76 * railS);
  g.fillStyle(0x9aa4b2, 1);
  g.fillRect(railX0 - 4, railTopY, railX1 - railX0 + 8, 4);
  g.lineStyle(1, 0x59636f, 1);
  g.strokeRect(railX0 - 4, railTopY, railX1 - railX0 + 8, 4);

  // Quiet section labels on the floor / table front edges (not big black pills)
  const quietStyle: Phaser.Types.GameObjects.Text.TextStyle = {
    fontFamily: UI_FONT_FAMILY,
    fontSize: '12px',
    fontStyle: '600',
    color: '#5a636e',
  };
  const qcLabelX = room.x((layout.qcTable.u0 + layout.qcTable.u1) / 2, layout.qcTable.y1);
  const ortLabelX = room.x((layout.ortaciTable.u0 + layout.ortaciTable.u1) / 2, layout.ortaciTable.y1);
  const ironLabelX = room.x(-0.74, 985);
  const machLabelX = room.x(0.655, 1004);
  const railLabelX = (railX0 + railX1) / 2;

  items.push(
    scene.add.text(ironLabelX, 996, 'ÜTÜ', quietStyle).setOrigin(0.5, 0.5).setAlpha(0.8),
    scene.add
      .text(qcLabelX, room.tableTopY(layout.qcTable.y1) + 27, 'KALİTE KONTROL', quietStyle)
      .setOrigin(0.5, 0.5)
      .setAlpha(0.85),
    scene.add
      .text(ortLabelX, room.tableTopY(layout.ortaciTable.y1) + 27, 'ORTACI', quietStyle)
      .setOrigin(0.5, 0.5)
      .setAlpha(0.85),
    scene.add.text(machLabelX, 1008, 'MAKİNELER', quietStyle).setOrigin(0.5, 0.5).setAlpha(0.8),
    scene.add
      .text(railLabelX, railTopY - 10, 'ASKI', { ...quietStyle, fontSize: '11px' })
      .setOrigin(0.5, 0.5)
      .setAlpha(0.7),
  );

  // Tea corner against the back left wall
  const teaS = room.scale(layout.teaCorner.y) * 1.2;
  if (hasTexture(scene, 'tea-corner')) {
    const teaImg = scene.add
      .image(layout.teaCorner.x, layout.teaCorner.y, 'tea-corner')
      .setOrigin(0.5, 1)
      .setScale(spriteDrawScale(scene, 'tea-corner') * teaS);
    teaImg.setDepth(depthForY(layout.teaCorner.y));
    items.push(teaImg);
  }

  container.add(items);

  const clock: ClockVisual = { hourHand, minuteHand };
  updateWallClock(clock, new Date());
  return { container, clock };
}

export function updateWallClock(clock: ClockVisual, now: Date): void {
  const hours = (now.getHours() % 12) + now.getMinutes() / 60;
  const minutes = now.getMinutes() + now.getSeconds() / 60;
  const hAng = (hours / 12) * Math.PI * 2 - Math.PI / 2;
  const mAng = (minutes / 60) * Math.PI * 2 - Math.PI / 2;
  clock.hourHand.setTo(0, 0, Math.cos(hAng) * 8, Math.sin(hAng) * 8);
  clock.minuteHand.setTo(0, 0, Math.cos(mAng) * 12, Math.sin(mAng) * 12);
}

export function drawLongTable(
  scene: Phaser.Scene,
  table: LongTableLayout,
  room: RoomGeometry,
): Phaser.GameObjects.Container {
  const g = scene.add.graphics();
  drawPerspectiveTableGraphics(
    g,
    room,
    table.u0,
    table.u1,
    table.y0,
    table.y1,
    { top: 0xfbfbf9, front: 0xdcdedd, side: 0xc8cccf },
    { showSideFace: true },
  );
  const c = scene.add.container(0, 0, [g]);
  // Depth slightly behind front-row workers so people in front of the table sort cleanly
  c.setDepth(depthForY(table.y1 - 2));
  return c;
}

export function drawWallTable(
  scene: Phaser.Scene,
  wallTable: WallTableLayout,
  room: RoomGeometry,
): Phaser.GameObjects.Container {
  const g = scene.add.graphics();
  drawPerspectiveTableGraphics(
    g,
    room,
    wallTable.u0,
    wallTable.u1,
    wallTable.y0,
    wallTable.y1,
    { top: 0xfbfbf9, front: 0xdcdedd, side: 0xc8cccf },
    { showSideFace: false },
  );
  const c = scene.add.container(0, 0, [g]);
  c.setDepth(depthForY(wallTable.y1));
  return c;
}

export function drawIronStation(
  scene: Phaser.Scene,
  iron: IronStationLayout,
  room: RoomGeometry,
): Phaser.GameObjects.Container {
  const g = scene.add.graphics();
  drawPerspectiveTableGraphics(
    g,
    room,
    iron.u0,
    iron.u1,
    iron.y0,
    iron.y1,
    { top: 0x8fb4d3, front: 0x6f97b8, side: 0x5c84a6 },
    { showSideFace: true },
  );
  const c = scene.add.container(0, 0, [g]);
  c.setDepth(depthForY(iron.y1));
  return c;
}

function ensureMachineHeadFrame(scene: Phaser.Scene): boolean {
  if (!scene.textures.exists('machine-table')) return false;
  const tex = scene.textures.get('machine-table');
  if (!tex.has('head')) {
    const base = tex.get('__BASE');
    tex.add('head', 0, 0, 0, base.width, Math.max(1, Math.round(base.height * 0.475)));
  }
  return true;
}

export function drawMachineSeat(
  scene: Phaser.Scene,
  seat: MachineSeatLayout,
  room: RoomGeometry,
  wallTableDepthY: number,
): MachineSeatVisual {
  const s = seat.workerScale;

  // 1. Chair behind table (visible when seat is empty)
  const chairContainer = scene.add.container(Math.round(seat.x), Math.round(seat.y - 28 * s));
  chairContainer.setDepth(depthForY(seat.y - 6));
  if (hasTexture(scene, 'chair')) {
    const ch = scene.add
      .image(0, 0, 'chair')
      .setOrigin(0.5, 1)
      .setScale(spriteDrawScale(scene, 'chair') * s);
    chairContainer.add(ch);
  } else {
    const cg = scene.add.graphics();
    cg.fillStyle(0x9a6d43, 1);
    cg.fillRect(-14 * s, -48 * s, 28 * s, 36 * s);
    chairContainer.add(cg);
  }

  // 2. Touching light-brown work table + white machine table
  const rowG = scene.add.graphics();
  drawPerspectiveTableGraphics(rowG, room, seat.brownU0, seat.brownU1, seat.y0, seat.y, {
    top: 0xd9b98c,
    front: 0xc39f6f,
  });
  drawPerspectiveTableGraphics(rowG, room, seat.machineU0, seat.machineU1, seat.y0, seat.y, {
    top: 0xfbfbf9,
    front: 0xdcdedd,
  });
  const rowContainer = scene.add.container(0, 0, [rowG]);
  rowContainer.setDepth(depthForY(seat.y));

  // 3. Sewing machine head standing on the machine table (cropped upper 47.5% of machine-table)
  const machineContainer = scene.add.container(0, 0);
  machineContainer.setDepth(depthForY(seat.y + 0.15));
  if (ensureMachineHeadFrame(scene)) {
    const entry = getManifestEntry(scene, 'machine-table');
    const fullH = entry ? spriteWorldHeight(entry) : 84;
    const machTopY = room.tableTopY(seat.y) - fullH * s * 0.95 * 0.4;
    const machImg = scene.add
      .image(seat.x, machTopY, 'machine-table', 'head')
      .setOrigin(0.5, 0)
      .setScale(spriteDrawScale(scene, 'machine-table') * s * 0.95);
    machineContainer.add(machImg);
  }

  // 4. Project label on the right part of the continuous wall table (never overlapping left finished stack)
  let labelText: Phaser.GameObjects.Text | null = null;
  let fullHoverLabel: Phaser.GameObjects.Container | null = null;
  let hitArea: Phaser.GameObjects.Rectangle | null = null;

  if (seat.occupied && seat.displayName) {
    const fontPx = Math.max(11, Math.round(13 * seat.scale));
    const maxChars = Math.max(7, Math.min(13, Math.floor(seat.labelMaxWidth / (fontPx * 0.58))));
    const shortName = truncateProjectName(seat.displayName, maxChars);
    labelText = scene.add
      .text(Math.round(seat.labelX), Math.round(seat.labelY), shortName, {
        fontFamily: UI_FONT_FAMILY,
        fontSize: `${fontPx}px`,
        fontStyle: '600',
        color: '#2c3540',
      })
      .setOrigin(0, 0.5);
    labelText.setDepth(depthForY(wallTableDepthY + 2 + seat.seatIndex * 0.01));

    const hoverText = formatSeatHoverLabel(seat.displayName, seat.sessionTitle);
    fullHoverLabel = createHoverPill(
      scene,
      seat.labelX + seat.labelMaxWidth / 2,
      seat.labelY - 22,
      hoverText,
      seat.ownerColorHex,
    );
    fullHoverLabel.setDepth(HOVER_DEPTH);
    fullHoverLabel.setVisible(false);

    const hitW = Math.max(80, Math.round((room.x(seat.wallU1, seat.y) - room.x(seat.machineU0, seat.y))));
    const hitH = Math.max(36, Math.round(54 * seat.scale));
    hitArea = scene.add
      .rectangle(Math.round((seat.x + seat.labelX) / 2), Math.round(seat.labelY), hitW, hitH, 0x000000, 0)
      .setInteractive({ useHandCursor: true });
    hitArea.setDepth(depthForY(wallTableDepthY + 3 + seat.seatIndex * 0.01));
    machineContainer.add(hitArea);
  }

  return {
    rowContainer,
    machineContainer,
    chairContainer,
    hitArea,
    labelText,
    fullHoverLabel,
  };
}

export function drawPieceStack(
  scene: Phaser.Scene,
  x: number,
  y: number,
  count: number,
  colorHex: number,
  scale: number,
  depthY: number,
): Phaser.GameObjects.Container | null {
  if (count <= 0) return null;
  const container = scene.add.container(Math.round(x), Math.round(y));
  container.setDepth(depthForY(depthY));

  if (hasTexture(scene, 'piece-stack')) {
    const sp = scene.add
      .image(0, 0, 'piece-stack')
      .setOrigin(0.5, 1)
      .setScale(spriteDrawScale(scene, 'piece-stack') * scale * 0.8);
    sp.setTint(lightenTintColor(colorHex));
    container.add(sp);
  } else {
    const g = scene.add.graphics();
    const layers = Math.min(6, Math.max(1, count));
    const w = 26 * scale;
    const h = 5 * scale;
    for (let i = 0; i < layers; i++) {
      g.fillStyle(colorHex, 1);
      g.fillRect(-w / 2, -(i + 1) * h, w, h - 1);
      g.lineStyle(1, 0x454f5b, 0.8);
      g.strokeRect(-w / 2, -(i + 1) * h, w, h - 1);
    }
    container.add(g);
  }

  return container;
}

export function drawBundleStack(
  scene: Phaser.Scene,
  bundle: BundleStackLayout,
  room: RoomGeometry,
  tableDepthY: number,
  alpha = 1,
): BundleVisual {
  const s = room.scale(bundle.y);
  const topY = room.tableTopY(bundle.y) - 4 * s;
  const container = scene.add.container(Math.round(bundle.x), Math.round(topY));
  container.setDepth(depthForY(tableDepthY + 1 + (bundle.y - 400) * 0.001));
  container.setAlpha(alpha);

  const stack = drawPieceStack(scene, 0, 0, bundle.count, bundle.colorHex, s * 1.1, 0);
  if (stack) {
    stack.setDepth(0);
    container.add(stack);
  }

  const hitArea = scene.add
    .rectangle(0, -14 * s, 44 * s, 36 * s, 0x000000, 0)
    .setInteractive({ useHandCursor: true });
  container.add(hitArea);

  const hoverLabel = createHoverPill(scene, bundle.x, topY - 34 * s, bundle.displayName, bundle.colorHex);
  hoverLabel.setDepth(HOVER_DEPTH);
  hoverLabel.setVisible(false);

  return { container, hitArea, hoverLabel };
}

/** The open notebook on the orchestrator's table: click it for the end-of-day page. */
export function drawLedger(
  scene: Phaser.Scene,
  room: RoomGeometry,
  tableDepthY: number,
): BundleVisual {
  const at = (u: number, y: number, lift = 0): { x: number; y: number } => ({
    x: room.x(u, y),
    y: room.tableTopY(y) - lift,
  });
  const mid = (LEDGER_U0 + LEDGER_U1) / 2;
  const edge = 0.006;
  const g = scene.add.graphics();
  const quad = (u0: number, u1: number, y0: number, y1: number, lift: number, fill: number): void => {
    fillAndStrokePoly(
      g,
      [at(u0, y0, lift), at(u1, y0, lift), at(u1, y1, lift), at(u0, y1, lift)],
      fill,
      1,
      0x5b3a2c,
      1.2,
    );
  };
  quad(LEDGER_U0 - edge, LEDGER_U1 + edge, LEDGER_Y0 - 4, LEDGER_Y1 + 4, 1, 0x7a3b2e);
  quad(LEDGER_U0, mid, LEDGER_Y0, LEDGER_Y1, 4, 0xf8f1df);
  quad(mid, LEDGER_U1, LEDGER_Y0, LEDGER_Y1, 4, 0xfdf8ea);
  // Written lines on both pages
  g.lineStyle(1.4, 0x5f6b7a, 0.75);
  for (let i = 0; i < 5; i++) {
    const y = LEDGER_Y0 + 8 + i * 8;
    for (const [u0, u1] of [
      [LEDGER_U0 + 0.009, mid - 0.009 - (i % 3) * 0.008],
      [mid + 0.009, LEDGER_U1 - 0.009 - ((i + 1) % 3) * 0.008],
    ] as const) {
      const a = at(u0, y, 4);
      const b = at(u1, y, 4);
      g.lineBetween(a.x, a.y, b.x, b.y);
    }
  }
  // Pencil across the right page
  const tip = at(mid + 0.018, LEDGER_Y1 - 9, 7);
  const end = at(LEDGER_U1 + 0.004, LEDGER_Y0 + 13, 7);
  g.lineStyle(4, 0xd9912b, 1);
  g.lineBetween(tip.x, tip.y, end.x, end.y);

  const container = scene.add.container(0, 0, [g]);
  container.setDepth(depthForY(tableDepthY + 1));
  const top = at(mid, LEDGER_Y0 - 4, 8);
  const bottom = at(mid, LEDGER_Y1 + 4);
  const width = room.x(LEDGER_U1 + edge, LEDGER_Y1) - room.x(LEDGER_U0 - edge, LEDGER_Y1);
  const hitArea = scene.add
    .rectangle(top.x, (top.y + bottom.y) / 2, width, bottom.y - top.y, 0x000000, 0)
    .setInteractive({ useHandCursor: true });
  container.add(hitArea);

  const hoverLabel = createHoverPill(scene, top.x, top.y - 16, 'Gün sonu defteri', 0x7a3b2e);
  hoverLabel.setDepth(HOVER_DEPTH);
  hoverLabel.setVisible(false);
  return { container, hitArea, hoverLabel };
}

export function drawQcCoat(
  scene: Phaser.Scene,
  coat: QcCoatLayout,
  room: RoomGeometry,
  tableDepthY: number,
): Phaser.GameObjects.Container {
  const s = room.scale(coat.y);
  const topY = room.tableTopY(coat.y) - 4 * s;
  const container = scene.add.container(Math.round(coat.x), Math.round(topY));
  container.setDepth(depthForY(tableDepthY + 1 + (coat.y - 400) * 0.001));

  if (hasTexture(scene, 'coat-flat')) {
    const sp = scene.add
      .image(0, 0, 'coat-flat')
      .setOrigin(0.5, 0.5)
      .setScale(spriteDrawScale(scene, 'coat-flat') * s * 0.95);
    sp.setTint(lightenTintColor(coat.colorHex));
    container.add(sp);
  } else {
    const g = scene.add.graphics();
    g.fillStyle(coat.colorHex, 1);
    g.fillRoundedRect(-18 * s, -14 * s, 36 * s, 28 * s, 4);
    container.add(g);
  }
  return container;
}

export function drawHangingCoat(
  scene: Phaser.Scene,
  coat: HangingCoatLayout,
  room: RoomGeometry,
): HangingCoatVisual {
  const s = room.scale(coat.y) * 0.85;
  const railTopY = coat.y - 76 * room.scale(coat.y);
  const container = scene.add.container(Math.round(coat.x), Math.round(railTopY + 3));
  container.setDepth(depthForY(coat.y));

  if (hasTexture(scene, 'coat-hanging')) {
    const sp = scene.add
      .image(0, 0, 'coat-hanging')
      .setOrigin(0.5, 0)
      .setScale(spriteDrawScale(scene, 'coat-hanging') * s);
    sp.setTint(lightenTintColor(coat.colorHex));
    container.add(sp);
  } else {
    const g = scene.add.graphics();
    g.fillStyle(coat.colorHex, 1);
    g.fillRoundedRect(-10 * s, 0, 20 * s, 46 * s, 3);
    g.lineStyle(1, 0x3b444f, 0.9);
    g.strokeRoundedRect(-10 * s, 0, 20 * s, 46 * s, 3);
    container.add(g);
  }

  const hitArea = scene.add
    .rectangle(0, 24 * s, 28 * s, 56 * s, 0x000000, 0)
    .setInteractive({ useHandCursor: true });
  container.add(hitArea);

  const hoverLabel = createHoverPill(
    scene,
    coat.x,
    railTopY - 14,
    formatSeatHoverLabel(coat.displayName, coat.title),
    coat.colorHex,
  );
  hoverLabel.setDepth(HOVER_DEPTH);
  hoverLabel.setVisible(false);

  return { container, hitArea, hoverLabel };
}

export function drawSlidingPiece(
  scene: Phaser.Scene,
  x: number,
  y: number,
  colorHex: number,
  scale: number,
): Phaser.GameObjects.Container {
  const c = scene.add.container(Math.round(x), Math.round(y));
  c.setDepth(EFFECT_DEPTH);
  if (hasTexture(scene, 'piece-single')) {
    const sp = scene.add
      .image(0, 0, 'piece-single')
      .setOrigin(0.5, 0.5)
      .setScale(spriteDrawScale(scene, 'piece-single') * scale * 0.8);
    sp.setTint(lightenTintColor(colorHex));
    c.add(sp);
  } else {
    const g = scene.add.graphics();
    g.fillStyle(colorHex, 1);
    g.fillRect(-10 * scale, -4 * scale, 20 * scale, 8 * scale);
    c.add(g);
  }
  return c;
}

export function drawSteamPuff(
  scene: Phaser.Scene,
  x: number,
  y: number,
  scale = 0.45,
): Phaser.GameObjects.GameObject {
  if (hasIconFrame(scene, ICON_FRAME.steam)) {
    const sp = scene.add
      .image(Math.round(x), Math.round(y), 'icons', ICON_FRAME.steam)
      .setOrigin(0.5, 0.5)
      .setScale(spriteDrawScale(scene, 'icons') * scale)
      .setAlpha(0.75);
    sp.setDepth(EFFECT_DEPTH);
    return sp;
  }
  const puff = scene.add.circle(Math.round(x), Math.round(y), 6 * scale, 0xf8fafc, 0.65);
  puff.setDepth(EFFECT_DEPTH);
  return puff;
}

export function drawBubble(
  scene: Phaser.Scene,
  kind: BubbleKind,
  x: number,
  y: number,
  scale = 1,
): Phaser.GameObjects.Container {
  const c = scene.add.container(Math.round(x), Math.round(y));
  c.setDepth(BUBBLE_DEPTH);
  const frame = kind === 'waiting_approval' ? ICON_FRAME.alert : ICON_FRAME.dots;
  if (hasIconFrame(scene, frame)) {
    const sp = scene.add
      .image(0, 0, 'icons', frame)
      .setOrigin(0.5, 1)
      .setScale(spriteDrawScale(scene, 'icons') * scale * 0.72);
    c.add(sp);
  } else {
    const bgColor = kind === 'waiting_approval' ? 0xd94848 : 0xf4f6f8;
    const textColor = kind === 'waiting_approval' ? '#ffffff' : '#1f2937';
    const bg = scene.add.circle(0, -14 * scale, 12 * scale, bgColor, 1);
    bg.setStrokeStyle(1.5, 0x3b4656, 1);
    const t = scene.add
      .text(0, -14 * scale, kind === 'waiting_approval' ? '!' : '…', {
        fontFamily: UI_FONT_FAMILY,
        fontSize: `${Math.max(11, Math.round(13 * scale))}px`,
        fontStyle: '700',
        color: textColor,
      })
      .setOrigin(0.5, 0.5);
    c.add([bg, t]);
  }
  return c;
}

export function applyWorkerSpriteFrame(
  scene: Phaser.Scene,
  img: Phaser.GameObjects.Image,
  variant: WorkerVariant,
  pose: FlowPose,
  options?: {
    handUp?: boolean;
    walking?: boolean;
    carrying?: boolean;
    direction?: WalkDirection;
    walkStep?: 0 | 1;
    isOrtaci?: boolean;
    seatedTea?: boolean;
  },
): void {
  const idleKey = variantSheetKey(variant, 'idle');
  const hasIdleSheet = scene.textures.exists(idleKey);

  const resolved = resolveWorkerFrame({
    variant,
    pose,
    handUp: options?.handUp,
    walking: options?.walking,
    carrying: options?.carrying,
    direction: options?.direction,
    walkStep: options?.walkStep,
    isOrtaci: options?.isOrtaci,
    hasIdleSheet,
    seatedTea: options?.seatedTea,
  });

  if (scene.textures.exists(resolved.sheetKey)) {
    const tex = scene.textures.get(resolved.sheetKey);
    if (tex.has(String(resolved.frame))) {
      img.setTexture(resolved.sheetKey, resolved.frame);
    } else {
      img.setTexture(resolved.sheetKey, 0);
    }
    img.setFlipX(resolved.flipX);
  }
}

export function drawWorker(
  scene: Phaser.Scene,
  input: WorkerDrawInput,
  options?: {
    walking?: boolean;
    poseOverride?: FlowPose;
    direction?: WalkDirection;
    walkStep?: 0 | 1;
  },
): WorkerVisual {
  const walking = options?.walking ?? false;
  const activePose = options?.poseOverride ?? input.pose;
  const direction = options?.direction ?? input.direction ?? 'down';
  const walkStep = options?.walkStep ?? input.walkStep ?? 0;
  const isOrtaci = Boolean(input.isOrchestratorMain);
  const avail = getAvailableSpriteSet(scene);

  const variant =
    input.variant !== undefined
      ? input.variant
      : chooseWorkerVariant(input.id, isOrtaci, avail);

  const container = scene.add.container(Math.round(input.x), Math.round(input.y));
  container.setDepth(depthForY(input.y));

  // Soft floor shadow + model color dot under feet (not shown when seated behind machine)
  const shadow = scene.add.ellipse(0, 0, 34, 10, 0x161b22, 0.22);
  shadow.setVisible(!input.seatedAtDesk);
  const modelDot = scene.add.ellipse(0, 1, 22, 7, input.colorHex, 0.45);
  modelDot.setVisible(!input.seatedAtDesk);

  const bodyGroup = scene.add.container(0, 0);

  let spriteImage: Phaser.GameObjects.Image | null = null;
  let worldHeight = 84;

  const seatedLift = input.seatedAtDesk ? -SEATED_WORKER_LIFT_WORLD_Y : 0;

  if (variant) {
    const idleKey = variantSheetKey(variant, 'idle');
    const hasIdleSheet = scene.textures.exists(idleKey);
    const resolved = resolveWorkerFrame({
      variant,
      pose: activePose,
      handUp: input.handUp,
      walking,
      carrying: input.carrying,
      direction,
      walkStep,
      isOrtaci,
      hasIdleSheet,
      seatedTea: Boolean(input.seatedAtDesk && activePose === 'tea'),
    });

    if (scene.textures.exists(resolved.sheetKey)) {
      const entry = getManifestEntry(scene, resolved.sheetKey);
      const baseScale = spriteDrawScale(scene, resolved.sheetKey);
      const baseline = entry ? spriteWorldBaselineOffset(entry) : 2;
      worldHeight = entry ? spriteWorldFrameHeight(entry) - baseline : 84;

      spriteImage = scene.add
        .image(0, baseline + seatedLift, resolved.sheetKey, resolved.frame)
        .setOrigin(0.5, 1)
        .setScale(baseScale)
        .setFlipX(resolved.flipX);
      bodyGroup.add(spriteImage);
    }
  }

  if (!spriteImage) {
    // Clean geometric fallback when sprite sheet is unavailable
    const g = scene.add.graphics();
    g.fillStyle(input.projectColorHex, 1);
    g.fillRoundedRect(-14, -56 + seatedLift, 28, 34, 6);
    g.fillStyle(0xf1c29b, 1);
    g.fillCircle(0, -68 + seatedLift, 11);
    g.fillStyle(0x3a2e28, 1);
    g.fillRect(-10, -22 + seatedLift, 8, 22);
    g.fillRect(2, -22 + seatedLift, 8, 22);
    bodyGroup.add(g);
  }

  let carryProp: Phaser.GameObjects.Container | null = null;
  if (input.carrying && input.carryingColorHex !== undefined && !spriteImage) {
    carryProp = drawPieceStack(scene, 0, -28 + seatedLift, 4, input.carryingColorHex, 0.85, 0);
    if (carryProp) bodyGroup.add(carryProp);
  }

  // Quiet small project label under feet for loiterers / standing helpers (never below 10 CSS px)
  let footLabel: Phaser.GameObjects.Container | null = null;
  if (input.showFootLabel && !input.seatedAtDesk) {
    const maxChars = input.footLabelMaxChars ?? 12;
    const shortName = truncateProjectName(input.displayName, maxChars);
    const fontPx = Math.max(10, input.footLabelFontPx ?? 11);
    const invScale = input.scale > 0 ? 1 / input.scale : 1;
    const txt = scene.add
      .text(5, 4, shortName, {
        fontFamily: UI_FONT_FAMILY,
        fontSize: `${fontPx}px`,
        fontStyle: '500',
        color: '#2c3540',
      })
      .setOrigin(0.5, 0);
    const dot = scene.add.circle(5 - txt.width / 2 - 5, 4 + fontPx / 2, 3, input.colorHex, 1);
    footLabel = scene.add.container(
      Math.round((input.footLabelOffsetX ?? 0) * invScale),
      0,
      [dot, txt],
    );
    footLabel.setScale(invScale);
    container.add(footLabel);
  }

  const hitArea = scene.add
    .rectangle(0, -worldHeight / 2 + seatedLift, 48, worldHeight + 8, 0x000000, 0)
    .setInteractive({ useHandCursor: true });

  container.add([shadow, modelDot, bodyGroup, hitArea]);
  container.setScale(input.scale);

  const hoverOffsetY = Math.round((-worldHeight + seatedLift - 16) * input.scale);
  // For seated machinists, place bubble to the upper-right of the head so it never covers the row behind's face
  const bubbleOffsetX = input.seatedAtDesk ? Math.round(28 * input.scale) : 0;
  const bubbleOffsetY = input.seatedAtDesk
    ? Math.round((-worldHeight + seatedLift + 26) * input.scale)
    : Math.round((-worldHeight - 6) * input.scale);
  const effectOffsetY = Math.round((-worldHeight * 0.65 + seatedLift) * input.scale);

  const hoverLabel = createHoverPill(
    scene,
    input.x,
    input.y + hoverOffsetY,
    formatSeatHoverLabel(input.displayName, input.title),
    input.colorHex,
  );
  hoverLabel.setDepth(HOVER_DEPTH);
  hoverLabel.setVisible(false);

  return {
    container,
    bodyGroup,
    spriteImage,
    carryProp,
    footLabel,
    hitArea,
    hoverLabel,
    hoverLabelOffsetY: hoverOffsetY,
    bubbleOffsetX,
    bubbleOffsetY,
    effectOffsetY,
    baseSeatLift: seatedLift,
    variant,
  };
}

export { loiterNameFontPx };
