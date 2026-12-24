import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { ProjectSnapshot, WorkshopSnapshot } from '../src/shared/types.js';
import { buildDemoSnapshot } from '../src/web/demo.js';
import { applyFlowSnapshot, createFlowState, mergeFlowSeats } from '../src/web/game/flow.js';
import { computeWorkshopLayout, truncateProjectName } from '../src/web/game/layout.js';
import {
  AC_LEFT_WALL_YS,
  CEILING_BEAM_TS,
  CEILING_LAMP_SPANS,
  CEILING_LAMP_US,
  SEATED_WORKER_LIFT_WORLD_Y,
  TABLE_HEIGHT,
  computeSlotFootprint,
  type Point2D,
  type RoomGeometry,
} from '../src/web/game/room.js';
import {
  assignWorkerVariants,
  parseManifest,
  resolveWorkerFrame,
  spriteEntries,
  spriteSet,
  variantSheetKey,
  type SpriteKey,
  type SpriteManifestEntry,
} from '../src/web/game/sprites.js';

const SPRITES_DIR = path.resolve('public/sprites');
const OUT_DEMO_PATH = path.resolve('art/room-preview.png');
const OUT_26_PATH = path.resolve('art/room-preview-26.png');

function hexCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function poly(
  pts: readonly Point2D[],
  fill: string,
  stroke = '#59636f',
  sw = 1.4,
  fillOpacity = 1,
): string {
  const p = pts.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
  const st = sw > 0 ? ` stroke="${stroke}" stroke-width="${sw}"` : '';
  const op = fillOpacity < 1 ? ` fill-opacity="${fillOpacity}"` : '';
  return `<polygon points="${p}" fill="${fill}"${op}${st}/>`;
}

function line(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stroke: string,
  sw = 1,
  opacity = 1,
): string {
  return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}" stroke-width="${sw}" opacity="${opacity}"/>`;
}

function tableSvg(
  room: RoomGeometry,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  top: string,
  front: string,
  side: string,
  showSideFace = false,
): string {
  const q = room.tableQuads(u0, u1, y0, y1, { height: TABLE_HEIGHT, showSideFace });
  let out = '';
  out += poly(q.shadow, '#161b22', 'none', 0, 0.14);
  if (q.innerSideFace) {
    out += poly(q.innerSideFace, side, '#59636f', 1.3);
  }
  out += poly(q.leftLeg, '#97a1ac', '#59636f', 1.3);
  out += poly(q.rightLeg, '#97a1ac', '#59636f', 1.3);
  out += poly(q.frontPanel, front, '#59636f', 1.3);
  out += poly(q.top, top, '#59636f', 1.5);
  out += poly(q.frontEdge, front, '#59636f', 1.4);
  return out;
}

