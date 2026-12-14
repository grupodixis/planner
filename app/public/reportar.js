/* 💡 Reportar una mejora o un error, con la captura de la pantalla (la hace el navegador, sin pedir permisos),
   marcas a mano encima, fotos propias y los datos técnicos del momento. Lo carga comun.js al usarlo.
   window.s360reportar.abrir()        → en el ordenador: captura la pantalla y abre el formulario
   window.s360reportar.modoMovil()    → en el móvil: un botón 📸 flotante; vas a la pantalla y lo tocas
   window.s360reportar.mios()         → mis reportes y en qué están */
(() => {
  'use strict';
  if (window.s360reportar) return;
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'disabled' || k === 'hidden') n[k] = !!v;
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, { method: metodo, credentials: 'same-origin', headers: cuerpo ? { 'Content-Type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d;
  }
  const toast = (t, error) => {
    const n = document.getElementById('toast');
    if (!n) { if (error) alert(t); return; }
    n.textContent = t; n.className = `toast ver${error ? ' error' : ''}`;
    clearTimeout(toast._t); toast._t = setTimeout(() => (n.className = 'toast'), 3200);
  };
  const v = (document.querySelector('script[src*="comun.js"]')?.src.match(/\?v=(\d+)/) || [])[1] || '';
  const ESTADO_TXT = { nuevo: '🆕 Recibido', revisando: '🔎 Revisando', planificado: '🗓 Planificado', hecho: '✔ Hecho', descartado: '✗ Descartado' };

  /* ---------- estilos (solo los de esta ventana) ---------- */
  document.head.append(el('style', {}, `
    .rep-dlg { width: min(760px, 96vw); max-height: 94vh; padding: 0; border-radius: 14px; }
    .rep-dlg form { display: flex; flex-direction: column; gap: 10px; padding: 16px; }
    .rep-dlg h3 { margin: 0; }
    .rep-tipos { display: flex; gap: 8px; }
    .rep-tipos label { flex: 1; display: flex; gap: 6px; align-items: center; justify-content: center; padding: 10px; border: 1px solid var(--borde, #444); border-radius: 10px; cursor: pointer; font-weight: 600; }
    .rep-tipos input { accent-color: var(--acento, #3b82f6); }
    .rep-tipos label:has(input:checked) { border-color: var(--acento, #3b82f6); background: color-mix(in srgb, var(--acento, #3b82f6) 14%, transparent); }
    .rep-dlg textarea { width: 100%; min-height: 90px; font: inherit; }
    .rep-lienzo { position: relative; border: 1px solid var(--borde, #444); border-radius: 10px; overflow: hidden; background: #111; }
    .rep-lienzo { text-align: center; }
    .rep-lienzo canvas { display: inline-block; max-width: 100%; max-height: 46vh; width: auto; height: auto; touch-action: none; cursor: crosshair; vertical-align: top; }
    .rep-barra { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .rep-barra .ayuda { margin: 0; }
    .rep-miniaturas { display: flex; gap: 6px; flex-wrap: wrap; }
    .rep-miniaturas img { height: 56px; border-radius: 6px; border: 1px solid var(--borde, #444); }
    .rep-pie { display: flex; gap: 8px; justify-content: flex-end; align-items: center; flex-wrap: wrap; position: sticky; bottom: -16px; margin: 0 -16px -16px; padding: 10px 16px 14px; background: var(--panel, #1c1c1c); border-top: 1px solid var(--borde, #333); }
    .rep-pie .rep-izq { margin-right: auto; display: flex; gap: 10px; flex-wrap: wrap; }
    .rep-flotante { position: fixed; right: 14px; bottom: calc(150px + env(safe-area-inset-bottom)); z-index: 2147483000; display: flex; gap: 6px; align-items: center; }
    .rep-flotante button { border-radius: 999px; padding: 12px 16px; font-weight: 700; box-shadow: 0 4px 18px rgba(0,0,0,.45); }
    .rep-flotante .rep-x { padding: 10px 13px; }
    .rep-mios li { list-style: none; padding: 8px 0; border-bottom: 1px solid var(--borde, #333); }
    .rep-mios ul { padding: 0; margin: 0; max-height: 60vh; overflow: auto; }
    .rep-mios .rep-nota { margin: 4px 0 0; padding: 6px 8px; border-left: 3px solid var(--acento, #3b82f6); }
  `));

  /* ---------- captura de la pantalla ---------- */
  let libP = null;
  const lib = () => (libP ||= new Promise((ok, mal) => {
    if (window.modernScreenshot) return ok(window.modernScreenshot);
    const s = el('script', { src: `/vendor/modern-screenshot-4.7.0.js${v ? `?v=${v}` : ''}` });
    s.onload = () => ok(window.modernScreenshot); s.onerror = () => { libP = null; mal(new Error('No se pudo cargar la captura')); };
    document.head.append(s);
  }));
  // Lo que se ve ahora mismo (sin este botón ni las ventanas de reporte)
  async function capturar() {
    const ms = await lib();
    const escala = Math.min(window.devicePixelRatio || 1, 2);
    const url = await ms.domToJpeg(document.documentElement, {
      quality: 0.82, scale: escala, width: innerWidth, height: innerHeight, backgroundColor: getComputedStyle(document.body).backgroundColor || '#111',
      style: { transform: `translate(${-scrollX}px, ${-scrollY}px)` },
      filter: (n) => !(n.classList && (n.classList.contains('rep-flotante') || n.classList.contains('rep-dlg'))),
      timeout: 8000,
    });
    const img = new Image();
    await new Promise((ok, mal) => { img.onload = ok; img.onerror = () => mal(new Error('Captura vacía')); img.src = url; });
    return img;
  }

  /* ---------- datos técnicos del momento ---------- */
  function contexto() {
    const r = window.s360errores || {};
    const u = window.s360?.usuario?.();
    return {
      url: location.pathname + location.search, titulo: document.title, version: v || null,
      navegador: navigator.userAgent, pantalla: `${innerWidth}×${innerHeight} @${window.devicePixelRatio || 1}x`,
      idioma: navigator.language, tactil: matchMedia('(pointer: coarse)').matches ? 'sí' : 'no',
      app_instalada: matchMedia('(display-mode: standalone)').matches ? 'sí' : 'no',
      vista: new URLSearchParams(location.search).get('vista') || document.querySelector('.md-tab[aria-current="page"], [aria-selected="true"]')?.textContent?.trim()?.slice(0, 60) || null,
      conexion: navigator.onLine ? (navigator.connection?.effectiveType || 'en línea') : 'sin conexión',
      errores: (r.errores || []).slice(-10), llamadas: (r.llamadas || []).slice(-10),
      ...(u ? { rol: u.rol } : {}),
    };
  }

  /* ---------- lienzo con marcas a mano ---------- */
  function lienzo(img) {
    const cv = el('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const cx = cv.getContext('2d');
    const marcas = [];
    const pintar = () => {
      cx.drawImage(img, 0, 0);
      cx.strokeStyle = '#ff2d55'; cx.lineWidth = Math.max(4, cv.width / 260); cx.lineCap = 'round'; cx.lineJoin = 'round';
      for (const m of marcas) { cx.beginPath(); m.forEach(([x, y], i) => (i ? cx.lineTo(x, y) : cx.moveTo(x, y))); cx.stroke(); }
    };
    const punto = (ev) => { const r = cv.getBoundingClientRect(); return [(ev.clientX - r.left) * (cv.width / r.width), (ev.clientY - r.top) * (cv.height / r.height)]; };
    let actual = null;
    cv.addEventListener('pointerdown', (ev) => { ev.preventDefault(); cv.setPointerCapture(ev.pointerId); actual = [punto(ev)]; marcas.push(actual); pintar(); });
    cv.addEventListener('pointermove', (ev) => { if (!actual) return; actual.push(punto(ev)); pintar(); });
    const fin = () => { actual = null; };
    cv.addEventListener('pointerup', fin); cv.addEventListener('pointercancel', fin);
    pintar();
    return {
      nodo: el('div', { class: 'rep-lienzo' }, cv),
      deshacer: () => { marcas.pop(); pintar(); },
      blob: () => new Promise((ok) => {
        // como mucho 1800 px de ancho: se lee bien y no pesa
        const f = Math.min(1, 1800 / cv.width);
        if (f === 1) return cv.toBlob(ok, 'image/jpeg', 0.8);
        const c2 = el('canvas'); c2.width = Math.round(cv.width * f); c2.height = Math.round(cv.height * f);
        c2.getContext('2d').drawImage(cv, 0, 0, c2.width, c2.height); c2.toBlob(ok, 'image/jpeg', 0.8);
      }),
    };
  }

  async function subir(blob, nombre) {
    const r = await fetch('/api/archivos', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': blob.type || 'image/jpeg', 'X-Nombre': encodeURIComponent(nombre) }, body: blob });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d.id;
  }

  /* ---------- formulario ---------- */
  function formulario(img, errorCaptura) {
    const ctx = contexto();
    const lz = img ? lienzo(img) : null;
    const fotos = [];   // { id, url }
    const conCaptura = el('input', { type: 'checkbox', checked: !!lz });
    const texto = el('textarea', { maxlength: 4000, required: '', placeholder: '¿Qué falla o qué mejorarías? Qué hacías, qué esperabas y qué ha pasado.' });
    const tipoMejora = el('input', { type: 'radio', name: 'rep-tipo', value: 'mejora', checked: !(ctx.errores || []).length });
    const tipoError = el('input', { type: 'radio', name: 'rep-tipo', value: 'error', checked: !!(ctx.errores || []).length });
    const minis = el('div', { class: 'rep-miniaturas' });
    const inFoto = el('input', { type: 'file', accept: 'image/*', multiple: '', hidden: true, onchange: async () => {
      for (const f of inFoto.files) {
        try { const id = window.s360?.subirArchivo ? await window.s360.subirArchivo(f) : await subir(f, f.name); fotos.push(id); minis.append(el('img', { src: `/api/archivos/${id}`, alt: 'foto adjunta' })); }
        catch (e) { toast(e.message, true); }
      }
      inFoto.value = '';
    } });
    const enviar = el('button', { type: 'submit', class: 'primario' }, 'Enviar');
    const gestiona = window.s360?.tiene?.('mejoras') || window.s360?.tiene?.('usuarios');
    const tecnico = el('details', {}, el('summary', { class: 'ayuda' }, 'Datos técnicos que se envían'),
      el('pre', { style: 'white-space:pre-wrap;font-size:11px;max-height:160px;overflow:auto;margin:6px 0 0' }, JSON.stringify(ctx, null, 1)));
    const dlg = el('dialog', { class: 'rep-dlg' }, el('form', { method: 'dialog' },
      el('h3', {}, '💡 Mejora o error'),
      el('div', { class: 'rep-tipos' }, el('label', {}, tipoMejora, ' 💡 Una mejora'), el('label', {}, tipoError, ' 🐞 Algo falla')),
      texto,
      lz ? [el('div', { class: 'rep-barra' }, el('label', {}, conCaptura, ' Enviar la captura de la pantalla'),
        el('span', { class: 'ayuda' }, '· dibuja encima con el dedo o el ratón para marcar la zona'),
        el('button', { type: 'button', class: 'ghost', onclick: () => lz.deshacer() }, '↶ Quitar la última marca')), lz.nodo]
        : el('p', { class: 'ayuda' }, `No se ha podido hacer la captura${errorCaptura ? ` (${errorCaptura})` : ''}. Puedes adjuntar una tuya.`),
      el('div', { class: 'rep-barra' }, el('button', { type: 'button', class: 'ghost', onclick: () => inFoto.click() }, '📎 Adjuntar foto o captura'), inFoto, minis),
      tecnico,
      el('div', { class: 'rep-pie' },
        el('span', { class: 'rep-izq' },
          el('a', { href: '#', onclick: (ev) => { ev.preventDefault(); dlg.close(); mios(); } }, 'Mis reportes'),
          gestiona ? el('a', { href: '/mejoras.html' }, 'Gestionar todos →') : null),
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'), enviar)));
    dlg.querySelector('form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!texto.value.trim()) { texto.focus(); return; }
      enviar.disabled = true; enviar.textContent = '⏳ Enviando…';
      try {
        const ids = [...fotos];
        if (lz && conCaptura.checked) ids.unshift(await subir(await lz.blob(), 'captura.jpg'));
        const r = await api('POST', '/api/mejoras', { tipo: tipoError.checked ? 'error' : 'mejora', texto: texto.value, contexto: ctx, archivos: ids });
        dlg.close(); toast(`Gracias: enviado como ${r.codigo}. Te avisaremos cuando esté.`);
      } catch (e) { toast(e.message, true); enviar.disabled = false; enviar.textContent = 'Enviar'; }
    });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); texto.focus();
  }

  async function abrir() {
    // primero la foto de lo que se ve; luego la ventana (si no, saldría en la captura)
    let img = null; let err = null;
    document.body.style.cursor = 'progress';
    try { img = await capturar(); } catch (e) { err = e.message; }
    document.body.style.cursor = '';
    formulario(img, err);
  }

  // En el móvil se reporta desde «Yo», que no es la pantalla del problema: un botón flotante para ir allí y tocarlo
  function modoMovil() {
    if (document.querySelector('.rep-flotante')) return;
    const caja = el('div', { class: 'rep-flotante' },
      el('button', { type: 'button', class: 'primario', onclick: async () => { caja.hidden = true; await abrir(); caja.remove(); } }, '📸 Reportar esta pantalla'),
      el('button', { type: 'button', class: 'ghost rep-x', 'aria-label': 'Cancelar', onclick: () => caja.remove() }, '✕'));
    document.body.append(caja);
    toast('Ve a la pantalla y toca 📸');
  }

  async function mios() {
    const lista = el('ul', {}, el('li', { class: 'ayuda' }, 'Cargando…'));
    const dlg = el('dialog', { class: 'rep-dlg rep-mios' }, el('form', { method: 'dialog' },
      el('h3', {}, 'Mis reportes'), lista,
      el('div', { class: 'rep-pie' }, el('button', { type: 'submit', class: 'primario' }, 'Cerrar'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    try {
      const d = await api('GET', '/api/mejoras?mias=1');
      lista.replaceChildren(...(d.mejoras.length ? d.mejoras.map((m) => el('li', {},
        el('div', {}, el('b', {}, `${m.tipo === 'error' ? '🐞' : '💡'} ${m.codigo} `), m.titulo),
        el('div', { class: 'ayuda' }, `${ESTADO_TXT[m.estado] || m.estado} · ${new Date(m.creado).toLocaleDateString('es-ES')}`),
        m.nota ? el('p', { class: 'rep-nota' }, m.nota) : null))
        : [el('li', { class: 'ayuda' }, 'Aún no has enviado ninguno.')]));
    } catch (e) { lista.replaceChildren(el('li', { class: 'ayuda' }, e.message)); }
  }

  window.s360reportar = { abrir, modoMovil, mios, capturar };
})();
