/* Planéalo · Correo entrante (Compras): lo que llega a los buzones conectados, lo que ha entendido la IA y la revisión.
   Lista | revisión (datos editables) | documento (PDF o foto) lado a lado. Nada se aplica sin «Confirmar». */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'open'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const toast = (m, e) => window.s360.aviso(m, e);
  const eur = (n) => (n == null || !Number.isFinite(Number(n)) ? '—' : Number(n).toLocaleString('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 4 }));
  const eur2 = (n) => Number(n || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  const fcorta = (t) => (t ? new Date(t).toLocaleString('es-ES', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const ddmm = (f) => (f ? `${String(f).slice(8, 10)}/${String(f).slice(5, 7)}` : '');
  const TIPO_ICO = { oferta: '💶', confirmacion_pedido: '✅', albaran: '📦', factura: '🧾', pedido_cliente: '🛒', peticion_presupuesto: '📐', respuesta_presupuesto: '📐', consulta: '💬', publicidad: '📣', otro: '📄' };
  const ESTADO = { nuevo: ['Sin leer por la IA', 'gris'], analizando: ['La IA está leyendo…', 'azul'], revisar: ['Por revisar', 'naranja'], sin_asignar: ['Sin asignar', 'rojo'],
    clasificado: ['Clasificado', 'gris'], hecho: ['Resuelto', 'verde'], descartado: ['Descartado', 'gris'], error: ['Error', 'rojo'], cuarentena: ['🛡 Cuarentena', 'rojo'] };
  // 🛡 lo que ha visto el control de seguridad al entrar
  const RIESGO = { sospechoso: ['⚠ Sospechoso', 'naranja'], peligroso: ['🛡 Peligroso', 'rojo'] };
  const est = { vista: 'revisar', buzon: '', tipo: '', q: '', lista: [], sel: null, c: null, tipos: {}, sucio: false, buzones: [], yo: null, adj: null };

  /* ---------- lista ---------- */
  async function cargarLista() {
    const q = new URLSearchParams({ vista: est.vista, ...(est.buzon ? { buzon: est.buzon } : {}), ...(est.tipo ? { tipo: est.tipo } : {}), ...(est.q ? { q: est.q } : {}) });
    const r = await api('GET', `/api/correo?${q}`);
    est.lista = r.correos; est.tipos = r.tipos;
    $('#co-tabs').replaceChildren(...[['revisar', `Por revisar${r.cuentas.revisar ? ` (${r.cuentas.revisar})` : ''}`], ['clasificados', `Clasificados${r.cuentas.clasificados ? ` (${r.cuentas.clasificados})` : ''}`], ['hechos', 'Resueltos'], ['todos', 'Todo'],
      ...(r.cuentas.cuarentena || est.vista === 'cuarentena' ? [['cuarentena', `🛡 Cuarentena${r.cuentas.cuarentena ? ` (${r.cuentas.cuarentena})` : ''}`]] : [])]
      .map(([k, t]) => el('button', { type: 'button', role: 'tab', class: `co-tab${est.vista === k ? ' activo' : ''}`, 'aria-selected': String(est.vista === k), onclick: () => { est.vista = k; recordar(); cargarLista(); } }, t)));
    if ($('#co-tipo').options.length <= 1) $('#co-tipo').replaceChildren(el('option', { value: '' }, 'Todos los tipos'), ...Object.entries(est.tipos).map(([k, t]) => el('option', { value: k }, `${TIPO_ICO[k]} ${t}`)));
    pintarLista();
  }
  function pintarLista() {
    const caja = $('#co-lista');
    if (!est.lista.length) {
      caja.replaceChildren(el('p', { class: 'co-vacio' }, est.vista === 'revisar' ? (est.buzones.length ? '✔ Nada por revisar. Lo que llegue aparecerá aquí solo.' : 'Aún no hay ningún buzón conectado.') : 'No hay correos.'),
        !est.buzones.length && window.s360.tiene('usuarios') ? el('button', { type: 'button', class: 'primario', onclick: abrirBuzones }, '⚙ Conectar un buzón') : null);
      return;
    }
    caja.replaceChildren(...est.lista.map((c) => {
      const [et, col] = ESTADO[c.estado] || [c.estado, 'gris'];
      return el('button', { type: 'button', class: `co-item${est.sel === c.id ? ' sel' : ''}`, 'aria-current': est.sel === c.id ? 'true' : null, onclick: () => abrir(c.id) },
        el('div', { class: 'co-item-1' }, el('b', {}, c.de_nombre || c.de_email || '—'), el('small', {}, fcorta(c.fecha))),
        el('div', { class: 'co-item-2' }, c.asunto),
        el('div', { class: 'co-item-3' },
          c.origen === 'portal' ? el('span', { class: 'co-chip azul', title: 'PDF subido por el proveedor a su enlace' }, '🌐 Portal') : null,
          c.tipo ? el('span', { class: 'co-chip' }, `${TIPO_ICO[c.tipo] || ''} ${est.tipos[c.tipo] || c.tipo}`) : null,
          el('span', { class: `co-chip ${col}` }, et),
          RIESGO[c.riesgo] && c.estado !== 'cuarentena' ? el('span', { class: `co-chip ${RIESGO[c.riesgo][1]}`, title: (c.seguridad?.motivos || []).join('\n') }, RIESGO[c.riesgo][0]) : null,
          c.sol_codigo || c.pedido_codigo ? el('span', { class: 'co-chip ref' }, c.sol_codigo || c.pedido_codigo) : null,
          c.n_adjuntos ? el('span', { class: 'co-mini' }, `📎${c.n_adjuntos}`) : null,
          c.n_alertas ? el('span', { class: 'co-mini aviso', title: 'Con avisos' }, `⚠${c.n_alertas}`) : null));
    }));
  }

  /* ---------- detalle ---------- */
  async function abrir(id, { sinScroll } = {}) {
    if (est.sucio && est.sel !== id && !confirm('Tienes cambios sin confirmar en este correo. ¿Salir igualmente?')) return;
    est.sel = id; est.sucio = false; recordar();
    pintarLista();
    const previo = sinScroll && est.c?.id === id ? JSON.stringify(est.c) : null;
    try { est.c = await api('GET', `/api/correo/${id}`); } catch (e) { $('#co-det').replaceChildren(el('p', { class: 'co-vacio' }, e.message)); return; }
    if (previo && previo === JSON.stringify(est.c)) return;   // aviso de un cambio que no es de este correo
    const segur = est.c.adjuntos.filter((a) => !a.bloqueado && !a.virus && !a.aviso);
    if (!est.adj || !segur.some((a) => a.id === est.adj)) est.adj = (segur.find((a) => a.tipo === 'application/pdf') || segur.find((a) => /^image\//.test(a.tipo)))?.id || null;
    pintarDet();
    if (!sinScroll) $('#co-det').scrollTop = 0;
  }

  function pintarDet() {
    const c = est.c;
    if (!c) { $('#co-det').replaceChildren(el('p', { class: 'co-vacio' }, 'Elige un correo de la lista.')); return; }
    const [et, col] = ESTADO[c.estado] || [c.estado, 'gris'];
    const abierto = !['hecho', 'descartado', 'cuarentena'].includes(c.estado);
    const cuar = c.estado === 'cuarentena';
    const izq = el('div', { class: 'co-izq' },
      el('div', { class: 'co-cab' },
        el('h2', {}, c.asunto),
        el('div', { class: 'co-de' }, el('b', {}, c.de_nombre || ''), ` <${c.de_email || '—'}>`, el('span', {}, ` · ${fcorta(c.fecha)} · ${c.buzon}`)),
        el('div', { class: 'co-chips' },
          el('span', { class: `co-chip ${col}` }, et),
          c.origen === 'portal' ? el('span', { class: 'co-chip azul', title: 'El proveedor subió este PDF a su enlace de la petición sin rellenar el formulario' }, '🌐 Subido al portal') : null,
          c.tipo ? el('span', { class: 'co-chip' }, `${TIPO_ICO[c.tipo]} ${est.tipos[c.tipo] || c.tipo}`) : null,
          c.confianza != null ? el('span', { class: 'co-chip', title: 'Seguridad de la IA' }, `${Math.round(c.confianza * 100)} %`) : null,
          c.carpeta ? el('span', { class: 'co-chip gris', title: 'Carpeta en el buzón' }, `📁 ${c.carpeta}`) : c.archivo_error ? el('span', { class: 'co-chip rojo', title: c.archivo_error }, '📁 sin mover') : null)),
      bloqueSeguridad(c),
      c.estado === 'analizando' || c.estado === 'nuevo' ? el('div', { class: 'co-ia' }, c.estado === 'analizando' ? '🤖 La IA está leyendo este correo…' : `🤖 ${c.error || 'Pendiente de leer por la IA.'}`) : null,
      c.estado === 'error' ? el('div', { class: 'co-ia mal' }, `✕ La IA no pudo leerlo: ${c.error}`) : null,
      c.resumen ? el('div', { class: 'co-ia' }, el('b', {}, '🤖 '), c.resumen,
        (c.alertas || []).length ? el('ul', { class: 'co-alertas' }, c.alertas.map((a) => el('li', {}, `⚠ ${a}`))) : null,
        el('small', {}, `Leído con ${c.modelo || '—'}${c.analizado_en ? ` · ${fcorta(c.analizado_en)}` : ''}`)) : null,
      c.resultado && !abierto ? el('div', { class: 'co-hecho' }, `${c.estado === 'hecho' ? '✔' : '✕'} ${c.resultado}`) : null,
      c.presupuesto ? el('div', { class: 'co-hecho' }, c.presupuesto.estado === 'lead' ? '🎯 Lead ' : '📐 ', el('a', { href: c.presupuesto.v2 ? `/presupuestos2.html?p=${c.presupuesto.id}` : `/presupuestos.html?id=${c.presupuesto.id}` }, `${c.presupuesto.codigo} · ${c.presupuesto.titulo || ''}`)) : null,
      abierto ? asociacion(c) : null,
      abierto && c.tipo === 'oferta' && c.sp ? formOferta(c) : null,
      abierto && c.tipo === 'confirmacion_pedido' && c.pedido ? formPedido(c) : null,
      abierto && c.tipo === 'confirmacion_pedido' && !c.pedido && !['analizando', 'nuevo'].includes(c.estado) ? formNuevo(c) : null,
      el('div', { class: 'co-acciones' },
        abierto && !['analizando', 'cuarentena'].includes(c.estado) ? el('button', { type: 'button', class: 'ghost', onclick: () => accion('reanalizar', {}, 'La IA lo vuelve a leer') }, '↻ Volver a leer') : null,
        abierto && c.estado !== 'cuarentena' ? el('button', { type: 'button', class: 'ghost', onclick: descartar }, '✕ Descartar') : null,
        !c.archivado_en && c.origen !== 'portal' && !cuar ? el('button', { type: 'button', class: 'ghost', onclick: () => accion('archivar', {}, 'Archivado en el buzón') }, '📁 Archivar en el buzón') : null,
        c.de_email && c.estado !== 'cuarentena' ? el('button', { type: 'button', class: 'primario', onclick: () => responder(c) }, '✉ Responder') : null,
        c.origen !== 'portal' && (!cuar || window.s360.tiene('usuarios')) ? el('a', { class: 'ghost boton', href: `/api/correo/${c.id}/eml`, onclick: (ev) => { if (cuar && !confirm('🛡 El correo original lleva dentro los adjuntos peligrosos. ¿Descargarlo igualmente?')) ev.preventDefault(); } }, '⬇ Correo original') : null),
      hiloBloque(c),
      el('details', { class: 'co-texto', open: !c.adjuntos.length }, el('summary', {}, 'Texto del correo'), el('pre', {}, c.texto || '(sin texto)')));
    // documento
    const adj = c.adjuntos.find((a) => a.id === est.adj);
    const doc = el('div', { class: 'co-doc' },
      c.adjuntos.length ? el('div', { class: 'co-adj-tabs' }, c.adjuntos.map((a) => el('button', { type: 'button', class: `co-adj${a.id === est.adj ? ' activo' : ''}${a.bloqueado || a.virus ? ' bloq' : a.aviso ? ' ojo' : ''}`,
        title: `${a.nombre} · ${Math.round(a.bytes / 1024)} KB${a.virus ? `\n🦠 ${a.virus}` : a.bloqueado ? `\n🛡 Bloqueado: ${a.bloqueado}` : a.aviso ? `\n⚠ ${a.aviso}` : ''}`, onclick: () => abrirAdjunto(a),
      }, `${a.virus ? '🦠' : a.bloqueado ? '🛡' : a.aviso ? '⚠' : a.tipo === 'application/pdf' ? '📄' : /^image\//.test(a.tipo) ? '🖼' : '📎'} ${a.nombre}`))) : null,
      adj && !adj.bloqueado && !adj.virus && !adj.aviso ? (/^image\//.test(adj.tipo) ? el('img', { src: `/api/correo/adjuntos/${adj.id}`, alt: adj.nombre, class: 'co-img' })
        : el('iframe', { src: `/api/correo/adjuntos/${adj.id}#view=FitH`, title: adj.nombre, class: 'co-pdf' }))
        : el('div', { class: 'co-sin-doc' }, el('p', {}, c.adjuntos.length ? 'Este adjunto no se puede ver aquí: pulsa en él para descargarlo.' : 'Sin adjuntos.'), el('pre', {}, (c.texto || '').slice(0, 4000))));
    // el documento no se vuelve a cargar si es el mismo: al repintar solo cambia lo de la izquierda
    doc.dataset.k = JSON.stringify([c.id, est.adj, c.adjuntos.map((a) => [a.id, a.bloqueado, a.virus, a.aviso])]);
    const antes = $('#co-det .co-izq'); const docAntes = $('#co-det .co-doc');
    if (antes && docAntes && docAntes.dataset.k === doc.dataset.k) { const y = antes.scrollTop; antes.replaceWith(izq); izq.scrollTop = y; } else $('#co-det').replaceChildren(izq, doc);
    if (abierto && !c.pedido && leyendoPedido(c)) esperarPedido(c.id);
  }

  /* 🛡 Seguridad: por qué está en cuarentena o es sospechoso, y qué se puede hacer */
  function bloqueSeguridad(c) {
    const s = c.seguridad;
    if (!s || !RIESGO[c.riesgo]) return null;
    const cuar = c.estado === 'cuarentena';
    const admin = window.s360.tiene('usuarios');
    return el('div', { class: `co-seg ${c.riesgo}` },
      el('b', {}, cuar ? '🛡 En cuarentena: Planéalo no ha hecho nada con este correo' : c.riesgo === 'peligroso' ? `🛡 Era peligroso · liberado${c.liberado_en ? ` el ${fcorta(c.liberado_en)}` : ''}` : '⚠ Correo sospechoso: no se ha contestado solo'),
      el('ul', {}, (s.motivos || []).map((m) => el('li', {}, m))),
      el('small', { class: 'ayuda' }, cuar
        ? 'No lo abras ni descargues sus adjuntos si no esperabas este correo. Si es de fiar (lo has comprobado con quien lo envía, por teléfono), libéralo y se procesará como cualquier otro.'
        : `${s.antivirus === undefined || s.escaneado ? 'Revisado también con el antivirus. ' : ''}Antes de pagar, abrir enlaces o dar datos, compruébalo con quien lo envía por otra vía (teléfono).`),
      cuar ? el('div', { class: 'co-acciones' },
        admin ? el('button', { type: 'button', class: 'ghost', onclick: () => {
          if (!confirm('¿Seguro que es de fiar? Se procesará como cualquier otro correo y sus adjuntos se podrán abrir (salvo lo que haya detectado el antivirus).')) return;
          accion('liberar', {}, 'Liberado: se procesa ahora');
        } }, '✔ Es de fiar: liberar') : null,
        admin ? el('button', { type: 'button', class: 'primario', onclick: () => accion('descartar-peligroso', {}, 'Descartado') }, '🗑 Descartar (spam / peligroso)') : null,
        !admin ? el('small', { class: 'ayuda' }, 'Solo quien administra los usuarios puede liberarlo o descartarlo.') : null) : null);
  }
  // un adjunto: lo bloqueado no se abre; lo sospechoso se descarga avisando; lo demás se ve aquí
  function abrirAdjunto(a) {
    if (a.virus) return toast(`Bloqueado: el antivirus ha encontrado «${a.virus}»`, true);
    if (a.bloqueado) {
      if (!window.s360.tiene('usuarios')) return toast(`Adjunto bloqueado por seguridad: ${a.bloqueado}`, true);
      if (!confirm(`🛡 Adjunto bloqueado: ${a.bloqueado}\n\nDescárgalo solo si lo has comprobado con quien lo envía, y no lo abras en un ordenador de la empresa sin antivirus. ¿Descargar igualmente?`)) return;
      location.href = `/api/correo/adjuntos/${a.id}?descargar&forzar=1`; return;
    }
    if (a.aviso) {
      if (!confirm(`⚠ Cuidado con este adjunto: ${a.aviso}\n\n¿Descargarlo?`)) return;
      location.href = `/api/correo/adjuntos/${a.id}?descargar`; return;
    }
    if (/^(application\/pdf|image\/)/.test(a.tipo)) { est.adj = a.id; pintarDet(); } else location.href = `/api/correo/adjuntos/${a.id}?descargar`;
  }

  /* La conversación: lo recibido y lo enviado del mismo hilo. Se carga aparte para no retrasar la ficha; mientras
     llega no se enseña nada, y si el hilo es solo este correo tampoco, que sería ruido. */
  function hiloBloque(c) {
    const caja = el('div', { class: 'co-hilo' });
    api('GET', `/api/correo/${c.id}/hilo`).then((h) => {
      if (!h || h.n < 2) return;
      caja.replaceChildren(
        el('h4', {}, `💬 Conversación (${h.n})`),
        ...h.mensajes.map((m) => el('details', { class: `co-msg ${m.clase}`, open: !!m.es_el_abierto },
          el('summary', {},
            el('b', {}, m.clase === 'enviado' ? `➤ Nosotros${m.usuario && m.usuario !== 'el sistema' ? ` (${m.usuario})` : ''}` : `✉ ${m.de}`),
            el('span', { class: 'ayuda' }, ` · ${fcorta(m.fecha)}`),
            m.adjuntos ? el('span', { class: 'ayuda' }, ` · ${m.adjuntos} adj.`) : null,
            m.es_el_abierto ? el('span', { class: 'co-chip azul' }, 'este') : null),
          el('div', { class: 'co-msg-asunto' }, m.asunto || '(sin asunto)'),
          el('pre', {}, (m.texto || '(sin texto)').slice(0, 6000)))));
    }).catch(() => {});
    return caja;
  }

  /* ✉ Responder: la IA deja un borrador con el contexto del hilo y una persona lo lee, lo cambia y lo manda.
     Nunca se envía solo: lo que sale con nuestro nombre lo ha leído alguien. */
  async function responder(c) {
    const asunto = el('input', { maxlength: 300, value: `Re: ${String(c.asunto || '').replace(/^((re|rv|fw|fwd|aw)\s*:\s*)+/i, '')}` });
    const cuerpo = el('textarea', { rows: 14, maxlength: 20000, placeholder: 'Escribe la respuesta, o pide un borrador a la IA' });
    const pista = el('input', { maxlength: 500, placeholder: 'Qué quieres decirle (opcional): «pídele las medidas del hueco y una foto»' });
    const porQue = el('p', { class: 'ayuda' });
    const enviar = el('button', { type: 'button', class: 'primario' }, '✉ Enviar a ' + (c.de_email || ''));
    const pedir = el('button', { type: 'button', class: 'ghost' }, '🤖 Escribir borrador');
    pedir.onclick = async () => {
      pedir.disabled = true; const antes = pedir.textContent; pedir.textContent = '🤖 Escribiendo…';
      try {
        const b = await api('POST', `/api/correo/${c.id}/borrador`, { instruccion: pista.value });
        asunto.value = b.asunto; cuerpo.value = b.texto;
        porQue.textContent = [b.por_que, `Borrador de ${b.modelo}. Léelo y cámbialo antes de enviar.`].filter(Boolean).join(' · ');
      } catch (e) { toast(e.message, true); } finally { pedir.disabled = false; pedir.textContent = antes; }
    };
    enviar.onclick = async () => {
      if (!cuerpo.value.trim()) { toast('El correo está vacío', true); return; }
      if (!confirm(`¿Enviar a ${c.de_email}?`)) return;
      enviar.disabled = true;
      try { await api('POST', `/api/correo/${c.id}/responder`, { asunto: asunto.value, texto: cuerpo.value }); toast('Enviado'); dlg.close(); pintarDet(); }
      catch (e) { toast(e.message, true); enviar.disabled = false; }
    };
    const dlg = el('dialog', { class: 'dlg co-dlg-resp' },
      el('h3', {}, `✉ Responder a ${c.de_nombre || c.de_email}`),
      el('p', { class: 'ayuda' }, 'Sale de la misma cuenta por la que entró y dentro de este hilo, así su contestación vuelve aquí sola.'),
      el('label', {}, el('span', {}, 'Asunto'), asunto),
      el('div', { class: 'co-resp-ia' }, pista, pedir),
      porQue,
      el('label', {}, el('span', {}, 'Mensaje'), cuerpo),
      el('p', { class: 'ayuda' }, 'La firma con el nombre de la empresa se añade al enviar.'),
      el('div', { class: 'ctb-barra' }, enviar, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); cuerpo.focus();
  }

  // A qué petición o pedido corresponde (y cambiarlo)
  function asociacion(c) {
    const acc = ['oferta', 'confirmacion_pedido'].includes(c.tipo);
    const actual = c.sp ? `Petición ${c.sp.codigo} · ${c.sp.proveedor}` : c.pedido ? `Pedido ${c.pedido.codigo} · ${c.pedido.proveedor}` : null;
    const tipoSel = el('select', { 'aria-label': 'Tipo de correo', onchange: (ev) => accion('asignar', { tipo: ev.target.value }, 'Tipo cambiado') },
      Object.entries(est.tipos).map(([k, t]) => el('option', { value: k, selected: k === c.tipo }, `${TIPO_ICO[k]} ${t}`)));
    const cands = c.tipo === 'oferta' ? c.candidatos.sps.map((s) => [`sp:${s.sp_id}`, `${s.codigo} · ${s.proveedor}`]) : c.tipo === 'confirmacion_pedido' ? c.candidatos.pedidos.map((p) => [`ped:${p.pedido_id}`, `${p.codigo} · ${p.proveedor}`]) : [];
    if (!cands.length) {
      return el('div', { class: `co-asoc${!actual && acc ? ' falta' : ''}` }, el('label', {}, 'Es ', tipoSel),
        acc ? el('span', {}, actual ? el('b', {}, `→ ${actual}`) : el('b', { class: 'rojo' }, '→ ¿de qué petición o pedido es?'), ' ',
          el('button', { type: 'button', class: 'ghost mini', onclick: buscarDestino }, actual ? 'Cambiar…' : '🔎 Elegir…')) : null);
    }
    const elegir = el('select', { 'aria-label': 'Asignar a', onchange: (ev) => {
      const [k, v] = ev.target.value.split(':');
      if (k === 'buscar') { buscarDestino(); ev.target.value = ''; return; }
      if (v) accion('asignar', k === 'sp' ? { sp_id: Number(v) } : { pedido_id: Number(v) }, 'Asignado: la IA lo vuelve a leer con esas líneas');
    } }, el('option', { value: '' }, actual ? 'Cambiar a…' : 'Asignar a…'), cands.map(([v, t]) => el('option', { value: v }, t)), el('option', { value: 'buscar:' }, '🔎 Buscar otra…'));
    return el('div', { class: `co-asoc${!actual && acc ? ' falta' : ''}` },
      el('label', {}, 'Es ', tipoSel),
      acc ? el('span', {}, actual ? el('b', {}, `→ ${actual}`) : el('b', { class: 'rojo' }, '→ ¿de qué petición o pedido es?'), ' ', elegir) : null);
  }
  // Elegir de qué petición o pedido es: lista para pinchar (primero los de su proveedor) con buscador por obra, código o proveedor
  function buscarDestino() {
    const c = est.c; const esOferta = c.tipo === 'oferta';
    const caja = el('input', { type: 'search', placeholder: 'Obra o proyecto, código, proveedor o referencia…', 'aria-label': 'Buscar', autocomplete: 'off' });
    const todos = el('input', { type: 'checkbox' });
    const lista = el('div', { class: 'co-dest-lista', role: 'listbox' });
    const EST = { abierta: 'abierta', cerrada: 'cerrada', enviado: 'enviado', aprobado: 'aprobado', recibido: 'recibido', parcial: 'recibido en parte' };
    let n = 0; let t = null;
    const cargar = async () => {
      const yo = ++n;
      lista.replaceChildren(el('p', { class: 'ayuda' }, 'Buscando…'));
      let r; try { r = await api('GET', `/api/correo/buscar-destino?q=${encodeURIComponent(caja.value.trim())}&todos=${todos.checked ? 1 : 0}&proveedor_id=${c.proveedor_id || ''}`); } catch (e) { lista.replaceChildren(el('p', { class: 'rojo' }, e.message)); return; }
      if (yo !== n) return;
      const filas = esOferta ? r.sps.map((x) => ({ v: { sp_id: x.sp_id }, x })) : r.pedidos.map((x) => ({ v: { pedido_id: x.pedido_id }, x }));
      if (!filas.length) { lista.replaceChildren(el('p', { class: 'ayuda' }, caja.value.trim() ? `Nada ${todos.checked ? '' : 'abierto '}con «${caja.value.trim()}».${todos.checked ? '' : ' Marca «Ver también los cerrados».'}` : `No hay ${esOferta ? 'peticiones' : 'pedidos'} abiertos.`)); return; }
      lista.replaceChildren(...filas.map(({ v, x }) => el('button', { type: 'button', role: 'option', class: `co-dest${x.suyo ? ' suyo' : ''}`, onclick: () => { dlg.close(); accion('asignar', v, 'Asignado: la IA lo vuelve a leer con esas líneas'); } },
        el('span', { class: 'co-dest-cab' }, el('b', {}, x.codigo), el('span', {}, x.proveedor || '—'), x.suyo ? el('span', { class: 'co-dest-et' }, 'su proveedor') : null),
        el('span', { class: 'co-dest-sub' }, [x.proyectos ? `📁 ${x.proyectos}` : null, x.referencia ? `ref. ${x.referencia}` : null, x.fecha ? new Date(x.fecha).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' }) : null, EST[x.estado] || x.estado, x.total ? eur(Number(x.total)) : null].filter(Boolean).join(' · ')))));
    };
    caja.addEventListener('input', () => { clearTimeout(t); t = setTimeout(cargar, 250); });
    caja.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lista.querySelector('button')?.click(); } });
    todos.addEventListener('change', cargar);
    const dlg = el('dialog', { class: 'dlg co-dlg-dest' },
      el('h3', {}, esOferta ? '¿De qué petición de precio es?' : '¿De qué pedido es?'),
      el('p', { class: 'ayuda' }, `${c.asunto || ''}${c.de_nombre || c.de_email ? ` · ${c.de_nombre || c.de_email}` : ''}`),
      caja, el('label', { class: 'co-dest-todos' }, todos, ' Ver también los cerrados o ya recibidos'), lista,
      el('div', { class: 'ctb-barra' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); caja.focus(); cargar();
  }

  // Formulario de la oferta: lo que ha leído la IA, editable
  function formOferta(c) {
    const o = c.extraccion?.oferta || {};
    const porLinea = Object.fromEntries((o.lineas || []).map((l) => [l.linea_id, l]));
    const filas = c.lineas.map((l) => {
      const x = porLinea[l.linea_id] || {};
      const precio = el('input', { type: 'number', step: '0.0001', min: 0, value: x.precio ?? '', class: `co-num${x.precio == null && !x.no ? ' vacio' : ''}`, 'aria-label': `Precio de ${l.descripcion}`, 'data-l': l.linea_id, 'data-k': 'precio' });
      const no = el('input', { type: 'checkbox', checked: x.no, 'aria-label': `${l.descripcion}: no lo tiene`, 'data-l': l.linea_id, 'data-k': 'no' });
      const alt = el('input', { type: 'text', value: x.alt || '', placeholder: 'alternativa', 'data-l': l.linea_id, 'data-k': 'alt', 'aria-label': `Alternativa a ${l.descripcion}` });
      const imp = el('td', { class: 'co-imp' });
      const recalc = () => { imp.textContent = no.checked ? '—' : eur((Number(precio.value) || 0) * l.cantidad); precio.disabled = no.checked; total(); };
      [precio, no].forEach((i) => i.addEventListener('input', recalc));
      queueMicrotask(recalc);
      const h = c.habituales?.[l.linea_id];
      return el('tr', {}, el('td', {}, l.descripcion, x.nota ? el('small', { class: 'co-nota' }, `IA: ${x.nota}`) : null,
        h ? el('small', { class: `co-hab${h.viejo ? ' viejo' : ''}`, title: 'Último precio confirmado en el sistema' }, `💶 ${h.origen === 'estimado' ? 'estimado' : 'habitual'} ${Number(h.precio).toLocaleString('es-ES', { maximumFractionDigits: 4 })} € · ${h.origen === 'estimado' ? '≈ estimado' : h.proveedor || '—'} · ${new Date(h.fecha).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' })}`) : null), el('td', { class: 'n' }, `${l.cantidad} ${l.unidad || ''}`), el('td', {}, precio), imp, el('td', { class: 'c' }, no), el('td', {}, alt));
    });
    const portes = el('input', { type: 'number', step: '0.01', min: 0, value: o.portes ?? '', class: 'co-num', id: 'co-portes', oninput: () => total() });
    const totalEl = el('b', { id: 'co-total' });
    function total() {
      let t = 0;
      for (const l of c.lineas) {
        const p = form.querySelector(`[data-l="${l.linea_id}"][data-k="precio"]`); const n = form.querySelector(`[data-l="${l.linea_id}"][data-k="no"]`);
        if (p && !n?.checked) t += (Number(p.value) || 0) * l.cantidad;
      }
      t += Number(portes.value) || 0;
      totalEl.textContent = eur(t);
      totalEl.classList.toggle('rojo', !!(o.total && Math.abs(t - o.total) / o.total > 0.02));
      totalEl.title = o.total ? `Total de su oferta: ${eur(o.total)}` : '';
    }
    const notasIni = [o.notas, o.validez && `Validez: ${ddmm(o.validez)}/${o.validez.slice(0, 4)}`, o.forma_pago && `Pago: ${o.forma_pago}`, o.plazo_texto && `Plazo: ${o.plazo_texto}`].filter(Boolean).join('\n');
    const form = el('form', { class: 'co-form', oninput: () => { est.sucio = true; }, onsubmit: async (ev) => {
      ev.preventDefault();
      const lineas = {};
      for (const l of c.lineas) {
        const g = (k) => form.querySelector(`[data-l="${l.linea_id}"][data-k="${k}"]`);
        lineas[l.linea_id] = { precio: g('no').checked ? null : g('precio').value === '' ? null : Number(g('precio').value), no: g('no').checked, alt: g('alt').value };
      }
      await accion('confirmar-oferta', { sp_id: c.sp.id, lineas, portes: portes.value === '' ? null : Number(portes.value), fecha_entrega: form.fecha.value || null, ref_oferta: form.ref.value, notas: form.notas.value, adjuntar: !!form.adjuntar.checked });
    } },
    el('h3', {}, `Oferta para ${c.sp.codigo}`, el('small', {}, ` · ${c.sp.proveedor}${c.sp.estado === 'respondida' ? ' · ⚠ ya tenía una oferta: se sustituye' : ''}`)),
    el('div', { class: 'tabla-scroll' }, el('table', { class: 'co-tabla' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Material'), el('th', { class: 'n' }, 'Cant.'), el('th', {}, '€ / ud'), el('th', {}, 'Importe'), el('th', { class: 'c' }, 'No lo tiene'), el('th', {}, 'Alternativa'))),
      el('tbody', {}, filas),
      el('tfoot', {}, el('tr', {}, el('td', { colspan: 2 }, 'Portes'), el('td', {}, portes), el('td', {}), el('td', {}), el('td', {})),
        el('tr', {}, el('td', { colspan: 3 }, el('b', {}, 'Total sin IVA'), o.total ? el('small', {}, ` (su oferta: ${eur(o.total)})`) : null), el('td', { class: 'co-imp' }, totalEl), el('td', {}), el('td', {}))))),
    el('div', { class: 'co-campos' },
      el('label', {}, 'Entrega', el('input', { type: 'date', name: 'fecha', value: o.fecha_entrega || '' }), o.plazo_texto ? el('small', {}, `«${o.plazo_texto}»`) : null),
      el('label', {}, 'Su referencia', el('input', { type: 'text', name: 'ref', value: o.ref_oferta || '', maxlength: 80 })),
      el('label', { class: 'ancho' }, 'Notas', el('textarea', { name: 'notas', rows: 3 }, notasIni)),
      c.origen === 'portal' ? el('input', { type: 'hidden', name: 'adjuntar' }) : el('label', { class: 'co-chk' }, el('input', { type: 'checkbox', name: 'adjuntar', checked: true }), ' Guardar su PDF con la oferta')),
    el('div', { class: 'co-pie' },
      o.iva_incluido ? el('span', { class: 'naranja' }, '⚠ La IA ha quitado el IVA de los precios') : null,
      el('button', { type: 'submit', class: 'primario' }, '✔ Confirmar oferta · pasa al comparativo')));
    return form;
  }

  function formPedido(c) {
    const k = c.extraccion?.confirmacion || {};
    const porLinea = Object.fromEntries((k.lineas || []).map((l) => [l.linea_id, l]));
    const form = el('form', { class: 'co-form', oninput: () => { est.sucio = true; }, onsubmit: async (ev) => {
      ev.preventDefault();
      const lineas = {};
      form.querySelectorAll('[data-l]').forEach((i) => { if (i.value) lineas[i.dataset.l] = { ...(lineas[i.dataset.l] || {}), fecha: i.value }; });
      form.querySelectorAll('[data-p]').forEach((i) => { if (i.value !== '' && Number(i.value) !== (c.lineas.find((l) => String(l.linea_id) === i.dataset.p)?.precio ?? null)) lineas[i.dataset.p] = { ...(lineas[i.dataset.p] || {}), precio: Number(i.value) }; });
      await accion('confirmar-pedido', { pedido_id: c.pedido.id, confirma: form.confirma.checked, fecha_entrega: form.fecha.value || null, numero: form.numero.value, comentario: form.comentario.value, lineas });
    } },
    el('h3', {}, `Confirmación del pedido ${c.pedido.codigo}`, el('small', {}, ` · ${c.pedido.proveedor}${c.pedido.por_telefono ? ' · 📞 pedido por teléfono' : ''}${c.pedido.prov_confirmado_en ? ' · ya estaba confirmado' : ''}`)),
    el('div', { class: 'co-campos' },
      el('label', { class: 'co-chk' }, el('input', { type: 'checkbox', name: 'confirma', checked: k.confirma !== false }), ' Confirma el pedido'),
      el('label', {}, 'Llega el', el('input', { type: 'date', name: 'fecha', value: k.fecha_entrega || '' }), el('small', {}, c.pedido.fecha_entrega ? `pedido para el ${ddmm(c.pedido.fecha_entrega)}` : 'sin fecha pedida')),
      el('label', {}, 'Su nº de confirmación', el('input', { type: 'text', name: 'numero', value: k.numero || '', maxlength: 80 })),
      el('label', { class: 'ancho' }, 'Comentario', el('textarea', { name: 'comentario', rows: 2 }, k.notas || ''))),
    // líneas: precio (el que confirma; en un pedido por teléfono, el que faltaba) y fecha si es distinta
    c.lineas.length ? el('details', { open: c.pedido.por_telefono || (k.lineas || []).some((l) => l.fecha || l.precio != null) }, el('summary', {}, c.pedido.por_telefono ? 'Precios y fechas por línea' : 'Precio o fecha distintos por línea (opcional)'),
      el('table', { class: 'co-tabla' }, el('thead', {}, el('tr', {}, el('th', {}, 'Material'), el('th', { class: 'n' }, 'Cant.'), el('th', { class: 'n' }, '€ / ud (sin IVA)'), el('th', {}, 'Llega'))),
        el('tbody', {}, c.lineas.map((l) => { const x = porLinea[l.linea_id] || {}; return el('tr', {}, el('td', {}, l.descripcion, x.precio_cotizado != null && x.unidad_cotizada && x.unidad_cotizada !== l.unidad ? el('small', { class: 'ayuda' }, ` · cotizó ${x.precio_cotizado} €/${x.unidad_cotizada}`) : null),
          el('td', { class: 'n' }, `${l.cantidad} ${l.unidad || ''}`),
          el('td', { class: 'n' }, el('input', { type: 'number', min: '0', step: '0.0001', value: x.precio ?? l.precio ?? '', 'data-p': l.linea_id, class: `co-precio${l.precio == null && x.precio == null ? ' falta' : ''}`, 'aria-label': `Precio de ${l.descripcion}` })),
          el('td', {}, el('input', { type: 'date', value: x.fecha || '', 'data-l': l.linea_id, 'aria-label': `Fecha de ${l.descripcion}` }))); })))) : null,
    el('p', { class: 'ayuda' }, `La fecha pasa al material del pedido: el cuadrante avisará si llega después del día planificado.${c.pedido.por_telefono ? ' Los precios completan el pedido y pasan a la lista de precios y a costes.' : ''}`),
    el('div', { class: 'co-pie' }, el('button', { type: 'submit', class: 'primario' }, '✔ Aplicar al pedido')));
    return form;
  }

  /* ---------- 🆕 el pedido no estaba en Planéalo: se crea con lo que pone el correo (23/12/2026) ---------- */
  const leyendoPedido = (c) => { const t = c.extraccion?.pedido_nuevo?.leyendo; return !!t && Date.now() - new Date(t) < 4 * 60000; };
  let esperando = null;
  async function esperarPedido(id) {
    if (esperando === id) return; esperando = id;
    try { for (let i = 0; i < 80 && est.sel === id; i++) { await new Promise((r) => setTimeout(r, 2500)); if (est.sel !== id) return; const c = await api('GET', `/api/correo/${id}`).catch(() => null); if (c && !leyendoPedido(c)) { esperando = null; est.c = c; pintarDet(); cargarLista(); return; } } } finally { if (esperando === id) esperando = null; }
  }
  async function leerPedido() { try { await api('POST', `/api/correo/${est.c.id}/pedido-leer`); est.c = await api('GET', `/api/correo/${est.c.id}`); pintarDet(); } catch (e) { toast(e.message, true); } }
  // elegir para qué es: proyecto, partida, OT, tarea, centro de coste o stock
  function elegirDestino(alElegir, { soloObra = false, buscar = '' } = {}) {
    const caja = el('input', { type: 'search', value: buscar, placeholder: 'Proyecto, partida, OT, tarea o vehículo…', 'aria-label': 'Buscar', autocomplete: 'off' }); const lista = el('div', { class: 'co-dest-lista', role: 'listbox' }); let n = 0; let t = null;
    const NIV = { partida: 'Partida', ot: 'OT', tarea: 'Tarea', centro: 'Sin obra' };
    const elegir = (x) => { dlg.close(); alElegir(x); };
    const cargar = async () => { const yo = ++n; let r; try { r = await api('GET', `/api/costes-docs/destinos?q=${encodeURIComponent(caja.value.trim())}`); } catch (e) { lista.replaceChildren(el('p', { class: 'rojo' }, e.message)); return; } if (yo !== n) return;
      const f = r.filter((x) => (x.nivel === 'centro' ? !soloObra : x.nivel !== 'proyecto' && x.partida_id)).slice(0, 80);
      lista.replaceChildren(...(f.length ? f.map((x) => el('button', { type: 'button', role: 'option', class: 'co-dest', onclick: () => elegir({ texto: `${x.texto}${x.nivel !== 'centro' && x.proyecto_nombre && !x.texto.includes(x.proyecto_nombre) ? ` (${x.proyecto_nombre})` : ''}`, ...(x.nivel === 'centro' ? { centro_id: x.centro_id } : x.nivel === 'tarea' ? { tarea_id: x.tarea_id } : x.nivel === 'ot' ? { orden_id: x.orden_id } : { partida_id: x.partida_id }) }) },
        el('span', { class: 'co-dest-cab' }, el('span', { class: 'co-dest-et' }, NIV[x.nivel]), el('span', {}, x.texto)), x.nivel !== 'centro' ? el('span', { class: 'co-dest-sub' }, x.proyecto_nombre || '') : null)) : [el('p', { class: 'ayuda' }, 'Nada con ese nombre. Salen los proyectos activos que tienen partidas.')])); };
    caja.addEventListener('input', () => { clearTimeout(t); t = setTimeout(cargar, 250); });
    const dlg = el('dialog', { class: 'dlg co-dlg-dest' }, el('h3', {}, '¿Para qué es?'), caja, soloObra ? null : el('button', { type: 'button', class: 'ghost', onclick: () => elegir({ stock: true, texto: '📦 Stock del almacén' }) }, '📦 Es para stock del almacén'), lista, el('div', { class: 'ctb-barra' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
    dlg.addEventListener('close', () => dlg.remove()); document.body.append(dlg); dlg.showModal(); caja.focus(); cargar();
  }
  const pal = (t) => new Set(String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/×/g, 'x').split(/[^a-z0-9]+/).filter((w) => w.length > 1));
  function formNuevo(c) {
    const k = c.extraccion?.pedido_nuevo; const caja = (...h) => el('div', { class: 'co-ia' }, ...h);
    if (leyendoPedido(c)) return caja('🤖 La IA está leyendo el pedido para poder crearlo. Suele tardar menos de un minuto.');
    if (!k?.lineas) return caja(el('b', {}, '¿Este pedido no está en Planéalo?'), ` ${k?.error ? `La IA no pudo leerlo: ${k.error}` : 'La IA puede leerlo y dejártelo preparado para crearlo.'} `, el('div', { class: 'co-pie' }, el('button', { type: 'button', class: 'primario', onclick: leerPedido }, k?.error ? 'Volver a intentarlo' : '🤖 Crear el pedido con este correo')));
    est.nuevo = est.nuevo?.id === c.id && est.nuevo.k === JSON.stringify(k) ? est.nuevo : { id: c.id, k: JSON.stringify(k), destino: null, lineas: k.lineas.map((l) => ({ ...l })), prov: k.proveedor_id || '', material: {} };
    const N = est.nuevo; const pv = k.proveedor || {}; const total = el('b', {}); const suma = () => { total.textContent = eur2(N.lineas.reduce((s, l) => s + (Number(l.cantidad) || 0) * (Number(l.precio) || 0), 0)); };
    const campo = (nombre, v, mas = {}) => el('input', { name: nombre, value: v ?? '', ...mas });
    // proveedor
    const nuevoP = el('div', { class: 'co-campos ancho' }, el('label', {}, 'Nombre del proveedor', campo('p_nombre', pv.nombre, { maxlength: 120 })), el('label', {}, 'CIF', campo('p_cif', pv.cif, { maxlength: 20 })), el('label', {}, 'Correo', campo('p_email', pv.email, { type: 'email', maxlength: 200 })), el('label', {}, 'Teléfono', campo('p_telefono', pv.telefono, { maxlength: 60 })));
    const selP = el('select', { 'data-buscar': '', 'aria-label': 'Proveedor', onchange: () => { N.prov = selP.value; nuevoP.hidden = !!N.prov; } }, el('option', { value: '' }, `＋ Proveedor nuevo${pv.nombre ? `: ${pv.nombre}` : ''}`)); nuevoP.hidden = !!N.prov;
    (est.provs ? Promise.resolve(est.provs) : api('GET', '/api/proveedores').then((r) => (est.provs = Array.isArray(r) ? r : r.proveedores || []))).then((ps) => { selP.append(...ps.filter((x) => x.activo !== false).map((x) => el('option', { value: x.id }, x.nombre))); selP.value = String(N.prov || ''); }).catch(() => {});
    // para qué es
    const zona = el('div', { class: 'co-para' }); const tabla = el('tbody');
    const material = async (d) => { if (!d || d.centro_id || d.stock) return []; const q = new URLSearchParams(Object.entries(d).filter(([x]) => /_id$/.test(x))).toString(); N.material[q] ||= await api('GET', `/api/correo/pedido-material?${q}`).catch((e) => { toast(e.message, true); return []; }); return N.material[q]; };
    const proponer = async (i) => { const l = N.lineas[i]; const ms = await material(l.destino || N.destino); l.mats = ms; const w = pal(`${l.descripcion} ${l.articulo || ''}`); const usado = new Set(N.lineas.filter((_, j) => j !== i).map((x) => x.escandallo_id));
      const m = ms.filter((x) => !usado.has(x.id)).map((x) => { const p = [...pal(x.descripcion)]; return { x, n: l.catalogo_id && x.catalogo_id === l.catalogo_id ? 1 : p.length ? p.filter((y) => w.has(y)).length / p.length : 0 }; }).sort((a, b) => b.n - a.n)[0]; l.escandallo_id = m && m.n >= 0.7 ? m.x.id : null; };
    const poner = async (d) => { N.destino = d; est.sucio = true; for (const l of N.lineas) if (d.centro_id || d.stock) { l.destino = null; l.escandallo_id = null; l.mats = []; } for (let i = 0; i < N.lineas.length; i++) await proponer(i); pintarZ(); pintarL(); };
    const pintarZ = () => { const obra = N.destino && !N.destino.centro_id && !N.destino.stock; zona.className = `co-para${N.destino ? '' : ' falta'}`;
      zona.replaceChildren(el('b', {}, N.destino ? `Para: ${N.destino.texto}` : '¿Para qué partida, OT o tarea es?'), el('span', { class: 'co-para-b' }, ...(N.destino ? [] : (k.proyectos || []).map((p) => el('button', { type: 'button', class: 'ghost mini', title: `Lo parece por la referencia «${k.referencia || ''}»`, onclick: () => elegirDestino(poner, { buscar: p.codigo }) }, `${p.codigo} ${p.nombre || ''}…`))),
        el('button', { type: 'button', class: N.destino || k.proyectos?.length ? 'ghost mini' : 'primario mini', onclick: () => elegirDestino(poner) }, N.destino ? 'Cambiar…' : k.proyectos?.length ? 'Otro…' : 'Elegir…')), !N.destino && k.referencia ? el('small', { class: 'ayuda' }, `En el pedido pone: ${k.referencia}`) : obra ? el('small', { class: 'ayuda' }, 'Es para todas las líneas; si alguna va a otro sitio, cámbialo en ella.') : null); };
    const pintarL = () => { suma(); const obra = N.destino && !N.destino.centro_id && !N.destino.stock;
      tabla.replaceChildren(...N.lineas.map((l, i) => { const imp = el('td', { class: 'co-imp' }); const calc = () => { imp.textContent = l.precio == null || l.precio === '' ? '—' : eur2(Number(l.cantidad || 0) * Number(l.precio)); suma(); };
        const f = (x, mas) => el('input', { value: l[x] ?? '', 'aria-label': `${x === 'precio' ? 'Precio' : x === 'cantidad' ? 'Cantidad' : x === 'unidad' ? 'Unidad' : 'Descripción'} de la línea ${i + 1}`, oninput: (ev) => { l[x] = ev.target.value; calc(); }, ...mas }); calc();
        return el('tr', { class: 'co-tn-l' }, el('td', {}, f('descripcion', { type: 'text', maxlength: 300 }), l.articulo ? el('small', { class: 'ayuda' }, `En la lista: ${l.articulo}`) : null,
          obra ? el('div', { class: 'co-l-dest' }, l.mats?.length ? el('select', { 'aria-label': `Material de la partida para la línea ${i + 1}`, onchange: (ev) => { l.escandallo_id = Number(ev.target.value) || null; } }, el('option', { value: '' }, 'Material nuevo en la partida'), l.mats.map((m) => el('option', { value: m.id, selected: m.id === l.escandallo_id }, `Ya estaba por pedir: ${m.descripcion} (${m.falta.toLocaleString('es-ES')} ${m.unidad || ''})`))) : null,
            l.destino ? el('small', {}, `→ ${l.destino.texto} `) : null, el('button', { type: 'button', class: 'ghost mini', onclick: () => elegirDestino(async (d) => { l.destino = d; await proponer(i); pintarL(); }, { soloObra: true }) }, l.destino ? 'Cambiar' : 'Va a otro sitio…')) : null),
          el('td', { class: 'n' }, f('cantidad', { type: 'number', min: 0, step: 'any', class: 'co-num' })), el('td', {}, f('unidad', { type: 'text', maxlength: 12, class: 'co-ud' })), el('td', { class: 'n' }, f('precio', { type: 'number', min: 0, step: 'any', class: `co-num${l.precio == null || l.precio === '' ? ' vacio' : ''}` })), imp,
          el('td', { class: 'c' }, el('button', { type: 'button', class: 'ghost mini', 'aria-label': `Quitar la línea ${i + 1}`, onclick: () => { N.lineas.splice(i, 1); est.sucio = true; pintarL(); } }, '✕'))); })); };
    const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' }); const pasada = k.fecha_entrega && k.fecha_entrega < hoy;
    const form = el('form', { class: 'co-form', oninput: () => { est.sucio = true; }, onsubmit: async (ev) => { ev.preventDefault(); const v = (n) => form.elements[n].value;
      if (!N.destino) { toast('Elige para qué es', true); zona.querySelector('button')?.focus(); return; } const b = form.querySelector('[type=submit]'); b.disabled = true;
      const id = (d) => d && Object.fromEntries(Object.entries(d).filter(([x]) => x !== 'texto'));
      try { const r = await api('POST', `/api/correo/${c.id}/pedido-crear`, { proveedor_id: N.prov || null, proveedor_nuevo: { nombre: v('p_nombre'), cif: v('p_cif'), email: v('p_email'), telefono: v('p_telefono') }, numero: v('numero'), fecha: v('fecha'), fecha_entrega: v('entrega'), referencia: v('referencia'), notas: v('notas'), recibido: form.elements.recibido.checked, destino: id(N.destino), lineas: N.lineas.map((l) => ({ descripcion: l.descripcion, cantidad: l.cantidad, unidad: l.unidad, precio: l.precio, catalogo_id: l.catalogo_id, escandallo_id: l.escandallo_id || null, destino: id(l.destino) || null })) });
        est.sucio = false; est.nuevo = null; est.provs = null; est.c = r.correo; toast(r.texto); pintarDet(); cargarLista(); } catch (e) { toast(e.message, true); b.disabled = false; } } },
      el('h3', {}, 'Crear el pedido', el('small', {}, ' · no estaba en Planéalo; esto es lo que ha leído la IA')),
      k.duplicado ? el('p', { class: 'co-ia mal' }, `Su nº ${k.numero} ya está en el pedido ${k.duplicado.codigo}. `, el('button', { type: 'button', class: 'ghost mini', onclick: () => accion('asignar', { pedido_id: k.duplicado.id }, 'Asignado: la IA lo vuelve a leer con esas líneas') }, 'Asignarlo a ese pedido')) : null,
      (k.alertas || []).length ? el('ul', { class: 'co-alertas' }, k.alertas.map((a) => el('li', {}, `⚠ ${a}`))) : null,
      zona,
      el('div', { class: 'co-campos' }, el('label', {}, 'Proveedor', selP), nuevoP, el('label', {}, 'Su nº de pedido', campo('numero', k.numero, { maxlength: 80 })), el('label', {}, 'Fecha del pedido', campo('fecha', k.fecha, { type: 'date', max: hoy })), el('label', {}, 'Entrega', campo('entrega', k.fecha_entrega, { type: 'date' })), el('label', {}, 'Referencia', campo('referencia', k.referencia, { maxlength: 300 }))),
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'co-tabla co-tnuevo' }, el('thead', {}, el('tr', {}, el('th', {}, 'Material o servicio'), el('th', { class: 'n' }, 'Cantidad'), el('th', {}, 'Ud.'), el('th', { class: 'n' }, '€ / ud sin IVA'), el('th', { class: 'co-imp' }, 'Importe'), el('th'))), tabla,
        el('tfoot', {}, el('tr', {}, el('td', { colspan: 4 }, el('button', { type: 'button', class: 'ghost mini', onclick: async () => { N.lineas.push({ descripcion: '', cantidad: 1, unidad: 'ud', precio: null }); if (N.destino) await proponer(N.lineas.length - 1); pintarL(); tabla.querySelector('tr:last-child input')?.focus(); } }, '＋ Línea'), ' Total sin IVA', k.total ? el('small', {}, ` (en el documento: ${eur(k.total)})`) : null), el('td', { class: 'co-imp' }, total), el('td'))))),
      el('div', { class: 'co-campos' }, el('label', { class: 'ancho' }, 'Notas', el('textarea', { name: 'notas', rows: 2, maxlength: 1000 }, k.notas || '')), el('label', { class: 'co-chk ancho' }, el('input', { type: 'checkbox', name: 'recibido' }), ` El material ya ha llegado${pasada ? ` (la entrega era el ${ddmm(k.fecha_entrega)}: márcalo si lo tenéis)` : ''}`)),
      el('p', { class: 'ayuda' }, 'Se crea como pedido ya enviado y confirmado: cuenta en los costes y Logística lo ve por recibir. Al proveedor no se le envía nada.'),
      el('div', { class: 'co-pie' }, el('button', { type: 'button', class: 'ghost', onclick: leerPedido }, '↻ Volver a leerlo'), el('button', { type: 'submit', class: 'primario' }, '✔ Crear el pedido')));
    pintarZ(); pintarL(); return form;
  }

  async function accion(que, cuerpo, ok) {
    try {
      const r = await api('POST', `/api/correo/${est.c.id}/${que}`, cuerpo);
      est.sucio = false; est.c = r.correo;
      toast(r.texto || ok || 'Hecho');
      pintarDet(); cargarLista();
      if (['reanalizar', 'asignar'].includes(que)) esperarLectura(est.c.id);
    } catch (e) { toast(e.message, true); }
  }
  async function descartar() {
    const m = prompt('¿Por qué se descarta? (opcional)', '');
    if (m === null) return;
    accion('descartar', { motivo: m || 'Descartado' }, 'Descartado');
  }
  // tras «volver a leer» o «asignar», recargar cuando termine la IA
  async function esperarLectura(id) {
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      if (est.sel !== id) return;
      const c = await api('GET', `/api/correo/${id}`).catch(() => null);
      if (c && !['analizando', 'nuevo'].includes(c.estado)) { est.c = c; pintarDet(); cargarLista(); return; }
    }
  }

  /* ---------- cuentas de correo (entrada IMAP + salida SMTP) ---------- */
  async function cargarBuzones() {
    try { est.buzones = await api('GET', '/api/buzones'); } catch { est.buzones = []; }
    const lee = est.buzones.filter((b) => b.activo && b.entrada);
    $('#co-buzon').replaceChildren(el('option', { value: '' }, 'Todos los buzones'), ...lee.map((b) => el('option', { value: b.id, selected: String(b.id) === est.buzon }, b.nombre)));
    $('#co-buzon').hidden = lee.length < 2;
    const mal = lee.filter((b) => b.estado !== 'escuchando');
    $('#co-estado-buz').replaceChildren(...(lee.length ? [mal.length
      ? el('span', { class: 'rojo', title: mal.map((b) => `${b.nombre}: ${b.ultimo_error || b.estado}`).join('\n') }, `○ ${mal.map((b) => b.nombre).join(', ')} sin conexión`)
      : el('span', { class: 'verde', title: 'Conectado: el correo nuevo se lee en cuanto llega' }, `● Escuchando ${lee.map((b) => b.direccion).join(', ')}`)]
      : est.buzones.length ? [el('span', { class: 'gris' }, 'Ninguna cuenta con la entrada activada')] : []));
    // 🛡 antivirus del servidor (el resto de controles funcionan siempre)
    api('GET', '/api/correo/antivirus').then((av) => $('#co-estado-buz').append(' ', av.disponible
      ? el('span', { class: 'verde', title: `Cada correo que entra pasa por el antivirus (${av.version || 'ClamAV'})` }, '🛡 Antivirus activo')
      : el('span', { class: 'gris', title: `${av.motivo || 'Sin antivirus'}. Se revisan igualmente los adjuntos peligrosos, la suplantación y el fraude.` }, '🛡 Control de seguridad (sin antivirus)'))).catch(() => {});
  }
  function abrirBuzones() {
    const d = $('#co-dlg');
    const pintar = () => d.replaceChildren(
      el('div', { class: 'co-dlg-cab' }, el('h2', { id: 'co-dlg-tit' }, '⚙ Cuentas de correo'), el('button', { type: 'button', class: 'ghost', 'aria-label': 'Cerrar', onclick: () => d.close() }, '✕')),
      el('p', { class: 'ayuda' }, 'Cada cuenta puede RECIBIR (Planéalo se queda conectado y la IA lee cada correo en cuanto llega) y ENVIAR (pedidos, peticiones de precio y avisos salen de la cuenta ★ principal). La contraseña se guarda cifrada y no se vuelve a mostrar. Lo ya tratado se mueve a «Planéalo/…» del buzón (Ofertas, Confirmaciones de pedido, Albaranes, Facturas…) y en el servidor queda una copia ordenada igual.'),
      ...est.buzones.map((b) => formBuzon(b, pintar)),
      el('details', { open: !est.buzones.length }, el('summary', { class: 'co-nuevo' }, '＋ Añadir otra cuenta'), formBuzon(null, pintar)));
    pintar();
    d.showModal();
  }
  function formBuzon(b, repintar) {
    const nuevo = !b;
    const v = b || { nombre: '', direccion: '', host: 'imap.ionos.es', puerto: 993, tls: true, usuario: '', carpeta_entrada: 'INBOX', carpeta_raiz: 'Planéalo', archivar: 'auto', activo: true,
      entrada: true, salida: true, smtp_host: 'smtp.ionos.es', smtp_puerto: 587, smtp_seguridad: 'starttls', smtp_usuario: '', remitente: '', uso: 'compras' };
    const resIn = el('span', { class: 'co-prueba' }); const resOut = el('span', { class: 'co-prueba' });
    const f = el('form', { class: `co-buz${b?.principal ? ' principal' : ''}`, autocomplete: 'off', onsubmit: async (ev) => {
      ev.preventDefault();
      try {
        await api(nuevo ? 'POST' : 'PUT', nuevo ? '/api/buzones' : `/api/buzones/${b.id}`, leer());
        toast(nuevo ? 'Cuenta añadida' : 'Guardado'); f.clave.value = '';
        await cargarBuzones(); repintar();
      } catch (e) { toast(e.message, true); }
    } });
    const leer = () => ({
      nombre: f.nombre.value, direccion: f.direccion.value, ...(f.clave.value ? { clave: f.clave.value } : {}), activo: f.activo.checked,
      entrada: f.entrada.checked, host: f.host.value, puerto: Number(f.puerto.value), tls: f.tls.checked, usuario: f.usuario.value || f.direccion.value,
      carpeta_entrada: f.carpeta_entrada.value, carpeta_raiz: f.carpeta_raiz.value, archivar: f.archivar.value,
      smtp_host: f.salida.checked ? f.smtp_host.value : null, smtp_puerto: Number(f.smtp_puerto.value), smtp_seguridad: f.smtp_seguridad.value,
      smtp_usuario: f.smtp_usuario.value || null, remitente: f.remitente.value || null,
      ...(f.otra_clave.checked && f.clave_smtp.value ? { clave_smtp: f.clave_smtp.value } : {}), ...(!f.otra_clave.checked ? { misma_clave_smtp: true } : {}),
      principal: f.principal.checked, uso: f.uso.value,
    });
    const probar = async (ev, ruta, res, extra = {}) => {
      ev.target.disabled = true; res.textContent = 'Probando…'; res.className = 'co-prueba';
      try { const r = await api('POST', ruta, { ...leer(), id: b?.id, ...extra }); res.textContent = `${r.ok ? '✔' : '✕'} ${r.msg}`; res.className = `co-prueba ${r.ok ? 'verde' : 'rojo'}`; }
      catch (e) { res.textContent = `✕ ${e.message}`; res.className = 'co-prueba rojo'; }
      ev.target.disabled = false;
    };
    const estadoIn = b ? (!b.entrada ? el('span', { class: 'gris' }, '○ Entrada desactivada') : b.estado === 'escuchando' ? el('span', { class: 'verde' }, `● Escuchando${b.ultimo_correo ? ` · último correo ${fcorta(b.ultimo_correo)}` : ''}`)
      : el('span', { class: 'rojo' }, `○ ${b.estado === 'sin_clave' ? 'Falta la contraseña' : b.estado === 'parado' ? 'Parada' : b.ultimo_error || 'Conectando…'}`)) : null;
    const seccion = (nombre, check, titulo, sub, ...hijos) => {
      const cuerpo = el('div', { class: 'co-campos', hidden: !check.checked }, ...hijos);
      check.addEventListener('change', () => { cuerpo.hidden = !check.checked; });
      return el('fieldset', { class: 'co-sec' }, el('legend', {}, el('label', { class: 'co-chk' }, check, ` ${titulo}`), el('small', {}, sub)), cuerpo);
    };
    const chkIn = el('input', { name: 'entrada', type: 'checkbox', checked: v.entrada });
    const chkOut = el('input', { name: 'salida', type: 'checkbox', checked: v.salida });
    const otraClave = el('input', { name: 'otra_clave', type: 'checkbox', checked: !!b?.clave_smtp_propia });
    const claveSmtp = el('label', { hidden: !b?.clave_smtp_propia }, 'Contraseña de salida', el('input', { name: 'clave_smtp', type: 'password', autocomplete: 'new-password', placeholder: b?.clave_smtp_propia ? '🔒 guardada' : '' }));
    otraClave.addEventListener('change', () => { claveSmtp.hidden = !otraClave.checked; });
    const seg = el('select', { name: 'smtp_seguridad' }, [['starttls', 'STARTTLS (587)'], ['ssl', 'SSL/TLS (465)'], ['ninguna', 'Sin cifrar']].map(([k, t]) => el('option', { value: k, selected: v.smtp_seguridad === k }, t)));
    const puertoOut = el('input', { name: 'smtp_puerto', type: 'number', value: v.smtp_puerto, class: 'co-num' });
    seg.addEventListener('change', () => { puertoOut.value = seg.value === 'ssl' ? 465 : 587; });
    const destino = el('input', { type: 'email', placeholder: 'enviar prueba a…', 'aria-label': 'Enviar correo de prueba a', class: 'co-dest' });
    f.append(
      b ? el('div', { class: 'co-buz-cab' }, el('b', {}, b.nombre), el('span', {}, b.direccion), b.uso === 'presupuestos' ? el('span', { class: 'co-chip' }, '📐 presupuestos') : b.uso === 'costes' ? el('span', { class: 'co-chip' }, '🧾 facturas y gastos') : b.uso === 'rrhh' ? el('span', { class: 'co-chip' }, '👥 RRHH') : null, b.principal ? el('span', { class: 'co-chip verde', title: 'Los pedidos, peticiones de precio y avisos salen de esta cuenta' }, '★ principal para enviar') : null,
        el('small', {}, b.entrada ? `${b.n} correos leídos` : '')) : null,
      el('div', { class: 'co-campos' },
        el('label', {}, 'Nombre', el('input', { name: 'nombre', value: v.nombre, required: true, placeholder: 'Compras' })),
        el('label', {}, 'Dirección', el('input', { name: 'direccion', type: 'email', value: v.direccion, required: true, placeholder: 'compras@…' })),
        el('label', {}, 'Contraseña', el('input', { name: 'clave', type: 'password', autocomplete: 'new-password', placeholder: b?.clave_guardada ? '🔒 guardada' : '', required: nuevo })),
        el('label', { class: 'co-chk' }, el('input', { name: 'activo', type: 'checkbox', checked: v.activo }), ' Activa'),
        el('label', { class: 'ancho2' }, 'Para qué es', el('select', { name: 'uso' },
          [['compras', '🛒 Compras: ofertas, confirmaciones, albaranes y facturas de proveedores'], ['presupuestos', '📐 Presupuestos: peticiones de clientes → la IA prepara el presupuesto'], ['costes', '🧾 Facturas y gastos (administracion@): facturas, albaranes y abonos → Compras › Facturas y gastos'], ['documentacion', '📂 Documentación (prevencion@ / documentacion@): peticiones de documentación y formularios → el agente Documentación las prepara'], ['rrhh', '👥 RRHH (rrhh@): candidaturas, justificantes, bajas, formación y gestoría → Personas. Solo lo ve quien tiene el permiso RRHH']]
            .map(([k, t]) => el('option', { value: k, selected: (v.uso || 'compras') === k }, t))))),
      seccion('entrada', chkIn, '📥 Recibir (la IA lee el correo)', estadoIn,
        el('label', {}, 'Servidor IMAP', el('input', { name: 'host', value: v.host, required: true })),
        el('label', {}, 'Puerto', el('input', { name: 'puerto', type: 'number', value: v.puerto, class: 'co-num' })),
        el('label', { class: 'co-chk' }, el('input', { name: 'tls', type: 'checkbox', checked: v.tls }), ' SSL/TLS'),
        el('label', {}, 'Usuario', el('input', { name: 'usuario', value: v.usuario, placeholder: 'normalmente, la dirección' })),
        el('label', {}, 'Carpeta de entrada', el('input', { name: 'carpeta_entrada', value: v.carpeta_entrada })),
        el('label', {}, 'Archivar en', el('input', { name: 'carpeta_raiz', value: v.carpeta_raiz }), el('small', {}, '…/Ofertas, …/Facturas…')),
        el('label', { class: 'ancho2' }, 'Cuándo archivar', el('select', { name: 'archivar' },
          [['auto', 'Lo que hay que revisar, al revisarlo; lo demás, al leerlo'], ['al_revisar', 'Todo, al revisarlo aquí'], ['nunca', 'Nunca (no mover nada)']].map(([k, t]) => el('option', { value: k, selected: v.archivar === k }, t)))),
        el('div', { class: 'co-pie ancho' }, resIn,
          el('button', { type: 'button', class: 'ghost', onclick: (ev) => probar(ev, '/api/buzones/probar', resIn) }, '🔌 Probar recepción'),
          b?.entrada ? el('button', { type: 'button', class: 'ghost', title: 'Leer también los correos de los últimos días (gasta IA por cada uno)', onclick: async () => {
            const dias = prompt('¿Cuántos días hacia atrás quieres que lea? (máx. 30)', '7'); if (!dias) return;
            try { const r = await api('POST', `/api/buzones/${b.id}/recuperar`, { dias: Number(dias) }); toast(`${r.nuevos} correo(s) nuevos para leer`); cargarLista(); } catch (e) { toast(e.message, true); }
          } }, '⟲ Leer días anteriores') : null)),
      seccion('salida', chkOut, '📤 Enviar (pedidos, peticiones de precio, avisos)', b?.salida ? (b.principal ? '★ es la principal' : '') : '',
        el('label', {}, 'Servidor SMTP', el('input', { name: 'smtp_host', value: v.smtp_host || '' })),
        el('label', {}, 'Seguridad', seg),
        el('label', {}, 'Puerto', puertoOut),
        el('label', {}, 'Usuario', el('input', { name: 'smtp_usuario', value: v.smtp_usuario || '', placeholder: 'el mismo de arriba' })),
        el('label', { class: 'ancho2' }, 'Remitente (cómo lo ve el proveedor)', el('input', { name: 'remitente', value: v.remitente || '', placeholder: 'HAM Menorca <compras@…>' })),
        el('label', { class: 'co-chk' }, otraClave, ' Otra contraseña para enviar'), claveSmtp,
        el('label', { class: 'co-chk ancho2' }, el('input', { name: 'principal', type: 'checkbox', checked: !!b?.principal }), ' ★ Principal: de aquí salen los pedidos, peticiones de precio y avisos'),
        el('div', { class: 'co-pie ancho' }, resOut,
          el('button', { type: 'button', class: 'ghost', onclick: (ev) => probar(ev, '/api/buzones/probar-salida', resOut) }, '🔌 Probar envío'),
          destino,
          el('button', { type: 'button', class: 'ghost', onclick: (ev) => { if (!destino.value) { destino.focus(); toast('Escribe a qué correo mandar la prueba', true); return; } probar(ev, '/api/buzones/probar-salida', resOut, { para: destino.value }); } }, '✉ Enviar prueba'))),
      el('div', { class: 'co-pie' },
        b ? el('button', { type: 'button', class: 'ghost borrar', onclick: async () => {
          if (!confirm(`¿Quitar la cuenta «${b.nombre}»?${b.principal ? ' Es la principal: hasta que marques otra, los correos saldrán con la configuración del servidor (si la hay).' : ''}${b.n ? ' Sus correos ya leídos se conservan.' : ''}`)) return;
          try { await api('DELETE', `/api/buzones/${b.id}`); await cargarBuzones(); repintar(); } catch (e) { toast(e.message, true); }
        } }, 'Quitar cuenta') : null,
        el('button', { type: 'submit', class: 'primario' }, nuevo ? 'Añadir cuenta' : 'Guardar')));
    return f;
  }

  function recordar() {
    const q = new URLSearchParams();
    if (est.vista !== 'revisar') q.set('vista', est.vista);
    if (est.sel) q.set('id', est.sel);
    history.replaceState(null, '', `${location.pathname}${q.toString() ? `?${q}` : ''}`);
  }

  async function iniciar() {
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { location.href = '/login.html'; return; }
    window.s360.iniciar(yo); est.yo = yo;
    const q = new URLSearchParams(location.search);
    est.vista = q.get('vista') || 'revisar';
    $('#co-buzones').hidden = !window.s360.tiene('usuarios');
    $('#co-buzones').onclick = abrirBuzones;
    if (q.get('cuentas') && window.s360.tiene('usuarios')) setTimeout(abrirBuzones, 300);
    $('#co-buzon').onchange = (ev) => { est.buzon = ev.target.value; cargarLista(); };
    $('#co-tipo').onchange = (ev) => { est.tipo = ev.target.value; cargarLista(); };
    let t; $('#co-q').oninput = (ev) => { clearTimeout(t); t = setTimeout(() => { est.q = ev.target.value.trim(); cargarLista(); }, 300); };
    await cargarBuzones();
    await cargarLista();
    const id = Number(q.get('id')) || est.lista[0]?.id;
    if (id) abrir(id); else pintarDet();
    // lo que llega se ve solo (sin pisar lo que se está editando)
    window.s360.alCambiar(async () => { await cargarBuzones(); await cargarLista(); if (est.sel && !est.sucio) abrir(est.sel, { sinScroll: true }); }, { esperar: () => est.sucio });
  }
  iniciar();
})();
