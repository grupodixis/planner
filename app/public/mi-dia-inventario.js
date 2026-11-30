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
  const PEND = { colada: 'falta colada', certificado: 'falta certificado 3.1', etiqueta: 'sin etiqueta', ubicar: 'en Recepción: ubícalo', recoger: 'en una obra terminada: recógelo' };
  const TIPO_MOV = { entrada: '⬇ Entró', traspaso: '↔ Movido', consumo: '✂ Usado', ajuste: '± Ajuste', retal: '♻ Retal', devolucion: '↩ Devuelto' };
  let ctx = { toast: () => {}, dia: () => null, permisos: [] };
  let dlg = null;
  const puedeG = () => ctx.permisos.some((k) => k === 'logistica' || k === 'compras');
  const puedeRes = () => ctx.permisos.some((k) => ['logistica', 'compras', 'planificar'].includes(k));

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
    else if (r.tipo === 'pieza') fichaPieza(r.pieza);
    else if (r.tipo === 'entrega') fichaEntrega(r.entrega);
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
          l.proyecto ? el('small', {}, `📌 Para ${l.reservado_ot ? `OT ${l.reservado_ot} · ` : ''}${l.proyecto} ${l.proyecto_nombre || ''}`) : null,
          l.doc_codigo ? el('small', {}, `🧾 ${l.doc_tipo === 'factura' ? 'Factura' : 'Albarán'} ${l.doc_numero || l.doc_codigo}`) : null,
          l.padre_codigo ? el('small', {}, `Retal de ${l.padre_codigo}`) : null,
          l.stock.length ? l.stock.map((s) => el('small', { class: 'inv-donde-m' }, `📍 ${s.nombre} · ${num(s.cantidad)} ${l.unidad || ''}${s.recepcion ? ' (sin ubicar)' : ''}${s.cerrada ? ' (obra terminada: recógelo)' : ''}`))
            : el('small', { class: 'inv-pend' }, 'Ya no queda nada (usado).'),
          g && l.pendiente.length ? el('small', { class: 'inv-pend' }, `⚠ ${l.pendiente.map((p) => PEND[p]).join(' · ')}`) : null,
          el('div', { class: 'inv-bts' },
            l.stock.length ? el('button', { type: 'button', class: 'p', onclick: () => usar(l, () => fichaLote(l, volver)) }, '✂ Usar en mi trabajo') : null,
            l.stock.length ? el('button', { type: 'button', onclick: () => mover(l, () => fichaLote(l, volver)) }, '↔ Mover') : null,
            l.stock.length && puedeRes() ? el('button', { type: 'button', onclick: () => reservar(l, () => fichaLote(l, volver)) }, '📌 Reservar para una OT') : null,
            l.stock.length && puedeRes() && l.proyecto ? el('button', { type: 'button', onclick: async () => {
              try { fichaLote(await api('POST', `/api/inventario/lotes/${l.id}/liberar`), volver); ctx.toast('Liberado: queda libre en el almacén'); } catch (e) { ctx.toast(e.message, true); }
            } }, '↩ Liberar') : null,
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

  // reservar para una OT: todo el lote o una parte (la parte se separa con su propio código y etiqueta)
  function reservar(l, volver) {
    const d = dialogo();
    const total = l.stock.reduce((a, x) => a + x.cantidad, 0);
    let ot = null;
    const lista = el('div', { class: 'inv-tareas' });
    const pintar = (os) => lista.replaceChildren(...os.slice(0, 8).map((o) => el('button', { type: 'button', class: `inv-tarea${ot?.id === o.id ? ' sel' : ''}`,
      onclick: () => { ot = o; pintar(os); } }, el('b', {}, o.codigo), ` ${o.titulo}`, o.proyecto ? el('small', {}, ` · ${o.proyecto}`) : null)));
    const buscar = el('input', { type: 'search', placeholder: '🔎 OT, proyecto u obra', class: 'inv-in' });
    let tb;
    const cargar = async () => { try { pintar(await api('GET', `/api/inventario/ots?q=${encodeURIComponent(buscar.value.trim())}`)); } catch (e) { ctx.toast(e.message, true); } };
    buscar.addEventListener('input', () => { clearTimeout(tb); tb = setTimeout(cargar, 300); });
    const cant = el('input', { type: 'number', step: 'any', min: 0, value: total, inputmode: 'decimal', class: 'inv-in' });
    d.replaceChildren(cab(`📌 Reservar ${l.codigo}`, volver),
      el('div', { class: 'pl-lista' },
        el('p', { class: 'ayuda' }, `${l.articulo || l.descripcion} · hay ${num(total)} ${l.unidad || ''}`),
        el('h3', {}, `¿Cuánto? (${l.unidad || ''})`), cant,
        el('p', { class: 'ayuda' }, 'Si es una parte, se separa en otro lote con su código: imprímele la etiqueta y ponla en lo apartado.'),
        el('h3', {}, '¿Para qué OT?'), buscar, lista,
        el('button', { type: 'button', class: 'primario md-grande', onclick: async (ev) => {
          if (!ot) return ctx.toast('Elige la OT', true);
          ev.currentTarget.disabled = true;
          try {
            const r = await api('POST', `/api/inventario/lotes/${l.id}/reservar`, { orden_id: ot.id, cantidad: cant.value });
            ctx.toast(r.partido ? `Separado ${r.codigo} para la OT ${r.ot}: imprímele la etiqueta` : `Reservado para la OT ${r.ot}`);
            if (r.partido) window.open(`/api/inventario/etiquetas.pdf?lotes=${r.lote_id}&formato=62x40`, '_blank');
            fichaLote(r.lote, volver);
          } catch (e) { ctx.toast(e.message, true); ev.target.disabled = false; }
        } }, '📌 Reservar')));
    cargar();
  }

  // mover: escaneando la ubicación o eligiéndola
  async function mover(l, volver) {
    const d = dialogo();
    let ubs = [];
    try { ubs = (await api('GET', '/api/inventario/ubicaciones')).ubicaciones.filter((u) => u.activa && !u.cerrada); } catch (e) { ctx.toast(e.message, true); }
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


  /* ---------- 🔩 pieza fabricada ---------- */
  const EST_PZ = { pendiente: 'Por empezar', cortada: 'Cortada', soldada: 'Soldada', tratada: 'Tratada', en_obra: 'En obra', montada: 'Montada' };
  const TRAT = { ninguno: 'sin tratamiento', galvanizado: 'galvanizado', pintura: 'pintura', galv_pintura: 'galvanizado + pintura' };
  const puedeEnt = () => ctx.permisos.some((k) => ['logistica', 'planificar', 'proyectos'].includes(k));
  function fichaPieza(p, volver) {
    const d = dialogo();
    const otra = (x) => fichaPieza(x, volver);
    const pasos = ['pendiente', 'cortada', 'soldada', ...(p.tratamiento === 'ninguno' ? [] : ['tratada']), 'en_obra', 'montada'];
    const iAct = pasos.indexOf(p.estado);
    const foto = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: async () => {
      try { const ids = []; for (const f of foto.files) ids.push(await window.s360.subirArchivo(f)); otra(await api('POST', `/api/piezas/${p.id}/nota`, { archivos: ids })); ctx.toast('Foto guardada'); }
      catch (e) { ctx.toast(e.message, true); }
    } });
    const sig = p.siguiente;
    d.replaceChildren(cab(p.codigo, volver),
      el('div', { class: 'pl-lista' },
        el('div', { class: 'tarj-inv' },
          el('b', {}, `${p.marca} · ${p.nombre}${p.de > 1 ? ` (${p.n}/${p.de})` : ''}`),
          el('small', {}, `${p.proyecto}${p.ot ? ` · OT ${p.ot}` : ''}${p.exc ? ` · ${p.exc}` : ''} · ${TRAT[p.tratamiento] || ''}`),
          p.lotes.length ? el('small', {}, `De: ${p.lotes.map((l) => `${l.codigo}${l.colada ? ` (col. ${l.colada})` : ''}`).join(', ')}`) : null,
          p.soldador ? el('small', {}, `Soldó: ${p.soldador}${p.wps ? ` · ${p.wps}` : ''}`) : null,
          el('div', { class: 'pz-pasos' }, pasos.map((x, i) => el('span', { class: i < iAct ? 'h' : i === iAct ? 'y' : '' }, EST_PZ[x]))),
          sig?.estado ? el('button', { type: 'button', class: 'primario md-grande', onclick: () => avanzar(p, sig.estado, volver) }, `✔ ${sig.nombre}`)
            : sig?.nota ? el('small', { class: 'inv-pend' }, sig.nota) : el('small', { class: 'inv-ok' }, '✔ Montada'),
          el('div', { class: 'inv-bts' },
            p.plano_rev_id ? el('a', { class: 'boton', href: `/api/mi-dia/planos/rev/${p.plano_rev_id}/archivo`, target: '_blank', rel: 'noopener' }, '📐 Plano') : null,
            el('button', { type: 'button', onclick: () => foto.click() }, '📷 Foto'),
            el('button', { type: 'button', onclick: () => { cerrar(); window.midiaMas.mostrar('capturar'); window.midiaMas.categoria('incidencia'); setTimeout(() => window.midiaMas.texto?.(`Pieza ${p.codigo} (${p.marca} ${p.nombre}): `), 200); } }, '⚠ Incidencia'),
            el('a', { class: 'boton', href: `/api/inventario/etiquetas.pdf?piezas=${p.id}&formato=62x40`, target: '_blank', rel: 'noopener' }, '🖨 Etiqueta'), foto)),
        p.fotos.length ? el('div', { class: 'tarj-inv' }, el('small', {}, 'Fotos'), window.s360.adjuntos(p.fotos)) : null,
        el('div', { class: 'tarj-inv' }, el('small', {}, 'Trazabilidad'),
          el('ul', { class: 'inv-hist' }, p.eventos.map((e) => el('li', {}, el('b', {}, new Date(e.creado).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })), ` ${e.que}`,
            el('small', {}, [e.usuario, e.soldador && e.soldador !== e.usuario ? e.soldador : null, e.wps, e.nota].filter(Boolean).map((x) => ` · ${x}`).join(''))))))));
  }
  // el siguiente paso: al cortar, de qué lote; al soldar, quién y WPS
  function avanzar(p, estado, volver) {
    const d = dialogo();
    const elegidos = new Set();
    let wpsGuardado = ''; try { wpsGuardado = localStorage.getItem('pz-wps') || ''; } catch { /* */ }
    const wps = el('input', { class: 'inv-in', value: wpsGuardado, placeholder: 'WPS (p. ej. WPS-03)' });
    const soldador = el('input', { class: 'inv-in', placeholder: 'Quién soldó (vacío = yo)' });
    const nota = el('input', { class: 'inv-in', placeholder: 'Nota (opcional)' });
    const chips = el('div', { class: 'inv-tareas' });
    const pintarChips = (lista) => chips.replaceChildren(...lista.map((l) => el('button', { type: 'button', class: `inv-tarea${elegidos.has(l.id) ? ' sel' : ''}`,
      onclick: () => { if (elegidos.has(l.id)) elegidos.delete(l.id); else elegidos.add(l.id); pintarChips(lista); } }, el('b', {}, l.codigo), ` ${l.articulo}${l.colada ? ` · col. ${l.colada}` : ''}`)));
    const cand = [...p.lotes_ot];
    pintarChips(cand);
    const guardar = async (ev) => {
      ev.currentTarget.disabled = true;
      try {
        if (estado === 'soldada') { try { localStorage.setItem('pz-wps', wps.value); } catch { /* */ } }
        const r = await api('POST', `/api/piezas/${p.id}/estado`, { estado, lotes: [...elegidos], wps: wps.value, soldador: soldador.value, nota: nota.value });
        ctx.toast(`✔ ${EST_PZ[estado]}`);
        fichaPieza(r, volver);
      } catch (e) { ctx.toast(e.message, true); ev.target.disabled = false; }
    };
    d.replaceChildren(cab(`${p.codigo} → ${EST_PZ[estado]}`, () => fichaPieza(p, volver)),
      el('div', { class: 'pl-lista' },
        estado === 'cortada' ? [
          el('h3', {}, '¿De qué material sale?'),
          p.lotes.length ? el('p', { class: 'ayuda' }, `Ya tiene: ${p.lotes.map((l) => l.codigo).join(', ')}`) : null,
          cand.length ? el('p', { class: 'ayuda' }, 'Lotes usados en esta OT:') : null, chips,
          el('button', { type: 'button', class: 'md-grande', onclick: () => escanear({ titulo: '📷 Escanea el lote', ayuda: 'La etiqueta del material del que sale la pieza', volver: () => avanzar(p, estado, volver),
            alLeer: async (c) => {
              const r = await api('GET', `/api/inventario/codigo/${encodeURIComponent(c)}`);
              if (r.tipo !== 'lote') throw new Error('No es la etiqueta de un lote');
              await api('POST', `/api/piezas/${p.id}/lotes`, { lote_id: r.lote.id });
              const x = await api('GET', `/api/piezas/${p.id}`); avanzar(x, estado, volver); return c;
            } }) }, '📷 Escanear el lote')] : null,
        estado === 'soldada' ? [el('h3', {}, 'Soldadura'), soldador, wps, el('p', { class: 'ayuda' }, 'El WPS se recuerda para la siguiente pieza.')] : null,
        el('h3', {}, 'Nota'), nota,
        el('button', { type: 'button', class: 'primario md-grande', onclick: guardar }, `✔ Marcar ${EST_PZ[estado].toLowerCase()}`)));
  }

  /* ---------- 🚚 entregas a obra ---------- */
  async function entregas() {
    const d = dialogo();
    try {
      const { proyectos } = await api('GET', '/api/piezas');
      d.replaceChildren(cab('🚚 Entregas a obra'),
        el('div', { class: 'pl-lista' }, el('p', { class: 'ayuda' }, 'Elige el proyecto: prepara el albarán escaneando las piezas que cargas.'),
          proyectos.length ? proyectos.map((p) => el('button', { type: 'button', class: 'pl-fila inv-fu', onclick: () => entregasDe(p) },
            el('span', { class: 'pl-fila-txt' }, el('b', {}, `${p.codigo} · ${p.nombre}`), el('small', {}, `${p.n} piezas · ${p.en_obra} en obra`)), el('span', { class: 'pl-ir' }, '›')))
            : el('p', { class: 'ayuda' }, 'Ningún proyecto tiene piezas todavía.')));
    } catch (e) { ctx.toast(e.message, true); }
  }
  async function entregasDe(pr) {
    const d = dialogo();
    const r = await api('GET', `/api/piezas?proyecto_id=${pr.id}`);
    const listas = r.piezas.filter((p) => !p.entrega_id && !['en_obra', 'montada'].includes(p.estado)).length;
    d.replaceChildren(cab(`🚚 ${pr.codigo}`, entregas),
      el('div', { class: 'pl-lista' },
        el('p', { class: 'ayuda' }, `${listas} pieza(s) aún en el taller.`),
        puedeEnt() ? el('button', { type: 'button', class: 'primario md-grande', onclick: async () => {
          try { fichaEntrega(await api('POST', '/api/entregas-obra', { proyecto_id: pr.id }), () => entregasDe(pr)); } catch (e) { ctx.toast(e.message, true); }
        } }, '＋ Nuevo albarán') : null,
        r.entregas.map((e) => el('button', { type: 'button', class: 'pl-fila inv-fu', onclick: async () => fichaEntrega(await api('GET', `/api/entregas-obra/${e.id}`), () => entregasDe(pr)) },
          el('span', { class: 'pl-fila-txt' }, el('b', {}, e.codigo), el('small', {}, `${e.n} pieza(s) · ${e.estado === 'entregado' ? `entregado a ${e.receptor}` : 'preparando'}`)), el('span', { class: 'pl-ir' }, '›')))));
  }
  function fichaEntrega(e, volver) {
    const d = dialogo();
    const abierto = e.estado === 'preparando' && puedeEnt();
    const recargar = async () => fichaEntrega(await api('GET', `/api/entregas-obra/${e.id}`), volver);
    const receptor = el('input', { class: 'inv-in', placeholder: 'Quién lo recibe en obra' });
    const dni = el('input', { class: 'inv-in', placeholder: 'DNI (opcional)' });
    d.replaceChildren(cab(`🚚 ${e.codigo}`, volver),
      el('div', { class: 'pl-lista' },
        el('div', { class: 'tarj-inv' }, el('b', {}, `${e.proyecto} · ${e.proyecto_nombre}`), el('small', {}, [e.obra, e.obra_dir].filter(Boolean).join(' · ')),
          el('small', {}, e.estado === 'entregado' ? `✔ Entregado a ${e.receptor} · ${new Date(e.entregado_en).toLocaleString('es-ES')}` : 'Preparando')),
        abierto ? el('button', { type: 'button', class: 'primario md-grande', onclick: () => escanear({ titulo: `＋ Cargar en ${e.codigo}`, ayuda: 'Escanea las piezas que cargas, una tras otra', rafaga: true,
          volver: recargar,
          alLeer: async (c) => { if (!c.startsWith('PZ-')) throw new Error('No es la etiqueta de una pieza'); await api('POST', `/api/entregas-obra/${e.id}/piezas`, { codigo: c }); return c; } }) }, '📷 Cargar piezas (escanear varias)') : null,
        el('h3', {}, `Lleva ${e.piezas.length} pieza(s)${e.peso ? ` · ${num(e.peso)} kg` : ''}`),
        e.piezas.map((p) => el('div', { class: 'pl-fila inv-fu' }, el('span', { class: 'pl-fila-txt' }, el('b', {}, `${p.marca} · ${p.nombre}`), el('small', {}, `${p.codigo} · ${EST_PZ[p.estado]}`)),
          abierto ? el('button', { type: 'button', class: 'ghost', onclick: async () => { try { await api('POST', `/api/entregas-obra/${e.id}/piezas`, { ids: [p.id], quitar: true }); recargar(); } catch (er) { ctx.toast(er.message, true); } } }, 'Quitar') : el('span'))),
        abierto && e.piezas.length ? [el('h3', {}, 'Al dejarlo en obra'), receptor, dni,
          el('button', { type: 'button', class: 'primario md-grande', onclick: async () => {
            try { await api('POST', `/api/entregas-obra/${e.id}/entregar`, { receptor: receptor.value, receptor_dni: dni.value }); ctx.toast('✔ Entregado: las piezas están en obra'); recargar(); } catch (er) { ctx.toast(er.message, true); }
          } }, '✔ Entregado en obra')] : null,
        el('a', { class: 'boton md-grande', href: `/api/entregas-obra/${e.id}/pdf`, target: '_blank', rel: 'noopener' }, '📄 Albarán en PDF')));
  }

  function iniciar(c) { ctx = { ...ctx, ...c }; }
  window.midiaInv = { iniciar, leer, abrirCodigo, porCompletar, escanear, entregas };
})();
