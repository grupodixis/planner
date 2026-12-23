/* ☀️ Genera public/tema-claro.css a partir de los estilos oscuros: los mismos colores con otra luminosidad según para qué se
   usan (fondo, texto o borde). No se edita a mano: se cambia el estilo oscuro y se vuelve a generar con «npm run tema».
   · Los selectores van con :where(html[data-tema…]), que no suma peso: la cascada queda igual que en oscuro. Por eso se copian
     TODAS las propiedades de color de cada regla (también «none» o una variable), en su orden.
   · «claro» y «suave» comparten hoja: los grises salen de tres variables (--nh, --ns, --nl).
   · Los arreglos a mano van en public/tema-ajustes.css, que se añade al final. */
const fs = require('fs');
const path = require('path');
const PUB = path.join(__dirname, '..', 'public');
const HOJAS = ['styles.css', 'panel.css', 'gestor-informes.css', 'personas.css', 'rrhh.css'];
const W = ':where(html[data-tema="claro"], html[data-tema="suave"])';
const PROP = /^(color|background(-color|-image)?|border(-(top|right|bottom|left|block|inline|color|block-start|block-end|inline-start|inline-end))?(-color)?|outline(-color)?|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration(-color)?|column-rule|scrollbar-color|color-scheme)$/;

const hex = (h) => { h = h.slice(1); if (h.length <= 4) h = [...h].map((x) => x + x).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1); };
const leer = (m) => { if (m === 'white') return [255, 255, 255, 1]; if (m === 'black') return [0, 0, 0, 1]; if (m[0] === '#') return [4, 5, 7, 9].includes(m.length) ? hex(m) : null; const n = (m.match(/[\d.]+/g) || []).map(Number); return n.length >= 3 ? [n[0], n[1], n[2], n[3] ?? 1] : null; };
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255; const M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 2, d = M - m; if (!d) return [0, 0, l];
  const h = M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; return [(h * 60 + 360) % 360, d / (1 - Math.abs(2 * l - 1)), l];
}
const pc = (x) => `${+(x * 100).toFixed(1)}%`;
const alfa = (a) => (a < 1 ? ` / ${+a.toFixed(2)}` : '');
const gris = (l, a) => (l > 0.8 && a >= 1 ? `hsl(var(--nh) var(--ns) calc(${pc(l)} - var(--nl)))` : `hsl(var(--nh) 8% ${pc(l)}${alfa(a)})`);
const tono = (h, s, l, a) => `hsl(${Math.round(h)} ${pc(s)} ${pc(l)}${alfa(a)})`;
function cambia(c, uso) {
  const [h, s, l] = hsl(c); const a = c[3]; const neutro = s < 0.12 || l < 0.06 || l > 0.97;
  if (uso === 'sombra') return `rgb(30 40 60${alfa(Math.min(0.28, a * 0.3))})`;
  if (uso === 'texto') return neutro ? gris(l >= 0.45 ? Math.max(0.13, Math.min(0.4, (1 - l) * 0.95)) : l, a) : l >= 0.4 ? tono(h, Math.min(s, 0.8), Math.min(0.31, 1 - l), a) : tono(h, s, l, a);
  if (uso === 'borde') return neutro ? gris(l < 0.5 ? 0.98 - l * 0.75 : Math.max(0.3, 1 - l), a) : l < 0.4 ? tono(h, Math.min(s, 0.55), 0.76, a) : tono(h, s, Math.min(l, 0.48), a);
  if (a < 1 && neutro) return l > 0.5 ? gris(0.1, a) : gris(0.1, a * 0.3);
  if (l < 0.36) return neutro ? gris(1 - l * 0.3, a) : tono(h, Math.max(0.45, Math.min(s, 0.75)), 0.965 - l * 0.2, a);
  return null;   // un color lleno (botón, etiqueta): se queda
}
const COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|(?<![\w-])(?:white|black)(?![\w-])/g;
// una variable con color: «…-bg» es un fondo; las demás se usan para texto y bordes
const usoDe = (p) => (p.startsWith('--') ? (/bg|fondo|panel|card/.test(p) ? 'fondo' : 'texto') : /shadow/.test(p) ? 'sombra' : /^(color|fill|caret-color)$/.test(p) ? 'texto' : /border|outline|stroke|decoration|rule/.test(p) ? 'borde' : 'fondo');
const trocear = (s, sep) => { const o = []; let n = 0, q = '', ini = 0; for (let i = 0; i < s.length; i++) { const x = s[i]; if (q) { if (x === q) q = ''; } else if (x === '"' || x === "'") q = x; else if (x === '(' || x === '[') n++; else if (x === ')' || x === ']') n--; else if (x === sep && !n) { o.push(s.slice(ini, i)); ini = i + 1; } } o.push(s.slice(ini)); return o.map((x) => x.trim()).filter(Boolean); };
const selector = (sel) => trocear(sel, ',').map((s) => (/^(html|:root)/.test(s) ? s.replace(/^(html|:root)/, (m) => `${m}:where([data-tema="claro"], [data-tema="suave"])`) : `${W} ${s}`)).join(', ');

