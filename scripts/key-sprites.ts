import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import sharp, { type FitEnum, type OverlayOptions } from "sharp";

const RAW_DIR = path.resolve("art/raw");
const OUT_DIR = path.resolve("public/sprites");
const MANIFEST_PATH = path.join(OUT_DIR, "manifest.json");
const PREVIEW_PATH = path.resolve("art/preview.png");

export const SPRITE_SCALE = 2;

export interface ManifestEntry {
  file: string;
  width: number;
  height: number;
  scale: number;
  frameWidth?: number;
  frameHeight?: number;
  baselineOffset?: number;
  sliceTop?: number;
  sliceBottom?: number;
  plainEndWidth?: number;
}

interface ResizeSpec {
  width?: number;
  height?: number;
  fit?: keyof FitEnum;
}

const POSE_CHARACTERS = [
  "worker-a",
  "worker-b",
  "worker-c",
  "worker-d",
  "ortaci",
] as const;

const POSE_SHEET_COLS = 4;
const POSE_SHEET_ROWS = 2;
const POSE_FRAME_COUNT = POSE_SHEET_COLS * POSE_SHEET_ROWS;
const TARGET_STANDING_HEIGHT = 84 * SPRITE_SCALE;
const STRIP_BASELINE_OFFSET = 2 * SPRITE_SCALE;
const MIN_COMPONENT_AREA = 12;

const TARGET_SIZES: Record<string, ResizeSpec> = {
  "pvc-window.png": { width: 952 * SPRITE_SCALE, height: 120 * SPRITE_SCALE, fit: "inside" },
  "ac-side.png": { width: 96 * SPRITE_SCALE, height: 80 * SPRITE_SCALE, fit: "inside" },
  "machine-table.png": { height: 84 * SPRITE_SCALE },
  "chair.png": { height: 58 * SPRITE_SCALE },
  "tea-corner.png": { height: 88 * SPRITE_SCALE },
  "piece-stack.png": { width: 40 * SPRITE_SCALE },
  "piece-single.png": { width: 34 * SPRITE_SCALE },
  "coat-flat.png": { width: 46 * SPRITE_SCALE },
  "coat-hanging.png": { height: 84 * SPRITE_SCALE },
};

const ACTIVE_SINGLE_FILES = new Set([
  "icons.png",
  ...Object.keys(TARGET_SIZES),
]);

const ICON_CENTERS_X = [208, 393, 578, 763, 950, 1135];
const ICON_CENTER_Y = 375;
const ICON_CELL_SIZE = 185;
const ICON_TARGET_SIZE = 46 * SPRITE_SCALE;

const CHROMA_TOLERANCE = 60;
const MAGENTA_CAST_THRESHOLD = 15;
const PREVIEW_MAX_THUMB = 260;
const PREVIEW_PADDING = 20;
const PREVIEW_COLS = 6;
const LABEL_HEIGHT = 28;
const MID_GREY = { r: 128, g: 128, b: 128, alpha: 1 };

function isChromaMagenta(r: number, g: number, b: number): boolean {
  return (
    Math.abs(r - 255) <= CHROMA_TOLERANCE &&
    g <= CHROMA_TOLERANCE &&
    Math.abs(b - 255) <= CHROMA_TOLERANCE
  );
}

function isMostlyMagenta(r: number, g: number, b: number): boolean {
  return (
    (r > 150 && b > 150 && g < 110) ||
    (r > 180 && b > 170 && g < 145 && Math.min(r, b) - g > 45)
  );
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function keyAndCleanRgba(
  data: Uint8Array,
  width: number,
  height: number,
  channels: number,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const alphaZero = new Uint8Array(width * height);

  // Pass 1: colour-distance key + mostly-magenta key
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const idx = p * channels;
      const r = data[idx]!;
      const g = data[idx + 1]!;
      const b = data[idx + 2]!;
      const a = data[idx + 3]!;

      if (a === 0 || isChromaMagenta(r, g, b) || isMostlyMagenta(r, g, b)) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        alphaZero[p] = 1;
      }
    }
  }

  // Pass 2: 1px alpha erosion at full resolution for transparent-adjacent pixels with magenta cast
  const toErode: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (alphaZero[p] === 1) continue;

      const idx = p * channels;
      const r = data[idx]!;
      const g = data[idx + 1]!;
      const b = data[idx + 2]!;
      const magentaCast = Math.min(r, b) - g;
      if (magentaCast <= MAGENTA_CAST_THRESHOLD) continue;

      let touchesTransparent = false;
      for (let dy = -1; dy <= 1 && !touchesTransparent; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          if (alphaZero[ny * width + nx] === 1) {
            touchesTransparent = true;
            break;
          }
        }
      }

      if (touchesTransparent) {
        toErode.push(p);
      }
    }
  }

  for (const p of toErode) {
    const idx = p * channels;
    data[idx] = 0;
    data[idx + 1] = 0;
    data[idx + 2] = 0;
    data[idx + 3] = 0;
    alphaZero[p] = 1;
  }

  // Pass 3: despill remaining opaque pixels with magenta cast and compute tight bounds
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (alphaZero[p] === 1) continue;

      const idx = p * channels;
      const r = data[idx]!;
      const g = data[idx + 1]!;
      const b = data[idx + 2]!;
      const m = Math.min(r, b) - g;
      if (m > 0) {
        data[idx] = Math.max(0, r - m);
        data[idx + 2] = Math.max(0, b - m);
      }

      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }

  return { minX, minY, maxX, maxY };
}

