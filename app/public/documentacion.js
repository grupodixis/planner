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
    const p = new URLSearchParams(); if (est.vista !== 'panel') p.set('ambito', est.vista); if (est.id != null && est.vista !== 'empresa' && est.vista !== 'tipos') p.set('id', est.id);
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
    const tabs = [['panel', '📋 Qué falta y qué vence'], ...Object.entries(est.ambitos), ['tipos', '⚙ Tipos de documento']];
    $('#dm-tabs').replaceChildren(...tabs.map(([k, t]) => el('button', { type: 'button', role: 'tab', class: `dm-tab ${est.vista === k ? 'activa' : ''}`,
      onclick: () => { est.vista = k; est.id = null; est.filtro = ''; ir(); } }, t)));
  }
  async function ir() {
    marcar(); pintarTabs();
    const c = $('#dm-cuerpo');
    try {
      if (est.vista === 'panel') c.replaceChildren(await vistaPanel());
      else if (est.vista === 'tipos') c.replaceChildren(await vistaTipos());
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
          el('td', { title: x.ayuda || '' }, x.tipo), el('td', {}, x.vence ? `${fecha(x.vence)} · ${quedan(x.vence)}` : '—'),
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
        el('button', { type: 'button', class: 'primario', title: 'Sube uno o varios: la IA dice qué son y lee sus fechas', onclick: () => subir({ ambito, ref_id: id }, recargar) }, '⬆ Subir documentos')),
      el('p', { class: 'ayuda' }, 'Sube PDF o fotos: la IA reconoce el tipo, el titular, el número y las fechas, y lo deja para que lo revises. El nuevo de un tipo sustituye al anterior, que queda en el historial.'),
      el('table', { class: 'fc-tabla dm-docs' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Documento'), el('th', {}, 'Situación'), el('th', {}, 'Emitido'), el('th', {}, 'Vence'), el('th', {}, 'Archivo'), el('th', {}))),
        el('tbody', {}, lineas.flatMap((l) => filasTipo(l, ambito, id, recargar)),
          d.sin_tipo.map((x) => filaDoc(x, null, yaTipos, recargar)))),
      el('label', { class: 'fc-chk dm-todos' }, el('input', { type: 'checkbox', checked: !!est.todos, onchange: (ev) => { est.todos = ev.target.checked; ir(); } }),
        `Ver también los tipos opcionales que no tiene (${d.lineas.filter((l) => !l.documentos.length && !l.tipo.obligatorio && !l.historial.length).length})`));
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