function convertir(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const bloque = (s) => {
    let out = '', p = 0;
    while (p < s.length) {
      const a = s.indexOf('{', p); if (a < 0) break;
      const sel = s.slice(p, a).replace(/^[\s\S]*;/, '').trim(); let d = 1, q = a + 1;
      while (d && q < s.length) { if (s[q] === '{') d++; if (s[q] === '}') d--; q++; }
      const dentro = s.slice(a + 1, q - 1); p = q;
      if (/^@(keyframes|-webkit-keyframes|font-face|page)|^@media print/.test(sel)) continue;
      if (sel.startsWith('@')) { const x = bloque(dentro); if (x) out += `${sel} {\n${x}}\n`; continue; }
      const decs = trocear(dentro, ';').map((x) => { const k = x.indexOf(':'); return [x.slice(0, k).trim(), x.slice(k + 1).trim()]; });
      // sobre un color lleno, el texto se queda como está (o blanco, si el color es una de las variables, que en claro son más oscuras)
      const fondo = decs.find(([k]) => /^background(-color)?$/.test(k))?.[1] || '';
      const m = !/gradient|mix/.test(fondo) && fondo.match(/^(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))/); const f = m && leer(m[1]);
      const lleno = f && f[3] >= 0.6 && cambia(f, 'fondo') === null; const variable = /^var\(--(azul|verde|naranja|rojo)(?![\w-])/.test(fondo);
      const ds = [];
      for (const [k, v] of decs) {
        if (sel === ':root' && BASE.includes(` ${k}:`)) continue;   // las variables base se ponen abajo
        if (!PROP.test(k) && !(k.startsWith('--') && k !== '--c' && v.match(COLOR))) continue;
        if (k === 'color' && lleno) { ds.push(`${k}: ${v}`); continue; }
        if (k === 'color' && variable) { ds.push('color: #fff'); continue; }
        if (k === 'color-scheme') { ds.push('color-scheme: light'); continue; }
        if (k === 'color' && /^var\(--c\b/.test(v)) { ds.push(`color: color-mix(in srgb, ${v} 62%, #000)`); continue; }
        ds.push(`${k}: ${v.replace(COLOR, (x) => { const c = leer(x); return (c && cambia(c, usoDe(k))) || x; })}`);
      }
      if (ds.length) out += `${selector(sel)} { ${ds.join('; ')}; }\n`;
    }
    return out;
  };
  return bloque(css);
}
const BASE = `html[data-tema="claro"], html[data-tema="suave"] { color-scheme: light; --nh: 220; --ns: 14%; --nl: 0%;
  --bg: #f3f4f6; --panel: #ffffff; --borde: #c9ced6; --texto: #1c2128; --suave: #5c6572; --linea: #e3e6eb; --maq: #3d4550;
  --verde: #1f7a35; --verde-bg: #e2f4e6; --azul: #1767b8; --azul-bg: #dfecfb; --naranja: #a3560a; --naranja-bg: #fdeeda; --rojo: #c02f2f; --rojo-bg: #fde5e5; }
html[data-tema="suave"] { --nh: 40; --ns: 22%; --nl: 5%; --bg: #e6e3dc; --panel: #f5f2ec; --borde: #c6c0b4; --texto: #2a2824; --suave: #625b50; --linea: #dfdacf; }
`;
const generar = () =>  `/* Generado por tools/tema-claro.js: no editar. Los arreglos a mano, en tema-ajustes.css */\n${BASE}${HOJAS.map((f) => convertir(fs.readFileSync(path.join(PUB, f), 'utf8'))).join('')}${fs.readFileSync(path.join(PUB, 'tema-ajustes.css'), 'utf8')}`;
module.exports = { generar, SALIDA: path.join(PUB, 'tema-claro.css') };
if (require.main === module) { const s = generar(); fs.writeFileSync(module.exports.SALIDA, s); console.log(`tema-claro.css: ${Math.round(s.length / 1024)} KB`); }