export interface CellComponentAssignment {
  cellIndex: number;
  pixels: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface AssignCellsOptions {
  minArea?: number;
  /** Optional cell index where small light-coloured wisps (e.g. cigarette smoke) are preserved */
  smokeCellIndex?: number;
}

/**
 * Finds 8-connected opaque components in an RGBA buffer and assigns each kept
 * component to the grid cell containing its centroid. This avoids cutting off
 * arms/sleeves that slightly cross cell borders while preventing neighbours
 * from leaking in.
 */
export function assignComponentsToCells(
  data: Uint8Array,
  width: number,
  height: number,
  channels: number,
  cols: number,
  rows: number,
  options?: AssignCellsOptions,
): CellComponentAssignment[] {
  const minArea = options?.minArea ?? MIN_COMPONENT_AREA;
  const smokeCellIndex = options?.smokeCellIndex;
  const totalPixels = width * height;
  const visited = new Uint8Array(totalPixels);
  const cellW = width / cols;
  const cellH = height / rows;

  const cells: CellComponentAssignment[] = Array.from({ length: cols * rows }, (_, i) => ({
    cellIndex: i,
    pixels: [],
    minX: width,
    minY: height,
    maxX: -1,
    maxY: -1,
  }));

  const queue = new Int32Array(totalPixels);

  for (let start = 0; start < totalPixels; start++) {
    if (visited[start] === 1) continue;
    if (data[start * channels + 3]! === 0) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    let sumX = 0;
    let sumY = 0;
    let sumLuma = 0;
    let cMinX = width;
    let cMinY = height;
    let cMaxX = -1;
    let cMaxY = -1;

    while (head < tail) {
      const p = queue[head++]!;
      const x = p % width;
      const y = (p - x) / width;
      sumX += x;
      sumY += y;
      if (x < cMinX) cMinX = x;
      if (y < cMinY) cMinY = y;
      if (x > cMaxX) cMaxX = x;
      if (y > cMaxY) cMaxY = y;

      const idx = p * channels;
      sumLuma += (data[idx]! + data[idx + 1]! + data[idx + 2]!) / 3;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const np = ny * width + nx;
          if (visited[np] === 1) continue;
          if (data[np * channels + 3]! === 0) continue;
          visited[np] = 1;
          queue[tail++] = np;
        }
      }
    }

    const area = tail;
    const cx = sumX / area;
    const cy = sumY / area;
    const col = Math.max(0, Math.min(cols - 1, Math.floor(cx / cellW)));
    const row = Math.max(0, Math.min(rows - 1, Math.floor(cy / cellH)));
    const cellIdx = row * cols + col;

    // Keep cigarette smoke wisps in the smoking cell even if slightly below minArea
    const avgLuma = sumLuma / area;
    const isSmokeWisp =
      smokeCellIndex !== undefined &&
      cellIdx === smokeCellIndex &&
      area >= 4 &&
      avgLuma >= 140 &&
      cy < (row + 0.65) * cellH;

    if (area < minArea && !isSmokeWisp) {
      continue;
    }

    const cell = cells[cellIdx]!;
    for (let i = 0; i < area; i++) {
      cell.pixels.push(queue[i]!);
    }
    if (cMinX < cell.minX) cell.minX = cMinX;
    if (cMinY < cell.minY) cell.minY = cMinY;
    if (cMaxX > cell.maxX) cell.maxX = cMaxX;
    if (cMaxY > cell.maxY) cell.maxY = cMaxY;
  }

  return cells;
}

