import type { DisclosedChainView } from '@shared/types';
import { fetchAuthorizedAssetBlob } from '../api';

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function generateChainCollageBlob(
  chain: DisclosedChainView,
  token: string
): Promise<Blob> {
  const visibleEntries = chain.entries.filter((e) => !e.hidden);
  const pad = 36;
  const cardW = 760;
  const headerH = 120;
  const gap = 24;

  // Measure dynamic card heights
  const heights: number[] = [];
  const tempCanvas = document.createElement('canvas');
  const tctx = tempCanvas.getContext('2d')!;
  tctx.font = '700 28px Nunito, sans-serif';

  for (const entry of visibleEntries) {
    if (entry.type === 'draw' && entry.assetUrl) {
      heights.push(580);
    } else {
      const lines = wrapText(tctx, entry.text ?? '(Skipped)', cardW - 60);
      heights.push(Math.max(120, 74 + lines.length * 36));
    }
  }

  const totalH = headerH + heights.reduce((a, b) => a + b + gap, 0) + pad * 2;
  const canvas = document.createElement('canvas');
  canvas.width = cardW + pad * 2;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d')!;

  // Background sketchbook ink + cream sheet
  ctx.fillStyle = '#17283A';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#FFF8E8';
  ctx.fillRect(14, 14, canvas.width - 28, canvas.height - 28);
  ctx.strokeStyle = '#17283A';
  ctx.lineWidth = 4;
  ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28);

  // Header
  ctx.fillStyle = '#D64C40';
  ctx.font = '700 38px Fredoka, sans-serif';
  ctx.fillText('Doodle Loop', pad + 8, 66);
  ctx.fillStyle = '#17283A';
  ctx.font = '600 22px Nunito, sans-serif';
  ctx.fillText(`${chain.originNickname}'s Story Chain`, pad + 8, 100);

  let y = headerH + pad;
  for (let i = 0; i < visibleEntries.length; i++) {
    const entry = visibleEntries[i];
    const ch = heights[i];

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(pad, y, cardW, ch);
    ctx.strokeStyle = '#17283A';
    ctx.lineWidth = 3;
    ctx.strokeRect(pad, y, cardW, ch);

    ctx.fillStyle = entry.type === 'prompt' ? '#D64C40' : entry.type === 'draw' ? '#3668B8' : '#2E7D46';
    ctx.font = '700 18px Fredoka, sans-serif';
    const roleLabel =
      entry.type === 'prompt' ? 'ORIGINAL PHRASE' : entry.type === 'draw' ? 'DRAWING' : 'GUESS';
    ctx.fillText(
      `${i + 1}. ${roleLabel} — ${entry.authorNickname}${entry.isRecovery ? ' (recovery)' : ''}`,
      pad + 20,
      y + 32
    );

    if (entry.type === 'draw' && entry.assetUrl) {
      try {
        const blob = await fetchAuthorizedAssetBlob(entry.assetUrl, token);
        const bitmap = await createImageBitmap(blob);
        ctx.drawImage(bitmap, pad + 30, y + 48, 680, 510);
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 2;
        ctx.strokeRect(pad + 30, y + 48, 680, 510);
        bitmap.close();
      } catch {
        ctx.fillStyle = '#556B82';
        ctx.font = '600 22px Nunito, sans-serif';
        ctx.fillText('(Drawing unavailable)', pad + 24, y + 100);
      }
    } else {
      ctx.fillStyle = '#17283A';
      ctx.font = '700 28px Nunito, sans-serif';
      const lines = wrapText(ctx, entry.text ?? '(Skipped)', cardW - 60);
      lines.forEach((line, idx) => {
        ctx.fillText(line, pad + 24, y + 76 + idx * 36);
      });
    }

    y += ch + gap;
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Could not export collage PNG'));
    }, 'image/png');
  });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
