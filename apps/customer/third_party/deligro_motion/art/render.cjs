/* eslint-disable @typescript-eslint/no-require-imports -- a plain Node script, not part of the site */
// Saves town.js as the pictures the apps carry, and town_scenes.g.dart with their colours.
//   node apps/customer/third_party/deligro_motion/art/render.cjs        (needs Chrome)
const fs = require('fs'), path = require('path');
const { chromium } = require('@playwright/test');
const { FEST, town, rider } = require('./town.js');
const out = path.join(__dirname, '../assets/town');
const svg = (box, w, h, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${w}" height="${h}" style="display:block">${inner}</svg>`;
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ channel: 'chrome' });
  const p = await b.newPage({ viewport: { width: 1080, height: 1200 } });
  /** Draws, keeps one layer, and returns WebP bytes. */
  const shot = async (name, box, w, h, inner, layer) => {
    const data = await p.evaluate(async ([s, layer, w, h, q]) => {
      const d = new DOMParser().parseFromString(s, 'image/svg+xml'), root = d.documentElement, glow = [...d.querySelectorAll('.tw,.pop,.puff,.float,.flame')];
      if (layer === 'still') glow.forEach(e => e.remove());
      if (layer === 'glow') { // only the glowing parts, each still inside its own moved group
        const keep = new Set(); glow.forEach(e => { for (let n = e; n; n = n.parentElement) keep.add(n); e.querySelectorAll('*').forEach(c => keep.add(c)); });
        [...root.querySelectorAll('*')].forEach(e => { if (!keep.has(e) && !e.closest('defs')) e.remove(); });
      }
      const img = new Image(); img.src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' })); await img.decode();
      const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h);
      return c.toDataURL('image/webp', q).split(',')[1];
    }, [svg(box, w, h, inner), layer, w, h, layer === 'still' ? .9 : .86]);
    const buf = Buffer.from(data, 'base64'); fs.writeFileSync(path.join(out, name + '.webp'), buf); return buf.length;
  };
  let total = 0;
  for (const k in FEST) for (const layer of ['still', 'glow']) total += await shot(layer === 'still' ? k : k + '_glow', '0 60 360 270', 1080, 810, town(k, { sky: null }), layer);
  for (const [n, f, wet] of [['rider_day', {}, 0], ['rider_night', { night: 1 }, 0], ['rider_wet', { night: 1 }, 1]]) total += await shot(n, '-6 -8 78 50', 312, 200, rider(f, wet), 'all');
  await b.close();
  const hex = c => `Color(0xFF${c.slice(1).toUpperCase()})`;
  fs.writeFileSync(path.join(__dirname, '../lib/src/town_scenes.g.dart'), `// Written by art/render.cjs from art/town.js. Do not edit.
part of 'town.dart';

const _scenes = <String, TownScene>{
${Object.entries(FEST).map(([k, f]) => `  '${k}': TownScene._('${k}', sky: [${f.sky.map(hex).join(', ')}], ink: ${hex(f.ink)}, night: ${!!f.night}),`).join('\n')}
};
`);
  console.log(Object.keys(FEST).length, 'scenes,', Math.round(total / 1024), 'KB');
})();
