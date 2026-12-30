// Cuts pictures to size with a canvas. Only on macOS and Linux: on Windows the engine does it by itself (lib/thumbs.js).
import { S, get, post, onState } from './core.js';

const doing = new Set();
const base64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = no; r.readAsDataURL(blob); });
async function part(bitmap, j, w, h, type) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { alpha: false });
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, j.x, j.y, j.cw, j.ch, 0, 0, w, h);
  const blob = await new Promise((ok) => { c.toBlob(ok, type, 0.86); });
  c.width = c.height = 0; // gives the memory back at once
  return base64(blob);
}
async function cut(j) {
  let png = '', jpg = '';
  try {
    const res = await fetch(`/api/thumbs/picture?id=${j.picture}&size=ai`);
    // The colours and the way up stay as they are in the file, as on Windows.
    const bitmap = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', imageOrientation: 'none' });
    if (bitmap.width === j.iw && bitmap.height === j.ih) { png = await part(bitmap, j, j.w, j.h, 'image/png'); jpg = await part(bitmap, j, j.sw, j.sh, 'image/jpeg'); }
    bitmap.close();
  } catch (e) { console.error(e); }
  await post('thumbs/cut', { id: j.id, png, jpg }).catch(() => {}); // empty: the engine says that it did not work
}
async function work() {
  if (!S.thumbs?.cuts || doing.size) return;
  doing.add('list');
  try { for (;;) { const j = (await get('thumbs/cuts')).find((x) => !doing.has(x.id)); if (!j) break; doing.add(j.id); await cut(j); } } catch { /* the engine is gone, the next state tries again */ }
  doing.clear();
}
onState(work);
work();