/**
 * Estimates the horizontal centre of the figure's head/upper torso within a
 * tightly cropped cell image, ignoring thin side appendages (raised hand,
 * cigarette smoke, coat held to the side).
 */
export function findHeadTorsoCenterX(
  data: Uint8Array,
  width: number,
  height: number,
  channels: number,
): number {
  if (width <= 0 || height <= 0) return 0;

  const bandEnd = Math.max(1, Math.min(height, Math.round(height * 0.28)));
  const rows: Array<{ center: number; runLen: number }> = [];
  let maxRunLen = 0;

  for (let y = 0; y < bandEnd; y++) {
    let bestLen = 0;
    let bestStart = 0;
    let curLen = 0;
    let curStart = 0;
    for (let x = 0; x < width; x++) {
      const a = data[(y * width + x) * channels + 3]!;
      if (a > 0) {
        if (curLen === 0) curStart = x;
        curLen++;
        if (curLen > bestLen) {
          bestLen = curLen;
          bestStart = curStart;
        }
      } else {
        curLen = 0;
      }
    }
    if (bestLen > 0) {
      rows.push({ center: bestStart + (bestLen - 1) / 2, runLen: bestLen });
      if (bestLen > maxRunLen) maxRunLen = bestLen;
    }
  }

  // Filter to rows whose widest contiguous run is head-sized (>= 62% of max in top band)
  const headRows = rows.filter((r) => r.runLen >= maxRunLen * 0.62);
  const sample = headRows.length > 0 ? headRows : rows;
  if (sample.length === 0) return width / 2;

  const sortedCenters = sample.map((r) => r.center).sort((a, b) => a - b);
  return sortedCenters[Math.floor(sortedCenters.length / 2)]!;
}

interface ExtractedCell {
  buffer: Buffer;
  width: number;
  height: number;
  headCenterX: number;
}

function extractCellsFromKeyedSheet(
  data: Uint8Array,
  width: number,
  height: number,
  channels: number,
  isWorkSheet: boolean,
): ExtractedCell[] {
  const assigned = assignComponentsToCells(
    data,
    width,
    height,
    channels,
    POSE_SHEET_COLS,
    POSE_SHEET_ROWS,
    {
      minArea: MIN_COMPONENT_AREA,
      smokeCellIndex: isWorkSheet ? 5 : undefined,
    },
  );

  return assigned.map((cell) => {
    if (cell.pixels.length === 0 || cell.maxX < cell.minX || cell.maxY < cell.minY) {
      return {
        buffer: Buffer.alloc(4),
        width: 1,
        height: 1,
        headCenterX: 0.5,
      };
    }

    const cw = cell.maxX - cell.minX + 1;
    const ch = cell.maxY - cell.minY + 1;
    const out = Buffer.alloc(cw * ch * 4);

    for (const p of cell.pixels) {
      const sx = p % width;
      const sy = (p - sx) / width;
      const dx = sx - cell.minX;
      const dy = sy - cell.minY;
      const sIdx = p * channels;
      const dIdx = (dy * cw + dx) * 4;
      out[dIdx] = data[sIdx]!;
      out[dIdx + 1] = data[sIdx + 1]!;
      out[dIdx + 2] = data[sIdx + 2]!;
      out[dIdx + 3] = data[sIdx + 3]!;
    }

    const headCenterX = findHeadTorsoCenterX(out, cw, ch, 4);
    return { buffer: out, width: cw, height: ch, headCenterX };
  });
}

