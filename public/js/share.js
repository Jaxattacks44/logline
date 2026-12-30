export const episodeText = (e) => [
  `LOGLINE · EP. ${e.number}`,
  `"${e.title}"`,
  ...(e.by ? [`Starring ${e.by}`] : []),
  `${e.dateText} · ${e.genre_tag}${e.rating ? ` · ${e.rating}` : ''}`,
  '',
  e.body,
].join('\n');

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SERIF = 'ui-serif, "New York", Georgia, serif';

function wrap(ctx, text, width) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (let word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= width) { line = next; continue; }
      if (line) out.push(line);
      // Break a single word that is wider than the card.
      while (ctx.measureText(word).width > width) {
        let n = word.length - 1;
        while (n > 1 && ctx.measureText(word.slice(0, n)).width > width) n--;
        out.push(word.slice(0, n)); word = word.slice(n);
      }
      line = word;
    }
    out.push(line);
  }
  return out;
}

export async function episodePng(e) {
  const W = 1080, PAD = 96, inner = W - PAD * 2;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const blocks = [];
  let y = 190;
  const add = (text, font, color, lineHeight, gap) => {
    ctx.font = font;
    for (const line of wrap(ctx, text, inner)) { blocks.push({ line, font, color, y }); y += lineHeight; }
    y += gap;
  };
  add(`“${e.title}”`, `600 68px ${SERIF}`, '#E8E6E1', 82, 6);
  if (e.rating) add(e.rating, `28px ${MONO}`, '#E8A33D', 40, 2);
  if (e.mvp_log) add(`MVP LOG: ${e.mvp_log}`, `26px ${MONO}`, '#8A919C', 38, 4);
  if (e.by) add(`STARRING ${e.by}`.toUpperCase(), `26px ${MONO}`, '#8A919C', 38, 4);
  add([e.genre_tag, e.runtime, e.toneName].filter(Boolean).join(' · ').toUpperCase(), `24px ${MONO}`, '#8A919C', 36, 40);
  add(e.body, '36px -apple-system, system-ui, sans-serif', '#C3C1BC', 56, 0);
  const H = Math.max(1080, y + 170);
  canvas.width = W; canvas.height = H;

  ctx.fillStyle = '#0B0D10'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#2C323C'; ctx.lineWidth = 2; ctx.strokeRect(40, 40, W - 80, H - 80);
  ctx.textBaseline = 'alphabetic';
  ctx.font = `26px ${MONO}`; ctx.fillStyle = '#8A919C';
  ctx.fillText(`EP. ${e.number}`, PAD, 108);
  ctx.textAlign = 'right'; ctx.fillText(e.dateText.toUpperCase(), W - PAD, 108); ctx.textAlign = 'left';
  ctx.fillStyle = '#2C323C'; ctx.fillRect(PAD, 132, inner, 2);
  for (const b of blocks) { ctx.font = b.font; ctx.fillStyle = b.color; ctx.fillText(b.line, PAD, b.y + 30); }
  ctx.fillStyle = '#2C323C'; ctx.fillRect(PAD, H - 136, inner, 2);
  ctx.font = `24px ${MONO}`; ctx.fillStyle = '#E8A33D'; ctx.textAlign = 'center';
  ctx.fillText('LOGLINE · TALO LABS', W / 2, H - 84);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('toBlob failed'))), 'image/png'));
}