async function main(): Promise<void> {
  const rawManifest = JSON.parse(
    await fs.readFile(path.join(SPRITES_DIR, 'manifest.json'), 'utf8'),
  ) as unknown;
  const manifest = parseManifest(rawManifest);
  const entries = spriteEntries(manifest);
  const avail = spriteSet(manifest);

  const imgCache = new Map<string, { dataUri: string; w: number; h: number }>();

  async function loadImg(
    key: SpriteKey,
    frame?: number,
  ): Promise<{ dataUri: string; w: number; h: number } | null> {
    const entry: SpriteManifestEntry | undefined = entries.get(key);
    if (!entry) return null;
    const cacheKey = `${key}:${frame ?? 'full'}`;
    const cached = imgCache.get(cacheKey);
    if (cached) return cached;

    let pipe = sharp(path.join(SPRITES_DIR, entry.file));
    let w = entry.width;
    let h = entry.height;
    if (frame !== undefined && entry.frameWidth && entry.frameHeight) {
      w = entry.frameWidth;
      h = entry.frameHeight;
      pipe = pipe.extract({ left: frame * w, top: 0, width: w, height: h });
    }
    const buf = await pipe.png().toBuffer();
    const scale = entry.scale ?? 2;
    const res = {
      dataUri: `data:image/png;base64,${buf.toString('base64')}`,
      w: w / scale,
      h: h / scale,
    };
    imgCache.set(cacheKey, res);
    return res;
  }

  async function sprSvg(
    key: SpriteKey,
    frame: number | undefined,
    x: number,
    y: number,
    scale: number,
    flipX = false,
  ): Promise<string> {
    const img = await loadImg(key, frame);
    if (!img) return '';
    const w = img.w * scale;
    const h = img.h * scale;
    return `<image xlink:href="${img.dataUri}" x="${(-w / 2).toFixed(1)}" y="${(-h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" transform="translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${flipX ? -1 : 1},1)"/>`;
  }

  async function renderSnapshot(
    snapshot: WorkshopSnapshot,
    nowMs: number,
    outPath: string,
  ): Promise<void> {
  const baseLayout = computeWorkshopLayout(snapshot, {}, { nowMs, sprites: entries });
  const flowRes = applyFlowSnapshot(createFlowState(), snapshot, baseLayout, nowMs);
  const layout = mergeFlowSeats(baseLayout, flowRes.state);

  const room = layout.room;
  const { width: W, height: H, cx, backY, frontY, ceilY, backHalfW } = room;

  const out: string[] = [];

  // Static room
  out.push(`<rect width="${W}" height="${H}" fill="#20252c"/>`);
  out.push(
    poly(
      [
        { x: 0, y: 0 },
        { x: W, y: 0 },
        { x: cx + backHalfW, y: ceilY },
        { x: cx - backHalfW, y: ceilY },
      ],
      '#d9dde0',
    ),
  );
  out.push(
    poly(
      [
        { x: 0, y: 0 },
        { x: cx - backHalfW, y: ceilY },
        { x: cx - backHalfW, y: backY },
        { x: 0, y: frontY },
      ],
      '#e6e0d0',
    ),
  );
  out.push(
    poly(
      [
        { x: W, y: 0 },
        { x: cx + backHalfW, y: ceilY },
        { x: cx + backHalfW, y: backY },
        { x: W, y: frontY },
      ],
      '#e6e0d0',
    ),
  );
  // Side skirting
  out.push(
    poly(
      [
        { x: cx - backHalfW, y: backY - 12 },
        { x: cx - backHalfW, y: backY },
        { x: 0, y: frontY },
        { x: 0, y: frontY - 20 },
      ],
      '#b7c1cb',
      '#6e7885',
      1,
    ),
  );
  out.push(
    poly(
      [
        { x: cx + backHalfW, y: backY - 12 },
        { x: cx + backHalfW, y: backY },
        { x: W, y: frontY },
        { x: W, y: frontY - 20 },
      ],
      '#b7c1cb',
      '#6e7885',
      1,
    ),
  );
  // Back wall + skirting
  out.push(
    poly(
      [
        { x: cx - backHalfW, y: ceilY },
        { x: cx + backHalfW, y: ceilY },
        { x: cx + backHalfW, y: backY },
        { x: cx - backHalfW, y: backY },
      ],
      '#f0ebdd',
    ),
  );
  out.push(
    poly(
      [
        { x: cx - backHalfW, y: backY - 12 },
        { x: cx + backHalfW, y: backY - 12 },
        { x: cx + backHalfW, y: backY },
        { x: cx - backHalfW, y: backY },
      ],
      '#b7c1cb',
      '#7c8692',
      1,
    ),
  );
  // Floor + grid
  out.push(
    poly(
      [
        { x: cx - backHalfW, y: backY },
        { x: cx + backHalfW, y: backY },
        { x: W, y: frontY },
        { x: 0, y: frontY },
      ],
      '#cdc6bb',
    ),
  );
  for (let i = -10; i <= 10; i++) {
    out.push(line(room.x(i / 10, backY), backY, room.x(i / 10, frontY), frontY, '#b3aa9d', 1, 0.65));
  }
  for (let y = backY; y < frontY; ) {
    out.push(line(room.x(-1, y), y, room.x(1, y), y, '#b3aa9d', 1, 0.65));
    y += 70 * room.scale(y);
  }

  // Soft floor light glow
  for (const u of CEILING_LAMP_US) {
    for (const fy of [520, 790]) {
      const fx = room.x(u, fy);
      const s = room.scale(fy);
      out.push(
        `<ellipse cx="${fx.toFixed(1)}" cy="${fy}" rx="${(90 * s).toFixed(1)}" ry="${(55 * s).toFixed(1)}" fill="#fffef4" opacity="0.1"/>`,
      );
    }
  }

  // Ceiling fluorescents & 3 beams
  for (const u of CEILING_LAMP_US) {
    for (const [ta, tb] of CEILING_LAMP_SPANS) {
      const w = 0.036;
      const ya = room.ceilingY(ta) + 6;
      const yb = room.ceilingY(tb) + 9;
      const ha = room.ceilingHalf(ta);
      const hb = room.ceilingHalf(tb);
      out.push(
        poly(
          [
            { x: cx + (u - w) * ha, y: ya },
            { x: cx + (u + w) * ha, y: ya },
            { x: cx + (u + w) * hb, y: yb },
            { x: cx + (u - w) * hb, y: yb },
          ],
          '#ffffff',
          '#9fb0bd',
          1.2,
        ),
      );
    }
  }
  for (const t of CEILING_BEAM_TS) {
    const by = room.ceilingY(t);
    const bh = room.ceilingHalf(t);
    const d = 9 + 10 * t;
    out.push(
      poly(
        [
          { x: cx - bh, y: by - 4 },
          { x: cx + bh, y: by - 4 },
          { x: cx + bh, y: by + d + 5 },
          { x: cx - bh, y: by + d + 5 },
        ],
        '#1e252e',
        'none',
        0,
        0.08,
      ),
    );
    out.push(
      poly(
        [
          { x: cx - bh, y: by },
          { x: cx + bh, y: by },
          { x: cx + bh, y: by + d },
          { x: cx - bh, y: by + d },
        ],
        '#b9c0c6',
      ),
    );
    out.push(
      poly(
        [
          { x: cx - bh, y: by + d - 2.5 },
          { x: cx + bh, y: by + d - 2.5 },
          { x: cx + bh, y: by + d },
          { x: cx - bh, y: by + d },
        ],
        '#dce2e8',
        'none',
        0,
        0.9,
      ),
    );
  }

  // Back wall PVC window band
  const winX0 = cx - backHalfW + 24;
  const winX1 = cx + backHalfW - 24;
  const winY0 = ceilY + 18;
  const winY1 = ceilY + 18 + 112;
  out.push(
    poly(
      [
        { x: winX0, y: winY0 },
        { x: winX1, y: winY0 },
        { x: winX1, y: winY1 },
        { x: winX0, y: winY1 },
      ],
      '#ffffff',
      '#8d98a3',
      2,
    ),
  );
  const panes = 9;
  const pw = (winX1 - winX0 - 6) / panes;
  for (let i = 0; i < panes; i++) {
    out.push(
      poly(
        [
          { x: winX0 + 6 + i * pw, y: winY0 + 6 },
          { x: winX0 + (i + 1) * pw, y: winY0 + 6 },
          { x: winX0 + (i + 1) * pw, y: winY1 - 6 },
          { x: winX0 + 6 + i * pw, y: winY1 - 6 },
        ],
        '#cfe8f5',
        '#a9b7c3',
        1,
      ),
    );
  }
  out.push(
    poly(
      [
        { x: winX0 - 6, y: winY1 },
        { x: winX1 + 6, y: winY1 },
        { x: winX1 + 6, y: winY1 + 7 },
        { x: winX0 - 6, y: winY1 + 7 },
      ],
      '#f7f7f5',
    ),
  );

  // Wall clock + calendar
  const clockX = Math.round(room.x(0.56, backY));
  const clockY = Math.round(winY1 + 36);
  out.push(`<circle cx="${clockX}" cy="${clockY}" r="16" fill="#ffffff" stroke="#4b5563" stroke-width="2"/>`);
  out.push(line(clockX, clockY, clockX + 6, clockY - 5, '#1f2937', 2));
  out.push(line(clockX, clockY, clockX + 10, clockY + 3, '#374151', 1.4));
  const calX = clockX + 34;
  const calY = clockY - 14;
  out.push(`<rect x="${calX}" y="${calY}" width="22" height="28" fill="#ffffff" stroke="#59636f" stroke-width="1.2"/>`);
  out.push(`<rect x="${calX}" y="${calY}" width="22" height="8" fill="#c0392b"/>`);
  out.push(`<text x="${calX + 11}" y="${calY + 22}" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="700" fill="#1f2937">23</text>`);

  // Left-wall ACs
  for (const acY of AC_LEFT_WALL_YS) {
    const s = room.scale(acY);
    const xBack = room.x(-1, acY - 50 * s);
    const xFront = room.x(-1, acY + 50 * s);
    const yBackTop = acY - 335 * s;
    const yFrontTop = acY + 50 * s - 335 * room.scale(acY + 50 * s);
    const depth = 22 * s;
    const bodyH = 34 * s;
    out.push(
      poly(
        [
          { x: xBack, y: yBackTop },
          { x: xBack + depth, y: yBackTop + 5 * s },
          { x: xFront + depth, y: yFrontTop + 5 * s },
          { x: xFront, y: yFrontTop },
        ],
        '#f6f9fb',
      ),
    );
    out.push(
      poly(
        [
          { x: xBack + depth, y: yBackTop + 5 * s },
          { x: xFront + depth, y: yFrontTop + 5 * s },
          { x: xFront + depth, y: yFrontTop + 5 * s + bodyH },
          { x: xBack + depth, y: yBackTop + 5 * s + bodyH },
        ],
        '#eaf0f4',
      ),
    );
    out.push(
      poly(
        [
          { x: xFront, y: yFrontTop },
          { x: xFront + depth, y: yFrontTop + 5 * s },
          { x: xFront + depth, y: yFrontTop + 5 * s + bodyH },
          { x: xFront, y: yFrontTop + bodyH },
        ],
        '#d6dfe6',
      ),
    );
    out.push(
      line(
        xBack + depth,
        yBackTop + 5 * s + bodyH * 0.72,
        xFront + depth,
        yFrontTop + 5 * s + bodyH * 0.72,
        '#8795a3',
        2 * s,
      ),
    );
  }

  // Coat rail against back wall
  const railX0 = room.x(layout.coatRail.u0, layout.coatRail.y);
  const railX1 = room.x(layout.coatRail.u1, layout.coatRail.y);
  const railS = room.scale(layout.coatRail.y);
  const railTopY = layout.coatRail.y - 76 * railS;
  out.push(`<rect x="${railX0 - 4}" y="${railTopY}" width="5" height="${(76 * railS).toFixed(1)}" fill="#47505c"/>`);
  out.push(`<rect x="${railX1 - 1}" y="${railTopY}" width="5" height="${(76 * railS).toFixed(1)}" fill="#47505c"/>`);
  out.push(`<rect x="${railX0 - 4}" y="${railTopY}" width="${(railX1 - railX0 + 8).toFixed(1)}" height="4" fill="#9aa4b2" stroke="#59636f" stroke-width="1"/>`);

  // Depth-sorted items
  const items: Array<[number, () => Promise<string>]> = [];
  const add = (y: number, fn: () => Promise<string>) => items.push([y, fn]);

  // Tea corner
  add(layout.teaCorner.y, () =>
    sprSvg('tea-corner', undefined, layout.teaCorner.x, layout.teaCorner.y, room.scale(layout.teaCorner.y) * 1.2),
  );

  // Hanging coats on back rail
  for (const coat of layout.coats) {
    add(coat.y + 0.5, async () => {
      const s = room.scale(coat.y) * 0.82;
      const img = await loadImg('coat-hanging');
      if (img) {
        const w = img.w * s;
        const h = img.h * s;
        return `<image xlink:href="${img.dataUri}" x="${(coat.x - w / 2).toFixed(1)}" y="${(railTopY + 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}"/>`;
      }
      return `<rect x="${(coat.x - 9 * s).toFixed(1)}" y="${(railTopY + 3).toFixed(1)}" width="${(18 * s).toFixed(1)}" height="${(42 * s).toFixed(1)}" rx="3" fill="${hexCss(coat.colorHex)}" stroke="#3b444f" stroke-width="1"/>`;
    });
  }

  // Long middle tables
  add(layout.qcTable.y1 - 2, async () =>
    tableSvg(room, layout.qcTable.u0, layout.qcTable.u1, layout.qcTable.y0, layout.qcTable.y1, '#fbfbf9', '#dcdedd', '#c8cccf', true),
  );
  add(layout.ortaciTable.y1 - 2, async () =>
    tableSvg(room, layout.ortaciTable.u0, layout.ortaciTable.u1, layout.ortaciTable.y0, layout.ortaciTable.y1, '#fbfbf9', '#dcdedd', '#c8cccf', true),
  );

  // Ironing tables
  for (const iron of layout.ironStations) {
    add(iron.y1, async () =>
      tableSvg(room, iron.u0, iron.u1, iron.y0, iron.y1, '#8fb4d3', '#6f97b8', '#5c84a6', true),
    );
  }

  // Machine rows
  const seatedSeats = new Set<number>();
  for (const fw of Object.values(flowRes.state.workers)) {
    if (fw.seatedAtDesk && fw.seatIndex !== undefined) seatedSeats.add(fw.seatIndex);
  }

  for (const seat of layout.machines) {
    const s = seat.workerScale;
    if (!seatedSeats.has(seat.seatIndex)) {
      add(seat.y - 6, () => sprSvg('chair', undefined, seat.x, seat.y - 28 * s, s));
    }
    add(seat.y, async () =>
      tableSvg(room, seat.brownU0, seat.brownU1, seat.y0, seat.y, '#d9b98c', '#c39f6f', '#b38d5c', false) +
      tableSvg(room, seat.machineU0, seat.machineU1, seat.y0, seat.y, '#fbfbf9', '#dcdedd', '#c8cccf', false),
    );
    add(seat.y + 0.15, async () => {
      const mImg = await loadImg('machine-table');
      if (!mImg) return '';
      const w = mImg.w * s * 0.95;
      const h = mImg.h * s * 0.95;
      return `<svg x="${(seat.x - w / 2).toFixed(1)}" y="${(room.tableTopY(seat.y) - h * 0.4).toFixed(1)}" width="${w.toFixed(1)}" height="${(h * 0.475).toFixed(1)}" viewBox="0 0 ${mImg.w} ${(mImg.h * 0.475).toFixed(2)}"><image xlink:href="${mImg.dataUri}" width="${mImg.w}" height="${mImg.h}"/></svg>`;
    });
    if (seat.occupied) {
      add(seat.y + 0.25, () =>
        sprSvg('piece-stack', undefined, seat.brownX, room.tableTopY(seat.y) - 4 * s, s * 0.8),
      );
      add(layout.wallTable.y1 + 1 + seat.seatIndex * 0.01, () =>
        sprSvg('piece-stack', undefined, seat.doneStackX, room.tableTopY(seat.y) - 4 * s, s * 0.6),
      );
    }
    if (seat.occupied && seat.displayName) {
      add(layout.wallTable.y1 + 2 + seat.seatIndex * 0.01, async () => {
        const fontPx = Math.max(11, Math.round(13 * seat.scale));
        const maxChars = Math.max(7, Math.min(13, Math.floor(seat.labelMaxWidth / (fontPx * 0.58))));
        return `<text x="${seat.labelX.toFixed(1)}" y="${seat.labelY.toFixed(1)}" text-anchor="start" dominant-baseline="middle" font-family="sans-serif" font-size="${fontPx}" font-weight="600" fill="#2c3540">${escapeXml(truncateProjectName(seat.displayName!, maxChars))}</text>`;
      });
    }
  }

  // Continuous right wall table
  add(layout.wallTable.y1, async () =>
    tableSvg(room, layout.wallTable.u0, layout.wallTable.u1, layout.wallTable.y0, layout.wallTable.y1, '#fbfbf9', '#dcdedd', '#c8cccf', false),
  );

  // Workers
  const flowWorkers = Object.values(flowRes.state.workers);
  const variants = assignWorkerVariants(
    flowWorkers.map((w) => ({
      id: w.id,
      isOrtaci: w.isOrchestratorMain,
      x: w.targetX,
      y: w.targetY,
    })),
    new Map(),
    avail,
  );

  for (const fw of flowWorkers) {
    const x = fw.targetX;
    const y = fw.targetY;
    const ws = room.workerScale(y);
    const variant = variants.get(fw.id) ?? 'a';
    const hasIdle = avail.has(variantSheetKey(variant, 'idle'));
    const resolved = resolveWorkerFrame({
      variant,
      pose: fw.pose,
      handUp: fw.handUp,
      walking: false,
      carrying: fw.carrying,
      isOrtaci: fw.isOrchestratorMain,
      hasIdleSheet: hasIdle,
      seatedTea: fw.seatedAtDesk && fw.pose === 'tea',
    });

    const seatedLiftPx = fw.seatedAtDesk ? -SEATED_WORKER_LIFT_WORLD_Y * ws : 0;
    const fp = computeSlotFootprint(room, fw.targetU, fw.targetY, layout.furnitureBoxes);

    add(y, async () => {
      let s = '';
      if (!fw.seatedAtDesk) {
        s += `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(17 * ws).toFixed(1)}" ry="${(5 * ws).toFixed(1)}" fill="#161b22" opacity="0.22"/>`;
        s += `<ellipse cx="${x.toFixed(1)}" cy="${(y + 1).toFixed(1)}" rx="${(11 * ws).toFixed(1)}" ry="${(3.5 * ws).toFixed(1)}" fill="${hexCss(fw.colorHex)}" opacity="0.55"/>`;
      }
      s += await sprSvg(resolved.sheetKey, resolved.frame, x, y + seatedLiftPx, ws, resolved.flipX);
      if (!fw.seatedAtDesk && (fw.role !== 'active' || Boolean(fw.helperId) || fw.isOrchestratorMain)) {
        const shortName = truncateProjectName(fw.displayName, fp.maxChars);
        const fontPx = fp.fontPx;
        const approxW = shortName.length * fontPx * 0.58;
        const labelX = fp.nameCenterX + 4;
        const dotX = labelX - approxW / 2 - 5;
        const dotY = y + 4 + fontPx / 2;
        s += `<circle cx="${dotX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="3" fill="${hexCss(fw.colorHex)}"/>`;
        s += `<text x="${labelX.toFixed(1)}" y="${(y + 4 + fontPx).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="${fontPx}" font-weight="500" fill="#2c3540">${escapeXml(shortName)}</text>`;
      }
      return s;
    });
  }

  // Quiet section names
  add(1010, async () => {
    const qcX = room.x((layout.qcTable.u0 + layout.qcTable.u1) / 2, layout.qcTable.y1);
    const ortX = room.x((layout.ortaciTable.u0 + layout.ortaciTable.u1) / 2, layout.ortaciTable.y1);
    return [
      `<text x="${room.x(-0.74, 985).toFixed(1)}" y="996" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="600" fill="#5a636e" opacity="0.8">ÜTÜ</text>`,
      `<text x="${qcX.toFixed(1)}" y="${(room.tableTopY(layout.qcTable.y1) + 27).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="600" fill="#5a636e" opacity="0.85">KALİTE KONTROL</text>`,
      `<text x="${ortX.toFixed(1)}" y="${(room.tableTopY(layout.ortaciTable.y1) + 27).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="600" fill="#5a636e" opacity="0.85">ORTACI</text>`,
      `<text x="${room.x(0.655, 1004).toFixed(1)}" y="1008" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="600" fill="#5a636e" opacity="0.8">MAKİNELER</text>`,
    ].join('');
  });

  items.sort((a, b) => a[0] - b[0]);
  for (const [, fn] of items) {
    out.push(await fn());
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}">${out.join('')}</svg>`;
  await sharp(Buffer.from(svg)).png().toFile(outPath);
  console.log(`Rendered room preview (${W}x${H}, ${flowWorkers.length} workers, ${layout.machines.length} rows) -> ${outPath}`);
  }

  const nowMs = Date.parse('2026-12-23T14:25:00.000Z');
  await renderSnapshot(buildDemoSnapshot(22_000, nowMs), nowMs, OUT_DEMO_PATH);

  // Build 26-idle-men snapshot
  const idleNames = [
    'gomlek-web', 'yelek-dikim', 'astar-kesim', 'fermuar-depo', 'kumas-stok',
    'etiket-baski', 'cep-kalip', 'omuz-vatka', 'paket-hatti', 'numune-oda',
    'iplik-rafi', 'kesim-masa', 'dugme-evi', 'yaka-kalip', 'paltoluk-utu',
    'kaban-dikim', 'kol-montaj', 'kemer-atoly', 'kase-kontrol', 'baski-hatti',
    'sevkiyat-go', 'depo-sayim', 'kalite-web', 'model-hane', 'siparis-app',
    'atolye-core',
  ];
  const models = ['claude-opus-4-6', 'claude-sonnet-4-5', 'gpt-5-codex', 'gemini-2.5-pro'];
  const idle26Projects: ProjectSnapshot[] = idleNames.map((name, i) => {
    const lastMs = nowMs - (i + 1) * 45 * 60_000;
    const status = i < 12 ? 'today' : 'idle';
    return {
      name,
      displayName: name,
      path: `/idle26/${name}`,
      status,
      lastActivity: new Date(lastMs).toISOString(),
      sessions: [
        {
          id: `idle26-${i + 1}`,
          title: `Oturum ${i + 1}`,
          model: models[i % models.length]!,
          status,
          activity: 'idle',
          lastActivity: new Date(lastMs).toISOString(),
          helpers: [],
        },
      ],
    };
  });
  await renderSnapshot(
    { generatedAt: new Date(nowMs).toISOString(), projects: idle26Projects },
    nowMs,
    OUT_26_PATH,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
