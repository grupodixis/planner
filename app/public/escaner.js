/* Escáner de documentos (albaranes, facturas, tickets, pedidos de proveedor) para el móvil y el ordenador.
   window.s360Escaner.abrir({ titulo, tipos, tipo, pedirNota, boton, alEnviar }) → pantalla completa:
   · «📷 Página»: foto con la cámara (o «🖼» de la galería / un PDF). Cada foto se RECORTA sola al papel (lo claro sobre
     el fondo), se endereza con ⟲ si hace falta y se MEJORA para leer (blanco y negro con contraste; «Color» la deja como estaba).
   · Varias páginas = un documento. Se suben como fotos (funciona sin cobertura: bandeja de salida) y el servidor hace el PDF.
   · alEnviar({ ids, tipo, nota }) lo hace quien lo abre (Capturar → /api/costes-docs/escaneo; compras locales → su ticket). */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'disabled' || k === 'hidden') n[k] = !!v;
      else if (k === 'value') n.value = v;
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const TIPOS = [['albaran', '📦 Albarán'], ['factura', '🧾 Factura'], ['ticket', '🧾 Ticket'], ['pedido', '📋 Pedido del proveedor']];
  const LADO = 1800;   // px del lado largo de cada página

  async function imagenDe(file) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* Safari antiguo */ }
    return await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(file); });
  }
  // umbral de Otsu sobre un histograma de 256
  function otsu(h, n) {
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * h[i];
    let sB = 0, wB = 0, max = 0, t = 128;
    for (let i = 0; i < 256; i++) {
      wB += h[i]; if (!wB) continue; const wF = n - wB; if (!wF) break;
      sB += i * h[i]; const mB = sB / wB, mF = (sum - sB) / wF; const v = wB * wF * (mB - mF) ** 2;
      if (v > max) { max = v; t = i; }
    }
    return t;
  }
  // el rectángulo del papel: filas y columnas donde la mayoría de puntos son claros, alrededor del centro
  function recorte(img) {
    const W = 220; const s = W / img.width; const H = Math.round(img.height * s);
    const cv = Object.assign(document.createElement('canvas'), { width: W, height: H }); const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, W, H);
    const d = cx.getImageData(0, 0, W, H).data; const g = new Uint8Array(W * H); const h = new Array(256).fill(0);
    for (let i = 0; i < W * H; i++) { const v = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) | 0; g[i] = v; h[v]++; }
    const t = otsu(h, W * H);
    const filas = new Array(H).fill(0); const cols = new Array(W).fill(0);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (g[y * W + x] > t) { filas[y]++; cols[x]++; }
    const tramo = (arr, tot) => { const c = Math.floor(arr.length / 2); if (arr[c] / tot < 0.45) return [0, arr.length - 1];
      let a = c, b = c; while (a > 0 && arr[a - 1] / tot >= 0.45) a--; while (b < arr.length - 1 && arr[b + 1] / tot >= 0.45) b++; return [a, b]; };
    const [y0, y1] = tramo(filas, W); const [x0, x1] = tramo(cols, H);
    const r = { x: x0 / s, y: y0 / s, w: (x1 - x0 + 1) / s, h: (y1 - y0 + 1) / s };
    // si casi no recorta o el «papel» es muy pequeño, mejor la foto entera
    if (r.w * r.h > img.width * img.height * 0.92 || r.w * r.h < img.width * img.height * 0.2) return { x: 0, y: 0, w: img.width, h: img.height, nada: true };
    const m = 0.01 * Math.max(img.width, img.height);
    return { x: Math.max(0, r.x - m), y: Math.max(0, r.y - m), w: Math.min(img.width, r.w + 2 * m), h: Math.min(img.height, r.h + 2 * m) };
  }
  // dibuja la página: recorte, giro y «documento» (gris con niveles estirados) o color
  function dibujar(p) {
    const r = p.recortar ? p.rect : { x: 0, y: 0, w: p.img.width, h: p.img.height };
    const k = Math.min(1, LADO / Math.max(r.w, r.h)); const w = Math.round(r.w * k), h = Math.round(r.h * k);
    const gira = p.giro % 180 !== 0;
    const cv = Object.assign(document.createElement('canvas'), { width: gira ? h : w, height: gira ? w : h }); const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.translate(cv.width / 2, cv.height / 2); cx.rotate(p.giro * Math.PI / 180);
    cx.drawImage(p.img, r.x, r.y, r.w, r.h, -w / 2, -h / 2, w, h);
    cx.setTransform(1, 0, 0, 1, 0, 0);
    if (!p.color) {
      const im = cx.getImageData(0, 0, cv.width, cv.height); const d = im.data; const n = d.length / 4;
      const h2 = new Array(256).fill(0); const g = new Uint8ClampedArray(n);
      for (let i = 0; i < n; i++) { const v = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) | 0; g[i] = v; h2[v]++; }
      // niveles: el 3 % más oscuro a negro y lo que pasa del 40 % más claro a blanco (el papel queda blanco)
      let acc = 0, lo = 0, hi = 255; for (let i = 0; i < 256; i++) { acc += h2[i]; if (acc > n * 0.03) { lo = i; break; } }
      acc = 0; for (let i = 255; i >= 0; i--) { acc += h2[i]; if (acc > n * 0.4) { hi = i; break; } }
      const esc = 255 / Math.max(20, hi - lo);
      for (let i = 0; i < n; i++) { const v = Math.max(0, Math.min(255, (g[i] - lo) * esc)); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; }
      cx.putImageData(im, 0, 0);
    }
    return cv;
  }

  function abrir({ titulo = '📄 Escanear documento', tipos = TIPOS, tipo = null, pedirNota = true, boton = 'Enviar a Compras', ayuda = null, alEnviar }) {
    const paginas = []; let tipoSel = tipo; let enviando = false;
    const inCam = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
    const inGal = el('input', { type: 'file', accept: 'image/*,application/pdf', multiple: true, hidden: true });
    const lista = el('div', { class: 'esc-paginas' });
    const nota = el('textarea', { rows: 2, placeholder: 'Nota (opcional): para qué es, de qué obra…', maxlength: 300 });
    const enviar = el('button', { type: 'button', class: 'primario esc-enviar', disabled: true }, boton);
    const fondo = el('div', { class: 'esc-fondo', role: 'dialog', 'aria-modal': 'true', 'aria-label': titulo },
      el('div', { class: 'esc-caja' },
        el('div', { class: 'esc-cab' }, el('b', {}, titulo), el('button', { type: 'button', class: 'ghost', 'aria-label': 'Cerrar', onclick: () => cerrar() }, '✕')),
        ayuda ? el('p', { class: 'esc-ayuda' }, ayuda) : el('p', { class: 'esc-ayuda' }, 'Pon el papel sobre algo oscuro, que se vea entero y sin sombras. Una foto por página.'),
        lista,
        el('div', { class: 'esc-anadir' },
          el('button', { type: 'button', class: 'primario', onclick: () => inCam.click() }, '📷 Hacer foto de una página'),
          el('button', { type: 'button', class: 'ghost', onclick: () => inGal.click() }, '🖼 De la galería o PDF')),
        tipos?.length ? [el('div', { class: 'esc-et' }, '¿Qué es?'), el('div', { class: 'esc-tipos' }, tipos.map(([k, t]) => el('button', { type: 'button', class: `esc-tipo${tipoSel === k ? ' on' : ''}`, 'data-k': k, onclick: (ev) => {
          tipoSel = k; fondo.querySelectorAll('.esc-tipo').forEach((b) => b.classList.toggle('on', b.dataset.k === k)); listo(); } }, t)))] : null,
        pedirNota ? nota : null,
        enviar, inCam, inGal));
    const listo = () => { enviar.disabled = enviando || !paginas.length || (tipos?.length && !tipoSel); enviar.textContent = enviando ? 'Enviando…' : paginas.length > 1 ? `${boton} (${paginas.length} páginas)` : boton; };
    const pintar = () => {
      lista.replaceChildren(...paginas.map((p, i) => {
        const img = p.pdf ? el('div', { class: 'esc-pdf' }, '📄', el('small', {}, p.pdf.name)) : el('img', { src: p.url, alt: `Página ${i + 1}` });
        return el('figure', { class: 'esc-pag' }, img, el('figcaption', {}, el('span', {}, `${i + 1}`),
          p.pdf ? null : el('button', { type: 'button', title: 'Girar', onclick: () => { p.giro = (p.giro + 90) % 360; rehacer(p); } }, '⟲'),
          p.pdf || p.rect?.nada ? null : el('button', { type: 'button', title: p.recortar ? 'Ver la foto entera' : 'Recortar al papel', onclick: () => { p.recortar = !p.recortar; rehacer(p); } }, p.recortar ? '⤢' : '✂'),
          p.pdf ? null : el('button', { type: 'button', title: p.color ? 'Blanco y negro (mejor para leer)' : 'Color', onclick: () => { p.color = !p.color; rehacer(p); } }, p.color ? '◐' : '🎨'),
          el('button', { type: 'button', title: 'Quitar', onclick: () => { paginas.splice(i, 1); pintar(); } }, '✕')));
      }));
      listo();
    };
    const rehacer = async (p) => {
      const cv = dibujar(p);
      p.blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.82));
      if (p.url) URL.revokeObjectURL(p.url); p.url = URL.createObjectURL(p.blob);
      pintar();
    };
    const anadir = async (files) => {
      for (const f of files) {
        if (f.type === 'application/pdf') { paginas.push({ pdf: f }); pintar(); continue; }
        try { const img = await imagenDe(f); const p = { img, giro: 0, recortar: true, color: false }; p.rect = recorte(img); paginas.push(p); await rehacer(p); }
        catch { alert('No se pudo leer esa foto'); }
      }
    };
    inCam.onchange = () => { anadir([...inCam.files]); inCam.value = ''; };
    inGal.onchange = () => { anadir([...inGal.files]); inGal.value = ''; };
    enviar.onclick = async () => {
      if (paginas.some((p) => p.pdf) && paginas.length > 1) { alert('Un PDF va solo: quita las demás páginas o envíalas aparte'); return; }
      enviando = true; listo();
      try {
        const ids = [];
        for (const [i, p] of paginas.entries()) {
          const f = p.pdf || new File([p.blob], `pagina-${i + 1}.jpg`, { type: 'image/jpeg' });
          ids.push(await window.s360.subirArchivo(f));
        }
        await alEnviar({ ids, tipo: tipoSel, nota: nota.value.trim() || null });
        cerrar();
      } catch (e) { alert(e.message || 'No se pudo enviar'); enviando = false; listo(); }
    };
    function cerrar() { paginas.forEach((p) => p.url && URL.revokeObjectURL(p.url)); fondo.remove(); document.body.classList.remove('esc-abierto'); }
    document.body.append(fondo); document.body.classList.add('esc-abierto');
    listo();
  }

  window.s360Escaner = { abrir, TIPOS };
})();
