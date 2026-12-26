/* Capturar: texto, audio, foto y vídeo (30 s) a la bandeja. Lo usan «Mi día» (operarios) y /capturar.html (oficina).
   window.Captura.montar(caja, { toast, tramoId? }) → { recargar, elegirTramo(id) } */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'selected' || k === 'disabled' || k === 'hidden' || k === 'muted') n[k] = !!v;
      else if (k === 'value') n.value = v;
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, { method: metodo, credentials: 'same-origin', headers: cuerpo ? { 'Content-Type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    if (r.status === 401) { location.replace(location.pathname === '/mi-dia.html' ? '/pin.html' : '/login.html'); throw new Error('Sesión caducada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d;
  }
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const MAX_VIDEO = 30, MAX_AUDIO = 180;

  // tipo que el navegador sabe grabar (Chrome/Android: webm; Safari/iPhone: mp4)
  function tipoGrabacion(video) {
    const c = video ? ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
    return c.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  }

  // al compartir desde otra app, a veces el archivo llega sin tipo: se deduce de la extensión
  const POR_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet', txt: 'text/plain', csv: 'text/csv', mp4: 'video/mp4', mov: 'video/quicktime', m4a: 'audio/x-m4a', mp3: 'audio/mpeg' };
  const tipoDe = (blob, nombre) => ((blob.type || '').split(';')[0].replace(/^application\/octet-stream$/, '')) || POR_EXT[String(nombre || '').split('.').pop().toLowerCase()] || 'application/octet-stream';
  async function subirBlob(blob, nombre) {
    const tipo = tipoDe(blob, nombre);
    const r = await fetch('/api/archivos', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': tipo, 'X-Nombre': encodeURIComponent(nombre) }, body: blob });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d.id;
  }

  /* Buscador «¿De dónde es?»: se escribe y filtra entre OTs, proyectos, presupuestos, máquinas y áreas.
     Se usa como un select: .value ('t12', 'o5', 'p3', 'b7', 'm2', 'c4' o ''), .hidden, .onchange, .caja */
  function buscador() {
    const sin = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    let ops = [], valor = '', abierto = false;
    const entrada = el('input', { type: 'search', class: 'cap-donde-in', placeholder: '¿De dónde es? Escribe OT, proyecto, presupuesto, máquina…', 'aria-label': 'De qué OT, proyecto, presupuesto, máquina o área es', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false' });
    const lista = el('ul', { class: 'cap-donde-lista', role: 'listbox', hidden: true });
    const quitar = el('button', { type: 'button', class: 'cap-donde-x', 'aria-label': 'Sin indicar', hidden: true }, '✕');
    const caja = el('div', { class: 'cap-donde' }, entrada, quitar, lista);
    const yo = { caja, onchange: null };
    const texto = (o) => (o ? `${o.g.split(' ')[0]} ${o.t}` : '');
    function elegir(v) {
      valor = v || ''; const o = ops.find((x) => x.v === valor);
      if (!o) valor = '';
      entrada.value = texto(o); quitar.hidden = !valor; cerrar();
      yo.onchange?.();
    }
    function cerrar() { abierto = false; lista.hidden = true; entrada.setAttribute('aria-expanded', 'false'); }
    function pintar() {
      const q = sin(entrada.value).split(/\s+/).filter(Boolean);
      const sel = ops.find((x) => x.v === valor);
      const usar = sel && entrada.value === texto(sel) ? [] : q;
      const hay = ops.filter((o) => { const h = sin(`${o.g} ${o.t} ${o.d || ''}`); return usar.every((w) => h.includes(w)); }).slice(0, 60);
      let g = null;
      lista.replaceChildren(...[el('li', { class: 'cap-donde-op', role: 'option', onmousedown: (e) => { e.preventDefault(); elegir(''); } }, 'Sin indicar'),
        ...hay.flatMap((o) => {
          const cab = o.g !== g ? el('li', { class: 'cap-donde-g', role: 'presentation' }, o.g) : null; g = o.g;
          return [cab, el('li', { class: `cap-donde-op${o.v === valor ? ' activo' : ''}`, role: 'option', 'aria-selected': o.v === valor ? 'true' : 'false', onmousedown: (e) => { e.preventDefault(); elegir(o.v); } },
            el('span', {}, o.t), o.d ? el('small', {}, o.d) : null)];
        }),
        hay.length ? null : el('li', { class: 'ayuda' }, 'No hay nada con eso')].filter(Boolean));
      lista.hidden = false; abierto = true; entrada.setAttribute('aria-expanded', 'true');
    }
    entrada.addEventListener('focus', () => { entrada.select(); pintar(); });
    entrada.addEventListener('input', pintar);
    entrada.addEventListener('blur', () => { cerrar(); const o = ops.find((x) => x.v === valor); entrada.value = texto(o); });
    entrada.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { entrada.blur(); return; }
      if (e.key === 'Enter') { e.preventDefault(); const p = lista.querySelector('.cap-donde-op + .cap-donde-op, .cap-donde-g + .cap-donde-op'); if (p) p.dispatchEvent(new MouseEvent('mousedown')); }
    });
    quitar.onclick = () => elegir('');
    Object.defineProperty(yo, 'value', { get: () => valor, set: (v) => { valor = ops.some((x) => x.v === v) ? v : ''; const o = ops.find((x) => x.v === valor); entrada.value = texto(o); quitar.hidden = !valor; } });
    Object.defineProperty(yo, 'hidden', { get: () => caja.hidden, set: (h) => { caja.hidden = !!h; } });
    yo.opciones = (o) => { ops = o; if (abierto) pintar(); };
    return yo;
  }

  function montar(caja, { toast, tramoId = null } = {}) {
    const est = { op: null, adjuntos: [], categoria: null, grabando: null, tramoInicial: tramoId, otInicial: null };

    /* ---------- formulario ---------- */
    const texto = el('textarea', { rows: 3, maxlength: 2000, placeholder: '¿Qué pasa? Escríbelo, o graba un audio o un vídeo…', 'aria-label': 'Qué pasa' });
    const minis = el('div', { class: 'cap-adjuntos' });
    const grab = el('div', { class: 'cap-grabando', hidden: true });
    const inFoto = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
    const inGaleria = el('input', { type: 'file', accept: 'image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.odt,.ods,.txt,.csv', multiple: '', hidden: true });
    const btnAudio = el('button', { type: 'button', class: 'cap-btn' }, el('span', { 'aria-hidden': 'true' }, '🎤'), 'Audio');
    const btnVideo = el('button', { type: 'button', class: 'cap-btn' }, el('span', { 'aria-hidden': 'true' }, '📹'), 'Vídeo 30 s');
    const btnFoto = el('button', { type: 'button', class: 'cap-btn', onclick: () => inFoto.click() }, el('span', { 'aria-hidden': 'true' }, '📷'), 'Foto');
    const btnGal = el('button', { type: 'button', class: 'cap-btn', onclick: () => inGaleria.click() }, el('span', { 'aria-hidden': 'true' }, '🖼️'), 'Galería o archivo');
    const chips = el('div', { class: 'md-chips cap-cats', role: 'radiogroup', 'aria-label': 'Qué tipo de asunto es (opcional)' });
    const selDonde = buscador();
    const selOT = el('select', { 'aria-label': 'OT', hidden: true });
    const selMaq = el('select', { 'aria-label': 'Qué máquina', hidden: true });
    const enviar = el('button', { type: 'submit', class: 'primario md-grande' }, 'Enviar a la bandeja');
    // escáner de documentos: albaranes, facturas, tickets y pedidos de proveedor → Compras › Facturas y gastos
    const btnEscanear = window.s360Escaner ? el('button', { type: 'button', class: 'cap-escanear', onclick: () => window.s360Escaner.abrir({
      alEnviar: async ({ ids, tipo, nota }) => {
        const r = await api('POST', '/api/costes-docs/escaneo', { archivos: ids, tipo, nota });
        toast(r.offline ? '📴 Sin cobertura: se enviará solo en cuanto haya' : `✔ Enviado a Compras (${r.codigo}). La IA lo lee y avisa si ya estaba cargado.`);
      },
    }) }, el('span', { 'aria-hidden': 'true' }, '📄'), el('span', {}, el('b', {}, 'Escanear documento'), el('small', {}, 'Albarán, factura, ticket o pedido de un proveedor'))) : null;
    const form = el('form', { class: 'md-form cap-form' },
      btnEscanear,
      texto,
      el('div', { class: 'cap-botones' }, btnAudio, btnVideo, btnFoto, btnGal),
      grab, minis, inFoto, inGaleria,
      el('details', { class: 'cap-mas', open: '' }, el('summary', {}, '¿De qué es? (opcional)'),
        el('div', { class: 'cap-mas-cuerpo' }, chips, selDonde.caja, selOT, selMaq)),
      enviar);
    // 📚 si hay un enlace, se puede guardar en la Biblioteca en vez de mandarlo a la bandeja
    const aBib = el('div', { class: 'cap-bib', hidden: true }, el('span', {}, '¿Es algo para consultar otro día?'), el('button', { type: 'button', onclick: () => guardarBib() }, '📚 Guardar en la Biblioteca'));
    const verBib = () => { aBib.hidden = !window.Biblioteca || !window.Biblioteca.enlaceEn(texto.value); };
    texto.addEventListener('input', verBib); texto.after(aBib);
    async function guardarBib() {
      const u = window.Biblioteca.enlaceEn(texto.value); if (!u) return; const b = aBib.querySelector('button'); b.disabled = true;
      try {
        const r = await window.Biblioteca.guardar(u); texto.value = ''; verBib();
        if (location.pathname === '/mi-dia.html') window.Biblioteca.abrir(r); else { toast(r.repetido ? 'Ya estaba en la Biblioteca' : 'Guardado en la Biblioteca'); setTimeout(() => { location.href = '/biblioteca.html'; }, 900); }
      } catch (e) { toast(e.message, true); } finally { b.disabled = false; }
    }
    const lista = el('ul', { class: 'md-lista cap-lista' });
    caja.replaceChildren(form, el('h2', { class: 'cap-tit' }, 'Lo que he capturado'), lista);

    /* ---------- adjuntos ---------- */
    function pintarAdjuntos() {
      minis.replaceChildren(...est.adjuntos.map((a, i) => el('span', { class: `cap-adj ${a.clase}` },
        a.clase === 'foto' ? el('img', { src: a.url, alt: 'foto' })
          : a.clase === 'video' ? el('video', { src: a.url, muted: true, playsinline: '', preload: 'metadata' })
            : a.clase === 'audio' ? el('audio', { src: a.url, controls: '' }) : el('span', { class: 'cap-doc', title: a.nombre || '' }, '📄', el('small', {}, (a.nombre || '').slice(0, 18))),
        a.subiendo ? el('span', { class: 'cap-subiendo' }, 'subiendo…') : null,
        a.clase === 'foto' && window.Acotar ? el('button', { type: 'button', class: 'cap-acotar', title: 'Poner cotas y notas encima de la foto', onclick: () => acotar(a) }, '📏 Acotar') : null,
        el('button', { type: 'button', class: 'cap-quitar', 'aria-label': 'Quitar', onclick: () => { est.adjuntos.splice(i, 1); pintarAdjuntos(); } }, '✕'))));
    }
    /* Poner cotas indicativas encima de la foto, para no tener que dibujar el croquis.
       Se sube la foto ya con las cotas quemadas: así entra igual en la bandeja, en el presupuesto y
       en el PDF del cliente sin tocar nada, y sigue funcionando sin cobertura. */
    async function acotar(a) {
      if (a.subiendo) { toast('Espera a que acabe de subirse'); return; }
      const r = await window.Acotar.abrir({ src: a.urlOriginal || a.url, nombre: a.nombre || 'foto.jpg', datos: a.cotas || null, toast });
      if (!r) return;
      const anterior = a.url;
      a.url = URL.createObjectURL(r.blob); a.cotas = r.datos; a.nombre = r.nombre; a.subiendo = true;
      pintarAdjuntos();
      try {
        a.id = await window.s360.subirArchivo(new File([r.blob], r.nombre, { type: 'image/jpeg' }));
        toast('Foto acotada');
      } catch (e) {
        toast(e.message, true);
        a.url = anterior; a.cotas = null;
      }
      a.subiendo = false; pintarAdjuntos();
    }

    async function añadir(blob, nombre, clase) {
      const url = URL.createObjectURL(blob);
      const a = { url, urlOriginal: url, clase, subiendo: true, id: null, nombre };
      est.adjuntos.push(a); pintarAdjuntos();
      try {
        a.id = clase === 'foto' ? await window.s360.subirArchivo(new File([blob], nombre, { type: blob.type })) : await subirBlob(blob, nombre);
      } catch (e) {
        toast(e.message, true);
        est.adjuntos.splice(est.adjuntos.indexOf(a), 1);
      }
      a.subiendo = false; pintarAdjuntos();
    }
    const claseDe = (t) => (/^image\/(jpeg|png|webp)$/.test(t) ? 'foto' : t.startsWith('video/') ? 'video' : t.startsWith('audio/') ? 'audio' : 'doc');
    inFoto.onchange = () => { for (const f of inFoto.files) añadir(f, f.name || 'foto.jpg', 'foto'); inFoto.value = ''; };
    inGaleria.onchange = async () => {
      for (const f of inGaleria.files) {
        if (f.type.startsWith('video/') && !(await duracionOk(f))) { toast('El vídeo pasa de 30 segundos: recórtalo o grábalo aquí', true); continue; }
        añadir(f, f.name || 'archivo', claseDe(tipoDe(f, f.name)));
      }
      inGaleria.value = '';
    };
    // Lo compartido desde otra app del móvil («Compartir › Planéalo»): el service worker lo deja en una caché
    async function recogerCompartido() {
      if (!window.caches) return;
      const cache = await caches.open('planealo-compartido'); const claves = await cache.keys();
      if (!claves.length) return;
      for (const k of claves) {
        const r = await cache.match(k); await cache.delete(k);
        if (!r) continue;
        if (k.url.endsWith('/compartido/texto')) {
          const t = await r.text(); if (t && !texto.value.includes(t)) texto.value = [texto.value, t].filter(Boolean).join('\n');
          continue;
        }
        const blob = await r.blob(); const nombre = decodeURIComponent(r.headers.get('X-Nombre') || 'archivo');
        const f = new File([blob], nombre, { type: tipoDe(blob, nombre) });
        añadir(f, nombre, claseDe(f.type));
      }
      verBib();
      // un vídeo de YouTube compartido va directo a la Biblioteca
      if (window.Biblioteca?.esYoutube(window.Biblioteca.enlaceEn(texto.value)) && !est.adjuntos.length) return guardarBib();
      toast('Lo compartido está listo: elige qué es y envíalo');
    }

    function duracionOk(f) {
      return new Promise((ok) => {
        const v = document.createElement('video');
        v.preload = 'metadata';
        v.onloadedmetadata = () => { ok(!(v.duration > MAX_VIDEO + 1)); URL.revokeObjectURL(v.src); };
        v.onerror = () => ok(true);
        v.src = URL.createObjectURL(f);
      });
    }

    /* ---------- grabar audio y vídeo ---------- */
    async function grabar(video) {
      if (est.grabando) return est.grabando.parar();
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        // sin grabación en el navegador: la cámara / grabadora del móvil
        const i = el('input', { type: 'file', accept: video ? 'video/*' : 'audio/*', capture: video ? 'environment' : 'user', hidden: true });
        i.onchange = () => { inGaleria.files = i.files; inGaleria.onchange(); };
        caja.append(i); i.click(); return;
      }
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(video
          ? { audio: true, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } } : { audio: true });
      } catch { toast(video ? 'No se ha podido abrir la cámara (¿permiso?)' : 'No se ha podido abrir el micrófono (¿permiso?)', true); return; }
      const mime = tipoGrabacion(video);
      const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), ...(video ? { videoBitsPerSecond: 1500000 } : { audioBitsPerSecond: 64000 }) });
      const trozos = [];
      rec.ondataavailable = (e) => { if (e.data.size) trozos.push(e.data); };
      const max = video ? MAX_VIDEO : MAX_AUDIO;
      const t0 = Date.now();
      const cuenta = el('b', {}, '0:00');
      const btnParar = el('button', { type: 'button', class: 'primario' }, '■ Parar');
      grab.replaceChildren(
        video ? el('video', { class: 'cap-vivo', autoplay: '', muted: true, playsinline: '' }) : el('span', { class: 'cap-punto', 'aria-hidden': 'true' }),
        el('span', { class: 'cap-grab-txt' }, video ? 'Grabando vídeo ' : 'Grabando audio ', cuenta, ` / ${mmss(max)}`), btnParar);
      if (video) grab.querySelector('video').srcObject = stream;
      grab.hidden = false;
      const reloj = setInterval(() => {
        const s = (Date.now() - t0) / 1000;
        cuenta.textContent = mmss(s);
        if (s >= max) parar();
      }, 250);
      function parar() {
        if (rec.state !== 'inactive') rec.stop();
      }
      rec.onstop = () => {
        clearInterval(reloj);
        stream.getTracks().forEach((t) => t.stop());
        grab.hidden = true; grab.replaceChildren();
        est.grabando = null;
        (video ? btnVideo : btnAudio).classList.remove('activo');
        const tipo = (rec.mimeType || mime || (video ? 'video/webm' : 'audio/webm')).split(';')[0];
        const blob = new Blob(trozos, { type: tipo });
        if (blob.size) añadir(blob, `${video ? 'video' : 'audio'}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}.${tipo.includes('mp4') ? (video ? 'mp4' : 'm4a') : 'webm'}`, video ? 'video' : 'audio');
      };
      btnParar.onclick = parar;
      est.grabando = { parar };
      (video ? btnVideo : btnAudio).classList.add('activo');
      rec.start(1000);
    }
    btnAudio.onclick = () => grabar(false);
    btnVideo.onclick = () => grabar(true);

    /* ---------- de qué es ---------- */
    function pintarOpciones() {
      const o = est.op;
      chips.replaceChildren(...Object.entries(o.categorias).map(([k, t]) => el('button', {
        type: 'button', class: `md-chip${est.categoria === k ? ' activo' : ''}`, 'aria-pressed': est.categoria === k ? 'true' : 'false',
        onclick: () => { est.categoria = est.categoria === k ? null : k; pintarOpciones(); },
      }, t)));
      selMaq.hidden = est.categoria !== 'averia';
      const lead = est.categoria === 'lead';
      selDonde.hidden = lead; selOT.hidden = lead || !selDonde.value.startsWith('p');
      enviar.textContent = lead ? '🎯 Enviar a Comercial como lead' : 'Enviar a la bandeja';
      texto.placeholder = lead ? 'Quién es, qué necesita, dónde, teléfono… (o una foto del cartel de la obra, una tarjeta, un plano)' : '¿Qué pasa? Escríbelo, o graba un audio o un vídeo…';
      const maqSel = selMaq.value;
      selMaq.replaceChildren(el('option', { value: '' }, '¿Qué máquina?'), ...o.maquinas.map((m) => el('option', { value: m.id }, m.nombre)));
      selMaq.value = maqSel;
      const dondeSel = est.otInicial ? `p${est.otInicial.pid}` : selDonde.value || (est.tramoInicial ? `t${est.tramoInicial}` : o.tramos_hoy.length ? `t${o.tramos_hoy[0].id}` : '');
      const proy = new Map(o.proyectos.map((p) => [p.id, p]));
      selDonde.opciones([
        ...o.tramos_hoy.map((t) => ({ v: `t${t.id}`, g: '🔧 Lo que estoy haciendo hoy', t: `${t.orden_codigo} · ${t.tarea}` })),
        ...o.ordenes.map((x) => ({ v: `o${x.id}`, g: '📋 OT', t: `${x.codigo} · ${x.titulo || ''}`, d: proy.get(x.proyecto_id)?.nombre || '' })),
        ...o.proyectos.map((p) => ({ v: `p${p.id}`, g: '🏗️ Proyecto', t: `${p.codigo} · ${p.nombre || ''}` })),
        ...(o.presupuestos || []).map((b) => ({ v: `b${b.id}`, g: '💶 Presupuesto', t: `${b.codigo} · ${b.titulo || b.obra || ''}`, d: [b.cliente, b.estado === 'lead' ? 'lead' : ''].filter(Boolean).join(' · ') })),
        ...o.maquinas.map((m) => ({ v: `m${m.id}`, g: '⚙️ Máquina o vehículo', t: m.nombre })),
        ...(o.areas || []).map((a) => ({ v: `c${a.id}`, g: '🏢 Área', t: `${a.codigo} · ${a.nombre}`, d: a.categoria })),
      ]);
      selDonde.value = dondeSel;
      pintarOTs();
      if (est.otInicial) { selOT.value = String(est.otInicial.oid); est.otInicial = null; }
    }
    function pintarOTs() {
      const v = selDonde.value;
      selOT.hidden = !v.startsWith('p');
      if (selOT.hidden) return;
      const pid = Number(v.slice(1));
      const ots = est.op.ordenes.filter((x) => x.proyecto_id === pid);
      selOT.replaceChildren(el('option', { value: '' }, ots.length ? 'Todo el proyecto (o elige la OT)' : 'Este proyecto no tiene OTs abiertas'),
        ...ots.map((x) => el('option', { value: x.id }, `${x.codigo} · ${x.titulo || ''}`)));
    }
    selDonde.onchange = () => { const v = selDonde.value; if (v.startsWith('m')) selMaq.value = v.slice(1); pintarOTs(); };

    /* ---------- enviar ---------- */
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (est.grabando) return toast('Para primero la grabación', true);
      if (est.adjuntos.some((a) => a.subiendo)) return toast('Espera a que termine de subir', true);
      const ids = est.adjuntos.map((a) => a.id).filter(Boolean);
      if (!texto.value.trim() && !ids.length) return toast('Escribe algo, graba un audio o haz una foto o vídeo', true);
      const v = est.categoria === 'lead' ? '' : selDonde.value;
      const tramo = v.startsWith('t') ? est.op.tramos_hoy.find((t) => `t${t.id}` === v) : null;
      const cuerpo = {
        texto: texto.value, categoria: est.categoria, archivos: ids,
        tramo_id: tramo?.id || null,
        orden_id: tramo ? tramo.orden_id : v.startsWith('o') ? Number(v.slice(1)) : Number(selOT.value) || null,
        proyecto_id: tramo ? tramo.proyecto_id : v.startsWith('p') ? Number(v.slice(1)) : null,
        p2_presupuesto_id: v.startsWith('b') ? Number(v.slice(1)) : null,
        centro_id: v.startsWith('c') ? Number(v.slice(1)) : null,
        maquina_id: est.categoria === 'averia' ? Number(selMaq.value) || null : v.startsWith('m') ? Number(v.slice(1)) : null,
      };
      enviar.disabled = true;
      try {
        const r = await api('POST', '/api/capturas', cuerpo);
        toast(r?.lead ? `🎯 Lead enviado a Comercial (${r.lead.codigo})` : r?.offline ? 'Guardado: se enviará al volver la cobertura' : 'Enviado a la bandeja');
        texto.value = ''; verBib(); est.adjuntos = []; est.categoria = null; pintarAdjuntos(); pintarOpciones();
        await cargarLista();
      } catch (e) { toast(e.message, true); } finally { enviar.disabled = false; }
    };

    /* ---------- lo que he capturado ---------- */
    async function cargarLista() {
      const d = await api('GET', '/api/capturas/mias');
      lista.replaceChildren(...(d.capturas.length ? d.capturas.map((c) => el('li', { class: `cap-mia e-${c.estado}` },
        el('div', { class: 'cap-mia-cab' },
          el('span', {}, new Date(c.creado).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })),
          c.categoria ? el('b', {}, d.categorias[c.categoria]) : null,
          el('span', { class: `cap-estado e-${c.estado}` }, d.estados[c.estado] || c.estado)),
        c.texto ? el('div', {}, c.texto) : null,
        window.s360.adjuntos(c.archivos),
        c.orden_codigo || c.proyecto_codigo || c.maquina || c.centro_nombre ? el('div', { class: 'ayuda' }, [c.proyecto_codigo, c.orden_codigo, c.maquina, c.centro_nombre].filter(Boolean).join(' · ')) : null,
        c.estado === 'tarea' && c.tarea_creada ? el('div', { class: 'ayuda' }, `→ Tarea: ${c.tarea_creada}`) : null,
        c.presupuesto_codigo ? el('div', { class: 'ayuda' }, `→ ${c.presupuesto_estado === 'lead' ? 'Lead' : 'Presupuesto'} ${c.presupuesto_codigo}`) : null,
        c.estado === 'asunto' && c.responsable ? el('div', { class: 'ayuda' }, `→ Lo lleva ${c.responsable}${c.fecha_limite ? ` (para el ${new Date(`${c.fecha_limite}T12:00:00`).toLocaleDateString('es-ES')})` : ''}`) : null,
        c.nota ? el('div', { class: 'ayuda' }, `Nota: ${c.nota}`) : null,
        c.resolucion ? el('div', { class: 'md-ok' }, `✔ ${c.resolucion}`) : null)) : [el('li', { class: 'ayuda' }, 'Aún no has capturado nada.')]));
    }

    async function recargar() {
      est.op = await api('GET', '/api/capturas/opciones');
      pintarOpciones();
      await recogerCompartido().catch(() => {});
      await cargarLista();
    }
    recargar().catch((e) => toast(e.message, true));
    return {
      recargar,
      // desde una OT (📐 Medidas de obra): el proyecto y la OT ya elegidos
      foto: () => inFoto.click(),
      elegirOT: (pid, oid) => { est.otInicial = { pid, oid }; if (est.op) pintarOpciones(); },
      elegirTramo: (id) => { est.tramoInicial = id; if (est.op) { selDonde.value = `t${id}`; pintarOTs(); } texto.focus(); },
      // desde un plano («⚠ Esto no cuadra»): el texto empieza con qué plano es
      ponerTexto: (t) => { texto.value = t; texto.focus(); texto.setSelectionRange(t.length, t.length); },
      // desde el ＋ de la app: «incidencia» resalta los tipos para que elija; «lead» lo deja ya marcado
      elegirCategoria: (k) => {
        if (k === 'incidencia') { est.categoria = null; chips.classList.add('resalta'); setTimeout(() => chips.classList.remove('resalta'), 2500); }
        else est.categoria = k;
        if (est.op) pintarOpciones();
        setTimeout(() => (k === 'incidencia' ? chips : texto).scrollIntoView({ block: 'center' }), 50);
      },
    };
  }

  window.Captura = { montar };
})();
