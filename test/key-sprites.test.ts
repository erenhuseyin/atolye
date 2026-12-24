import { describe, expect, it } from 'vitest';
import { assignComponentsToCells } from '../scripts/key-sprites.js';

describe('key-sprites helpers', () => {
  it('assigns connected components to the cell containing their centroid without cutting across borders', () => {
    const width = 20;
    const height = 10;
    const data = new Uint8Array(width * height * 4);
    const setPx = (x: number, y: number, r = 200, g = 200, b = 200) => {
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    };

    // Component A: centroid in cell 0 (x=4..11, y=3..7 -> 8x5 = 40px, crosses x=10 border into cell 1)
    for (let y = 3; y <= 7; y++) {
      for (let x = 4; x <= 11; x++) {
        setPx(x, y);
      }
    }

    // Component B: entirely in cell 1 (x=14..17, y=2..6 -> 20px)
    for (let y = 2; y <= 6; y++) {
      for (let x = 14; x <= 17; x++) {
        setPx(x, y);
      }
    }

    // Tiny speck (area 3 < 12) in cell 1 -> should be dropped
    setPx(12, 0);
    setPx(13, 0);
    setPx(12, 1);

    const cells = assignComponentsToCells(data, width, height, 4, 2, 1, { minArea: 12 });
    expect(cells).toHaveLength(2);
    expect(cells[0]!.pixels).toHaveLength(40);
    expect(cells[0]!.maxX).toBe(11);
    expect(cells[1]!.pixels).toHaveLength(20);
    expect(cells[1]!.minX).toBe(14);
  });
});
