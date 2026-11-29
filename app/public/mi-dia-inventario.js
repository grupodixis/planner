/* App del móvil · 🔍 Leer etiquetas del inventario (QR) y lo que se hace con ellas.
   Lote: usar en mi trabajo (y apartar un retal), mover, colada y certificado, etiqueta, historial.
   Ubicación: lo que hay y «Traer aquí» escaneando varios seguidos (ráfaga).
   La cámara usa BarcodeDetector (Android) o jsQR (iPhone), incluido en la app. */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['hidden', 'disabled', 'checked', 'selected'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, { method: metodo, credentials: 'same-origin', headers: cuerpo ? { 'Content-Type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    if (r.status === 401) { location.replace('/pin.html'); throw new Error('Sesión caducada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || (navigator.onLine ? `Error ${r.status}` : 'Sin cobertura: hace falta conexión para leer la etiqueta'));
    return d;
  }
  const num = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000).replace('.', ',');
  const PEND = { colada: 'falta colada', certificado: 'falta certificado 3.1', etiqueta: 'sin etiqueta', ubicar: 'en Recepción: ubícalo' };
  const TIPO_MOV = { entrada: '⬇ Entró', traspaso: '↔ Movido', consumo: '✂ Usado', ajuste: '± Ajuste', retal: '♻ Retal', devolucion: '↩ Devuelto' };
  let ctx = { toast: () => {}, dia: () => null, permisos: [] };
  let dlg = null;
  const puedeG = () => ctx.permisos.some((k) => k === 'logistica' || k === 'compras');

  function dialogo() {
    if (!dlg) {
      dlg = el('dialog', { class: 'pl-dlg inv-dlg', 'aria-label': 'Inventario' });
      dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
      document.body.append(dlg);
    }
    if (!dlg.open) dlg.showModal();
    return dlg;
  }
  function cerrar() { parar(); if (dlg?.open) dlg.close(); }
  const cab = (titulo, volver) => el('header', { class: 'pl-cab' },
    volver ? el('button', { type: 'button', class: 'pl-x', 'aria-label': 'Volver', onclick: volver }, '‹') : null,
    el('b', {}, titulo), el('button', { type: 'button', class: 'pl-x', 'aria-label': 'Cerrar', onclick: cerrar }, '✕'));

  /* ---------- cámara ---------- */
  let flujo = null, bucle = null;
  function parar() { if (bucle) { clearTimeout(bucle); bucle = null; } if (flujo) { flujo.getTracks().forEach((t) => t.stop()); flujo = null; } }
  let jsQRCargado = null;
  const cargarJsQR = () => (jsQRCargado ||= new Promise((ok, mal) => {
    if (window.jsQR) return ok();
    const s = el('script', { src: '/vendor/jsQR-1.4.0.js' }); s.onload = ok; s.onerror = mal; document.head.append(s);
  }));
  const codigoDe = (txt) => { const t = String(txt || '').trim(); const m = t.match(/\/e\/([^/?#\s]+)/); return (m ? decodeURIComponent(m[1]) : t).toUpperCase(); };

  // escanear({ titulo, ayuda, rafaga, alLeer(codigo) → promesa; en ráfaga sigue leyendo })
  async function escanear({ titulo = '🔍 Leer etiqueta', ayuda = 'Apunta al QR de la etiqueta (lote o ubicación)', rafaga = false, alLeer, volver } = {}) {
    const d = dialogo();
    parar();
    const video = el('video', { class: 'inv-video', playsinline: '', muted: '', autoplay: '' });
    const estado = el('p', { class: 'inv-cam-txt' }, ayuda);
    const log = el('ul', { class: 'inv-rafaga' });
    const manual = el('input', { placeholder: 'o escribe el código (L-2611-014, U-0003)', autocapitalize: 'characters', class: 'inv-manual' });
    const leidos = new Map();
    async function leido(txt) {
      const c = codigoDe(txt);
      if (!c) return;
      if (leidos.has(c) && Date.now() - leidos.get(c) < 3000) return;   // la misma etiqueta sigue delante
      leidos.set(c, Date.now());
      navigator.vibrate?.(60);
      if (!rafaga) parar();
      try {
        const r = await alLeer(c);
        if (rafaga) log.prepend(el('li', { class: 'ok' }, `✔ ${r || c}`));
      } catch (e) {
        if (rafaga) log.prepend(el('li', { class: 'mal' }, `✗ ${c}: ${e.message}`)); else { ctx.toast(e.message, true); escanear({ titulo, ayuda, rafaga, alLeer, volver }); }
      }
    }
    d.replaceChildren(cab(titulo, volver),
      el('div', { class: 'inv-cam' }, video, el('div', { class: 'inv-marco' })),
      el('div', { class: 'inv-cam-pie' }, estado,
        el('form', { class: 'inv-manual-f', onsubmit: (ev) => { ev.preventDefault(); if (manual.value.trim()) leido(manual.value); manual.value = ''; } }, manual, el('button', { type: 'submit' }, 'Ir')),
        rafaga ? log : null,
        rafaga ? el('button', { type: 'button', class: 'primario md-grande', onclick: () => { parar(); (volver || cerrar)(); } }, 'Terminar') : null));
    try {
      flujo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
    } catch {
      estado.textContent = 'No se puede usar la cámara (permiso denegado o no hay). Escribe el código de la etiqueta.';
      return;
    }
    video.srcObject = flujo;
    await video.play().catch(() => {});
    let detector = null;
    if ('BarcodeDetector' in window) { try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { detector = null; } }
    if (!detector) await cargarJsQR().catch(() => { estado.textContent = 'No se ha podido cargar el lector. Escribe el código.'; });
    const lienzo = document.createElement('canvas');
    const ctx2 = lienzo.getContext('2d', { willReadFrequently: true });
    const vuelta = async () => {
      if (!flujo) return;
      try {
        if (video.readyState >= 2) {
          if (detector) {
            const r = await detector.detect(video);
            if (r[0]?.rawValue) await leido(r[0].rawValue);
          } else if (window.jsQR) {
            const w = Math.min(720, video.videoWidth), h = Math.round((video.videoHeight * w) / video.videoWidth);
            lienzo.width = w; lienzo.height = h;
            ctx2.drawImage(video, 0, 0, w, h);
            const img = ctx2.getImageData(0, 0, w, h);
            const r = window.jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
            if (r?.data) await leido(r.data);
          }
        }
      } catch { /* sigue */ }
      if (flujo) bucle = setTimeout(vuelta, 220);
    };
    vuelta();
  }

  /* ---------- abrir lo leído ---------- */
  async function abrirCodigo(c) {
    const r = await api('GET', `/api/inventario/codigo/${encodeURIComponent(c)}`);
    if (r.tipo === 'lote') fichaLote(r.lote);
    else fichaUbicacion(r.ubicacion);
    return c;
  }
  function leer() { escanear({ alLeer: abrirCodigo }); }

  /* ---------- lote ---------- */
  function fichaLote(l, volver) {
    const d = dialogo();
    const recargar = async () => fichaLote(await api('GET', `/api/inventario/lotes/${l.id}`), volver);
    const g = puedeG();
    const colada = el('input', { value: l.colada || '', placeholder: 'Nº de colada', class: 'inv-in' });
    const foto = el('input', { type: 'file', accept: 'image/*,application/pdf', capture: 'environment', hidden: true, onchange: async () => {
      try {
        const ids = []; for (const f of foto.files) ids.push(await window.s360.subirArchivo(f));
        await api('PUT', `/api/inventario/lotes/${l.id}`, { certificado: ids }); ctx.toast('Certificado guardado'); recargar();
      } catch (e) { ctx.toast(e.message, true); }
    } });
    d.replaceChildren(cab(l.codigo, volver),
      el('div', { class: 'pl-lista' },
        el('div', { class: 'tarj-inv' },
          el('b', {}, l.articulo || l.descripcion),
          el('small', {}, [l.colada ? `Colada ${l.colada}` : null, l.n_cert ? 'cert. 3.1 ✔' : null, l.proveedor, l.albaran ? `alb. ${l.albaran}` : null].filter(Boolean).join(' · ') || ' '),
          l.proyecto ? el('small', {}, `Para ${l.proyecto} ${l.proyecto_nombre || ''}`) : null,
          l.padre_codigo ? el('small', {}, `Retal de ${l.padre_codigo}`) : null,
          l.stock.length ? l.stock.map((s) => el('small', { class: 'inv-donde-m' }, `📍 ${s.nombre} · ${num(s.cantidad)} ${l.unidad || ''}${s.recepcion ? ' (sin ubicar)' : ''}`))
            : el('small', { class: 'inv-pend' }, 'Ya no queda nada (usado).'),
          g && l.pendiente.length ? el('small', { class: 'inv-pend' }, `⚠ ${l.pendiente.map((p) => PEND[p]).join(' · ')}`) : null,
          el('div', { class: 'inv-bts' },
            l.stock.length ? el('button', { type: 'button', class: 'p', onclick: () => usar(l, () => fichaLote(l, volver)) }, '✂ Usar en mi trabajo') : null,
            l.stock.length ? el('button', { type: 'button', onclick: () => mover(l, () => fichaLote(l, volver)) }, '↔ Mover') : null,
            el('a', { class: 'boton', href: `/api/inventario/etiquetas.pdf?lotes=${l.id}&formato=62x40`, target: '_blank', rel: 'noopener' }, '🖨 Etiqueta'),
            g ? el('button', { type: 'button', onclick: () => foto.click() }, l.n_cert ? '📄 Otro certificado' : '📷 Certificado') : null, foto)),
        g && l.pide_colada ? el('div', { class: 'tarj-inv' }, el('small', {}, 'Colada (EN 1090)'),
          el('div', { class: 'inv-fila' }, colada, el('button', { type: 'button', onclick: async () => {
            try { await api('PUT', `/api/inventario/lotes/${l.id}`, { colada: colada.value }); ctx.toast('Colada guardada'); recargar(); } catch (e) { ctx.toast(e.message, true); }
          } }, 'Guardar'))) : null,
        g && l.certificados?.length ? el('div', { class: 'tarj-inv' }, el('small', {}, 'Certificados'), window.s360.adjuntos(l.certificados)) : null,
        el('div', { class: 'tarj-inv' }, el('small', {}, 'Historial'),
          el('ul', { class: 'inv-hist' }, l.movimientos.map((m) => el('li', {},
            el('b', {}, new Date(m.creado).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })), ` ${TIPO_MOV[m.tipo] || m.tipo} ${num(m.cantidad)} ${m.unidad || ''} `,
            m.tipo === 'consumo' ? `→ ${m.tarea_codigo || m.ot || ''} ${m.tarea || ''}` : [m.desde, m.hacia].filter(Boolean).join(' → '),
            m.usuario ? el('small', {}, ` · ${m.usuario}`) : null))))));
  }

  // usar en un trabajo: los míos de hoy primero; también buscar otra tarea
  function usar(l, volver) {
    const d = dialogo();
    const desde = l.stock[0];
    let tarea = null;
    const dia = ctx.dia?.();
    const mios = [];
    const vistos = new Set();
    for (const t of dia?.tramos || []) if (!vistos.has(t.tarea_id)) { vistos.add(t.tarea_id); mios.push({ id: t.tarea_id, codigo: t.tarea_codigo || t.orden_codigo, nombre: t.tarea }); }
    const lista = el('div', { class: 'inv-tareas' });
    const pintarLista = (ts) => lista.replaceChildren(...ts.map((t) => el('button', { type: 'button', class: `inv-tarea${tarea?.id === t.id ? ' sel' : ''}`,
      onclick: () => { tarea = t; pintarLista(ts); } }, el('b', {}, t.codigo || t.ot_codigo || ''), ` ${t.nombre}`)));
    pintarLista(mios);
    const buscar = el('input', { type: 'search', placeholder: '🔎 Otra tarea (OT, nombre…)', class: 'inv-in' });
    let tb;
    buscar.addEventListener('input', () => { clearTimeout(tb); tb = setTimeout(async () => {
      if (buscar.value.trim().length < 2) return pintarLista(mios);
      try { pintarLista((await api('GET', `/api/inventario/tareas?q=${encodeURIComponent(buscar.value)}`)).tareas); } catch (e) { ctx.toast(e.message, true); }
    }, 300); });
    const cant = el('input', { type: 'number', step: 'any', min: 0, value: desde.cantidad, inputmode: 'decimal', class: 'inv-in' });
    const retal = el('input', { type: 'number', step: 'any', min: 0, placeholder: 'm (si sobra un trozo)', inputmode: 'decimal', class: 'inv-in' });
    d.replaceChildren(cab(`✂ Usar ${l.codigo}`, volver),
      el('div', { class: 'pl-lista' },
        el('p', { class: 'ayuda' }, `${l.articulo || l.descripcion} · hay ${num(desde.cantidad)} ${l.unidad || ''} en ${desde.nombre}`),
        el('h3', {}, '¿En qué trabajo?'), mios.length ? null : el('p', { class: 'ayuda' }, 'Busca la tarea.'), lista, buscar,
        el('h3', {}, `¿Cuánto? (${l.unidad || ''})`), cant,
        l.pide_colada ? [el('h3', {}, '¿Sobra un retal aprovechable?'), retal, el('p', { class: 'ayuda' }, 'Queda con su código, su colada y su etiqueta.')] : null,
        el('button', { type: 'button', class: 'primario md-grande', onclick: async (ev) => {
          if (!tarea) return ctx.toast('Elige el trabajo', true);
          ev.currentTarget.disabled = true;
          try {
            const r = await api('POST', `/api/inventario/lotes/${l.id}/usar`, { tarea_id: tarea.id, cantidad: cant.value, desde_id: desde.ubicacion_id, retal_m: retal.value || null });
            ctx.toast(r.retal ? `Apuntado · retal ${r.retal.codigo}: imprímele la etiqueta` : 'Apuntado en el trabajo');
            fichaLote(r.lote, volver && (() => volver()));
            if (r.retal) window.open(`/api/inventario/etiquetas.pdf?lotes=${r.retal.id}&formato=62x40`, '_blank');
          } catch (e) { ctx.toast(e.message, true); ev.target.disabled = false; }
        } }, '✔ Apuntar')));
  }

  // mover: escaneando la ubicación o eligiéndola
  async function mover(l, volver) {
    const d = dialogo();
    let ubs = [];
    try { ubs = (await api('GET', '/api/inventario/ubicaciones')).ubicaciones.filter((u) => u.activa); } catch (e) { ctx.toast(e.message, true); }
    const desdeSel = el('select', { class: 'inv-in' }, l.stock.map((s) => el('option', { value: s.ubicacion_id }, `${s.nombre} (${num(s.cantidad)})`)));
    const cant = el('input', { type: 'number', step: 'any', min: 0, placeholder: 'todo', inputmode: 'decimal', class: 'inv-in' });
    const ir = async (hacia) => {
      const r = await api('POST', `/api/inventario/lotes/${l.id}/mover`, { hacia_id: hacia, desde_id: Number(desdeSel.value), cantidad: cant.value || null });
      ctx.toast(`Movido a ${ubs.find((u) => u.id === hacia)?.nombre || 'su sitio'}`);
      fichaLote(r, volver);
    };
    d.replaceChildren(cab(`↔ Mover ${l.codigo}`, volver),
      el('div', { class: 'pl-lista' },
        l.stock.length > 1 ? [el('h3', {}, 'Desde'), desdeSel] : el('p', { class: 'ayuda' }, `Desde ${l.stock[0].nombre} · ${num(l.stock[0].cantidad)} ${l.unidad || ''}`),
        el('h3', {}, `¿Cuánto? (${l.unidad || ''})`), cant,
        el('button', { type: 'button', class: 'primario md-grande', onclick: () => escanear({ titulo: '📍 Escanea la ubicación', ayuda: 'Apunta a la etiqueta del sitio donde lo dejas',
          volver: () => mover(l, volver),
          alLeer: async (c) => {
            const u = ubs.find((x) => x.codigo.toUpperCase() === c);
            if (!u) throw new Error(`${c} no es una ubicación`);
            await ir(u.id); return c;
          } }) }, '📷 Escanear dónde lo dejo'),
        el('h3', {}, 'O elige'),
        el('div', { class: 'inv-tareas' }, ubs.filter((u) => !l.stock.some((s) => s.ubicacion_id === u.id && l.stock.length === 1)).map((u) => el('button', { type: 'button', class: 'inv-tarea',
          onclick: () => ir(u.id).catch((e) => ctx.toast(e.message, true)) }, u.padre ? `${u.padre} · ${u.nombre}` : u.nombre)))));
  }

  /* ---------- ubicación ---------- */
  function fichaUbicacion(u, volver) {
    const d = dialogo();
    d.replaceChildren(cab(`📍 ${u.padre ? `${u.padre} · ` : ''}${u.nombre}`, volver),
      el('div', { class: 'pl-lista' },
        el('button', { type: 'button', class: 'primario md-grande', onclick: () => escanear({ titulo: `⇢ Traer a ${u.nombre}`, ayuda: 'Escanea las etiquetas una tras otra', rafaga: true,
          volver: async () => fichaUbicacion(await api('GET', `/api/inventario/ubicaciones/${u.id}`), volver),
          alLeer: async (c) => {
            if (!c.startsWith('L-')) throw new Error('No es la etiqueta de un lote');
            const r = await api('GET', `/api/inventario/codigo/${encodeURIComponent(c)}`);
            await api('POST', `/api/inventario/lotes/${r.lote.id}/mover`, { hacia_id: u.id });
            return `${c} · ${r.lote.articulo || r.lote.descripcion}`;
          } }) }, '⇢ Traer aquí (escanear varios)'),
        el('h3', {}, `Lo que hay (${u.contenido.length})`),
        u.contenido.length ? u.contenido.map((x) => el('button', { type: 'button', class: 'pl-fila inv-fu', onclick: async () => {
          if (!x.lote_id) return;
          try { fichaLote(await api('GET', `/api/inventario/lotes/${x.lote_id}`), () => fichaUbicacion(u, volver)); } catch (e) { ctx.toast(e.message, true); }
        } }, el('span', { class: 'pl-fila-txt' }, el('b', {}, x.articulo || x.descripcion), el('small', {}, `${x.lote || 'sin lote'}${x.colada ? ` · col. ${x.colada}` : ''} · ${num(x.cantidad)} ${x.unidad || ''}`)),
        x.lote_id ? el('span', { class: 'pl-ir' }, '›') : el('span'))) : el('p', { class: 'ayuda' }, 'Vacío.')));
  }

  /* ---------- lo recibido por completar (Logística) ---------- */
  async function porCompletar() {
    const d = dialogo();
    d.replaceChildren(cab('🏷 Recibido por ubicar y etiquetar'), el('p', { class: 'ayuda pl-lista' }, 'Cargando…'));
    try {
      const r = await api('GET', '/api/inventario/lotes?vista=por_completar');
      d.replaceChildren(cab('🏷 Recibido por ubicar y etiquetar'),
        el('div', { class: 'pl-lista' },
          r.lotes.some((l) => l.pendiente.includes('etiqueta')) ? el('a', { class: 'boton md-grande', href: `/api/inventario/etiquetas.pdf?lotes=${r.lotes.filter((l) => l.pendiente.includes('etiqueta')).map((l) => l.id).join(',')}&formato=62x40`, target: '_blank', rel: 'noopener' },
            `🖨 Imprimir las etiquetas que faltan (${r.lotes.filter((l) => l.pendiente.includes('etiqueta')).length})`) : null,
          r.lotes.length ? r.lotes.map((l) => el('button', { type: 'button', class: 'pl-fila inv-fu sin-ver', onclick: async () => fichaLote(await api('GET', `/api/inventario/lotes/${l.id}`), porCompletar) },
            el('span', { class: 'pl-fila-txt' }, el('b', {}, `${l.codigo} · ${l.articulo || l.descripcion}`),
              el('small', {}, `${num(l.total)} ${l.unidad || ''}${l.proyecto ? ` · para ${l.proyecto}` : ''}`),
              el('small', { class: 'inv-pend' }, l.pendiente.map((p) => PEND[p]).join(' · '))), el('span', { class: 'pl-ir' }, '›')))
            : el('p', { class: 'ayuda' }, '✔ Todo ubicado y etiquetado.')));
    } catch (e) { ctx.toast(e.message, true); }
  }

  function iniciar(c) { ctx = { ...ctx, ...c }; }
  window.midiaInv = { iniciar, leer, abrirCodigo, porCompletar, escanear };
})();
