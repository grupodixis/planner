/* Planéalo · Presupuestos v2 (diseño: claude/diseno-presupuestos-v2.md).
   Cuatro piezas: banco de conceptos → capítulos y partidas → mediciones → descomposición. Sin IA: se compone a
   mano, línea a línea. Tres números no se teclean nunca y salen en verde: la medición (suma de las mediciones),
   el precio unitario (suma de la descomposición) y el importe. */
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
  const aviso = (m, e) => window.s360.aviso(m, e);
  const nf = (n, d = 2) => (n == null ? '' : Number(n).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const num = (n, d = 3) => (n == null ? '' : Number(n).toLocaleString('es-ES', { maximumFractionDigits: d }));
  const eur = (n) => (n == null ? '—' : `${nf(n)} €`);
  const leer = (v) => { const t = String(v ?? '').trim().replace(/\./g, '').replace(',', '.'); return t === '' ? null : (Number.isFinite(Number(t)) ? Number(t) : null); };
  const est = { vista: 'lista', p: null, partida: null, banco: null, compuesto: null };
  const ETIQ = { material: 'mat', mano_obra: 'm.o.', maquinaria: 'maq', auxiliar: 'aux', subcontrata: 'subc', compuesto: 'compuesto', otro: 'otro' };
  // familias del banco: sugeridas, pero el campo es libre (se puede escribir otra)
  const FAMILIAS = ['Barandillas', 'Escaleras', 'Puertas y portones', 'Rejas y cerramientos', 'Estructura de obra', 'Pérgolas y cubiertas', 'Acabados y tratamientos', 'Varios'];

  const abierto = () => est.p?.estado === 'preparacion';

  /* campo editable que guarda al salir o con Enter */
  function campo(valor, guardar, opc = {}) {
    const n = el(opc.multilinea ? 'textarea' : 'input', { value: valor ?? '', class: opc.class || '', placeholder: opc.placeholder || '', inputmode: opc.inputmode || null, rows: opc.rows || null, 'aria-label': opc['aria-label'] || null, disabled: opc.disabled || false });
    let ant = String(valor ?? '');
    const salvar = async () => { if (n.value === ant) return; ant = n.value; try { await guardar(n.value); } catch (e) { aviso(e.message, true); } };
    n.addEventListener('blur', salvar);
    if (!opc.multilinea) n.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); n.blur(); } });
    return n;
  }
  const guardar = async (metodo, url, cuerpo, msg) => {
    const r = await api(metodo, url, cuerpo);
    if (msg) aviso(msg);
    return r;
  };

  /* ---------- selector de ficha (cliente / obra): las del sistema, no una copia ----------
     Busca entre las fichas que ya existen y deja crear la que falte sin salir del presupuesto. La ficha
     completa (CIF, dirección fiscal, contactos) se termina en su pantalla, con el enlace de al lado. */
  function fichaCampo(o) {
    if (o.id) {
      return el('label', { class: 'p2-ficha' }, el('span', {}, o.etiqueta),
        el('div', { class: 'p2-ficha-v' },
          o.href ? el('a', { href: o.href, title: `${o.nombre}${o.sub ? ` · ${o.sub}` : ''} — abrir su ficha` }, o.nombre) : el('b', { title: o.nombre }, o.nombre),
          o.sub ? el('small', { title: o.sub }, o.sub) : null,
          o.abierto ? el('button', { class: 'ghost mini', title: `Cambiar de ${o.etiqueta.toLowerCase()}`, onclick: o.quitar }, '✕') : null));
    }
    if (!o.abierto) return el('label', { class: 'p2-ficha' }, el('span', {}, o.etiqueta), el('div', { class: 'p2-ficha-v' }, el('small', {}, '—')));
    const inp = el('input', { placeholder: o.placeholder, class: 'p2-busca', 'aria-label': `Buscar ${o.etiqueta.toLowerCase()}` });
    const lista = el('div', { class: 'p2-sug' });
    let t = null;
    const pintar = (r, q) => lista.replaceChildren(
      ...r.map((x) => { const [a, b] = o.fila(x); return el('button', { type: 'button', class: 'p2-sug-it', onclick: () => o.poner(x) }, el('span', {}, a), b ? el('small', {}, ` ${b}`) : null); }),
      el('div', { class: 'p2-mano' },
        !r.length ? el('small', { class: 'ayuda' }, 'No hay ninguna con ese nombre. ') : null,
        el('button', { type: 'button', class: 'ghost mini', onclick: () => o.crear(q) }, `➕ Nueva ${o.etiqueta.toLowerCase()}${q ? `: «${q}»` : ''}`)));
    inp.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        const q = inp.value.trim();
        if (!q) { lista.replaceChildren(); return; }
        pintar(await api('GET', `${o.url}?q=${encodeURIComponent(q)}`).catch(() => []), q);
      }, 250);
    });
    return el('label', { class: 'p2-ficha' }, el('span', {}, o.etiqueta), el('div', { class: 'p2-buscador' }, inp, lista));
  }

  /* ---------- lista de presupuestos ---------- */
  async function verLista() {
    est.vista = 'lista'; est.p = null; est.partida = null;
    const ps = await api('GET', '/api/p2/presupuestos');
    $('#p2-panel').replaceChildren(
      el('div', { class: 'p2-barra' },
        el('h2', {}, 'Presupuestos v2'),
        el('button', { class: 'ghost', onclick: verBanco }, '📚 Banco de conceptos'),
        el('button', { class: 'primario', onclick: nuevo }, '+ Nuevo presupuesto')),
      el('p', { class: 'ayuda' }, 'Módulo nuevo, al lado del actual: capítulos y partidas, mediciones con uds × largo × ancho × alto, y descomposición con los conceptos del banco. Los presupuestos de siempre siguen en su pantalla.'),
      ps.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Código'), el('th', {}, 'Título'), el('th', {}, 'Cliente'), el('th', {}, 'Obra'), el('th', {}, 'Estado'), el('th', {}))),
        el('tbody', {}, ps.map((p) => el('tr', { class: 'p2-fila', onclick: () => abrir(p.id) },
          el('td', {}, p.codigo), el('td', {}, el('b', {}, p.titulo)), el('td', {}, p.cliente || el('small', { class: 'ayuda' }, 'sin cliente')),
          el('td', {}, p.obra ? el('span', {}, p.obra, p.obra_localidad ? el('small', {}, ` · ${p.obra_localidad}`) : null) : el('small', { class: 'ayuda' }, 'sin obra')),
          el('td', {}, el('span', { class: `p2-chip ${p.estado}` }, p.estado)),
          el('td', { class: 'n' }, el('button', { class: 'ghost mini', onclick: (ev) => { ev.stopPropagation(); abrir(p.id); } }, 'Abrir →')))))))
        : el('p', { class: 'ayuda' }, 'Todavía no hay ninguno. Pulsa «Nuevo presupuesto».'));
  }

  async function nuevo() {
    const t = prompt('Título del presupuesto'); if (!t) return;
    const p = await guardar('POST', '/api/p2/presupuestos', { titulo: t }, 'Presupuesto creado');
    est.p = p; verPresupuesto();
  }

  /* Alta rápida: lo mínimo para no parar el presupuesto. El resto de la ficha se termina en su pantalla. */
  async function nuevoCliente(q) {
    const nombre = prompt('Nombre o razón social del cliente', q || ''); if (!nombre) return;
    const cif = prompt('CIF / NIF (puedes dejarlo vacío y completarlo luego)', '') || null;
    try {
      const c = await guardar('POST', '/api/p2/clientes', { nombre, cif }, `Cliente «${c0(nombre)}» creado`);
      est.p = await guardar('PUT', `/api/p2/presupuestos/${est.p.id}`, { cliente_id: c.id });
      verPresupuesto();
    } catch (e) { aviso(e.message, true); }
  }
  async function nuevaObra(q) {
    const direccion = prompt('Dirección de la obra (es lo que la identifica)', q || ''); if (!direccion) return;
    const nombre = prompt('Nombre con el que la llamáis', q && q !== direccion ? q : direccion.split(',')[0].trim()) || null;
    const localidad = prompt('Localidad', '') || null;
    try {
      const o = await guardar('POST', '/api/p2/obras', { nombre, direccion, localidad }, 'Obra creada');
      est.p = await guardar('PUT', `/api/p2/presupuestos/${est.p.id}`, { obra_id: o.id, obra: o.nombre });
      verPresupuesto();
    } catch (e) { aviso(e.message, true); }
  }
  const c0 = (x) => String(x).slice(0, 60);

  async function abrir(id) {
    est.p = await api('GET', `/api/p2/presupuestos/${id}`); est.partida = null; verPresupuesto();
  }
  const recargar = async () => { est.p = await api('GET', `/api/p2/presupuestos/${est.p.id}`); };

  /* ---------- el presupuesto: árbol de capítulos y partidas ---------- */
  function verPresupuesto() {
    est.vista = 'presupuesto'; const p = est.p;
    const put = (b, msg) => guardar('PUT', `/api/p2/presupuestos/${p.id}`, b, msg).then((r) => { est.p = r; verPresupuesto(); });
    const filas = [];
    for (const c of p.capitulos) {
      filas.push(el('tr', { class: 'p2-cap' },
        el('td', {}, campo(c.codigo || '', (v) => guardar('PUT', `/api/p2/capitulos/${c.id}`, { codigo: v }).then((r) => { est.p = r; verPresupuesto(); }), { class: 'p2-cod', disabled: !abierto() })),
        el('td', { colspan: 3 }, campo(c.nombre, (v) => guardar('PUT', `/api/p2/capitulos/${c.id}`, { nombre: v }).then((r) => { est.p = r; verPresupuesto(); }), { class: 'p2-nom', disabled: !abierto() })),
        el('td', { class: 'n' }, el('b', {}, eur(c.venta))),
        el('td', { class: 'n' }, abierto() ? el('button', { class: 'ghost mini', title: 'Añadir una partida a este capítulo', onclick: () => nuevaPartida(c.id) }, '+ partida') : null,
          abierto() ? el('button', { class: 'ghost mini peligro', onclick: () => borrarCap(c) }, '✕') : null)));
      for (const pa of c.partidas) {
        filas.push(el('tr', { class: 'p2-fila', onclick: () => verPartida(pa.id) },
          el('td', {}, pa.codigo || ''),
          el('td', {}, el('b', {}, pa.resumen), pa.sin_precio ? el('small', { class: 'p2-rojo' }, ` ⚠ ${pa.sin_precio} sin precio`) : null),
          el('td', { class: 'n' }, `${num(pa.medicion)} ${pa.unidad}`),
          el('td', { class: 'n' }, eur(pa.venta_ud)),
          el('td', { class: 'n' }, eur(pa.venta)),
          el('td', { class: 'n' }, el('button', { class: 'ghost mini', onclick: (ev) => { ev.stopPropagation(); verPartida(pa.id); } }, '→'))));
      }
    }
    $('#p2-panel').replaceChildren(
      el('div', { class: 'p2-barra' },
        el('button', { class: 'ghost', onclick: verLista }, '← Presupuestos'),
        el('h2', {}, `${p.codigo} · `, campo(p.titulo, (v) => put({ titulo: v }, 'Guardado'), { class: 'p2-titulo', disabled: !abierto() })),
        el('button', { class: 'ghost', onclick: verBanco }, '📚 Banco')),
      el('div', { class: 'p2-cab p2-cab-ficha' },
        fichaCampo({
          etiqueta: 'Cliente', abierto: abierto(), id: p.cliente_id, nombre: p.cliente,
          sub: [p.cliente_cif, p.cliente_localidad].filter(Boolean).join(' · '),
          href: p.cliente_id ? `/clientes.html?id=${p.cliente_id}` : null,
          url: '/api/p2/clientes', placeholder: 'Buscar cliente por nombre o CIF…',
          fila: (c) => [c.nombre, [c.cif, c.localidad].filter(Boolean).join(' · ') + (c.activo === false ? ' · de baja' : '')],
          poner: (c) => put({ cliente_id: c.id }, `Cliente: ${c.nombre}`),
          quitar: () => put({ cliente_id: null }, 'Cliente quitado'),
          crear: nuevoCliente,
        }),
        fichaCampo({
          etiqueta: 'Obra', abierto: abierto(), id: p.obra_id, nombre: p.obra_nombre || p.obra,
          sub: [p.obra_direccion, p.obra_localidad].filter(Boolean).join(' · '),
          href: p.obra_id ? `/obras.html?id=${p.obra_id}` : null,
          url: '/api/p2/obras', placeholder: 'Buscar obra por nombre o dirección…',
          fila: (o) => [o.nombre, [o.direccion, o.localidad].filter(Boolean).join(' · ')],
          poner: (o) => put({ obra_id: o.id, obra: o.nombre }, `Obra: ${o.nombre}`),
          quitar: () => put({ obra_id: null }, 'Obra quitada'),
          crear: nuevaObra,
        }),
        p.cliente_id ? el('label', {}, el('span', {}, 'Contacto'),
          el('select', { disabled: !abierto(), onchange: (ev) => put({ contacto_id: ev.target.value || null }, 'Contacto guardado') },
            el('option', { value: '', selected: !p.contacto_id }, p.contactos.length ? '— sin contacto —' : 'sin contactos en la ficha'),
            (p.contactos || []).map((k) => el('option', { value: k.id, selected: k.id === p.contacto_id }, `${k.nombre}${k.papel ? ` · ${k.papel}` : ''}`)))) : null,
        el('label', {}, el('span', {}, 'Gastos generales %'), campo(nf(p.gg_pct), (v) => put({ gg_pct: leer(v) }), { class: 'p2-num', inputmode: 'decimal', disabled: !abierto() })),
        el('label', {}, el('span', {}, 'Beneficio %'), campo(nf(p.bi_pct), (v) => put({ bi_pct: leer(v) }), { class: 'p2-num', inputmode: 'decimal', disabled: !abierto() })),
        el('label', {}, el('span', {}, 'IVA %'), campo(nf(p.iva_pct), (v) => put({ iva_pct: leer(v) }), { class: 'p2-num', inputmode: 'decimal', disabled: !abierto() })),
        el('label', {}, el('span', {}, 'Estado'),
          el('select', { disabled: false, onchange: (ev) => put({ estado: ev.target.value }, 'Estado guardado') },
            ['preparacion', 'enviado', 'aceptado', 'perdido'].map((e) => el('option', { value: e, selected: e === p.estado }, e))))),
      el('div', { class: 'p2-kpis' },
        kpi('Coste', eur(p.coste), 'lo que cuesta hacerlo'),
        kpi('Venta', eur(p.venta), `con ${nf(p.gg_pct + p.bi_pct, 1)} % de GG + beneficio`),
        kpi('IVA', eur(p.iva), `${nf(p.iva_pct, 0)} %`),
        kpi('Total', eur(p.total), `${p.partidas} partida(s)`),
        p.sin_precio ? kpi('Sin precio', `${p.sin_precio} línea(s)`, 'suman 0 € al coste', 'p2-rojo') : null),
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Cód.'), el('th', {}, 'Capítulo / partida'), el('th', { class: 'n' }, 'Medición'), el('th', { class: 'n' }, 'Venta / ud'), el('th', { class: 'n' }, 'Importe'), el('th', {}))),
        el('tbody', {}, filas.length ? filas : el('tr', {}, el('td', { colspan: 6, class: 'ayuda' }, 'Empieza por un capítulo.')))),
      ),
      abierto() ? el('div', { class: 'p2-acc' }, el('button', { class: 'ghost', onclick: nuevoCap }, '+ Capítulo')) : null);
  }
  const kpi = (t, v, s, clase) => el('div', { class: 'p2-kpi' }, el('small', {}, t), el('b', { class: clase || '' }, v), el('small', {}, s));
  const nuevoCap = async () => { const n = prompt('Nombre del capítulo', 'Cerrajería'); if (!n) return; est.p = await guardar('POST', `/api/p2/presupuestos/${est.p.id}/capitulos`, { nombre: n }, 'Capítulo añadido'); verPresupuesto(); };
  const borrarCap = async (c) => { if (!confirm(`¿Borrar el capítulo «${c.nombre}» y sus partidas?`)) return; est.p = await guardar('DELETE', `/api/p2/capitulos/${c.id}`, null, 'Capítulo borrado'); verPresupuesto(); };
  async function nuevaPartida(capId) {
    const r = prompt('Resumen de la partida'); if (!r) return;
    const res = await guardar('POST', `/api/p2/capitulos/${capId}/partidas`, { resumen: r }, 'Partida añadida');
    est.p = res; verPartida(res.partida_nueva);
  }

  /* ---------- la partida: mediciones y descomposición ---------- */
  function partidaDe(id) { for (const c of est.p.capitulos) { const pa = c.partidas.find((x) => x.id === id); if (pa) return pa; } return null; }
  function verPartida(id) {
    est.vista = 'partida'; est.partida = id;
    const pa = partidaDe(id); if (!pa) return verPresupuesto();
    const put = (b, msg) => guardar('PUT', `/api/p2/partidas/${pa.id}`, b, msg).then((r) => { est.p = r; verPartida(id); });
    const tras = (r) => { est.p = r; verPartida(id); };
    $('#p2-panel').replaceChildren(
      el('div', { class: 'p2-barra' },
        el('button', { class: 'ghost', onclick: verPresupuesto }, '← Volver al presupuesto'),
        el('h2', {}, `${pa.codigo || ''} · ${pa.resumen}`)),
      el('div', { class: 'p2-cab' },
        el('label', {}, el('span', {}, 'Código'), campo(pa.codigo || '', (v) => put({ codigo: v }), { class: 'p2-cod', disabled: !abierto() })),
        el('label', { class: 'ancho' }, el('span', {}, 'Resumen'), campo(pa.resumen, (v) => put({ resumen: v }), { disabled: !abierto() })),
        el('label', {}, el('span', {}, 'Unidad'), campo(pa.unidad, (v) => put({ unidad: v }), { class: 'p2-cod', disabled: !abierto() })),
        calc('Medición', `${num(pa.medicion)} ${pa.unidad}`, 'suma de las mediciones'),
        calc('Precio unitario', eur(pa.precio_ud), 'suma de la descomposición'),
        calc('Importe', eur(pa.coste), 'precio × medición'),
        pa.kg_ud ? calc('Peso', `${num(pa.kg, 2)} kg`, `${num(pa.kg_ud, 3)} kg por ${pa.unidad}`) : null),
      el('label', { class: 'p2-texto' }, el('span', {}, 'Texto para el cliente'),
        campo(pa.texto || '', (v) => put({ texto: v }, 'Texto guardado'), { multilinea: true, rows: 3, disabled: !abierto(), placeholder: 'Barandilla de escalera formada por… Incluye transporte y montaje.' })),
      bloqueMediciones(pa, tras),
      bloqueDescomposicion(pa, tras),
      abierto() ? el('div', { class: 'p2-acc' },
        el('button', { class: 'ghost', onclick: () => alBanco(pa) }, '📚 Guardar como compuesto en el banco'),
        el('button', { class: 'ghost peligro', onclick: async () => { if (!confirm('¿Borrar la partida?')) return; est.p = await guardar('DELETE', `/api/p2/partidas/${pa.id}`, null, 'Partida borrada'); verPresupuesto(); } }, 'Borrar partida')) : null);
  }
  const calc = (t, v, s) => el('label', {}, el('span', {}, t), el('span', { class: 'p2-calc' }, v, el('small', {}, s)));

  function bloqueMediciones(pa, tras) {
    const med = (m, b, msg) => guardar('PUT', `/api/p2/mediciones/${m.id}`, b, msg).then(tras);
    const col = (m, k, ph) => el('td', { class: 'n' }, campo(m[k] == null ? '' : num(m[k], 4), (v) => med(m, { [k]: leer(v) }), { class: 'p2-num', inputmode: 'decimal', placeholder: ph, disabled: !abierto() }));
    return el('section', { class: 'p2-bloque' },
      el('h3', {}, '📏 Mediciones', el('small', {}, ' · de dónde sale la cantidad')),
      el('p', { class: 'ayuda' }, 'Uds × largo × ancho × alto, como el estado de mediciones de siempre. Deja vacío lo que no aplique. Si pones kg, manda el kg (partidas de estructura).'),
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Comentario'), el('th', { class: 'n' }, 'Uds'), el('th', { class: 'n' }, 'Largo'), el('th', { class: 'n' }, 'Ancho'), el('th', { class: 'n' }, 'Alto'), el('th', { class: 'n' }, 'Kg'), el('th', { class: 'n' }, 'Parcial'), el('th', {}))),
        el('tbody', {}, pa.mediciones.map((m) => el('tr', {},
          el('td', {}, campo(m.comentario || '', (v) => med(m, { comentario: v }), { placeholder: 'dónde va', disabled: !abierto() })),
          col(m, 'uds', '1'), col(m, 'largo', '—'), col(m, 'ancho', '—'), col(m, 'alto', '—'), col(m, 'kg', '—'),
          el('td', { class: 'n' }, el('b', { class: 'p2-verde' }, num(m.parcial, 4))),
          el('td', {}, abierto() ? el('button', { class: 'p2-x', onclick: () => guardar('DELETE', `/api/p2/mediciones/${m.id}`, null, 'Línea quitada').then(tras) }, '✕') : null)))),
        el('tfoot', {}, el('tr', {}, el('td', { colspan: 6, class: 'n' }, 'Medición de la partida'),
          el('td', { class: 'n' }, el('b', { class: 'p2-verde' }, `${num(pa.medicion)} ${pa.unidad}`)), el('td', {}))))),
      abierto() ? el('div', { class: 'p2-acc' }, el('button', { class: 'ghost mini', onclick: () => guardar('POST', `/api/p2/partidas/${pa.id}/mediciones`, { uds: 1 }, 'Línea añadida').then(tras) }, '+ Línea de medición')) : null);
  }

  function bloqueDescomposicion(pa, tras) {
    return el('section', { class: 'p2-bloque' },
      el('h3', {}, '🧱 Descomposición', el('small', {}, ' · de dónde sale el precio')),
      el('p', { class: 'ayuda' }, 'Rendimiento = cantidad por cada unidad de partida. El precio sale de la lista de materiales, de la tarifa o del banco; si lo escribes a mano, manda el tuyo y además sube a la lista de precios, para todos los presupuestos. Un compuesto entra cerrado (ligado al banco) o abierto (se copia dentro y lo editas).'),
      tablaLineas(pa.lineas, { tras, borrar: (l) => guardar('DELETE', `/api/p2/lineas/${l.id}`, null, 'Línea quitada').then(tras), unidad: pa.unidad, total: pa.precio_ud, kg: pa.kg_ud }),
      abierto() ? buscador((c) => guardar('POST', `/api/p2/partidas/${pa.id}/lineas`, { ...c, rendimiento: 1 }, 'Línea añadida').then(tras)) : null);
  }

  /* tabla de líneas, la misma para una partida y para un compuesto del banco */
  function tablaLineas(lineas, { tras, borrar, unidad, total, kg = null, enBanco = false }) {
    const put = (l, b, msg) => guardar('PUT', `/api/p2/lineas/${l.id}`, b, msg).then(tras);
    const fila = (l, hijo = false) => el('tr', { class: hijo ? 'p2-hijo' : (l.tipo === 'compuesto' ? 'p2-comp' : '') },
      el('td', {}, el('span', { class: `p2-tip t-${l.tipo}` }, ETIQ[l.tipo] || l.tipo),
        hijo || !abiertoEdit(enBanco) ? el('span', {}, l.resumen) : campo(l.resumen, (v) => put(l, { resumen: v }), { class: 'p2-con' }),
        l.tipo === 'compuesto' && !hijo ? el('span', { class: 'ayuda' }, l.abierto ? ' ▾ abierto' : ' ▸ cerrado') : null,
        l.tipo === 'compuesto' && !l.abierto && abiertoEdit(enBanco) ? el('button', { class: 'ghost mini', title: 'Desplegarlo aquí dentro y poder editarlo. Se copia: el banco ya no lo moverá.', onclick: () => put(l, { abierto: true }, 'Compuesto abierto y copiado aquí') }, 'abrir') : null),
      el('td', { class: 'n' }, hijo || !abiertoEdit(enBanco) ? num(l.rendimiento, 4) : campo(num(l.rendimiento, 4), (v) => put(l, { rendimiento: leer(v) }), { class: 'p2-num', inputmode: 'decimal' })),
      el('td', {}, l.unidad),
      el('td', { class: 'n' }, hijo || !abiertoEdit(enBanco) ? (l.precio_ef == null ? el('small', { class: 'p2-rojo' }, 'sin precio') : nf(l.precio_ef, 4))
        : campo(l.precio == null ? '' : num(l.precio, 4), (v) => put(l, { precio: leer(v) }), { class: `p2-num${l.precio_ef == null ? ' falta' : ''}`, inputmode: 'decimal', placeholder: l.precio_ef == null ? 'sin precio' : nf(l.precio_ef, 4) })),
      el('td', { class: 'n' }, eur(l.importe)),
      el('td', { class: 'n' }, l.kg == null ? el('small', { class: 'ayuda' }, '—')
        : el('span', { title: `${nf(l.kg_unidad, 3)} kg por ${l.unidad}` }, `${num(l.kg, 2)} kg`)),
      el('td', {}, el('small', { class: 'ayuda' }, l.fuente || '')),
      el('td', {}, !hijo && abiertoEdit(enBanco) ? el('button', { class: 'p2-x', onclick: () => borrar(l) }, '✕') : null));
    const filas = [];
    for (const l of lineas) { filas.push(fila(l)); for (const h of l.hijos || []) filas.push(fila(h, true)); }
    return el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla p2-desc' },
      el('thead', {}, el('tr', {}, el('th', {}, 'Concepto'), el('th', { class: 'n' }, 'Rendim.'), el('th', {}, 'Ud'), el('th', { class: 'n' }, 'Precio'), el('th', { class: 'n' }, 'Importe'), el('th', { class: 'n', title: 'Los kilos de metal que lleva, de la geometría del propio material' }, 'Kg'), el('th', {}, 'De dónde'), el('th', {}))),
      el('tbody', {}, filas.length ? filas : el('tr', {}, el('td', { colspan: 8, class: 'ayuda' }, 'Sin líneas todavía: búscalas abajo.'))),
      el('tfoot', {}, el('tr', {}, el('td', { colspan: 4, class: 'n' }, 'Precio unitario'),
        el('td', { class: 'n' }, el('b', { class: 'p2-verde' }, `${eur(total)}${unidad ? `/${unidad}` : ''}`)),
        el('td', { class: 'n' }, kg ? el('b', { class: 'p2-verde', title: 'Peso de metal por unidad: es lo que se galvaniza y lo que se transporta' }, `${num(kg, 2)} kg`) : null),
        el('td', { colspan: 2 })))));
  }
  const abiertoEdit = (enBanco) => (enBanco ? true : abierto());

  /* buscador de conceptos: materiales, tarifa y compuestos del banco */
  function buscador(elegir) {
    const inp = el('input', { placeholder: '＋ Concepto: escribe para buscar (tubo 40×40, oficial, barandilla…)', class: 'p2-busca', 'aria-label': 'Buscar concepto' });
    const lista = el('div', { class: 'p2-sug' });
    let t = null;
    inp.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        const q = inp.value.trim();
        if (q.length < 2) { lista.replaceChildren(); return; }
        const r = await api('GET', `/api/p2/conceptos?q=${encodeURIComponent(q)}`).catch(() => []);
        lista.replaceChildren(...r.map((c) => el('button', { class: 'p2-sug-it', type: 'button', onclick: async () => { inp.value = ''; lista.replaceChildren(); await elegir(c); } },
          el('span', { class: `p2-tip t-${c.tipo}` }, ETIQ[c.tipo] || c.tipo),
          el('span', {}, c.resumen),
          el('small', {}, ` ${c.unidad} · ${c.precio == null ? 'sin precio' : nf(c.precio, 4) + ' €'}${c.kg_unidad ? ` · ${nf(c.kg_unidad, 3)} kg/${c.unidad}` : ''}`))));
        /* Lo que no está ni en la lista, ni en la tarifa, ni en el banco: una grúa, una plataforma, una
           herramienta especial, un galvanizado que subcontratas. Se escribe tal cual y se le pone el precio. */
        lista.append(
          !r.length ? el('p', { class: 'ayuda' }, `Nada con ese nombre en la lista, la tarifa ni el banco. Añádelo a mano:`) : null,
          el('div', { class: 'p2-mano' },
            el('button', { type: 'button', class: 'ghost mini', title: 'Grúa, plataforma, andamio, herramienta especial, consumibles…', onclick: () => aMano('auxiliar') }, `➕ «${q}» como auxiliar`),
            el('button', { type: 'button', class: 'ghost mini', title: 'Galvanizado, lacado, transporte, montaje de terceros…', onclick: () => aMano('subcontrata') }, `➕ como subcontrata`)));
        function aMano(tipo) {
          const u = prompt('Unidad (ud, h, kg, m2, ml…)', tipo === 'subcontrata' ? 'kg' : 'h'); if (u == null) return;
          const pr = leer(prompt('Precio por esa unidad (déjalo vacío si todavía no lo sabes)', '') || '');
          inp.value = ''; lista.replaceChildren();
          elegir({ tipo, resumen: q, unidad: u || 'ud', precio: pr });
        }
      }, 250);
    });
    return el('div', { class: 'p2-buscador' }, inp, lista);
  }

  /* ---------- banco de conceptos ---------- */
  async function verBanco() {
    est.vista = 'banco'; est.compuesto = null;
    const cs = await api('GET', '/api/p2/banco');
    $('#p2-panel').replaceChildren(
      el('div', { class: 'p2-barra' },
        el('button', { class: 'ghost', onclick: () => (est.p ? verPresupuesto() : verLista()) }, '← Volver'),
        el('h2', {}, '📚 Banco de conceptos'),
        el('button', { class: 'ghost', title: 'Importar un archivo de plantillas (.json) con borradores de producto para adaptarlos', onclick: traerPlantillas }, '📥 Importar plantillas'),
        el('button', { class: 'primario', onclick: nuevoCompuesto }, '+ Nuevo compuesto')),
      el('p', { class: 'ayuda' }, 'Los productos compuestos de la casa: se componen una vez y se usan en todos los presupuestos. Los materiales son la lista de precios y la mano de obra y la maquinaria son la tarifa, que ya existen y no se duplican aquí.'),
      cs.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Código'), el('th', {}, 'Resumen'), el('th', {}, 'Ud'), el('th', { class: 'n' }, 'Precio'), el('th', { class: 'n' }, 'Peso'), el('th', { class: 'n' }, 'Líneas'), el('th', {}))),
        el('tbody', {}, conFamilias(cs).map((c) => c.cabecera ? el('tr', { class: 'p2-cap' }, el('td', { colspan: 7 }, c.familia)) : el('tr', { class: 'p2-fila', onclick: () => verCompuesto(c.id) },
          el('td', {}, c.codigo || '—'), el('td', {}, el('b', {}, c.resumen)), el('td', {}, c.unidad),
          el('td', { class: 'n' }, c.precio == null ? el('small', { class: 'p2-rojo' }, 'sin precio') : el('b', { class: 'p2-verde' }, eur(c.precio))),
          el('td', { class: 'n' }, c.kg ? `${num(c.kg, 2)} kg` : '—'),
          el('td', { class: 'n' }, c.lineas, c.sin_precio ? el('small', { class: 'p2-rojo' }, ` ⚠ ${c.sin_precio}`) : null),
          el('td', { class: 'n' },
            el('button', { class: 'ghost mini', title: 'Duplicarlo para hacer una variante sin tocar el original', onclick: async (ev) => { ev.stopPropagation(); const n = await guardar('POST', `/api/p2/banco/${c.id}/duplicar`, {}, 'Duplicado'); verCompuesto(n.id); } }, '⧉'),
            el('button', { class: 'ghost mini peligro', title: 'Borrarlo del banco', onclick: async (ev) => { ev.stopPropagation(); if (!confirm(`¿Borrar «${c.resumen}» del banco?`)) return; try { await guardar('DELETE', `/api/p2/banco/${c.id}`, null, 'Borrado'); verBanco(); } catch (e) { aviso(e.message, true); } } }, '✕'),
            el('button', { class: 'ghost mini' }, '→')))))))
        : el('p', { class: 'ayuda' }, 'El banco está vacío. Compón una partida y pulsa «Guardar como compuesto», o crea uno aquí.'));
  }
  /* Borradores de producto para empezar: se traen, se adaptan y se aprueban. No pisan nada: lo que ya está en
     el banco con ese código se salta, y lo que no se encuentra en la lista o en la tarifa se dice. */
  async function traerPlantillas() {
    const f = el('input', { type: 'file', accept: '.json,application/json' });
    f.addEventListener('change', async () => {
      const file = f.files?.[0]; if (!file) return;
      let datos;
      try { datos = JSON.parse(await file.text()); } catch { aviso('Ese archivo no es un .json válido', true); return; }
      if (!Array.isArray(datos?.plantillas)) { aviso('El archivo no tiene «plantillas» dentro', true); return; }
      if (!confirm(`${datos.plantillas.length} plantilla(s) en el archivo.\n\nSon un PUNTO DE PARTIDA para adaptar: revisa rendimientos y precios antes de usarlas.`)) return;
      /* Si el archivo trae códigos que ya están en el banco, hay que decidir: por defecto no se toca nada
         de lo que ya tengas; si dices que sí, se actualiza la versión del banco conservando su ficha, así
         que los presupuestos que ya la usan recogen la nueva. */
      const cods = datos.plantillas.map((p) => p.codigo);
      const ya = (await api('GET', '/api/p2/banco').catch(() => [])).filter((c) => cods.includes(c.codigo));
      let reemplazar = false;
      if (ya.length) {
        reemplazar = confirm(`${ya.length} de esas plantillas YA están en el banco:\n\n${ya.map((c) => `· ${c.codigo} — ${c.resumen}`).join('\n')}\n\n¿Reemplazarlas por las del archivo?\n\nAceptar = se actualizan (los presupuestos que las usan recogen la versión nueva).\nCancelar = se dejan como están y solo entran las nuevas.`);
      }
      await importar({ ...datos, reemplazar });
    });
    f.click();
  }
  async function importar(datos) {
    const r = await guardar('POST', '/api/p2/banco/plantillas', datos);
    const partes = [];
    if (r.creados.length) partes.push(`${r.creados.length} plantilla(s) traída(s)`);
    if (r.actualizados?.length) partes.push(`${r.actualizados.length} actualizada(s)`);
    if (r.saltados.length) partes.push(`${r.saltados.length} ya estaban y se dejan como estaban`);
    aviso(partes.join(' · ') || 'No había nada que traer');
    if (r.huecos.length) alert(`Traídas, pero ojo con esto:\n\n· ${r.huecos.join('\n· ')}\n\nEsas líneas están en el compuesto con su nombre y SIN precio: se ven en rojo.`);
    verBanco();
  }

  // mete una fila de cabecera por familia, para que el banco se lea de un vistazo
  function conFamilias(cs) {
    const out = []; let f = null;
    for (const c of cs) {
      const fam = c.familia || 'Sin familia';
      if (fam !== f) { f = fam; out.push({ cabecera: true, familia: fam }); }
      out.push(c);
    }
    return out;
  }

  async function nuevoCompuesto() {
    const r = prompt('Nombre del compuesto (p. ej. Módulo barandilla tipo A)'); if (!r) return;
    const u = prompt('Unidad (ml, m2, ud…)', 'ml'); if (!u) return;
    const f = prompt(`Familia (${FAMILIAS.join(', ')})`, 'Barandillas');
    const c = await guardar('POST', '/api/p2/banco', { resumen: r, unidad: u, familia: f || null }, 'Compuesto creado');
    verCompuesto(c.id);
  }
  async function alBanco(pa) {
    const r = prompt('Nombre en el banco', pa.resumen); if (!r) return;
    const cod = prompt('Código (opcional)', '') || null;
    const fam = prompt(`Familia (${FAMILIAS.join(', ')})`, 'Barandillas');
    await guardar('POST', '/api/p2/banco', { resumen: r, codigo: cod, unidad: pa.unidad, texto: pa.texto, familia: fam || null, desde_partida_id: pa.id }, 'Guardado en el banco');
  }
  async function verCompuesto(id) {
    est.vista = 'compuesto';
    const c = await api('GET', `/api/p2/banco/${id}`);
    est.compuesto = c;
    const tras = async () => { verCompuesto(id); };
    const put = (b, msg) => guardar('PUT', `/api/p2/banco/${id}`, b, msg).then(() => verCompuesto(id));
    $('#p2-panel').replaceChildren(
      el('div', { class: 'p2-barra' }, el('button', { class: 'ghost', onclick: verBanco }, '← Banco'), el('h2', {}, c.resumen)),
      el('div', { class: 'p2-cab' },
        el('label', {}, el('span', {}, 'Código'), campo(c.codigo || '', (v) => put({ codigo: v }), { class: 'p2-cod' })),
        el('label', { class: 'ancho' }, el('span', {}, 'Resumen'), campo(c.resumen, (v) => put({ resumen: v }))),
        el('label', {}, el('span', {}, 'Unidad'), campo(c.unidad, (v) => put({ unidad: v }), { class: 'p2-cod' })),
        el('label', {}, el('span', {}, 'Familia'),
          el('input', { value: c.familia || '', list: 'p2-familias', placeholder: 'Barandillas, Escaleras…', 'aria-label': 'Familia',
            onchange: (ev) => put({ familia: ev.target.value }, 'Familia guardada') }),
          el('datalist', { id: 'p2-familias' }, FAMILIAS.map((f) => el('option', { value: f })))),
        calc('Precio', c.precio == null ? 'sin precio' : `${eur(c.precio)}/${c.unidad}`, 'suma de su descomposición'),
        c.kg ? calc('Peso', `${num(c.kg, 2)} kg`, `de metal, por ${c.unidad}`) : null),
      el('label', { class: 'p2-texto' }, el('span', {}, 'Texto para el cliente'),
        campo(c.texto || '', (v) => put({ texto: v }, 'Texto guardado'), { multilinea: true, rows: 3 })),
      el('section', { class: 'p2-bloque' },
        el('h3', {}, '🧱 Descomposición', el('small', {}, ` · por ${c.unidad}`)),
        tablaLineas(c.lineas, { tras, borrar: (l) => guardar('DELETE', `/api/p2/lineas/${l.id}`, null, 'Línea quitada').then(tras), unidad: c.unidad, total: c.precio, kg: c.kg, enBanco: true }),
        buscador((x) => guardar('POST', `/api/p2/banco/${id}/lineas`, { ...x, rendimiento: 1 }, 'Línea añadida').then(tras))));
  }

  async function init() {
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    const t = window.s360.tiene;
    if (!t('presupuestos') && !t('costes')) { $('#p2-panel').replaceChildren(el('p', { class: 'ayuda' }, 'No tienes permiso para ver los presupuestos.')); return; }
    await verLista().catch((e) => aviso(e.message, true));
  }
  init();
})();
