/**
 * Non-recursive scanline flood fill operating directly on ImageData RGBA pixels.
 * Strictly bounded to O(width * height) with color tolerance matching so large fills never hang.
 */
export function hexToRgba(hex: string): [number, number, number, number] {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16) || 0;
  const g = parseInt(h.slice(2, 4), 16) || 0;
  const b = parseInt(h.slice(4, 6), 16) || 0;
  return [r, g, b, 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function floodFillImageData(
  imageData: ImageData,
  startX: number,
  startY: number,
  fillHex: string,
  tolerance = 36
): { changedPixels: number } {
  const { width, height, data } = imageData;
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sx >= width || sy < 0 || sy >= height) return { changedPixels: 0 };

  const [fr, fg, fb, fa] = hexToRgba(fillHex);
  const startIdx = (sy * width + sx) * 4;
  const tr = data[startIdx];
  const tg = data[startIdx + 1];
  const tb = data[startIdx + 2];
  const ta = data[startIdx + 3];

  // If clicking same color within tiny threshold, skip
  if (
    Math.abs(tr - fr) <= 2 &&
    Math.abs(tg - fg) <= 2 &&
    Math.abs(tb - fb) <= 2 &&
    Math.abs(ta - fa) <= 2
  ) {
    return { changedPixels: 0 };
  }

  const tolSq = tolerance * tolerance * 3;
  const matches = (offset: number): boolean => {
    const dr = data[offset] - tr;
    const dg = data[offset + 1] - tg;
    const db = data[offset + 2] - tb;
    const da = data[offset + 3] - ta;
    return dr * dr + dg * dg + db * db + da * da <= tolSq;
  };

  const visited = new Uint8Array(width * height);
  const stack: number[] = [sx, sy];
  let changedPixels = 0;
  const maxIterations = width * height;
  let iterations = 0;

  while (stack.length > 0 && iterations < maxIterations) {
    iterations++;
    const y = stack.pop()!;
    let x = stack.pop()!;
    let p = y * width + x;
    if (visited[p]) continue;

    // Move to left edge of contiguous span
    while (x >= 0 && !visited[y * width + x] && matches((y * width + x) * 4)) {
      x--;
    }
    x++;

    let spanUp = false;
    let spanDown = false;

    while (x < width) {
      p = y * width + x;
      if (visited[p]) break;
      const off = p * 4;
      if (!matches(off)) break;

      visited[p] = 1;
      data[off] = fr;
      data[off + 1] = fg;
      data[off + 2] = fb;
      data[off + 3] = fa;
      changedPixels++;

      if (y > 0) {
        const upP = (y - 1) * width + x;
        const upMatch = !visited[upP] && matches(upP * 4);
        if (!spanUp && upMatch) {
          stack.push(x, y - 1);
          spanUp = true;
        } else if (spanUp && !upMatch) {
          spanUp = false;
        }
      }

      if (y < height - 1) {
        const downP = (y + 1) * width + x;
        const downMatch = !visited[downP] && matches(downP * 4);
        if (!spanDown && downMatch) {
          stack.push(x, y + 1);
          spanDown = true;
        } else if (spanDown && !downMatch) {
          spanDown = false;
        }
      }

      x++;
    }
  }

  return { changedPixels };
}
