/* 📂 Documentación: panel «qué falta / qué vence», la ficha documental de la empresa, de cada operario, máquina y
   subcontrata (subir, la IA lee tipo y fechas, revisar, historial) y los tipos de documento con su caducidad. */
(() => {
  'use strict';
  const { el, toast, api } = window.fichas;
  const $ = (s) => document.querySelector(s);
  const q0 = new URLSearchParams(location.search);
  const est = { vista: q0.get('ambito') || 'panel', id: q0.get('id') != null ? Number(q0.get('id')) : null, ambitos: {}, filtro: '' };
  const SIT = {
    caducado: ['Caducado', 'r'], falta: ['Falta', 'r'], sin_fecha: ['Sin fecha', 'a'], por_vencer: ['Por vencer', 'a'],
    vigente: ['Vigente', 'v'], no_hay: ['—', ''],
  };
  const fecha = (f) => (f ? new Date(`${f}T12:00:00`).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
  const quedan = (f) => { if (!f) return ''; const d = Math.round((new Date(`${f}T12:00:00`) - new Date(new Date().toDateString() + ' 12:00')) / 864e5); return d < 0 ? `hace ${-d} d` : d === 0 ? 'hoy' : `en ${d} d`; };
  const chipSit = (s, extra = '') => el('span', { class: `dm-sit ${SIT[s]?.[1] || ''}` }, `${SIT[s]?.[0] || s}${extra}`);
  const marcar = () => {
    const p = new URLSearchParams(); if (est.vista !== 'panel') p.set('ambito', est.vista); if (est.id != null && !['empresa', 'tipos'].includes(est.vista)) p.set('id', est.id);
    history.replaceState(null, '', `${location.pathname}${p.toString() ? `?${p}` : ''}`);
  };

  async function subir(meta, recargar) {
    const inp = el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp', multiple: '' });
    inp.onchange = async () => {
      const fs = [...inp.files]; if (!fs.length) return;
      for (const f of fs) {
        try {
          const archivo_id = await window.s360.subirArchivo(f);
          await api('POST', '/api/documentos', { ...meta, archivo_id });
        } catch (e) { toast(`${f.name}: ${e.message}`, true); }
      }
      toast(fs.length > 1 ? `${fs.length} documentos subidos: la IA los está leyendo` : 'Subido: la IA lo está leyendo');
      recargar();
    };
    inp.click();
  }

  /* ---------- Pestañas ---------- */
  function pintarTabs() {
    const tabs = [['panel', '📋 Qué falta y qué vence'], ...Object.entries(est.ambitos), ['peticiones', '📨 Peticiones'], ['formularios', '🧑‍💼 Formularios (agente RRHH)'], ['tipos', '⚙ Tipos de documento']];
    $('#dm-tabs').replaceChildren(...tabs.map(([k, t]) => el('button', { type: 'button', role: 'tab', class: `dm-tab ${est.vista === k ? 'activa' : ''}`,
      onclick: () => { est.vista = k; est.id = null; est.filtro = ''; ir(); } }, t)));
  }
  async function ir() {
    marcar(); pintarTabs();
    const c = $('#dm-cuerpo');
    try {
      if (est.vista === 'panel') c.replaceChildren(await vistaPanel());
      else if (est.vista === 'tipos') c.replaceChildren(await vistaTipos());
      else if (est.vista === 'formularios') c.replaceChildren(await vistaFormularios());
      else if (est.vista === 'peticiones') c.replaceChildren(await vistaPeticiones());
      else if (est.vista === 'empresa') c.replaceChildren(await ficha('empresa', 0));
      else c.replaceChildren(await vistaAmbito(est.vista));
    } catch (e) { c.replaceChildren(el('section', { class: 'panel' }, el('p', { class: 'ayuda' }, e.message))); }
  }

  /* ---------- Panel ---------- */
  async function vistaPanel() {
    const { totales: t, items } = await api('GET', '/api/documentos/panel');
    const filtrados = est.filtro ? items.filter((x) => x.situacion === est.filtro) : items;
    const chip = (k, txt, n) => el('button', { type: 'button', class: `fc-filtro ${est.filtro === k ? 'activo' : ''}`, onclick: () => { est.filtro = est.filtro === k ? '' : k; ir(); } }, `${txt} ${n}`);
    return el('section', { class: 'panel' },
      el('div', { class: 'fc-cab' }, el('h2', {}, 'Qué falta y qué vence'),
        el('span', { class: 'ayuda' }, '· de toda la documentación. Lo que falta de una persona cuenta en cuanto tiene algún documento subido.')),
      el('div', { class: 'fc-filtros' }, chip('caducado', '⛔ Caducados', t.caducado), chip('falta', '❗ Faltan', t.falta), chip('sin_fecha', '❓ Sin fecha', t.sin_fecha), chip('por_vencer', '⏳ Por vencer', t.por_vencer),
        t.revisar ? el('span', { class: 'fc-chip a' }, `🤖 ${t.revisar} leído${t.revisar > 1 ? 's' : ''} por la IA, por revisar`) : null),
      filtrados.length ? el('table', { class: 'fc-tabla dm-panel' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Situación'), el('th', {}, 'De'), el('th', {}, 'Documento'), el('th', {}, 'Vence'), el('th', {}))),
        el('tbody', {}, filtrados.map((x) => el('tr', { class: 'dm-fila', onclick: () => { est.vista = x.ambito; est.id = x.ref_id; ir(); } },
          el('td', {}, chipSit(x.situacion)), el('td', {}, el('b', {}, x.dueno), el('small', { class: 'ayuda' }, ` · ${est.ambitos[x.ambito] || x.ambito}`)),
          el('td', { title: x.ayuda || '' }, x.tipo), el('td', {}, x.antes_de ? `antes del ${fecha(x.antes_de)} · ${quedan(x.antes_de)}` : x.vence ? `${fecha(x.vence)} · ${quedan(x.vence)}` : '—'),
          el('td', { class: 'n' }, el('button', { type: 'button', class: 'ghost mini' }, 'Abrir →'))))))
        : el('p', { class: 'ayuda' }, items.length ? 'Nada con ese filtro.' : '✔ Nada caducado, nada por vencer y no falta nada de lo que ya se lleva.'));
  }

  /* ---------- Un ámbito: lista de dueños + ficha ---------- */
  async function vistaAmbito(ambito) {
    const ds = await api('GET', `/api/documentos/duenos?ambito=${ambito}`);
    if (est.id == null && ds.length) est.id = (ds.find((d) => d.resumen.caducado || d.resumen.falta) || ds[0]).id;
    marcar();
    const buscar = el('input', { type: 'search', placeholder: 'Buscar…', value: est.q || '' });
    const lista = el('ul', { class: 'fc-lista' });
    const pintarLista = () => {
      const q = (buscar.value || '').toLowerCase();
      lista.replaceChildren(...ds.filter((d) => !q || `${d.nombre} ${d.categoria || ''} ${d.empresa || ''}`.toLowerCase().includes(q)).map((d) => {
        const r = d.resumen;
        return el('li', { class: `fc-item ${d.id === est.id ? 'activo' : ''}`, tabindex: 0, onclick: () => { est.id = d.id; ir(); } },
          el('b', {}, d.nombre), el('small', {}, [d.categoria, d.empresa, d.vinculo === 'subcontratado' ? 'subcontratado' : null].filter(Boolean).join(' · ')),
          el('span', { class: 'fc-chips' },
            !d.usado ? el('span', { class: 'fc-chip' }, 'sin documentos') : null,
            r.caducado ? el('span', { class: 'fc-chip r' }, `⛔ ${r.caducado}`) : null,
            d.usado && r.falta ? el('span', { class: 'fc-chip r' }, `❗ falta ${r.falta}`) : null,
            r.por_vencer ? el('span', { class: 'fc-chip a' }, `⏳ ${r.por_vencer}`) : null,
            r.revisar ? el('span', { class: 'fc-chip a' }, `🤖 ${r.revisar}`) : null,
            d.usado && !r.caducado && !r.falta && !r.por_vencer ? el('span', { class: 'fc-chip v' }, '✔ al día') : null));
      }));
    };
    buscar.addEventListener('input', () => { est.q = buscar.value; pintarLista(); });
    pintarLista();
    return el('div', { class: 'fc-main dm-ambito' },
      el('section', { class: 'panel fc-lista-caja' }, el('div', { class: 'fc-lista-cab' }, el('h2', {}, est.ambitos[ambito])), buscar, lista),
      est.id != null ? await ficha(ambito, est.id) : el('section', { class: 'panel' }, el('p', { class: 'ayuda' }, 'No hay ninguno dado de alta en Recursos.')));
  }

  /* ---------- Ficha documental ---------- */
  let sondeo = null;
  async function ficha(ambito, id) {
    clearTimeout(sondeo);
    const d = await api('GET', `/api/documentos?ambito=${ambito}&ref_id=${id}`);
    const caja = el('section', { class: 'panel dm-ficha' });
    const recargar = () => ir();
    const yaTipos = d.lineas.map((l) => l.tipo);
    const r = d.resumen;
    const lineas = d.lineas.filter((l) => l.documentos.length || l.tipo.obligatorio || l.historial.length || est.todos);
    caja.append(
      el('div', { class: 'fc-cab' }, el('h2', {}, d.nombre),
        r.caducado ? el('span', { class: 'fc-chip r' }, `⛔ ${r.caducado} caducado${r.caducado > 1 ? 's' : ''}`) : null,
        r.falta ? el('span', { class: 'fc-chip r' }, `❗ faltan ${r.falta}`) : null,
        r.por_vencer ? el('span', { class: 'fc-chip a' }, `⏳ ${r.por_vencer} por vencer`) : null,
        el('span', { style: 'flex:1' }),
        el('button', { type: 'button', class: 'ghost', title: 'Mandar por correo los documentos que elijas', onclick: () => dialogoEnviar({ titulo: d.nombre, docs: d.lineas.flatMap((l) => l.documentos.filter((x) => x.archivo_id && !x.oculto).map((x) => ({ ...x, tipo: l.tipo.nombre }))), obraId: ambito === 'obra' ? id : null }) }, '✉ Enviar por correo'),
        el('button', { type: 'button', class: 'primario', title: 'Sube uno o varios: la IA dice qué son y lee sus fechas', onclick: () => subir({ ambito, ref_id: id }, recargar) }, '⬆ Subir documentos')),
      el('p', { class: 'ayuda' }, 'Sube PDF o fotos: la IA reconoce el tipo, el titular, el número y las fechas, y lo deja para que lo revises. El nuevo de un tipo sustituye al anterior, que queda en el historial.'),
      el('table', { class: 'fc-tabla dm-docs' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Documento'), el('th', {}, 'Situación'), el('th', {}, 'Emitido'), el('th', {}, 'Vence'), el('th', {}, 'Archivo'), el('th', {}))),
        el('tbody', {}, lineas.flatMap((l) => filasTipo(l, ambito, id, recargar)),
          d.sin_tipo.map((x) => filaDoc(x, null, yaTipos, recargar)))),
      el('label', { class: 'fc-chk dm-todos' }, el('input', { type: 'checkbox', checked: !!est.todos, onchange: (ev) => { est.todos = ev.target.checked; ir(); } }),
        `Ver también los tipos opcionales que no tiene (${d.lineas.filter((l) => !l.documentos.length && !l.tipo.obligatorio && !l.historial.length).length})`));
    if (ambito === 'operario') caja.append(await bloqueDatos(id));
    if (ambito === 'obra') caja.append(await bloqueObra(id));
    if (ambito === 'subcontrata') caja.append(await bloqueSubcontrata(id));
    // mientras la IA lee, se vuelve a mirar
    const leyendo = d.lineas.some((l) => l.documentos.some((x) => x.ia_estado === 'leyendo')) || d.sin_tipo.some((x) => x.ia_estado === 'leyendo');
    if (leyendo) sondeo = setTimeout(() => { if (document.body.contains(caja)) ir(); }, 3500);
    return caja;
  }
  function filasTipo(l, ambito, id, recargar) {
    const t = l.tipo;
    const cab = el('tr', { class: 'dm-tipo' },
      el('td', {}, el('b', {}, t.nombre), t.obligatorio ? el('small', { class: 'ayuda' }, ' · obligatorio') : null, t.sensible ? el('small', { class: 'ayuda', title: 'Solo lo ven quienes tienen el permiso de datos sensibles' }, ' · 🔒 sensible') : null,
        t.ayuda ? el('div', { class: 'ayuda dm-ayuda' }, t.ayuda) : null),
      el('td', {}, l.documentos.length ? null : chipSit(l.situacion)),
      el('td', { colspan: 3 }, l.documentos.length ? null : el('small', { class: 'ayuda' }, t.caduca ? (t.meses ? `vale ${t.meses >= 12 && t.meses % 12 === 0 ? `${t.meses / 12} año${t.meses > 12 ? 's' : ''}` : `${t.meses} mes${t.meses > 1 ? 'es' : ''}`}` : 'la caducidad sale del documento') : 'no caduca')),
      el('td', { class: 'n' }, el('button', { type: 'button', class: 'ghost mini', onclick: () => subir({ ambito, ref_id: id, tipo_id: t.id }, recargar) }, l.documentos.length && !t.varios ? '⬆ Renovado' : '⬆ Subir')));
    const filas = [cab, ...l.documentos.map((x) => filaDoc(x, t, null, recargar))];
    if (l.historial.length) {
      const det = el('tr', { class: 'dm-hist' }, el('td', { colspan: 6 }, el('details', {}, el('summary', {}, `Historial (${l.historial.length})`),
        el('ul', {}, l.historial.map((h) => el('li', {}, `${h.titulo || t.nombre} · ${fecha(h.emitido)} → ${fecha(h.vence)} `,
          h.archivo_id ? el('a', { href: `/api/archivos/${h.archivo_id}`, target: '_blank', rel: 'noopener' }, 'ver') : null))))));
      filas.push(det);
    }
    return filas;
  }
  function filaDoc(x, t, tiposPosibles, recargar) {
    const put = async (b, msg = 'Guardado') => { try { await api('PUT', `/api/documentos/${x.id}`, b); toast(msg); recargar(); } catch (e) { toast(e.message, true); } };
    const campoF = (k) => el('input', { type: 'date', value: x[k] || '', class: 'dm-fecha', onchange: (ev) => put({ [k]: ev.target.value || null }) });
    const sit = x.situacion || 'vigente';
    const ia = x.ia_estado === 'leyendo' ? el('div', { class: 'dm-ia' }, '🤖 Leyendo…')
      : x.ia_estado === 'error' ? el('div', { class: 'dm-ia r' }, `🤖 ${x.ia_error || 'No se pudo leer'} `, el('button', { type: 'button', class: 'ghost mini', onclick: async () => { await api('POST', `/api/documentos/${x.id}/leer`); recargar(); } }, 'Reintentar'))
        : !x.revisado ? el('div', { class: 'dm-ia a' }, `🤖 Leído por la IA${x.ia_propuesta?.titular ? ` · a nombre de ${x.ia_propuesta.titular}` : ''}${x.ia_propuesta?.dudas ? ` · ⚠ ${x.ia_propuesta.dudas}` : ''}. Comprueba tipo y fechas. `,
          el('button', { type: 'button', class: 'primario mini', onclick: () => put({ revisado: true }, 'Revisado') }, '✔ Está bien')) : null;
    return el('tr', { class: `dm-doc ${sit}` },
      el('td', {},
        tiposPosibles ? el('select', { onchange: (ev) => ev.target.value && put({ tipo_id: Number(ev.target.value) }, 'Tipo puesto') },
          el('option', { value: '' }, '¿Qué documento es?'), tiposPosibles.map((tp) => el('option', { value: tp.id }, tp.nombre))) : null,
        el('input', { class: 'dm-titulo', value: x.titulo || '', placeholder: 'Descripción', onchange: (ev) => put({ titulo: ev.target.value }) }),
        x.oculto ? el('small', { class: 'ayuda' }, '🔒 sensible: no tienes permiso para verlo') : el('input', { class: 'dm-num', value: x.numero || '', placeholder: 'Nº', onchange: (ev) => put({ numero: ev.target.value }) }),
        ia),
      el('td', {}, chipSit(sit), x.vence && ['caducado', 'por_vencer'].includes(sit) ? el('small', { class: 'ayuda' }, ` ${quedan(x.vence)}`) : null),
      el('td', {}, x.oculto ? fecha(x.emitido) : campoF('emitido')),
      el('td', {}, x.oculto ? fecha(x.vence) : t && !t.caduca ? el('small', { class: 'ayuda' }, 'no caduca') : campoF('vence')),
      el('td', {}, x.archivo_id ? el('a', { href: `/api/archivos/${x.archivo_id}`, target: '_blank', rel: 'noopener' }, `${x.archivo_tipo === 'application/pdf' ? '📄' : '🖼'} ${x.archivo_nombre || 'ver'}`) : el('small', { class: 'ayuda' }, x.oculto ? '🔒' : 'sin archivo')),
      el('td', { class: 'n' }, x.oculto ? null : el('button', { type: 'button', class: 'p2-x', title: 'Quitar (si era el vigente, vuelve el anterior)', onclick: async () => {
        if (!confirm('¿Quitar este documento? Si sustituía a otro, el anterior vuelve a ser el vigente.')) return;
        try { await api('DELETE', `/api/documentos/${x.id}`); toast('Quitado'); recargar(); } catch (e) { toast(e.message, true); }
      } }, '✕')));
  }

  /* ---------- ✉ Enviar documentación por correo ---------- */
  function dialogoEnviar({ titulo, docs = [], obraId = null }) {
    const para = el('input', { type: 'email', placeholder: 'correo@cliente.es (varios, separados por comas)', style: 'width:100%' });
    const asunto = el('input', { value: `Documentación${obraId ? ` · ${titulo}` : ` de ${titulo}`}`, style: 'width:100%' });
    const cuerpo = el('textarea', { rows: 6, style: 'width:100%' });
    cuerpo.value = obraId ? `Buenos días:\n\nLes adjuntamos la documentación para la obra ${titulo}: la de la empresa, la de la obra y la de los trabajadores y la maquinaria que van, con la relación de trabajadores.` : `Buenos días:\n\nLes adjuntamos la documentación solicitada.`;
    const paquete = el('input', { type: 'checkbox', checked: !!obraId });
    const marcados = new Set(obraId ? [] : docs.map((x) => x.id));
    const dlg = el('dialog', { class: 'dm-dlg' },
      el('h3', {}, '✉ Enviar documentación por correo'),
      el('label', {}, 'Para', para), el('label', {}, 'Asunto', asunto), el('label', {}, 'Texto', cuerpo),
      obraId ? el('label', { class: 'fc-chk' }, paquete, ' El paquete de la obra (zip con todo lo que pide, por carpetas)') : null,
      docs.length ? el('div', { class: 'dm-dlg-docs' }, el('b', {}, obraId ? 'Y además, sueltos:' : 'Documentos:'), docs.map((x) => el('label', { class: 'fc-chk' },
        el('input', { type: 'checkbox', checked: marcados.has(x.id), onchange: (ev) => { if (ev.target.checked) marcados.add(x.id); else marcados.delete(x.id); } }),
        ` ${x.tipo}${x.titulo ? ` · ${x.titulo}` : ''}${x.vence ? ` (vence ${fecha(x.vence)})` : ''}`))) : null,
      el('div', { class: 'dm-fila' },
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          try {
            const r = await api('POST', '/api/documentos/enviar', { para: para.value, asunto: asunto.value, texto: cuerpo.value, obra_id: obraId && paquete.checked ? obraId : null, documento_ids: [...marcados] });
            toast(`Enviado con ${r.adjuntos.length} adjunto(s)`); dlg.close();
          } catch (e) { toast(e.message, true); }
        } }, 'Enviar')));
    document.body.append(dlg); dlg.showModal(); dlg.addEventListener('close', () => dlg.remove());
  }

  /* ---------- Subcontrata: pedirle la documentación ---------- */
  async function bloqueSubcontrata(id) {
    const r = await api('GET', `/api/documentos/subcontratas/${id}/pedir`);
    const aj = await api('GET', '/api/documentos/subcontratas/ajustes');
    const email = el('input', { type: 'email', value: r.subcontrata.email || '', placeholder: 'correo de la subcontrata' });
    const mensaje = el('textarea', { rows: 2, placeholder: 'Mensaje (opcional): «para la obra de Alaior, antes del lunes»…', style: 'width:100%' });
    const pedir = async () => {
      try { const x = await api('POST', `/api/documentos/subcontratas/${id}/pedir`, { email: email.value, mensaje: mensaje.value }); toast('Petición enviada'); ir(); void x; } catch (e) { toast(e.message, true); }
    };
    const putAj = async (b) => { try { await api('PUT', '/api/documentos/subcontratas/ajustes', b); toast('Guardado'); } catch (e) { toast(e.message, true); } };
    return el('div', { class: 'dm-obra' },
      el('h3', {}, '📨 Pedirle la documentación'),
      el('p', { class: 'ayuda' }, `Le llega un correo con un enlace (sin usuario ni contraseña) donde ve lo que le falta o le caduca —de la empresa${r.trabajadores.length ? ` y de sus trabajadores: ${r.trabajadores.join(', ')}` : ''}— y lo sube. Lo subido entra aquí «por revisar» y la IA lee sus fechas. Sus trabajadores son los operarios «subcontratados» con su nombre de empresa.`),
      r.pendientes.length ? el('ul', { class: 'dm-pend' }, r.pendientes.map((x) => el('li', {}, chipSit(x.situacion), ` ${x.tipo}`, x.ambito === 'operario' ? el('small', { class: 'ayuda' }, ` · ${x.de}`) : null)))
        : el('p', {}, el('span', { class: 'dm-sit v' }, '✔ Lo tiene todo al día')),
      r.pendientes.length ? el('div', { class: 'dm-rellenar' }, el('div', { class: 'dm-fila' }, el('label', {}, 'Correo ', email)), mensaje,
        el('button', { type: 'button', class: 'primario', onclick: pedir }, `✉ Pedirle ${r.pendientes.length === 1 ? 'este documento' : `estos ${r.pendientes.length} documentos`}`)) : null,
      r.solicitudes.length ? el('table', { class: 'fc-tabla' }, el('tbody', {}, r.solicitudes.map((x) => el('tr', {},
        el('td', {}, x.enviada_en ? new Date(x.enviada_en).toLocaleDateString('es-ES') : '—', el('small', { class: 'ayuda' }, ` · ${x.email}`)),
        el('td', {}, el('span', { class: `dm-sit ${x.estado === 'completa' ? 'v' : x.estado === 'enviada' ? 'a' : ''}` }, x.estado === 'enviada' ? `${x.recibidos} de ${x.pedidos} recibidos` : x.estado === 'completa' ? 'Completa' : 'Cerrada')),
        el('td', { class: 'ayuda' }, [x.vista_en ? `abierto el ${new Date(x.vista_en).toLocaleDateString('es-ES')}` : 'sin abrir', x.recordatorios ? `${x.recordatorios} recordatorio(s)` : null, x.notas_sub ? `nota: «${x.notas_sub}»` : null].filter(Boolean).join(' · ')),
        el('td', { class: 'n' }, x.enlace ? el('button', { type: 'button', class: 'ghost mini', title: x.enlace, onclick: () => { navigator.clipboard?.writeText(x.enlace); toast('Enlace copiado'); } }, '🔗') : null,
          x.estado === 'enviada' ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => { try { await api('POST', `/api/documentos/solicitudes/${x.id}/recordar`); toast('Recordatorio enviado'); ir(); } catch (e) { toast(e.message, true); } } }, 'Recordar') : null,
          x.estado === 'enviada' ? el('button', { type: 'button', class: 'p2-x', title: 'Cerrar (el enlace deja de valer)', onclick: async () => { await api('POST', `/api/documentos/solicitudes/${x.id}/cerrar`); ir(); } }, '✕') : null))))) : null,
      el('details', {}, el('summary', {}, 'Para todas las subcontratas'),
        el('div', { class: 'dm-fila' }, el('button', { type: 'button', class: 'ghost', onclick: async () => {
          if (!confirm('¿Mandar a cada subcontrata con correo la petición de lo que le falta o le caduca?')) return;
          try { const x = await api('POST', '/api/documentos/subcontratas/pedir-todas'); toast(`Enviadas: ${x.hechas.length}${x.saltadas.length ? ` · sin enviar: ${x.saltadas.length}` : ''}`); if (x.saltadas.length) alert(x.saltadas.join('\n')); ir(); } catch (e) { toast(e.message, true); }
        } }, '✉ Pedir a todas lo que les falta')),
        el('label', { class: 'fc-chk' }, el('input', { type: 'checkbox', checked: aj.recordar, onchange: (ev) => putAj({ recordar: ev.target.checked }) }), ` Recordárselo solo cada ${aj.cada_dias} días si no lo suben (máximo ${aj.max} veces)`),
        el('label', { class: 'fc-chk' }, el('input', { type: 'checkbox', checked: aj.pedir_al_vencer, onchange: (ev) => putAj({ pedir_al_vencer: ev.target.checked }) }), ' Pedírselo solo cuando algo les caduque o vaya a caducar')));
  }

  /* ---------- Obra: lo que pide, quién va y el paquete ---------- */
  async function bloqueObra(id) {
    const r = await api('GET', `/api/documentos/obras/${id}/requisitos`);
    const put = async (b, msg = 'Guardado') => { try { await api('PUT', `/api/documentos/obras/${id}/requisitos`, b); toast(msg); ir(); } catch (e) { toast(e.message, true); } };
    const req = new Set(r.requeridos);
    const grupos = { empresa: 'De la empresa', operario: 'De cada trabajador', maquina: 'De cada máquina o vehículo', subcontrata: 'De cada subcontrata' };
    const elegir = el('details', { class: 'dm-pide' }, el('summary', {}, el('b', {}, `Lo que pide esta obra (${req.size})`), el('span', { class: 'ayuda' }, r.por_defecto ? ' · los obligatorios (no se ha personalizado)' : ' · personalizado')),
      el('p', { class: 'ayuda' }, 'Marca lo que pide el cliente o la coordinación de seguridad de esta obra. Se usa para el estado de cada persona, el paquete y el aviso del cuadrante.'),
      el('div', { class: 'dm-pide-grupos' }, Object.entries(grupos).map(([amb, t]) => el('div', {}, el('h4', {}, t),
        r.pedibles.filter((x) => x.ambito === amb).map((x) => el('label', { class: 'fc-chk' }, el('input', { type: 'checkbox', checked: req.has(x.id), onchange: (ev) => {
          if (ev.target.checked) req.add(x.id); else req.delete(x.id); put({ tipo_ids: [...req] });
        } }), x.nombre))))),
      r.por_defecto ? null : el('button', { type: 'button', class: 'ghost mini', onclick: () => put({ por_defecto: true }, 'Vuelve a los obligatorios') }, 'Volver a los obligatorios'));
    const icono = { ok: '✔', pronto: '⏳', mal: '⛔' };
    const fila = (p) => el('tr', { class: `dm-p ${p.estado}` },
      el('td', {}, el('a', { href: `?ambito=${p.tipo}&id=${p.id}`, onclick: (ev) => { ev.preventDefault(); est.vista = p.tipo; est.id = p.id; ir(); } }, p.nombre),
        el('small', { class: 'ayuda' }, ` · ${p.tipo === 'operario' ? 'trabajador' : p.tipo === 'maquina' ? 'máquina' : 'subcontrata'}${p.origen === 'cuadrante' ? ` · ${p.dias} día${p.dias > 1 ? 's' : ''} en el cuadrante` : ' · añadido a mano'}`)),
      el('td', {}, el('span', { class: `dm-sit ${p.estado === 'ok' ? 'v' : p.estado === 'pronto' ? 'a' : 'r'}` }, `${icono[p.estado]} ${p.estado === 'ok' ? 'Completa' : p.estado === 'pronto' ? 'Vence pronto' : 'Le falta'}`)),
      el('td', { class: 'ayuda' }, p.resumen || ''),
      el('td', { class: 'n' }, el('button', { type: 'button', class: 'p2-x', title: 'No va a esta obra', onclick: () => put({ quitar: p.id }, 'Quitado de esta obra') }, '✕')));
    const empMal = r.empresa.lineas.filter((l) => ['caducado', 'falta', 'sin_fecha'].includes(l.situacion));
    const recursos = await api('GET', '/api/documentos/duenos?ambito=operario').catch(() => []);
    const anadir = el('select', { onchange: (ev) => ev.target.value && put({ anadir: Number(ev.target.value) }, 'Añadido') },
      el('option', { value: '' }, '+ Añadir a alguien que va…'), recursos.filter((x) => !r.personas.some((p) => p.id === x.id)).map((x) => el('option', { value: x.id }, x.nombre)));
    return el('div', { class: 'dm-obra' },
      el('div', { class: 'fc-cab' }, el('h3', {}, '👷 Quién va y si tiene lo que pide la obra'), el('span', { style: 'flex:1' }),
        el('a', { class: 'boton primario', href: `/api/documentos/obras/${id}/paquete`, title: 'Lo vigente que pide la obra, por carpetas, con la relación de trabajadores y maquinaria' }, '📦 Descargar el paquete'),
        el('button', { type: 'button', class: 'ghost', onclick: () => dialogoEnviar({ titulo: r.obra.nombre, obraId: id }) }, '✉ Enviar el paquete por correo')),
      r.obra.primer_dia ? el('p', { class: 'ayuda' }, `Próximo día de trabajo en la obra: ${fecha(r.obra.primer_dia)} (${quedan(r.obra.primer_dia)}).`) : null,
      el('p', {}, el('b', {}, 'Empresa: '), empMal.length ? el('span', { class: 'dm-sit r' }, `⛔ ${empMal.map((l) => l.tipo.nombre).join(', ')}`) : el('span', { class: 'dm-sit v' }, '✔ Completa')),
      r.personas.length ? el('table', { class: 'fc-tabla' }, el('tbody', {}, r.personas.map(fila))) : el('p', { class: 'ayuda' }, 'Nadie asignado a esta obra en el cuadrante (60 días atrás y 45 adelante). Añade a quien vaya.'),
      el('div', { class: 'dm-fila' }, anadir),
      elegir);
  }

  /* ---------- Datos personales del operario (los usa el agente RRHH en los formularios) ---------- */
  async function bloqueDatos(id) {
    const { campos, datos } = await api('GET', `/api/rrhh/operarios/${id}/datos`);
    const llenos = Object.values(datos).filter((v) => v != null && v !== '').length;
    const guardar = async (k, v) => { try { await api('PUT', `/api/rrhh/operarios/${id}/datos`, { [k]: v }); toast('Guardado'); } catch (e) { toast(e.message, true); } };
    return el('details', { class: 'dm-datos', open: !llenos ? null : null },
      el('summary', {}, el('b', {}, '🪪 Datos personales'), el('span', { class: 'ayuda' }, ` · ${llenos} de ${Object.keys(campos).length} · los usa el agente RRHH para los formularios; al subir el DNI la IA los rellena`)),
      el('div', { class: 'dm-datos-campos' }, Object.entries(campos).map(([k, t]) => el('label', {}, el('span', {}, t),
        el('input', { type: ['nacimiento', 'alta'].includes(k) ? 'date' : 'text', value: datos[k] || '', onchange: (ev) => guardar(k, ev.target.value || null) })))));
  }

  /* ---------- Peticiones de documentación por correo (agente Documentación) ---------- */
  let sondeoP = null;
  async function vistaPeticiones() {
    clearTimeout(sondeoP);
    const ps = await api('GET', '/api/documentos/peticiones');
    if (est.id == null && ps.length) est.id = ps[0].id;
    marcar();
    const ESTP = { preparando: ['⏳ Preparando', 'a'], preparada: ['Para revisar', 'a'], respondida: ['Respondida', 'v'], error: ['Error', 'r'], descartada: ['Descartada', ''] };
    const lista = el('ul', { class: 'fc-lista' }, ps.map((p) => el('li', { class: `fc-item ${p.id === est.id ? 'activo' : ''}`, onclick: () => { est.id = p.id; ir(); } },
      el('b', {}, p.solicitante || p.de_email || 'Petición'), el('small', {}, [p.obra || p.obra_texto, p.plataforma, p.plazo ? `para el ${fecha(p.plazo)}` : null].filter(Boolean).join(' · ')),
      el('small', { class: 'ayuda' }, p.resumen || p.asunto || ''),
      el('span', { class: 'fc-chips' }, el('span', { class: `dm-sit ${ESTP[p.estado]?.[1] || ''}` }, ESTP[p.estado]?.[0] || p.estado)))));
    const caja = el('div', { class: 'fc-main dm-ambito' },
      el('section', { class: 'panel fc-lista-caja' }, el('div', { class: 'fc-lista-cab' }, el('h2', {}, 'Peticiones')),
        el('p', { class: 'ayuda' }, 'Lo que piden por correo los clientes y las coordinaciones de seguridad. Llegan de la cuenta de Documentación (Correo › Cuentas › «Para qué es») o las reconoce el lector de cualquier otra cuenta.'),
        ps.length ? lista : el('p', { class: 'ayuda' }, 'Aún no ha llegado ninguna.')),
      est.id != null && ps.some((p) => p.id === est.id) ? await fichaPeticion(est.id) : el('section', { class: 'panel' }, el('p', { class: 'ayuda' }, 'Elige una petición.')));
    if (ps.some((p) => p.estado === 'preparando')) sondeoP = setTimeout(() => { if (document.body.contains(caja)) ir(); }, 4000);
    return caja;
  }
  async function fichaPeticion(id) {
    const p = await api('GET', `/api/documentos/peticiones/${id}`);
    const put = async (b, msg = 'Guardado') => { try { await api('PUT', `/api/documentos/peticiones/${id}`, b); toast(msg); ir(); } catch (e) { toast(e.message, true); } };
    const obras = await api('GET', '/api/obras?vista=todas&q=').then((r) => r.obras).catch(() => []);
    const sitDe = (tid) => {
      const e = p.estado_actual; if (!e || !tid) return null;
      const l = [...e.empresa, ...e.obra].find((x) => x.tipo_id === tid);
      return l ? l.situacion : null;
    };
    const asunto = el('input', { class: 'dm-titulo', value: p.respuesta_asunto || '', style: 'max-width:none' });
    const cuerpo = el('textarea', { rows: 9, style: 'width:100%' }); cuerpo.value = p.respuesta || '';
    const conPaquete = el('input', { type: 'checkbox', checked: !!p.obra_id, disabled: !p.obra_id });
    const conForms = el('input', { type: 'checkbox', checked: p.rellenos.some((r) => ['listo', 'revisado'].includes(r.estado)) });
    const enviar = async () => {
      const adj = [conPaquete.checked && p.obra_id ? 'el paquete de la obra' : null, conForms.checked ? 'los formularios rellenos' : null].filter(Boolean).join(' y ');
      if (!confirm(`¿Enviar la respuesta a ${p.de_email}${adj ? ` con ${adj}` : ''}?`)) return;
      try { const r = await api('POST', `/api/documentos/peticiones/${id}/enviar`, { asunto: asunto.value, texto: cuerpo.value, paquete: conPaquete.checked, formularios: conForms.checked }); toast(`Enviado con ${r.adjuntos.length} adjunto(s)`); ir(); } catch (e) { toast(e.message, true); }
    };
    return el('section', { class: 'panel dm-ficha' },
      el('div', { class: 'fc-cab' }, el('h2', {}, p.solicitante || p.de_email || 'Petición'),
        p.plataforma ? el('span', { class: 'fc-chip' }, p.plataforma) : null, p.plazo ? el('span', { class: 'fc-chip a' }, `para el ${fecha(p.plazo)} · ${quedan(p.plazo)}`) : null,
        el('span', { style: 'flex:1' }),
        el('button', { type: 'button', class: 'ghost mini', title: 'Que el agente lo vuelva a leer', onclick: async () => { await api('POST', `/api/documentos/peticiones/${id}/rehacer`); ir(); } }, '↻ Releer'),
        p.estado !== 'descartada' ? el('button', { type: 'button', class: 'ghost mini', onclick: () => put({ estado: 'descartada' }, 'Descartada') }, 'Descartar') : null),
      p.estado === 'preparando' ? el('p', {}, '⏳ El agente Documentación está leyendo el correo y preparando la documentación…') : null,
      p.estado === 'error' ? el('p', { class: 'dm-ia r' }, `⚠ ${p.error}`) : null,
      p.resumen ? el('p', {}, '📨 ', el('i', {}, p.resumen)) : null,
      p.dudas ? el('p', { class: 'dm-ia a' }, `Duda: ${p.dudas}`) : null,
      el('div', { class: 'dm-fila' }, el('b', {}, 'Obra: '),
        el('select', { onchange: (ev) => put({ obra_id: ev.target.value || null }, 'Obra asignada') }, el('option', { value: '' }, p.obra_texto ? `— sin asignar («${p.obra_texto}») —` : '— sin obra —'),
          obras.map((o) => el('option', { value: o.id, selected: o.id === p.obra_id }, o.nombre))),
        p.obra_id ? el('a', { class: 'boton ghost mini', href: `?ambito=obra&id=${p.obra_id}`, onclick: (ev) => { ev.preventDefault(); est.vista = 'obra'; est.id = p.obra_id; ir(); } }, 'Ver la obra →') : null),
      el('h3', {}, 'Lo que piden'),
      el('table', { class: 'fc-tabla' }, el('tbody', {}, (p.pedidos || []).map((x) => el('tr', {},
        el('td', {}, x.texto), el('td', { class: 'ayuda' }, x.tipo ? `→ ${x.tipo}` : x.de === 'trabajadores' || x.de === 'maquinaria' ? `→ de ${x.de}` : '→ (no es de nuestros tipos)'),
        el('td', {}, x.tipo_id && sitDe(x.tipo_id) ? chipSit(sitDe(x.tipo_id)) : null))))),
      p.estado_actual?.personas?.length ? el('div', {}, el('h3', {}, 'Quién va'), el('table', { class: 'fc-tabla' }, el('tbody', {}, p.estado_actual.personas.map((x) => el('tr', {},
        el('td', {}, x.nombre), el('td', {}, el('span', { class: `dm-sit ${x.estado === 'ok' ? 'v' : x.estado === 'pronto' ? 'a' : 'r'}` }, x.estado === 'ok' ? '✔ Completa' : x.estado === 'pronto' ? '⏳ Vence pronto' : '⛔ Le falta')),
        el('td', { class: 'ayuda' }, x.resumen)))))) : (p.personas || []).length ? el('p', { class: 'ayuda' }, `Nombra a: ${p.personas.map((x) => x.nombre || `${x.texto} (no lo encuentro)`).join(', ')}`) : null,
      (p.formularios || []).length ? el('div', {}, el('h3', {}, 'Formularios adjuntos (los rellena el agente RRHH)'),
        ...p.formularios.map((f) => el('div', { class: 'dm-relleno' }, el('b', {}, f.nombre), f.error ? el('span', { class: 'dm-ia r' }, ` ${f.error}`) : null,
          el('div', { class: 'dm-fila' }, p.rellenos.filter((r) => r.formulario_id === f.formulario_id).map((r) => r.archivo_id
            ? el('a', { class: 'boton mini', href: `/api/archivos/${r.archivo_id}`, target: '_blank', rel: 'noopener', title: (r.faltan || []).length ? `Falta: ${r.faltan.join(', ')}` : '' }, `📄 ${r.persona}${(r.faltan || []).length ? ' ⚠' : ''}`)
            : el('span', { class: 'ayuda' }, `${r.persona}: ${r.estado === 'preparando' ? '⏳' : r.error || r.estado}`))),
          f.formulario_id ? el('a', { href: `?ambito=formularios&id=${f.formulario_id}`, onclick: (ev) => { ev.preventDefault(); est.vista = 'formularios'; est.id = f.formulario_id; ir(); } }, 'Revisar o corregir →') : null))) : null,
      el('h3', {}, 'Respuesta'),
      el('p', { class: 'ayuda' }, `Para ${p.de_email}. Revísala antes de enviar: el agente no envía nada solo.`),
      asunto, cuerpo,
      el('div', { class: 'dm-fila' },
        el('label', { class: 'fc-chk' }, conPaquete, ' Adjuntar el paquete de la obra'), el('label', { class: 'fc-chk' }, conForms, ' Adjuntar los formularios rellenos'),
        el('button', { type: 'button', class: 'ghost', onclick: () => put({ respuesta: cuerpo.value, respuesta_asunto: asunto.value }) }, 'Guardar borrador'),
        p.estado !== 'respondida' ? el('button', { type: 'button', class: 'primario', onclick: enviar }, '✉ Enviar respuesta') : el('span', { class: 'dm-sit v' }, `Respondida${p.respondida_en ? ` el ${new Date(p.respondida_en).toLocaleDateString('es-ES')}` : ''}`)),
      p.correo ? el('details', {}, el('summary', {}, `El correo original: «${p.correo.asunto || ''}»`), el('pre', { class: 'dm-correo' }, p.correo.texto || '')) : null);
  }

  /* ---------- Formularios: el agente RRHH los rellena ---------- */
  let sondeoF = null;
  async function vistaFormularios() {
    clearTimeout(sondeoF);
    const fs = await api('GET', '/api/rrhh/formularios');
    if (est.id == null && fs.length) est.id = fs[0].id;
    marcar();
    const subirModelo = () => {
      const inp = el('input', { type: 'file', accept: 'application/pdf' });
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        try {
          const archivo_id = await window.s360.subirArchivo(f);
          const organismo = prompt('¿De qué organismo es? (AENA, Ayuntamiento…)', /aena/i.test(f.name) ? 'AENA' : '') || null;
          const r = await api('POST', '/api/rrhh/formularios', { archivo_id, organismo });
          toast(r.plano ? `Modelo guardado: es un PDF sin campos (${r.paginas} pág.), el agente escribirá encima` : `Modelo guardado: ${r.campos} campos`);
          est.id = r.id; ir();
        } catch (e) { toast(e.message, true); }
      };
      inp.click();
    };
    const lista = el('ul', { class: 'fc-lista' }, fs.map((f) => el('li', { class: `fc-item ${f.id === est.id ? 'activo' : ''}`, onclick: () => { est.id = f.id; ir(); } },
      el('b', {}, f.nombre), el('small', {}, [f.organismo, f.plano ? 'PDF sin campos' : `${f.n_campos} campos`, `${f.paginas} pág.`].filter(Boolean).join(' · ')),
      el('span', { class: 'fc-chips' }, f.rellenos ? el('span', { class: 'fc-chip' }, `${f.rellenos} rellenado${f.rellenos > 1 ? 's' : ''}`) : null))));
    return el('div', { class: 'fc-main dm-ambito' },
      el('section', { class: 'panel fc-lista-caja' },
        el('div', { class: 'fc-lista-cab' }, el('h2', {}, 'Formularios'), el('button', { type: 'button', class: 'primario', onclick: subirModelo }, '⬆ Modelo')),
        el('p', { class: 'ayuda' }, 'Sube el PDF oficial en blanco (AENA, permisos, altas…). El agente RRHH lo interpreta y lo rellena para las personas que elijas.'),
        lista),
      est.id != null && fs.some((f) => f.id === est.id) ? await fichaFormulario(est.id) : el('section', { class: 'panel' }, el('p', { class: 'ayuda' }, 'Sube un modelo para empezar.')));
  }
  async function fichaFormulario(id) {
    const f = await api('GET', `/api/rrhh/formularios/${id}`);
    const [ops, obras] = await Promise.all([api('GET', '/api/documentos/duenos?ambito=operario'), api('GET', '/api/obras?vista=activas&q=').then((r) => r.obras).catch(() => [])]);
    const sel = new Set();
    const chkOps = el('div', { class: 'dm-ops' }, ops.map((o) => el('label', { class: 'fc-chk' }, el('input', { type: 'checkbox', onchange: (ev) => { if (ev.target.checked) sel.add(o.id); else sel.delete(o.id); } }), o.nombre)));
    const obra = el('select', {}, el('option', { value: '' }, '— sin obra —'), obras.map((o) => el('option', { value: o.id }, o.nombre)));
    const instr = el('textarea', { rows: 2, placeholder: 'Indicaciones para el agente (opcional): «zona: plataforma», «vehículo de empresa 1234-ABC», «del 15/01 al 30/06»…' });
    const pedir = async () => {
      if (!sel.size) return toast('Elige al menos una persona', true);
      try { await api('POST', `/api/rrhh/formularios/${id}/rellenar`, { recurso_ids: [...sel], obra_id: obra.value || null, instrucciones: instr.value }); toast('El agente RRHH se pone con ello'); ir(); } catch (e) { toast(e.message, true); }
    };
    const caja = el('section', { class: 'panel dm-ficha' },
      el('div', { class: 'fc-cab' }, el('h2', {}, f.nombre), f.organismo ? el('span', { class: 'fc-chip' }, f.organismo) : null,
        el('span', { class: 'ayuda' }, f.plano ? '· PDF sin campos: el agente escribe encima, sin tocar el original' : `· ${f.campos.length} campos rellenables`),
        el('span', { style: 'flex:1' }), el('a', { class: 'boton ghost mini', href: `/api/archivos/${f.archivo_id}`, target: '_blank', rel: 'noopener' }, '📄 Modelo en blanco')),
      f.interpretacion ? el('p', {}, '🧑‍💼 ', el('i', {}, f.interpretacion)) : null,
      el('div', { class: 'dm-rellenar' },
        el('h3', {}, 'Rellenar para…'), chkOps,
        el('div', { class: 'dm-fila' }, el('label', {}, 'Obra o lugar de trabajo ', obra)), instr,
        el('button', { type: 'button', class: 'primario', onclick: pedir }, '🧑‍💼 Que lo rellene el agente RRHH')),
      el('p', { class: 'ayuda' }, 'Usa los datos personales de cada persona, su documentación vigente, los datos de la empresa y de la obra. Lo que no sabe lo deja vacío y te lo dice; firmas y sellos, vacíos. El PDF original no se altera: solo se rellenan sus casillas.'),
      (f.aprendido || []).length ? el('details', {}, el('summary', {}, `🧠 Lo que ha aprendido de este formulario (${f.aprendido.length})`),
        el('ul', {}, f.aprendido.map((a, i) => el('li', {}, a, ' ', el('button', { type: 'button', class: 'p2-x', title: 'Olvidar', onclick: async () => { await api('PUT', `/api/rrhh/formularios/${id}`, { olvidar: i }); ir(); } }, '✕'))))) : null,
      f.rellenos.length ? el('h3', {}, 'Rellenados') : null,
      ...f.rellenos.map((r) => filaRelleno(r, f)));
    if (f.rellenos.some((r) => r.estado === 'preparando')) sondeoF = setTimeout(() => { if (document.body.contains(caja)) ir(); }, 4000);
    return caja;
  }
  function filaRelleno(r, f) {
    const nombres = new Map((f.campos || []).map((c) => [c.nombre, c.etiqueta ? `${c.etiqueta}` : c.nombre]));
    const editar = el('div', { class: 'dm-valores', hidden: true },
      el('table', { class: 'fc-tabla' }, el('tbody', {}, Object.entries(r.valores || {}).map(([k, v]) => el('tr', {},
        el('td', { title: k }, nombres.get(k) || k),
        el('td', {}, typeof v === 'boolean' ? el('input', { type: 'checkbox', checked: v, 'data-k': k }) : el('input', { value: v ?? '', 'data-k': k, class: 'dm-titulo' })))))),
      el('input', { class: 'dm-titulo', placeholder: 'Para la próxima vez (opcional): «el puesto va siempre en mayúsculas»…', 'data-leccion': '1' }),
      el('button', { type: 'button', class: 'primario mini', onclick: async () => {
        const valores = {}; editar.querySelectorAll('[data-k]').forEach((i) => { valores[i.dataset.k] = i.type === 'checkbox' ? i.checked : i.value; });
        const leccion = editar.querySelector('[data-leccion]').value || null;
        try { await api('PUT', `/api/rrhh/rellenos/${r.id}`, { valores, leccion }); toast('Corregido: el agente lo tendrá en cuenta'); ir(); } catch (e) { toast(e.message, true); }
      } }, 'Guardar y rehacer el PDF'));
    return el('div', { class: `dm-relleno ${r.estado}` },
      el('div', { class: 'dm-fila' },
        el('b', {}, r.persona || '—'), r.obra ? el('small', { class: 'ayuda' }, ` · ${r.obra}`) : null,
        el('small', { class: 'ayuda' }, ` · ${new Date(r.creado).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`),
        el('span', { style: 'flex:1' }),
        r.estado === 'preparando' ? el('span', {}, '⏳ Rellenando…') : r.estado === 'error' ? el('span', { class: 'dm-ia r' }, `⚠ ${r.error || 'Error'}`) : null,
        r.archivo_id ? el('a', { class: 'boton mini', href: `/api/archivos/${r.archivo_id}`, target: '_blank', rel: 'noopener' }, '📄 Ver PDF') : null,
        r.estado === 'listo' || r.estado === 'revisado' ? el('button', { type: 'button', class: 'ghost mini', onclick: () => { editar.hidden = !editar.hidden; } }, '✏️ Corregir') : null,
        r.estado === 'listo' ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => { await api('POST', `/api/rrhh/rellenos/${r.id}/revisado`); ir(); } }, '✔ Revisado') : null,
        r.estado === 'revisado' ? el('span', { class: 'dm-sit v' }, 'Revisado') : null,
        r.estado !== 'preparando' ? el('button', { type: 'button', class: 'ghost mini', title: 'Que lo vuelva a hacer (con los datos de ahora)', onclick: async () => { await api('POST', `/api/rrhh/rellenos/${r.id}/rehacer`, {}); ir(); } }, '↻') : null),
      (r.faltan || []).length ? el('div', { class: 'dm-ia a' }, `Falta: ${r.faltan.join(', ')}. Complétalo en sus datos personales o su documentación y pulsa ↻.`) : null,
      r.dudas ? el('div', { class: 'dm-ia a' }, `Duda: ${r.dudas}`) : null,
      editar);
  }

  /* ---------- Tipos ---------- */
  async function vistaTipos() {
    const { tipos } = await api('GET', '/api/documentos/tipos?todos=1');
    const put = async (t, b) => { try { await api('PUT', `/api/documentos/tipos/${t.id}`, b); toast('Guardado'); } catch (e) { toast(e.message, true); ir(); } };
    const chk = (t, k, title) => el('input', { type: 'checkbox', checked: !!t[k], title, onchange: (ev) => put(t, { [k]: ev.target.checked }) });
    const nuevo = async (ambito) => {
      const nombre = prompt(`Nuevo tipo de documento (${est.ambitos[ambito]})`); if (!nombre) return;
      try { await api('POST', '/api/documentos/tipos', { ambito, nombre, caduca: true, meses: 12 }); ir(); } catch (e) { toast(e.message, true); }
    };
    return el('section', { class: 'panel' },
      el('div', { class: 'fc-cab' }, el('h2', {}, 'Tipos de documento')),
      el('p', { class: 'ayuda' }, 'Cuánto vale cada documento y con cuánta antelación avisar. Los meses son valores habituales para empezar: ajústalos a lo que os piden. «Varios» = se pueden tener varios a la vez (cursos, entregas de EPIs). «Cuadrante» = avisa al asignar a alguien que lo tiene caducado.'),
      ...Object.entries(est.ambitos).map(([amb, nom]) => el('div', { class: 'dm-tipos-amb' },
        el('h3', {}, nom, ' ', el('button', { type: 'button', class: 'ghost mini', onclick: () => nuevo(amb) }, '+ Tipo')),
        el('table', { class: 'fc-tabla dm-tipos' },
          el('thead', {}, el('tr', {}, ['Nombre', 'Caduca', 'Meses', 'Avisar (días antes)', 'Obligatorio', 'Varios', 'Sensible', 'Cuadrante', 'Activo'].map((h) => el('th', {}, h)))),
          el('tbody', {}, tipos.filter((t) => t.ambito === amb).map((t) => el('tr', { class: t.activo ? '' : 'dm-inactivo' },
            el('td', {}, el('input', { value: t.nombre, class: 'dm-titulo', onchange: (ev) => put(t, { nombre: ev.target.value }) })),
            el('td', {}, chk(t, 'caduca')),
            el('td', {}, el('input', { type: 'number', min: 0, class: 'dm-n', value: t.meses ?? '', placeholder: 'del doc.', title: 'Vacío = la fecha de vencimiento sale del propio documento', onchange: (ev) => put(t, { meses: ev.target.value }) })),
            el('td', {}, el('input', { type: 'number', min: 0, class: 'dm-n', value: t.aviso_dias, onchange: (ev) => put(t, { aviso_dias: ev.target.value }) })),
            el('td', {}, chk(t, 'obligatorio')), el('td', {}, chk(t, 'varios')),
            el('td', {}, chk(t, 'sensible', 'Solo lo ven quienes tienen el permiso de datos sensibles')),
            el('td', {}, amb === 'operario' ? chk(t, 'cuadrante') : null),
            el('td', {}, chk(t, 'activo')))))))));
  }

  (async () => {
    let yo; try { yo = await api('GET', '/api/me'); } catch { location.href = '/login.html'; return; }
    window.s360.iniciar(yo);
    if (!(yo.permisos || []).includes('documentos')) { $('#dm-cuerpo').replaceChildren(el('section', { class: 'panel' }, el('p', { class: 'ayuda' }, 'Tu usuario no tiene el permiso de Documentación.'))); return; }
    ({ ambitos: est.ambitos } = await api('GET', '/api/documentos/tipos'));
    ir();
  })();
})();
