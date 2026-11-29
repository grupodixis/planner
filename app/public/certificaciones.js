/* Planéalo · Certificaciones de proyecto. La certificación se prepara y aprueba aquí; la factura se sigue haciendo en Factusol
   (aquí se apunta su nº y el cobro). Lista de proyectos → proyecto: certificaciones, la abierta con su propuesta por partida,
   los criterios de cada partida, las condiciones (quién aprueba, retención, anticipo) y las plantillas de fases. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v ?? '';
      else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = !!v;
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  function toast(msg, error = false) {
    const t = $('#toast'); t.textContent = msg; t.className = `toast ver${error ? ' error' : ''}`;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = 'toast'), 3200);
  }
  const nf = (d) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
  const n2 = (x) => nf(2).format(Number(x) || 0);
  const nq = (x) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 3 }).format(Number(x) || 0);
  const eur = (x) => `${n2(x)} €`;
  const eur0 = (x) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Number(x) || 0);
  const fecha = (f) => (f ? new Date(String(f).slice(0, 10) + 'T12:00:00').toLocaleDateString('es-ES') : '—');
  const hoy = () => new Date().toISOString().slice(0, 10);
  const UD = { m2: 'm²', 'm²': 'm²', ml: 'ml', ud: 'ud', kg: 'kg', '%': '%' };
  const ud = (u) => UD[u] || u || 'ud';
  const ESTADO = { borrador: ['Borrador', 'ce-e-borr'], aprobada: ['Aprobada', 'ce-e-apr'], facturada: ['Facturada', 'ce-e-fac'], cobrada: ['Cobrada', 'ce-e-cob'], anulada: ['Anulada', 'ce-e-anu'] };
  const chipEstado = (e) => el('span', { class: `ce-estado ${ESTADO[e]?.[1] || ''}` }, ESTADO[e]?.[0] || e);
  const APRUEBA = { cliente: 'Cliente', direccion_facultativa: 'Dirección facultativa', constructora: 'Constructora' };
  const ICO = { fases: '📊', medicion: '📏', entrega: '📦', avance: '⏱' };

  const q0 = new URLSearchParams(location.search);
  const E = { cobros: q0.get('vista') === 'cobros', filtroCobro: 'pendiente', proyecto: Number(q0.get('proyecto')) || null, cert: Number(q0.get('cert')) || null, datos: null, detalle: null, puede: false };
  const url = () => history.replaceState(null, '', E.proyecto ? `?proyecto=${E.proyecto}${E.cert ? `&cert=${E.cert}` : ''}` : E.cobros ? '?vista=cobros' : location.pathname);
  const panel = () => $('#panel-cert');
  const accion = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message, true); return null; } };

  /* ---------- lista de proyectos ---------- */
  async function pintarLista() {
    const ps = await api('GET', '/api/certificaciones/proyectos');
    const buscar = el('input', { type: 'search', placeholder: 'Buscar proyecto o cliente…', class: 'ce-buscar' });
    const cuerpo = el('tbody');
    const filas = () => {
      const t = buscar.value.toLowerCase();
      cuerpo.replaceChildren(...ps.filter((p) => !t || `${p.codigo} ${p.nombre} ${p.cliente || ''}`.toLowerCase().includes(t)).map((p) => {
        const pct = p.contratado ? Math.min(100, (p.certificado || 0) / p.contratado * 100) : 0;
        return el('tr', { class: 'ce-fila', onclick: () => abrir(p.id) },
          el('td', {}, el('b', {}, p.codigo), ' ', p.nombre, p.cliente ? el('div', { class: 'sub' }, p.cliente) : null),
          el('td', {}, p.responsable || el('span', { class: 'sub' }, 'sin responsable')),
          el('td', { class: 'sub' }, { mensual: `mensual · día ${p.cert_dia_corte}`, hitos: 'por hitos', demanda: 'a demanda' }[p.cert_periodicidad]),
          el('td', { class: 'num' }, eur0(p.contratado)),
          el('td', {}, el('div', { class: 'ce-barra', title: `${Math.round(pct)} % certificado` }, el('span', { style: `width:${pct}%` })), el('small', {}, `${eur0(p.certificado || 0)} · ${Math.round(pct)} %`)),
          el('td', {}, p.ultima ? [el('b', {}, p.ultima.codigo), ' ', chipEstado(p.ultima.estado)] : el('span', { class: 'sub' }, 'ninguna')),
          el('td', { class: 'num' }, p.pendiente_cobro ? el('span', { class: 'neg' }, eur0(p.pendiente_cobro)) : '—'));
      }));
    };
    buscar.addEventListener('input', filas); filas();
    panel().replaceChildren(el('section', { class: 'panel' },
      el('div', { class: 'ce-cab' }, el('h2', {}, '📑 Certificaciones'), buscar,
        E.puede ? el('button', { type: 'button', class: 'ghost', onclick: dlgPlantillas }, '⚙ Plantillas de fases') : null),
      el('p', { class: 'ayuda' }, 'Proyectos activos y los que tienen certificaciones abiertas o sin cobrar. La factura se hace en Factusol; aquí se prepara, se aprueba y se apunta.'),
      ps.length ? el('table', { class: 'tabla-inf ce-lista' },
        el('thead', {}, el('tr', {}, ['Proyecto', 'Responsable', 'Periodicidad', 'Contratado', 'Certificado', 'Última', 'Pendiente de cobro'].map((t, i) => el('th', { class: i === 3 || i === 6 ? 'num' : '' }, t)))), cuerpo)
        : el('p', { class: 'vacio-grande' }, 'No hay proyectos activos.')));
  }
  function abrir(id, cert = null) { E.proyecto = id; E.cert = cert; url(); pintar(); }

  /* ---------- proyecto ---------- */
  async function pintarProyecto() {
    const d = E.datos = await api('GET', `/api/certificaciones/proyecto/${E.proyecto}`);
    E.puede = d.puede;
    const p = d.proyecto;
    if (!E.cert || !d.certificaciones.some((c) => c.id === E.cert)) E.cert = (d.certificaciones.find((c) => c.estado === 'borrador') || d.certificaciones[0])?.id || null;
    url();
    E.detalle = E.cert ? await api('GET', `/api/certificaciones/${E.cert}`) : null;
    const borrador = d.certificaciones.find((c) => c.estado === 'borrador');
    const aprueba = d.contactos.find((c) => c.id === p.cert_aprueba_contacto_id)?.nombre || p.cert_aprueba_nombre;
    const cond = [
      p.responsable ? `responsable: ${p.responsable}` : 'sin responsable',
      { mensual: `mensual, corte el día ${p.cert_dia_corte}`, hitos: 'por hitos', demanda: 'a demanda' }[p.cert_periodicidad],
      `aprueba: ${APRUEBA[p.cert_aprueba_tipo] || '—'}${aprueba ? ` (${aprueba})` : ''}`,
      Number(p.retencion_pct) ? `retención ${nq(p.retencion_pct)} %` : null,
      Number(p.anticipo_importe) ? `anticipo ${eur0(p.anticipo_importe)}` : null,
      `IVA ${nq(p.cert_iva_pct)} %`].filter(Boolean).join(' · ');
    panel().replaceChildren(
      el('div', { class: 'ce-migas' }, el('a', { href: '#', onclick: (ev) => { ev.preventDefault(); E.proyecto = null; E.cert = null; url(); pintar(); } }, '← Certificaciones'),
        ' · ', el('a', { href: `/proyectos.html?proyecto=${p.id}` }, `${p.codigo} ${p.nombre}`), p.cliente ? el('span', { class: 'sub' }, ` · ${p.cliente}`) : null),
      el('section', { class: 'panel ce-cond' },
        el('span', {}, el('b', {}, 'Condiciones: '), cond),
        E.puede ? el('button', { type: 'button', class: 'ghost', onclick: dlgCondiciones }, '✎ Condiciones') : null),
      el('div', { class: 'ce-certs' },
        d.certificaciones.map((c) => el('button', { type: 'button', class: `ce-cert${c.id === E.cert ? ' activa' : ''}`, onclick: () => { E.cert = c.id; pintar(); } },
          el('b', {}, c.codigo), ' ', chipEstado(c.estado), el('small', {}, ` ${fecha(c.periodo_hasta)} · ${eur0(c.esta)}`))),
        E.puede && !borrador ? el('button', { type: 'button', class: 'primario', onclick: preparar }, '＋ Preparar certificación') : null),
      E.detalle ? pintarCert(E.detalle) : el('section', { class: 'panel' }, el('p', { class: 'vacio-grande' }, 'Aún no hay certificaciones. «＋ Preparar certificación» propone lo que va a origen de cada partida según su criterio.')),
      pintarPartidas(d));
  }

  async function preparar() {
    const r = await accion(() => api('POST', `/api/certificaciones/proyecto/${E.proyecto}/preparar`, {}), 'Certificación preparada con la propuesta del sistema');
    if (r) { E.cert = r.id; pintar(); }
  }

  /* ---------- la certificación ---------- */
  function pintarCert(c) {
    const abierta = c.estado === 'borrador' && E.puede;
    const pctO = c.contratado ? ` · ${nf(1).format(c.origen / c.contratado * 100)} %` : '';
    const kpi = (v, t, cls = '') => el('div', { class: `ce-kpi ${cls}` }, el('b', {}, v), el('span', {}, t));
    const botones = [];
    const ir = (fn, ok) => async () => { const r = await accion(fn, ok); if (r) pintar(); };
    if (abierta) {
      botones.push(el('button', { type: 'button', class: 'ghost', title: 'Vuelve a calcular la propuesta con los partes y el material de hoy. Lo ajustado a mano con motivo se respeta.', onclick: ir(() => api('POST', `/api/certificaciones/${c.id}/proponer`, {}), 'Propuesta actualizada') }, '⟳ Volver a proponer'));
      botones.push(el('button', { type: 'button', class: 'ghost peligro', onclick: async () => {
        if (await window.s360.preguntar('¿Descartar el borrador?', `Se borra ${c.codigo}. Se puede volver a preparar.`, [{ texto: 'Cancelar', valor: false, clase: 'ghost' }, { texto: 'Descartar', valor: true, clase: 'peligro' }])) {
          const r = await accion(() => api('DELETE', `/api/certificaciones/${c.id}`), 'Borrador descartado'); if (r) { E.cert = null; pintar(); }
        }
      } }, 'Descartar'));
    }
    botones.push(el('a', { class: 'boton ghost', href: `/api/certificaciones/${c.id}/pdf`, target: '_blank', rel: 'noopener' }, '👁 PDF'));
    if (abierta) botones.push(el('button', { type: 'button', class: 'primario', onclick: async () => {
      const ok = await window.s360.preguntar(`¿Marcar ${c.codigo} como aprobada?`, `Esta certificación: ${eur(c.esta)} · a facturar ${eur(c.total)}. Aprobada ya no se cambia (se puede reabrir mientras no haya otra después ni factura).`,
        [{ texto: 'Cancelar', valor: false, clase: 'ghost' }, { texto: '✔ Marcar aprobada', valor: true, clase: 'primario' }]);
      if (ok) { const r = await accion(() => api('POST', `/api/certificaciones/${c.id}/aprobar`, {}), 'Aprobada'); if (r) pintar(); }
    } }, '✔ Marcar aprobada'));
    if (E.puede && c.estado === 'aprobada') {
      botones.push(el('button', { type: 'button', class: 'ghost', onclick: ir(() => api('POST', `/api/certificaciones/${c.id}/reabrir`, {}), 'Reabierta: vuelve a borrador') }, '↺ Reabrir'));
      botones.push(el('button', { type: 'button', class: 'primario', onclick: () => dlgFactura(c) }, '🧾 Apuntar factura de Factusol'));
    }
    if (E.puede && c.estado === 'facturada') {
      botones.push(el('button', { type: 'button', class: 'ghost', onclick: () => dlgFactura(c) }, '✎ Factura'));
      botones.push(el('button', { type: 'button', class: 'primario', onclick: () => dlgCobro(c) }, '💶 Marcar cobrada'));
    }
    if (E.puede && c.estado === 'cobrada') botones.push(el('button', { type: 'button', class: 'ghost', onclick: ir(() => api('POST', `/api/certificaciones/${c.id}/cobro`, { quitar: true }), 'Quitado el cobro') }, '↺ Quitar cobro'));

    const estadoTxt = [
      c.periodo_desde ? `del ${fecha(c.periodo_desde)} al ${fecha(c.periodo_hasta)}` : `corte ${fecha(c.periodo_hasta)}`,
      c.aprobada_en ? `aprobada ${fecha(c.aprobada_en)} por ${c.aprobada_por_nombre || '—'}${c.aprueba_txt ? ` (conforme: ${c.aprueba_txt})` : ''}` : null,
      c.factura_num ? `factura ${c.factura_num} del ${fecha(c.factura_fecha)}${c.vence ? `, vence ${fecha(c.vence)}` : ''}` : null,
      c.cobrada_en ? `cobrada ${fecha(c.cobrada_en)}` : null].filter(Boolean).join(' · ');
    const vencida = c.estado === 'facturada' && c.vence && c.vence.slice(0, 10) < hoy();

    const filas = c.lineas.map((l) => filaLinea(c, l, abierta));
    const tot = [['Certificado a origen', c.origen], ['− Certificado anterior', c.anterior], ['Esta certificación', c.esta, 'b'],
      ...(Number(c.retencion) ? [[`− Retención de garantía ${nq(c.retencion_pct)} %`, c.retencion]] : []),
      ...(Number(c.anticipo) ? [['− Descuento de anticipo', c.anticipo]] : []),
      ['Base imponible', c.base], [`IVA ${nq(c.iva_pct)} %`, c.iva], ['A facturar', c.total, 'total']];
    const nota = el('textarea', { rows: 2, placeholder: 'Observaciones que salen en el PDF…', disabled: !abierta, value: c.nota || '' });
    nota.addEventListener('change', () => accion(() => api('PUT', `/api/certificaciones/${c.id}`, { nota: nota.value }), 'Guardado'));
    return el('section', { class: 'panel ce-det' },
      el('div', { class: 'ce-cab' }, el('h2', {}, `${c.codigo} · ${c.proyecto_codigo}`), chipEstado(c.estado), el('span', { class: 'sub' }, estadoTxt),
        vencida ? el('span', { class: 'neg' }, '⚠ vencida sin cobrar') : null, el('span', { class: 'ce-esp' }), botones),
      el('div', { class: 'ce-kpis' },
        kpi(eur0(c.contratado), 'Contratado (con modificados)'), kpi(eur0(c.origen), `Certificado a origen${pctO}`), kpi(eur0(c.anterior), 'Anterior'),
        kpi(eur0(c.esta), 'Esta certificación', 'ce-k-esta'), Number(c.retencion) ? kpi(`−${eur0(c.retencion)}`, `Retención ${nq(c.retencion_pct)} %`) : null,
        kpi(eur(c.total), 'A facturar (con IVA)')),
      el('div', { class: 'ce-tabla-caja' }, el('table', { class: 'tabla-inf ce-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Partida · criterio'), el('th', { class: 'num' }, 'Contratado'), el('th', {}, 'Avance real (Planéalo)'),
          el('th', { class: 'num' }, 'Anterior'), el('th', { class: 'num' }, 'A origen'), el('th', { class: 'num' }, 'Esta'), el('th', { class: 'num' }, 'Importe esta'), el('th', {}, 'Nota'))),
        el('tbody', {}, filas))),
      el('div', { class: 'ce-pie' }, el('label', { class: 'ce-nota' }, 'Observaciones', nota),
        el('table', { class: 'ce-tot' }, tot.map(([t, v, k]) => el('tr', { class: k || '' }, el('td', {}, t), el('td', { class: 'num' }, k === 'total' ? eur(v) : n2(v)))))));
  }

  function filaLinea(c, l, abierta) {
    const pct = l.unidad === '%';
    const q = (v) => (pct ? `${nq(v)} %` : `${nq(v)} ${ud(l.unidad)}`);
    const det = l.detalle || {};
    let real;
    if (l.criterio === 'fases' && det.fases) {
      real = [el('div', { class: 'ce-fases' }, det.fases.map((f) => el('span', { class: `ce-fase${f.avance == null ? ' sin' : ''}`, style: `flex:${f.peso}`, title: `${f.nombre} (${f.peso} %): ${f.avance == null ? 'sin nada que medir, no cuenta' : `${f.avance} %`}` },
        el('i', { style: `width:${f.avance || 0}%` }), el('em', {}, `${f.nombre.split(/[ (]/)[0]} ${f.peso}%`)))),
      el('small', {}, `propone ${q(l.propuesto)}`, det.sin_datos?.length ? ` · sin datos: ${det.sin_datos.join(', ')}` : '')];
    } else if (l.criterio === 'entrega') real = el('span', { class: det.entregado ? 'pos' : 'sub' }, det.entregado ? '✔ entregado' : det.texto || 'sin entregar');
    else if (l.criterio === 'medicion') real = el('span', {}, `${det.por || 'tareas'}: `, el('b', {}, q(l.propuesto)), det.texto ? el('small', { class: 'sub' }, ` (${det.texto})`) : null);
    else real = el('span', {}, `avance real ${nq(det.avance_pct ?? det.avance ?? 0)} % → `, el('b', {}, q(l.propuesto)), det.texto ? el('small', { class: 'sub' }, ` (${det.texto})`) : null);
    const esta = Number(l.origen) - Number(l.anterior);
    let inp = null;
    if (abierta) {
      inp = el('input', { type: 'number', step: 'any', min: 0, class: `ce-inp${l.motivo ? ' ajust' : ''}` });
      inp.value = String(Number(l.origen));
      inp.addEventListener('change', async () => {
        const o = Number(inp.value);
        let motivo;
        if (Math.abs(o - Number(l.propuesto)) > 0.0005 || o < Number(l.anterior) || o > Number(l.contratado_med)) {
          motivo = await pedirTexto(`¿Por qué ${q(o)} en lugar de ${q(l.propuesto)}?`, o > Number(l.contratado_med) ? 'Pasa de lo contratado: explica (o añade un modificado).' : 'Sale en la nota de la línea (p. ej. «falta remate esquina»).', l.motivo || '');
          if (motivo == null) { inp.value = String(Number(l.origen)); return; }
        }
        const r = await accion(() => api('PUT', `/api/certificaciones/lineas/${l.id}`, { origen: o, motivo }));
        if (r) { E.detalle = r; pintar(); } else inp.value = String(Number(l.origen));
      });
    }
    return el('tr', { class: l.motivo ? 'ce-ajust' : '' },
      el('td', {}, el('b', {}, `${l.codigo ? `${l.codigo} ` : ''}${l.nombre}`), el('div', { class: 'sub' }, `${ICO[l.criterio] || ''} ${c.criterios?.[l.criterio]?.replace(/^\S+ /, '') || l.criterio}${det.plantilla ? ` · «${det.plantilla}»` : ''}${pct ? '' : ` · ${ud(l.unidad)}`}`)),
      el('td', { class: 'num' }, pct ? n2(l.contratado_imp) : [`${nq(l.contratado_med)} ${ud(l.unidad)} × ${n2(l.precio)}`, el('div', { class: 'sub' }, n2(l.contratado_imp))]),
      el('td', { class: 'ce-real' }, real),
      el('td', { class: 'num' }, q(l.anterior), Number(l.importe_anterior) ? el('div', { class: 'sub' }, n2(l.importe_anterior)) : null),
      el('td', { class: 'num' }, abierta ? el('span', { class: 'ce-inpw' }, inp, pct ? '%' : ud(l.unidad)) : q(l.origen)),
      el('td', { class: 'num' }, esta ? q(esta) : '—'),
      el('td', { class: 'num' }, Number(l.importe_esta) ? n2(l.importe_esta) : '—'),
      el('td', { class: 'ce-motivo' }, l.motivo ? el('span', { class: 'ambar' }, `✎ ${l.motivo}`) : null));
  }

  function pedirTexto(titulo, ayuda, valor = '') {
    return new Promise((ok) => {
      const i = el('input', { type: 'text', value: valor, maxlength: 300 });
      const d = el('dialog', { class: 'dlg ce-dlg' }, el('h3', {}, titulo), el('p', { class: 'ayuda' }, ayuda), i,
        el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: () => fin(null) }, 'Cancelar'),
          el('button', { type: 'button', class: 'primario', onclick: () => (i.value.trim() ? fin(i.value.trim()) : i.focus()) }, 'Aceptar')));
      const fin = (v) => { d.close(); d.remove(); ok(v); };
      i.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && i.value.trim()) fin(i.value.trim()); });
      d.addEventListener('cancel', (ev) => { ev.preventDefault(); fin(null); });
      document.body.append(d); d.showModal(); i.focus();
    });
  }
  function dialogo(titulo, campos, guardar, ayuda = null) {
    const d = el('dialog', { class: 'dlg ce-dlg' }, el('h3', {}, titulo), ayuda ? el('p', { class: 'ayuda' }, ayuda) : null,
      el('div', { class: 'ce-form' }, campos),
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => { if (await guardar()) { d.close(); pintar(); } } }, 'Guardar')));
    d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal();
    return d;
  }
  const campo = (txt, input, sub = null) => el('label', {}, el('span', {}, txt), input, sub ? el('small', { class: 'sub' }, sub) : null);

  function dlgFactura(c) {
    const n = el('input', { type: 'text', value: c.factura_num || '', placeholder: 'p. ej. 2026/0412' });
    const f = el('input', { type: 'date', value: (c.factura_fecha || hoy()).slice(0, 10) });
    const v = el('input', { type: 'date', value: c.vence ? c.vence.slice(0, 10) : '' });
    const extra = c.estado === 'facturada' ? el('button', { type: 'button', class: 'ghost peligro', onclick: async () => {
      const r = await accion(() => api('POST', `/api/certificaciones/${c.id}/factura`, { quitar: true }), 'Factura quitada'); if (r) { document.querySelector('dialog[open]')?.close(); pintar(); }
    } }, 'Quitar la factura') : null;
    dialogo(`🧾 Factura de ${c.codigo}`, [campo('Nº de factura (Factusol)', n), campo('Fecha', f), campo('Vence', v, 'Para avisar si pasa sin cobrar'), extra],
      async () => !!(await accion(() => api('POST', `/api/certificaciones/${c.id}/factura`, { factura_num: n.value, factura_fecha: f.value, vence: v.value || null }), 'Factura apuntada')),
      `La factura se hace en Factusol por ${eur(c.total)} (base ${eur(c.base)} + IVA). Aquí se apunta su número.`);
  }
  function dlgCobro(c) {
    const f = el('input', { type: 'date', value: hoy() });
    dialogo(`💶 Cobro de ${c.codigo}`, [campo('Fecha de cobro', f)],
      async () => !!(await accion(() => api('POST', `/api/certificaciones/${c.id}/cobro`, { fecha: f.value }), 'Cobrada')), `Factura ${c.factura_num} · ${eur(c.total)}`);
  }

  function dlgCondiciones() {
    const { proyecto: p, usuarios, contactos } = E.datos;
    const sel = (opts, v) => el('select', {}, opts.map(([k, t]) => el('option', { value: k, selected: String(k) === String(v ?? '') }, t)));
    const resp = sel([['', '—'], ...usuarios.map((u) => [u.id, u.nombre])], p.responsable_id);
    const com = sel([['', '—'], ...usuarios.map((u) => [u.id, u.nombre])], p.comercial_id);
    const per = sel([['mensual', 'Mensual'], ['hitos', 'Por hitos'], ['demanda', 'A demanda']], p.cert_periodicidad);
    const dia = el('input', { type: 'number', min: 1, max: 31, value: p.cert_dia_corte });
    const tipo = sel(Object.entries(APRUEBA), p.cert_aprueba_tipo);
    const cont = sel([['', contactos.length ? '— (escribir abajo)' : 'el cliente no tiene contactos'], ...contactos.map((c) => [c.id, `${c.nombre}${c.papel ? ` · ${c.papel}` : ''}`])], p.cert_aprueba_contacto_id);
    const nom = el('input', { type: 'text', value: p.cert_aprueba_nombre || '', placeholder: 'p. ej. J. Pons (arquitecto)' });
    const ret = el('input', { type: 'number', step: 'any', min: 0, max: 20, value: Number(p.retencion_pct) });
    const retd = el('input', { type: 'text', value: p.retencion_devolver || '', placeholder: '12 meses tras la recepción' });
    const ant = el('input', { type: 'number', step: 'any', min: 0, value: Number(p.anticipo_importe) });
    const antm = sel([['primeras', 'En las primeras certificaciones'], ['proporcional', 'En proporción a lo certificado']], p.anticipo_modo);
    const iva = el('input', { type: 'number', step: 'any', min: 0, max: 21, value: Number(p.cert_iva_pct) });
    dialogo(`Condiciones de certificación · ${p.codigo}`, [
      el('h4', {}, 'Quién'), campo('Responsable (jefe de operaciones)', resp), campo('Vendido por (comercial)', com),
      el('h4', {}, 'Cuándo'), campo('Periodicidad', per), campo('Día de corte', dia, 'Si el mes es más corto, el último día'),
      el('h4', {}, 'Quién aprueba'), campo('Aprueba', tipo), campo('Persona de contacto', cont), campo('…o nombre', nom),
      el('h4', {}, 'Importes'), campo('Retención de garantía %', ret), campo('Se devuelve', retd), campo('Anticipo cobrado (€)', ant), campo('Se descuenta', antm), campo('IVA %', iva, 'Inversión del sujeto pasivo: 0')],
    async () => !!(await accion(() => api('PUT', `/api/certificaciones/proyecto/${p.id}/condiciones`, {
      responsable_id: resp.value, comercial_id: com.value, cert_periodicidad: per.value, cert_dia_corte: dia.value, cert_aprueba_tipo: tipo.value,
      cert_aprueba_contacto_id: cont.value, cert_aprueba_nombre: nom.value, retencion_pct: ret.value, retencion_devolver: retd.value,
      anticipo_importe: ant.value, anticipo_modo: antm.value, cert_iva_pct: iva.value }), 'Condiciones guardadas')));
  }

  /* ---------- partidas y criterios ---------- */
  function pintarPartidas(d) {
    const pls = d.plantillas;
    const filas = d.partidas.map((pa) => {
      const crit = el('select', { disabled: !E.puede }, Object.entries(d.criterios).map(([k, t]) => el('option', { value: k, selected: k === pa.criterio }, t)));
      const pl = el('select', { disabled: !E.puede || pa.criterio !== 'fases' }, el('option', { value: '' }, '—'), pls.filter((x) => x.criterio === 'fases').map((x) => el('option', { value: x.id, selected: x.id === pa.plantilla_id }, x.nombre)));
      const guardar = (b) => accion(() => api('PUT', `/api/certificaciones/partidas/${pa.id}`, b), 'Guardado').then((r) => r && pintar());
      crit.addEventListener('change', () => guardar({ criterio: crit.value }));
      pl.addEventListener('change', () => guardar({ criterio: 'fases', plantilla_id: pl.value }));
      let med = null;
      if (pa.criterio === 'medicion' && E.puede) {
        const u = el('input', { type: 'text', class: 'ce-ud', value: pa.contrato.unidad, maxlength: 10 });
        const m = el('input', { type: 'number', step: 'any', class: 'ce-num', value: pa.contrato.medicion });
        const pr = el('input', { type: 'number', step: 'any', class: 'ce-num', value: Math.round(pa.contrato.precio * 10000) / 10000 });
        u.addEventListener('change', () => guardar({ unidad: u.value }));
        m.addEventListener('change', () => guardar({ medicion: m.value }));
        pr.addEventListener('change', () => guardar({ precio: pr.value }));
        med = el('span', { class: 'ce-med' }, m, u, '×', pr);
      }
      return el('tr', {},
        el('td', {}, el('b', {}, `${pa.codigo ? `${pa.codigo} ` : ''}${pa.nombre}`), pa.modificado ? el('div', { class: 'sub' }, `➕ modificado ${fecha(pa.modificado_fecha)}${pa.modificado_nota ? ` · ${pa.modificado_nota}` : ''}`) : null,
          pa.criterio_propuesto ? el('div', { class: 'sub', title: 'Propuesto por el nombre de la partida; elige para fijarlo' }, 'criterio propuesto por el sistema') : null),
        el('td', {}, crit), el('td', {}, pl),
        el('td', { class: 'num' }, med || (pa.criterio === 'medicion' ? `${nq(pa.contrato.medicion)} ${ud(pa.contrato.unidad)} × ${n2(pa.contrato.precio)}` : '')),
        el('td', { class: 'num' }, n2(pa.contrato.importe)),
        el('td', { class: 'num' }, `${nf(1).format(pa.avance)} %`, pa.texto ? el('div', { class: 'sub' }, pa.texto) : null));
    });
    return el('section', { class: 'panel ce-parts' },
      el('div', { class: 'ce-cab' }, el('h2', {}, 'Partidas y criterio de certificación'), el('span', { class: 'ce-esp' }),
        E.puede ? el('button', { type: 'button', class: 'ghost', onclick: dlgModificado }, '➕ Modificado o adicional') : null,
        E.puede ? el('button', { type: 'button', class: 'ghost', onclick: dlgPlantillas }, '⚙ Plantillas de fases') : null),
      el('p', { class: 'ayuda' }, 'Cómo se mide cada partida. Por fases: cada fase avanza con las tareas terminadas de su tipo y el material recibido. Por medición: lo montado según los partes. Por entrega: todo o nada. Por avance real: las horas de las tareas hechas.'),
      el('table', { class: 'tabla-inf' }, el('thead', {}, el('tr', {}, el('th', {}, 'Partida'), el('th', {}, 'Criterio'), el('th', {}, 'Plantilla'), el('th', { class: 'num' }, 'Medición × precio'), el('th', { class: 'num' }, 'Contratado'), el('th', { class: 'num' }, 'Avance hoy'))),
        el('tbody', {}, filas)));
  }

  function dlgModificado() {
    const nom = el('input', { type: 'text', placeholder: 'Refuerzo pórtico 3' });
    const imp = el('input', { type: 'number', step: 'any', placeholder: 'importe total' });
    const med = el('input', { type: 'number', step: 'any', placeholder: 'o medición' });
    const u = el('input', { type: 'text', value: 'ml', maxlength: 10 });
    const pr = el('input', { type: 'number', step: 'any', placeholder: 'precio' });
    const f = el('input', { type: 'date', value: hoy() });
    const nota = el('input', { type: 'text', placeholder: 'aprobado por… / acta' });
    dialogo('➕ Modificado o adicional', [campo('Concepto', nom), campo('Importe (€)', imp), el('p', { class: 'sub' }, '…o por medición:'), campo('Medición', med), campo('Unidad', u), campo('Precio', pr), campo('Aprobado el', f), campo('Nota', nota)],
      async () => !!(await accion(() => api('POST', `/api/certificaciones/proyecto/${E.proyecto}/modificado`, { nombre: nom.value, importe: imp.value || null, medicion: med.value || null, unidad: u.value, precio: pr.value || null, fecha: f.value, nota: nota.value }), 'Modificado añadido')),
      'Una partida nueva con precio aprobado (M-01, M-02…). Suma al contratado y se certifica como las demás.');
  }

  async function dlgPlantillas() {
    let r = await accion(() => api('GET', '/api/cert-plantillas')); if (!r) return;
    const cuerpo = el('div', { class: 'ce-pls' });
    const d = el('dialog', { class: 'dlg ce-dlg ce-dlg-ancho' }, el('h3', {}, '⚙ Plantillas de fases'),
      el('p', { class: 'ayuda' }, 'Los pesos de cada fase suman 100 %. «Cuenta» dice con qué avanza la fase. Las palabras clave sirven para proponer la plantilla según el nombre de la partida.'),
      cuerpo, el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: async () => {
        const n = await pedirTexto('Nueva plantilla', 'Nombre (p. ej. «Pérgola»)'); if (!n) return;
        const x = await accion(() => api('POST', '/api/cert-plantillas', { nombre: n })); if (x) { r.plantillas = x.plantillas; pintarPl(); }
      } }, '＋ Plantilla'), el('button', { type: 'button', class: 'primario', onclick: () => d.close() }, 'Cerrar')));
    const pintarPl = () => cuerpo.replaceChildren(...r.plantillas.map((p) => {
      const fases = (p.fases || []).map((f) => ({ ...f }));
      const claves = el('input', { type: 'text', value: p.claves || '', placeholder: 'palabras clave, separadas por comas' });
      claves.addEventListener('change', () => accion(() => api('PUT', `/api/cert-plantillas/${p.id}`, { claves: claves.value }), 'Guardado'));
      const suma = el('small');
      const tb = el('tbody');
      const total = () => { const s = fases.reduce((a, f) => a + (Number(f.peso) || 0), 0); suma.textContent = `Suma ${nq(s)} %`; suma.className = Math.abs(s - 100) > 0.01 ? 'neg' : 'pos'; };
      const filas = () => { tb.replaceChildren(...fases.map((f, i) => {
        const n = el('input', { type: 'text', value: f.nombre }); n.addEventListener('input', () => { f.nombre = n.value; });
        const w = el('input', { type: 'number', step: 'any', class: 'ce-num', value: f.peso }); w.addEventListener('input', () => { f.peso = Number(w.value); total(); });
        const c = el('select', {}, Object.entries(r.cuentas).map(([k, t]) => el('option', { value: k, selected: k === f.cuenta }, t))); c.addEventListener('change', () => { f.cuenta = c.value; });
        return el('tr', {}, el('td', {}, n), el('td', {}, w, ' %'), el('td', {}, c), el('td', {}, el('button', { type: 'button', class: 'ghost', title: 'Quitar', onclick: () => { fases.splice(i, 1); filas(); } }, '✕')));
      })); total(); };
      filas();
      return el('section', { class: 'ce-pl' },
        el('div', { class: 'ce-cab' }, el('b', {}, p.nombre), el('span', { class: 'sub' }, r.criterios[p.criterio]), el('span', { class: 'ce-esp' }), claves),
        p.criterio === 'fases' ? [el('table', { class: 'tabla-inf' }, el('thead', {}, el('tr', {}, el('th', {}, 'Fase'), el('th', {}, 'Peso'), el('th', {}, 'Cuenta'), el('th', {}))), tb),
          el('div', { class: 'acciones-fila' }, suma, el('button', { type: 'button', class: 'ghost', onclick: () => { fases.push({ nombre: '', peso: 0, cuenta: 'taller' }); filas(); } }, '＋ Fase'),
            el('button', { type: 'button', class: 'primario', onclick: async () => { const x = await accion(() => api('PUT', `/api/cert-plantillas/${p.id}`, { fases }), 'Plantilla guardada'); if (x) r.plantillas = x.plantillas; } }, 'Guardar fases'))] : null);
    }));
    pintarPl();
    d.addEventListener('close', () => { d.remove(); if (E.proyecto) pintar(); });
    document.body.append(d); d.showModal();
  }

  /* ---------- Administración: facturas de Factusol y cobros ---------- */
  async function pintarCobros() {
    const d = await api('GET', '/api/certificaciones/cobros');
    E.puede = d.puede;
    const hoyS = hoy();
    const cls = (c) => (c.estado === 'aprobada' ? 'facturar' : c.estado === 'facturada' ? (c.vence && c.vence.slice(0, 10) < hoyS ? 'vencida' : 'cobrar') : 'cobrada');
    const FIL = { pendiente: ['Pendiente', (c) => c.estado !== 'cobrada'], facturar: ['Por facturar', (c) => cls(c) === 'facturar'], cobrar: ['Por cobrar', (c) => c.estado === 'facturada'], vencida: ['Vencidas', (c) => cls(c) === 'vencida'], cobrada: ['Cobradas', (c) => c.estado === 'cobrada'] };
    const suma = (f) => d.certificaciones.filter(f).reduce((s2, c) => s2 + c.total, 0);
    const xs = d.certificaciones.filter(FIL[E.filtroCobro][1]);
    const ir = (c) => { E.cobros = false; abrir(c.proyecto_id, c.id); };
    panel().replaceChildren(el('section', { class: 'panel' },
      el('div', { class: 'ce-cab' }, el('h2', {}, '📑 Certificaciones y cobros'), el('span', { class: 'ce-esp' }),
        el('a', { class: 'boton ghost', href: '/certificaciones.html', onclick: (ev) => { ev.preventDefault(); E.cobros = false; url(); pintar(); } }, 'Por proyecto →')),
      el('p', { class: 'ayuda' }, 'Las certificaciones aprobadas: apunta el nº de la factura que se hace en Factusol, su vencimiento y el cobro.'),
      el('div', { class: 'ar-chips' }, Object.entries(FIL).map(([k, [t, f]]) => el('button', { type: 'button', class: `ar-chip${E.filtroCobro === k ? ' activa' : ''}`, onclick: () => { E.filtroCobro = k; pintar(); } },
        `${t} `, el('small', {}, `${d.certificaciones.filter(f).length} · ${eur0(suma(f))}`)))),
      xs.length ? el('table', { class: 'tabla-inf ce-lista' },
        el('thead', {}, el('tr', {}, ['Certificación', 'Proyecto', 'Estado', 'Factura', 'Vence', 'Total', ''].map((t, i) => el('th', { class: i === 5 ? 'num' : '' }, t)))),
        el('tbody', {}, xs.map((c) => el('tr', { class: cls(c) === 'vencida' ? 'ce-vencida' : '' },
          el('td', {}, el('a', { href: `?proyecto=${c.proyecto_id}&cert=${c.id}`, onclick: (ev) => { ev.preventDefault(); ir(c); } }, el('b', {}, c.codigo)), el('div', { class: 'sub' }, `hasta ${fecha(c.periodo_hasta)}`)),
          el('td', {}, el('b', {}, c.proyecto_codigo), ' ', c.proyecto_nombre, c.cliente ? el('div', { class: 'sub' }, c.cliente) : null),
          el('td', {}, chipEstado(c.estado), cls(c) === 'vencida' ? el('div', { class: 'neg' }, '⚠ vencida') : null),
          el('td', {}, c.factura_num ? [c.factura_num, el('div', { class: 'sub' }, fecha(c.factura_fecha))] : '—'),
          el('td', {}, c.vence ? fecha(c.vence) : '—', c.cobrada_en ? el('div', { class: 'pos' }, `cobrada ${fecha(c.cobrada_en)}`) : null),
          el('td', { class: 'num' }, el('b', {}, eur(c.total)), Number(c.retencion) ? el('div', { class: 'sub' }, `ret. ${eur(c.retencion)}`) : null),
          el('td', {}, E.puede && c.estado === 'aprobada' ? el('button', { type: 'button', class: 'primario mini', onclick: () => dlgFactura(c) }, '🧾 Apuntar factura') : null,
            E.puede && c.estado === 'facturada' ? el('button', { type: 'button', class: 'primario mini', onclick: () => dlgCobro(c) }, '💶 Cobrada') : null,
            el('a', { class: 'boton ghost mini', href: `/api/certificaciones/${c.id}/pdf`, target: '_blank', rel: 'noopener' }, 'PDF'))))))
        : el('p', { class: 'vacio-grande' }, 'Nada en esta lista.')));
  }

  function pintar() { return (E.proyecto ? pintarProyecto() : E.cobros ? pintarCobros() : pintarLista()).catch((e) => toast(e.message, true)); }

  async function init() {
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    const t = window.s360.tiene;
    if (!t('certificar') && !t('costes') && !t('proyectos')) {
      panel().replaceChildren(el('section', { class: 'panel' }, el('p', {}, 'Las certificaciones las ven Operaciones, Administración y Dirección.')));
      return;
    }
    E.puede = t('certificar');
    pintar();
    if (new URLSearchParams(location.search).get('plantillas')) dlgPlantillas();
  }
  init();
})();
