/* App del móvil · 🏗 Obras y sus OT (encargado de su área, Operaciones, Técnico):
   · Obras: tarjeta por proyecto con una barra por OT (hecha, en curso, sin asignar, espera material) y la entrega; se despliega.
   · Dentro de una OT: tareas en orden (quién y cuándo, «Asignar» lo que falta), material con su estado e incidencias
     (el Técnico las resuelve aquí), planos y medidas de obra (📐 con fotos acotadas). */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['hidden', 'disabled', 'checked'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const poner = (caja, ...xs) => caja.replaceChildren(...xs.flat(Infinity).filter((x) => x != null && x !== false));
  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, { method: metodo, credentials: 'same-origin', headers: cuerpo ? { 'Content-Type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    if (r.status === 401) { location.replace('/pin.html'); throw new Error('Sesión caducada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d;
  }
  let toastT;
  function toast(msg, error) {
    const t = $('#toast');
    t.textContent = msg; t.className = `toast ver${error ? ' error' : ''}`;
    clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'toast'; }, 3500);
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  const htxt = (h) => `${String(r2(h)).replace('.', ',')} h`;
  const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  const corto = (f) => (f ? new Date(`${f.slice(0, 10)}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' }).replace('.', '') : '');
  const ESTADO = { hecha: ['Hecha', 've', '#5cc07a'], curso: ['En curso', 'az', '#4aa3f0'], sin: ['Sin asignar', 'am', '#e6a740'], espera: ['Espera material', 'ro', '#ef6b6b'], nada: ['Sin empezar', 'gris', '#4a4a4a'] };
  const MAT = { recibido: ['Recibido', 've'], stock: ['En stock', 've'], pedido: ['Pedido', 'az'], falta: ['Falta pedir', 'am'], revisar: ['Por revisar', 'gris'], incidencia: ['Incidencia', 'ro'] };

  const est = { d: null, res: null, filtro: 'todas', abiertas: new Set(), otId: null, ot: null, tab: 'tareas', ctx: {} };

  async function resumen() {
    if (!est.ctx.obras) return null;
    try { est.res = await api('GET', '/api/movil/obras/resumen'); } catch { /* sin red */ }
    return est.res;
  }

  /* ---------- lista de obras ---------- */
  async function cargarObras() {
    const caja = $('#v-obras');
    if (!est.d) poner(caja, el('p', { class: 'md-vacio' }, 'Cargando…'));
    est.d = await api('GET', '/api/movil/obras');
    pintarObras();
  }
  const FILTROS = [['todas', 'Todas'], ['riesgo', 'Justas'], ['fuera', 'Fuera de casa'], ['taller', 'Taller'], ['obra', 'En obra'], ['sin', 'Sin asignar'], ['incid', 'Incidencias']];
  function pasa(p) {
    const f = est.filtro;
    return f === 'todas' || (f === 'riesgo' && p.riesgo) || (f === 'fuera' && p.fuera?.length) || (f === 'taller' && p.en_taller) || (f === 'obra' && p.en_obra) || (f === 'sin' && p.sin_planificar > 0) || (f === 'incid' && p.incidencias);
  }
  function pintarObras() {
    const d = est.d; const caja = $('#v-obras');
    const lista = d.obras.filter(pasa);
    poner(caja,
      el('div', { class: 'eq-destinos' }, FILTROS.map(([k, t]) => el('button', { type: 'button', class: `eq-dest${est.filtro === k ? ' on' : ''}`, onclick: () => { est.filtro = k; pintarObras(); } }, t))),
      d.todas ? null : el('small', { class: 'eq-area' }, 'Las obras con trabajo de tu área'),
      lista.length ? lista.map(tarjeta) : el('p', { class: 'md-vacio' }, 'Nada con este filtro.'),
      el('div', { class: 'ob-pie' },
        el('button', { type: 'button', class: 'ghost', onclick: () => window.midiaMas.mostrar('estado') }, '🚦 Fases de cada proyecto'),
        // con pestaña Almacén, «Dónde está cada cosa» vive allí
        document.querySelector('.md-tabs button[data-vista="almacen"]') ? null : el('button', { type: 'button', class: 'ghost', onclick: () => window.midiaMas.mostrar('donde') }, '📍 Todo lo que está fuera')));
  }
  function tarjeta(p) {
    const abierta = est.abiertas.has(p.id);
    const abiertasOT = p.ots.filter((o) => o.estado !== 'hecha');
    const n = (e) => p.ots.filter((o) => o.estado === e).length;
    const res = [`${p.ots.length} OT`, n('hecha') ? `${n('hecha')} hecha${n('hecha') > 1 ? 's' : ''}` : null, n('curso') ? `${n('curso')} en curso` : null,
      n('sin') ? `${n('sin')} sin asignar` : null, n('espera') ? `${n('espera')} espera material` : null, p.horas_abiertas ? `${htxt(p.horas_abiertas)} pendientes` : null].filter(Boolean).join(' · ');
    return el('section', { class: `sv-card ob-card${p.riesgo ? ' ro' : ''}` },
      el('button', { type: 'button', class: 'ob-cab', 'aria-expanded': String(abierta), onclick: () => { if (abierta) est.abiertas.delete(p.id); else est.abiertas.add(p.id); pintarObras(); } },
        el('div', { class: 'sv-cab' }, el('span', { class: 'ob-nom' }, el('b', {}, p.alias), el('small', {}, [p.codigo, p.lugar || p.cliente].filter(Boolean).join(' · '))),
          p.entrega && abiertasOT.length ? el('span', { class: `eq-chip ${p.riesgo ? 'ro' : 'gris'}` }, `${corto(p.entrega)}${p.riesgo ? ' · justa' : ''}`) : null),
        p.prio ? el('div', { class: `ob-prio ${p.prio.nivel}` }, el('b', {}, `${p.prio.icono} ${p.prio.nombre}`), p.prio.motivos.length ? el('small', {}, p.prio.motivos.join(' · ')) : null) : null,
        el('div', { class: 'ob-barra' }, p.ots.map((o) => el('i', { style: { background: ESTADO[o.estado][2] }, title: `${o.codigo} · ${ESTADO[o.estado][0]}` }))),
        el('small', {}, res),
        p.freno ? el('small', { class: 'ob-freno' }, `Freno: ${p.freno.texto}${p.freno.quien ? ` · ${p.freno.quien}` : ''}`) : null,
        p.fuera?.length ? el('small', { class: `ob-fuera${p.fuera.some((x) => x.retraso) ? ' tarde' : ''}` }, `Fuera de casa: ${p.fuera.map((x) => `${x.ot} ${x.texto}`).join(' · ')}`) : null),
      est.d.puede_ajustar && p.prio ? el('button', { type: 'button', class: 'ghost ob-ajustar', onclick: () => ajustar(p) }, '⭐ Ajustar prioridad') : null,
      abierta ? el('div', { class: 'ob-ots' }, p.ots.map((o) => el('button', { type: 'button', class: 'ob-ot', onclick: () => abrirOT(o.id) },
        el('span', { class: 'eq-raya', style: { background: o.color } }),
        el('span', { class: 'eq-obra-txt' }, el('b', {}, `${o.codigo} ${o.titulo}`),
          el('small', {}, [o.entrega ? `entrega ${corto(o.entrega)}` : null, o.sin_planificar ? `${htxt(o.sin_planificar)} sin día` : null, o.externas ? `${o.externas} fuera` : null, o.incidencias ? `⚠ ${o.incidencias} incidencia${o.incidencias > 1 ? 's' : ''}` : null].filter(Boolean).join(' · '))),
        el('span', { class: `eq-chip ${o.riesgo && o.estado !== 'hecha' ? 'ro' : ESTADO[o.estado][1]}` }, o.riesgo && o.estado !== 'hecha' ? 'Justa' : ESTADO[o.estado][0])))) : null);
  }

  /* ---------- ⭐ ajustar la prioridad (Operaciones y Dirección) ---------- */
  async function ajustar(p) {
    const dlg = $('#eq-hoja');
    const r = await api('GET', `/api/proyectos/${p.id}/prioridad`).catch((e) => { toast(e.message, true); return null; });
    if (!r?.prioridad) return;
    const x = r.prioridad; const ds = x.desglose;
    const st = { ajuste: x.ajuste?.tipo || '', motivo: x.ajuste?.motivo || '', hasta: x.ajuste?.hasta || '', bloquea: !!x.marcas.bloquea, nota: x.marcas.bloquea_nota || '', pen: !!x.marcas.penalizacion };
    const cuerpo = el('div', { class: 'eq-hoja-cuerpo' });
    const OPS = [['', 'Calculada'], ['+1', '▲ Subir un nivel'], ['-1', '▼ Bajar un nivel'], ['urgente', '🔴 Urgente'], ['alta', '🟠 Alta'], ['normal', '🔵 Normal'], ['baja', '⚪ Baja']];
    const fila = (t, pts, det) => el('div', { class: 'ob-des' }, el('span', {}, t), el('small', {}, det || ''), el('b', {}, `${pts}`));
    function pintar() {
      const motivo = el('textarea', { rows: 2, placeholder: 'Motivo (obligatorio si la cambias a mano)' }); motivo.value = st.motivo; motivo.oninput = () => { st.motivo = motivo.value; };
      const hasta = el('input', { type: 'date', value: st.hasta, onchange: (ev) => { st.hasta = ev.target.value; } });
      const nota = el('input', { type: 'text', placeholder: '¿A quién o qué bloquea?', value: st.nota, oninput: (ev) => { st.nota = ev.target.value; } });
      poner(cuerpo,
        el('div', { class: 'eq-h-tit' }, el('h3', {}, `⭐ Prioridad · ${p.alias}`), el('small', {}, `Calculada: ${x.calculado} (${x.puntos} puntos) · ahora: ${x.icono} ${x.nombre}`)),
        el('div', { class: 'ob-desglose' },
          fila('Margen hasta la entrega', ds.margen.puntos, ds.margen.entrega ? `${ds.margen.margen ?? '—'} días de margen` : 'sin entrega'),
          fila('Bloquea a otros', ds.bloquea.puntos, [ds.bloquea.marca ? 'marcado' : null, ds.bloquea.reservado ? `${ds.bloquea.reservado} reservado` : null].filter(Boolean).join(' · ')),
          fila('Cliente u obra clave', ds.cliente.puntos, ds.cliente.penalizacion ? 'penalización' : ds.cliente.prioritario ? 'cliente prioritario' : ''),
          fila('Importe por ejecutar', ds.importe.puntos, ds.importe.pendiente != null ? `${Math.round(ds.importe.pendiente / 1000)} k€` : '')),
        el('b', { class: 'eq-h-sub' }, 'Ajuste a mano'),
        el('div', { class: 'eq-h-chips' }, OPS.map(([k, t]) => el('button', { type: 'button', class: `eq-dia${st.ajuste === k ? ' on' : ''}`, onclick: () => { st.ajuste = k; pintar(); } }, t))),
        st.ajuste ? [motivo, el('label', { class: 'eq-opc' }, 'Hasta (opcional) ', hasta)] : null,
        el('label', { class: 'eq-opc' }, el('input', { type: 'checkbox', checked: st.bloquea, onchange: (ev) => { st.bloquea = ev.target.checked; pintar(); } }), ' Obra esperándonos / otros gremios detrás'),
        st.bloquea ? nota : null,
        el('label', { class: 'eq-opc' }, el('input', { type: 'checkbox', checked: st.pen, onchange: (ev) => { st.pen = ev.target.checked; } }), ' Penalización por retraso en el contrato'),
        el('div', { class: 'eq-h-acc' },
          el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
          el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
            ev.target.disabled = true;
            try {
              const r2 = await api('PUT', `/api/proyectos/${p.id}/prioridad`, { ajuste: st.ajuste || null, motivo: st.motivo, hasta: st.hasta || null, bloquea: st.bloquea, bloquea_nota: st.nota, penalizacion: st.pen });
              toast(`⭐ ${r2.prioridad.icono} ${r2.prioridad.nombre}`); dlg.close(); cargarObras();
            } catch (e) { toast(e.message, true); ev.target.disabled = false; }
          } }, 'Guardar')));
    }
    poner(dlg, el('div', { class: 'md-menu-asa', 'aria-hidden': 'true' }), cuerpo);
    pintar();
    if (!dlg.open) dlg.showModal();
  }

  /* ---------- dentro de una OT ---------- */
  function abrirOT(id) { est.otId = id; est.tab = 'tareas'; window.midiaMas.mostrar('ot'); }
  async function cargarOT() {
    const caja = $('#v-ot');
    poner(caja, el('p', { class: 'md-vacio' }, 'Cargando…'));
    est.ot = await api('GET', `/api/movil/ot/${est.otId}`);
    est.planos = null;
    pintarOT();
  }
  function pintarOT() {
    const d = est.ot; const o = d.ot; const caja = $('#v-ot');
    const incid = d.material.reduce((s, m) => s + m.incidencias.length, 0);
    const tabs = [['tareas', `Tareas · ${d.tareas.length}`], ['material', `Material${d.material.length ? ` · ${d.material.length}` : ''}${incid ? ' ⚠' : ''}`], ['planos', 'Planos'], ['medidas', `Medidas${d.medidas.length ? ` · ${d.medidas.length}` : ''}`]];
    poner(caja,
      el('button', { type: 'button', class: 'ob-volver', onclick: () => window.midiaMas.mostrar('obras') }, `‹ ${o.alias || 'Obras'}`),
      el('div', { class: 'eq-h-tit' }, el('span', { class: 'eq-cod', style: { background: o.color } }, o.codigo), el('h3', {}, o.titulo),
        el('small', {}, [o.entrega ? `Entrega ${corto(o.entrega)}` : null, o.proyecto].filter(Boolean).join(' · ')),
        o.direccion ? el('small', {}, o.direccion, ' · ', el('a', { href: `https://maps.google.com/?q=${encodeURIComponent(o.direccion)}`, target: '_blank', rel: 'noopener' }, 'mapa')) : null),
      d.riesgo ? el('p', { class: 'eq-aviso ro' }, `⚠ ${d.riesgo}`) : null,
      el('div', { class: 'eq-seg eq-seg-ancho ob-tabs', role: 'tablist' }, tabs.map(([k, t]) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(est.tab === k), class: est.tab === k ? 'activo' : '', onclick: () => { est.tab = k; pintarOT(); } }, t))),
      est.tab === 'tareas' ? pintarTareas() : est.tab === 'material' ? pintarMaterial() : est.tab === 'planos' ? pintarPlanos() : pintarMedidas());
  }
  function pintarTareas() {
    const d = est.ot;
    return el('ol', { class: 'ob-cadena' }, d.tareas.map((t) => {
      const hecha = t.estado === 'hecha';
      const planif = t.tramos.length && !t.pendientes_h;
      const clase = hecha ? 'hecha' : t.externo ? 'externo' : t.pendientes_h > 0 ? 'sin' : planif ? 'plan' : '';
      const cuando = t.tramos.filter((x) => !x.cierre).slice(0, 3).map((x) => `${corto(x.fecha)} ${hhmm(x.hora_inicio)} · ${x.personas.join(', ') || 'sin nadie'}${x.maquinas.length ? ` · ${x.maquinas.join(', ')}` : ''}`);
      return el('li', { class: `ob-paso ${clase}` },
        el('span', { class: 'ob-punto', 'aria-hidden': 'true' }, hecha ? '✓' : ''),
        el('div', { class: 'ob-paso-txt' },
          el('b', {}, `${t.codigo || ''} ${t.nombre}`),
          el('small', {}, hecha ? `Hecha · ${htxt(t.duracion_h)}` : t.externo ? `Externo · ${t.externo}${t.ext_estado ? ` · ${t.ext_estado.replace('_', ' ')}` : ''}${t.ext_fin ? ` · vuelve ${corto(t.ext_fin)}` : ''}`
            : `${htxt(t.duracion_h)} · ${t.area || ''}${t.pendientes_h > 0 ? ` · ${htxt(t.pendientes_h)} sin día` : ''}`),
          cuando.map((c) => el('small', { class: 'ob-cuando' }, c)),
          !hecha && t.listo ? el('ul', { class: 'lst-q' }, t.listo.items.map((x) => el('li', { class: x.ok ? 'si' : 'no' }, x.texto, x.aviso ? el('small', {}, x.aviso) : null))) : null,
          t.herramientas.length ? el('div', { class: 'eq-h-chips' }, t.herramientas.map((h) => el('span', { class: 'eq-chip gris' }, h))) : null,
          !hecha && !t.externo && t.pendientes_h > 0 && t.mio && d.puede_asignar
            ? el('button', { type: 'button', class: 'primario ob-asig', onclick: () => window.midiaEquipo?.asignarTarea(t.id).then(() => cargarOT()).catch((e) => toast(e.message, true)) }, 'Asignar') : null));
    }));
  }
  function pintarMaterial() {
    const d = est.ot;
    if (!d.material.length) return el('p', { class: 'md-vacio' }, 'Esta OT no tiene material asignado a sus tareas.');
    return el('div', { class: 'eq-lista' }, d.material.map((m) => el('div', { class: `sv-card${m.incidencias.length ? ' am' : ''}` },
      el('div', { class: 'sv-cab' }, el('b', {}, m.descripcion), el('span', { class: `eq-chip ${MAT[m.estado][1]}` }, MAT[m.estado][0])),
      el('small', {}, [`${String(r2(m.cantidad)).replace('.', ',')} ${m.unidad || ''}`, m.tareas ? `para ${m.tareas}` : null, m.estado === 'pedido' && m.llega ? `llega ${corto(m.llega)}` : null, m.num_pedido ? `pedido ${m.num_pedido}` : null].filter(Boolean).join(' · ')),
      m.incidencias.map((i) => incidencia(i)))));
  }
  function incidencia(i) {
    const nota = el('textarea', { rows: 2, placeholder: 'Cómo se ha resuelto' });
    const rapido = (t) => el('button', { type: 'button', class: 'eq-dest', onclick: () => { nota.value = t; nota.focus(); } }, t);
    return el('div', { class: 'ob-incid' },
      el('b', {}, `⚠ ${i.codigo || 'Incidencia'}`), el('small', {}, `${i.texto || ''}${i.por ? ` · ${i.por}` : ''}`),
      est.ot.puede_resolver ? [
        el('div', { class: 'eq-destinos' }, rapido('Cambiado por otro material'), rapido('La cantidad que hay basta'), rapido('Comprado en local')),
        nota,
        el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
          ev.target.disabled = true;
          try { await api('POST', `/api/movil/incidencias/${i.id}/resolver`, { nota: nota.value }); toast('✔ Incidencia resuelta'); cargarOT(); resumen().then(() => window.midiaNav?.pintarHoy()); }
          catch (e) { toast(e.message, true); ev.target.disabled = false; }
        } }, '✔ Resolver')] : null);
  }
  function pintarPlanos() {
    const caja = el('div', { class: 'eq-lista' }, el('p', { class: 'md-vacio' }, 'Cargando…'));
    const pinta = () => {
      const ps = est.planos || [];
      poner(caja, ps.length ? ps.map((p) => el('button', { type: 'button', class: 'pl-fila', onclick: () => window.midiaPlanos?.abrir({ id: null, planos: ps }, p) },
        el('span', { class: 'pl-mini' }, el('img', { src: `/api/mi-dia/planos/rev/${p.rev_id}/pag/1`, alt: '', loading: 'lazy' })),
        el('span', { class: 'pl-fila-txt' }, el('b', {}, [p.codigo, p.titulo].filter(Boolean).join(' · ')), el('small', {}, `Rev. ${p.rev_txt}${p.paginas > 1 ? ` · ${p.paginas} págs.` : ''}`))))
        : el('p', { class: 'md-vacio' }, 'Esta OT no tiene planos.'));
    };
    if (est.planos) pinta();
    else api('GET', `/api/planos?orden_id=${est.otId}`).then((r) => {
      est.planos = (r.planos || []).filter((p) => p.revisiones?.length).map((p) => ({ ...p, rev_id: p.revisiones[0].id, rev_txt: p.revisiones[0].rev_txt, paginas: p.revisiones[0].paginas, visto: true }));
      pinta();
    }).catch((e) => poner(caja, el('p', { class: 'md-vacio' }, e.message)));
    return caja;
  }
  function pintarMedidas() {
    const d = est.ot;
    return el('div', { class: 'eq-lista' },
      el('button', { type: 'button', class: 'eq-wa ob-medir', onclick: medir }, '📐 Añadir medidas de obra'),
      el('p', { class: 'ayuda' }, 'Foto del hueco con las cotas encima (✏ Acotar) y las medidas en el texto. Se guarda en esta OT.'),
      d.medidas.map((m) => el('div', { class: 'sv-card' },
        el('div', { class: 'sv-cab' }, el('b', {}, m.autor || ''), el('small', {}, new Date(m.creado).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))),
        m.texto ? el('small', { class: 'ob-medida-txt' }, m.texto) : null,
        m.archivos.length ? el('div', { class: 'ob-fotos' }, m.archivos.map((a) => el('a', { href: `/api/archivos/${a.id}`, target: '_blank', rel: 'noopener' }, /^image\//.test(a.tipo || 'image/') ? el('img', { src: `/api/archivos/${a.id}`, alt: 'medida', loading: 'lazy' }) : el('span', { class: 'md-mini pdf' }, 'PDF')))) : null)));
  }
  function medir() {
    const o = est.ot.ot;
    window.midiaMas.mostrar('capturar');
    window.midiaMas.categoria('medidas');
    window.midiaMas.ot?.(o.proyecto_id, o.id);
    window.midiaMas.texto?.(`Medidas ${o.codigo} ${o.titulo}: `);
  }

  function cargar(vista) {
    if (vista === 'obras') return cargarObras();
    if (vista === 'ot') return est.otId ? cargarOT() : cargarObras();
    return null;
  }
  function iniciar(ctx) { est.ctx = ctx || {}; return resumen(); }
  window.midiaObras = { iniciar, resumen, ultimo: () => est.res, cargar, abrirOT, filtrar: (f) => { est.filtro = f; } };
})();