async function processPoseSheetSet(
  character: string,
  walkPath: string | null,
  workPath: string | null,
  idlePath: string | null,
): Promise<ManifestEntry[]> {
  const loadKeyed = async (filePath: string, isWork: boolean): Promise<ExtractedCell[]> => {
    const { data, info } = await sharp(filePath)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    keyAndCleanRgba(data, info.width, info.height, info.channels);
    return extractCellsFromKeyedSheet(data, info.width, info.height, info.channels, isWork);
  };

  const walkCells = walkPath ? await loadKeyed(walkPath, false) : null;
  const workCells = workPath ? await loadKeyed(workPath, true) : null;
  const idleCells = idlePath ? await loadKeyed(idlePath, false) : null;

  // Standing height: prefer work frame 1 (standing); fall back to walk frame 0 (front1) or idle frame 2
  const standingRawHeight =
    (workCells?.[1]?.height && workCells[1].height > 1 ? workCells[1].height : 0) ||
    (walkCells?.[0]?.height && walkCells[0].height > 1 ? walkCells[0].height : 0) ||
    (idleCells?.[2]?.height && idleCells[2].height > 1 ? idleCells[2].height : 0) ||
    300;
  const scale = TARGET_STANDING_HEIGHT / standingRawHeight;

  const buildStrip = async (
    fileName: string,
    cells: ExtractedCell[],
  ): Promise<ManifestEntry> => {
    const scaledFrames: Array<{
      png: Buffer;
      width: number;
      height: number;
      headCenterX: number;
    }> = [];

    for (const cell of cells) {
      const targetW = Math.max(1, Math.round(cell.width * scale));
      const targetH = Math.max(1, Math.round(cell.height * scale));
      const png = await sharp(cell.buffer, {
        raw: { width: cell.width, height: cell.height, channels: 4 },
      })
        .resize({
          width: targetW,
          height: targetH,
          fit: "fill",
          kernel: "lanczos3",
        })
        .png()
        .toBuffer();

      scaledFrames.push({
        png,
        width: targetW,
        height: targetH,
        headCenterX: cell.headCenterX * scale,
      });
    }

    let maxHalfW = 16;
    let maxH = TARGET_STANDING_HEIGHT;
    for (const f of scaledFrames) {
      const leftExt = Math.ceil(f.headCenterX);
      const rightExt = Math.ceil(f.width - f.headCenterX);
      if (leftExt > maxHalfW) maxHalfW = leftExt;
      if (rightExt > maxHalfW) maxHalfW = rightExt;
      if (f.height > maxH) maxH = f.height;
    }

    const halfW = maxHalfW + 2;
    const frameWidth = halfW * 2;
    const frameHeight = maxH + STRIP_BASELINE_OFFSET + 2;
    const baselineY = frameHeight - STRIP_BASELINE_OFFSET;

    const composites: OverlayOptions[] = scaledFrames.map((f, idx) => {
      const left = Math.max(
        idx * frameWidth,
        Math.min(
          (idx + 1) * frameWidth - f.width,
          Math.round(idx * frameWidth + halfW - f.headCenterX),
        ),
      );
      const top = Math.max(0, baselineY - f.height);
      return { input: f.png, left, top };
    });

    const totalWidth = frameWidth * POSE_FRAME_COUNT;
    const outPath = path.join(OUT_DIR, fileName);

    await sharp({
      create: {
        width: totalWidth,
        height: frameHeight,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite(composites)
      .png()
      .toFile(outPath);

    console.log(
      `Pose strip ${fileName} -> public/sprites/${fileName} (${totalWidth}x${frameHeight}, frame ${frameWidth}x${frameHeight}, baselineOffset ${STRIP_BASELINE_OFFSET}, scale ${scale.toFixed(4)})`,
    );

    return {
      file: fileName,
      width: totalWidth,
      height: frameHeight,
      scale: SPRITE_SCALE,
      frameWidth,
      frameHeight,
      baselineOffset: STRIP_BASELINE_OFFSET,
    };
  };

  const results: ManifestEntry[] = [];
  if (walkCells) {
    results.push(await buildStrip(`${character}-walk.png`, walkCells));
  }
  if (workCells) {
    results.push(await buildStrip(`${character}-work.png`, workCells));
  }
  if (idleCells) {
    results.push(await buildStrip(`${character}-idle.png`, idleCells));
  }
  return results;
}

async function processIconsStrip(
  inputPath: string,
  outputPath: string,
): Promise<ManifestEntry> {
  const meta = await sharp(inputPath).metadata();
  const imgW = meta.width ?? 0;
  const imgH = meta.height ?? 0;
  const half = Math.floor(ICON_CELL_SIZE / 2);

  const cellComposites: OverlayOptions[] = [];

  for (let i = 0; i < ICON_CENTERS_X.length; i++) {
    const cx = ICON_CENTERS_X[i]!;
    const left = Math.max(0, Math.min(imgW - ICON_CELL_SIZE, cx - half));
    const top = Math.max(0, Math.min(imgH - ICON_CELL_SIZE, ICON_CENTER_Y - half));

    const { data, info } = await sharp(inputPath)
      .extract({ left, top, width: ICON_CELL_SIZE, height: ICON_CELL_SIZE })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    keyAndCleanRgba(data, info.width, info.height, info.channels);

    const cellPng = await sharp(data, {
      raw: { width: info.width, height: info.height, channels: info.channels },
    })
      .resize({
        width: ICON_TARGET_SIZE,
        height: ICON_TARGET_SIZE,
        fit: "fill",
        kernel: "lanczos3",
      })
      .png()
      .toBuffer();

    cellComposites.push({
      input: cellPng,
      left: i * ICON_TARGET_SIZE,
      top: 0,
    });
  }

  const totalWidth = ICON_CENTERS_X.length * ICON_TARGET_SIZE;
  const totalHeight = ICON_TARGET_SIZE;

  await sharp({
    create: {
      width: totalWidth,
      height: totalHeight,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(cellComposites)
    .png()
    .toFile(outputPath);

  return {
    file: "icons.png",
    width: totalWidth,
    height: totalHeight,
    scale: SPRITE_SCALE,
    frameWidth: ICON_TARGET_SIZE,
    frameHeight: ICON_TARGET_SIZE,
  };
}

async function processSprite(
  name: string,
  inputPath: string,
  outputPath: string,
): Promise<ManifestEntry> {
  const { data, info } = await sharp(inputPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  const { minX, minY, maxX, maxY } = keyAndCleanRgba(data, width, height, channels);

  let pipeline = sharp(data, { raw: { width, height, channels } });

  if (maxX >= minX && maxY >= minY) {
    const trimmedW = maxX - minX + 1;
    const trimmedH = maxY - minY + 1;
    pipeline = pipeline.extract({
      left: minX,
      top: minY,
      width: trimmedW,
      height: trimmedH,
    });
  }

  const spec = TARGET_SIZES[name];
  if (spec) {
    pipeline = pipeline.resize({
      width: spec.width,
      height: spec.height,
      fit: spec.fit ?? "inside",
      kernel: "lanczos3",
    });
  }

  await pipeline.png().toFile(outputPath);
  const outMeta = await sharp(outputPath).metadata();
  return {
    file: name,
    width: outMeta.width ?? 0,
    height: outMeta.height ?? 0,
    scale: SPRITE_SCALE,
  };
}

async function buildPreview(fileNames: string[]): Promise<void> {
  const thumbs: Array<{
    name: string;
    buffer: Buffer;
    width: number;
    height: number;
  }> = [];

  for (const name of fileNames) {
    const filePath = path.join(OUT_DIR, name);
    const { data, info } = await sharp(filePath)
      .resize({
        width: PREVIEW_MAX_THUMB,
        height: PREVIEW_MAX_THUMB,
        fit: "inside",
        withoutEnlargement: true,
        kernel: "lanczos3",
      })
      .png()
      .toBuffer({ resolveWithObject: true });

    thumbs.push({
      name,
      buffer: data,
      width: info.width,
      height: info.height,
    });
  }

  const cols = Math.min(PREVIEW_COLS, Math.max(1, thumbs.length));
  const rows = Math.ceil(thumbs.length / cols);
  const colWidths = Array<number>(cols).fill(0);
  const rowHeights = Array<number>(rows).fill(0);

  for (let i = 0; i < thumbs.length; i++) {
    const t = thumbs[i]!;
    const c = i % cols;
    const r = Math.floor(i / cols);
    const neededW = Math.max(t.width, t.name.length * 8 + 12);
    if (neededW > colWidths[c]!) colWidths[c] = neededW;
    if (t.height > rowHeights[r]!) rowHeights[r] = t.height;
  }

  const totalWidth =
    colWidths.reduce((s, w) => s + w, 0) + PREVIEW_PADDING * (cols + 1);
  const totalHeight =
    rowHeights.reduce((s, h) => s + h + LABEL_HEIGHT, 0) + PREVIEW_PADDING * (rows + 1);

  const composites: OverlayOptions[] = [];
  const labelNodes: string[] = [];

  for (let i = 0; i < thumbs.length; i++) {
    const t = thumbs[i]!;
    const c = i % cols;
    const r = Math.floor(i / cols);

    let cellX = PREVIEW_PADDING;
    for (let k = 0; k < c; k++) cellX += colWidths[k]! + PREVIEW_PADDING;
    let cellY = PREVIEW_PADDING;
    for (let k = 0; k < r; k++) cellY += rowHeights[k]! + LABEL_HEIGHT + PREVIEW_PADDING;

    const cellW = colWidths[c]!;
    const cellH = rowHeights[r]!;
    const left = Math.round(cellX + (cellW - t.width) / 2);
    const top = Math.round(cellY + (cellH - t.height) / 2);

    composites.push({ input: t.buffer, left, top });

    const textX = Math.round(cellX + cellW / 2);
    const textY = cellY + cellH + 18;
    labelNodes.push(
      `<text x="${textX}" y="${textY}" text-anchor="middle" font-family="monospace" font-size="13" fill="#ffffff">${escapeXml(t.name)}</text>`,
    );
  }

  const labelsSvg = Buffer.from(
    `<svg width="${totalWidth}" height="${totalHeight}" xmlns="http://www.w3.org/2000/svg">${labelNodes.join("")}</svg>`,
  );
  composites.push({ input: labelsSvg, left: 0, top: 0 });

  await sharp({
    create: {
      width: totalWidth,
      height: totalHeight,
      channels: 4,
      background: MID_GREY,
    },
  })
    .composite(composites)
    .png()
    .toFile(PREVIEW_PATH);
}

async function main(): Promise<void> {
  await fs.mkdir(RAW_DIR, { recursive: true });
  await fs.mkdir(OUT_DIR, { recursive: true });

  const rawFiles = new Set(
    (await fs.readdir(RAW_DIR)).filter((f) => f.toLowerCase().endsWith(".png")),
  );

  if (rawFiles.size === 0) {
    await fs.writeFile(
      MANIFEST_PATH,
      `${JSON.stringify({ sprites: [] }, null, 2)}\n`,
      "utf8",
    );
    console.log("No raw PNG files found in art/raw/. Wrote empty manifest.json.");
    return;
  }

  const manifestEntries: ManifestEntry[] = [];
  const handledFiles = new Set<string>();

  // 1. Pose sheet sets (worker-a..d, ortaci: walk, work, optional idle)
  for (const character of POSE_CHARACTERS) {
    const walkFile = `${character}-walk.png`;
    const workFile = `${character}-work.png`;
    const idleFile = `${character}-idle.png`;
    const walkPath = rawFiles.has(walkFile) ? path.join(RAW_DIR, walkFile) : null;
    const workPath = rawFiles.has(workFile) ? path.join(RAW_DIR, workFile) : null;
    const idlePath = rawFiles.has(idleFile) ? path.join(RAW_DIR, idleFile) : null;
    if (walkPath) handledFiles.add(walkFile);
    if (workPath) handledFiles.add(workFile);
    if (idlePath) handledFiles.add(idleFile);
    if (!walkPath && !workPath && !idlePath) continue;

    const entries = await processPoseSheetSet(character, walkPath, workPath, idlePath);
    manifestEntries.push(...entries);
  }

  // 2. Remaining active individual sprites
  const otherFiles = [...rawFiles]
    .filter((f) => !handledFiles.has(f) && ACTIVE_SINGLE_FILES.has(f))
    .sort();

  for (const name of otherFiles) {
    const inputPath = path.join(RAW_DIR, name);
    const outputPath = path.join(OUT_DIR, name);

    if (name === "icons.png") {
      const entry = await processIconsStrip(inputPath, outputPath);
      console.log(
        `Sliced & keyed ${name} -> public/sprites/${name} (${entry.width}x${entry.height}, frame ${entry.frameWidth}x${entry.frameHeight}, scale ${entry.scale})`,
      );
      manifestEntries.push(entry);
    } else {
      const entry = await processSprite(name, inputPath, outputPath);
      console.log(
        `Keyed, cleaned & resized ${name} -> public/sprites/${name} (${entry.width}x${entry.height}, scale ${entry.scale})`,
      );
      manifestEntries.push(entry);
    }
  }

  manifestEntries.sort((a, b) => a.file.localeCompare(b.file));

  // Delete stale PNGs in public/sprites/
  const generatedSet = new Set(manifestEntries.map((e) => e.file));
  const existingOut = await fs.readdir(OUT_DIR);
  for (const f of existingOut) {
    if (f.toLowerCase().endsWith(".png") && !generatedSet.has(f)) {
      await fs.unlink(path.join(OUT_DIR, f));
      console.log(`Removed stale sprite public/sprites/${f}`);
    }
  }

  await fs.writeFile(
    MANIFEST_PATH,
    `${JSON.stringify({ scale: SPRITE_SCALE, sprites: manifestEntries }, null, 2)}\n`,
    "utf8",
  );
  console.log(`Manifest written to ${MANIFEST_PATH} (${manifestEntries.length} sprites)`);

  await buildPreview(manifestEntries.map((e) => e.file));
  console.log(`Preview written to ${PREVIEW_PATH}`);
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
