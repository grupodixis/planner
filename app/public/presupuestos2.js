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
  /* Número escrito a mano: vale la coma (7,66) y el punto del teclado numérico (7.66). Con coma, los puntos son de
     miles (1.250,50); sin coma, un punto solo es el decimal y varios son de miles (1.250.000). */
  const leer = (v) => {
    let t = String(v ?? '').trim().replace(/\s|€/g, '');
    if (t === '') return null;
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if ((t.match(/\./g) || []).length > 1) t = t.replace(/\./g, '');
    return Number.isFinite(Number(t)) ? Number(t) : null;
  };
  const est = { vista: 'lista', p: null, partida: null, banco: null, compuesto: null, sel: new Set(), selDe: null };
  /* Historial del navegador: cada pantalla (lista, presupuesto, partida, banco, compuesto) es una entrada, así que
     «atrás» vuelve a la anterior y la dirección se puede recargar o compartir. Volver a pintar la misma pantalla (al
     guardar algo) no añade entradas. */
  function marcar(estado) {
    document.getElementById('p2-panel')?.classList.toggle('p2-ancho', estado.v === 'leads');
    const q = new URLSearchParams();
    if (estado.p) q.set('p', estado.p);
    if (estado.pa) q.set('pa', estado.pa);
    if (estado.paso) q.set('paso', estado.paso);
    if (estado.v === 'banco') q.set('banco', '1');
    if (estado.v === 'agentes') q.set('agentes', '1');
    if (estado.v === 'leads') { q.set('vista', 'leads'); if (estado.f && estado.f !== 'abiertos') q.set('f', estado.f); }
    if (estado.c) q.set('c', estado.c);
    const url = `${location.pathname}${q.toString() ? `?${q}` : ''}`;
    if (JSON.stringify(history.state) === JSON.stringify(estado)) history.replaceState(estado, '', url);
    else history.pushState(estado, '', url);
  }
  function estadoDeUrl() {
    const q = new URLSearchParams(location.search);
    if (q.get('c')) return { v: 'cmp', c: Number(q.get('c')) };
    if (q.get('banco')) return { v: 'banco' };
    if (q.get('agentes')) return { v: 'agentes' };
    if (q.get('vista') === 'leads') return { v: 'leads', f: q.get('f') || 'abiertos' };
    if (q.get('pa') && q.get('p')) return { v: 'pa', p: Number(q.get('p')), pa: Number(q.get('pa')) };
    if (q.get('p')) return { v: 'p', p: Number(q.get('p')), paso: Number(q.get('paso')) || null };
    return { v: 'lista' };
  }
  async function ir(s) {
    if (s.v === 'p' || s.v === 'pa') {
      if (!est.p || est.p.id !== s.p) est.p = await api('GET', `/api/p2/presupuestos/${s.p}`);
      if (s.v === 'p' && s.paso) { est.paso = s.paso - 1; est.pasoDe = s.p; }
      if (s.v === 'pa') verPartida(s.pa); else verPresupuesto();
    } else if (s.v === 'banco') await verBanco();
    else if (s.v === 'agentes') await verAjustesAgentes();
    else if (s.v === 'leads') await verLeads(s.f);
    else if (s.v === 'cmp') await verCompuesto(s.c);
    else await verLista();
  }
  window.addEventListener('popstate', (ev) => { ir(ev.state || estadoDeUrl()).catch((e) => aviso(e.message, true)); });
  // grupos de margen, sobre coste (decisión 7-12-2026)
  const GRUPOS_M = [
    ['mat', 'Material', 'Material grande: perfiles, tubos, chapas, vidrio, paneles, aluminio…'],
    ['peq', 'Peq. material', 'Tornillería y pequeño material: anclajes, herrajes, pinturas, soldadura, consumibles…'],
    ['mo', 'Mano de obra', 'Horas de la tarifa (personas y maquinaria propia)'],
    ['sub', 'Subcontratas', 'Subcontratas y auxiliares: galvanizado, lacado, grúa, transporte… (30-50 %)'],
  ];
  const ETIQ = { material: 'mat', mano_obra: 'm.o.', maquinaria: 'maq', auxiliar: 'aux', subcontrata: 'subc', compuesto: 'compuesto', otro: 'otro' };
  // familias del banco: sugeridas, pero el campo es libre (se puede escribir otra)
  const FAMILIAS = ['Barandillas', 'Escaleras', 'Puertas y portones', 'Rejas y cerramientos', 'Estructura de obra', 'Pérgolas y cubiertas', 'Acabados y tratamientos', 'Varios'];

  const abierto = () => !est.p?.oculto_en && (est.p?.estado === 'preparacion' || est.p?.estado === 'lead');
  /* 🗑 Borrar: si tiene algo asociado (proyecto, correos, envío al cliente…) se oculta en vez de borrarse; se recupera */
  // 🧾 uno o varios presupuestos ya emitidos en PDF → UN presupuesto nuevo; el Aparejador los pasa tal cual, uno detrás de otro
  const subirPDF = async (url, f) => {
    const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/pdf', 'X-Nombre': encodeURIComponent(f.name) }, body: f });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `No se ha podido subir ${f.name}`);
    return d;
  };
  const pasarPDFs = (id, ids) => api('POST', `/api/p2/presupuestos/${id}/transcribir`, { adjunto_ids: ids }).then((r) => {
    seguirAgente(r.agente, null, '🧾 El Aparejador pasa el presupuesto emitido', async () => { est.p = await api('GET', `/api/p2/presupuestos/${id}`); verPresupuesto(); });
  });
  function importarPDF() {
    const inp = el('input', { type: 'file', accept: 'application/pdf', multiple: true });
    inp.onchange = async () => {
      const fs = [...inp.files].filter((f) => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)); if (!fs.length) return;
      try {
        aviso(fs.length > 1 ? `Subiendo ${fs.length} PDF…` : 'Subiendo el PDF…');
        const d = await subirPDF(`/api/p2/presupuestos/importar-pdf${fs.length > 1 ? '?pasar=0' : ''}`, fs[0]);
        if (fs.length > 1) {
          const ids = [d.adjunto_id];
          for (const f of fs.slice(1)) ids.push((await subirPDF(`/api/presupuestos-adjuntos?p2=${d.id}`, f)).id);
          est.p = await api('GET', `/api/p2/presupuestos/${d.id}`); verPresupuesto();
          await pasarPDFs(d.id, ids);
        } else {
          est.p = await api('GET', `/api/p2/presupuestos/${d.id}`); verPresupuesto();
          seguirAgente(d.agente, null, '🧾 El Aparejador pasa el presupuesto emitido', async () => { est.p = await api('GET', `/api/p2/presupuestos/${d.id}`); verPresupuesto(); });
        }
      } catch (e) { aviso(e.message, true); }
    };
    inp.click();
  }
  async function borrarPresupuesto(p, tras) {
    let a; try { a = await api('GET', `/api/p2/presupuestos/${p.id}/asociaciones`); } catch (e) { aviso(e.message, true); return; }
    const msg = a.motivos.length
      ? `${p.codigo} ${a.motivos.join(', ')}.\n\nPara no romper esos datos no se borra: se OCULTA (no saldrá en listas, buscadores, avisos ni recordatorios al cliente). Lo puedes recuperar desde «🗑 Ocultos».\n\n¿Ocultarlo?`
      : `¿Borrar ${p.codigo} «${p.titulo || ''}»? Se borra con sus capítulos, partidas, expediente e historial (↶ Deshacer durante 24 h).`;
    if (!confirm(msg)) return;
    try {
      const r = await api('DELETE', `/api/p2/presupuestos/${p.id}`);
      if (r.oculto) {
        aviso(`${p.codigo} oculto`);
        window.s360.deshacer?.mostrar({ texto: `${p.codigo} oculto`, accion: async () => { await api('POST', `/api/p2/presupuestos/${p.id}/recuperar`); aviso('Recuperado'); (tras || verLista)(); } });
      } else aviso(`${p.codigo} borrado`);
      (tras || verLista)();
    } catch (e) { aviso(e.message, true); }
  }
  async function recuperarPresupuesto(p) {
    try { est.p = await api('POST', `/api/p2/presupuestos/${p.id}/recuperar`); aviso('Recuperado: vuelve a estar en las listas'); verPresupuesto(); } catch (e) { aviso(e.message, true); }
  }
  const bandaOculto = (p) => (p.oculto_en ? el('div', { class: 'p2-oculto' }, `🗑 Oculto el ${new Date(p.oculto_en).toLocaleDateString('es-ES')}${p.oculto_motivo ? ` porque ${p.oculto_motivo}` : ''}. No sale en listas, buscadores ni avisos.`,
    el('button', { class: 'mini', onclick: () => recuperarPresupuesto(p) }, '↺ Recuperar')) : '');
  const esLead = () => est.p?.estado === 'lead' || est.p?.estado === 'descartado';

  /* campo editable que guarda al salir o con Enter */
  // append sin colar «null» ni «false» como texto
  const anadir = (n, ...h) => n.append(...h.flat().filter((x) => x != null && x !== false));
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
  async function verLista(ocultos = false) {
    if (typeof ocultos !== 'boolean') ocultos = false;
    est.vista = 'lista'; est.p = null; est.partida = null; marcar({ v: 'lista' });
    const [ps, nl] = await Promise.all([api('GET', `/api/p2/presupuestos${ocultos ? '?ocultos=1&todos=1' : ''}`), api('GET', '/api/p2/leads?vista=ninguna').then((r) => r.n).catch(() => null)]);
    $('#p2-panel').replaceChildren(
      el('div', { class: 'p2-barra' },
        el('h2', {}, ocultos ? '🗑 Presupuestos ocultos' : 'Presupuestos'),
        ocultos ? el('button', { class: 'ghost', onclick: () => verLista() }, '← Todos') : null,
        el('button', { class: 'ghost', onclick: () => verLeads() }, `🎯 Leads${nl?.abiertos ? ` (${nl.abiertos})` : ''}`),
        el('button', { class: 'ghost', onclick: verBanco }, '📚 Banco de conceptos'),
        el('button', { class: 'ghost', title: 'Un presupuesto ya emitido en PDF (Factusol, Antigravity…): el Aparejador lo pasa tal cual al sistema', onclick: importarPDF }, '🧾 Importar PDF emitido'),
        el('button', { class: 'primario', onclick: nuevo }, '+ Nuevo presupuesto')),
      el('p', { class: 'ayuda' }, 'Capítulos y partidas, mediciones con uds × largo × ancho × alto y descomposición con los conceptos del banco. Las peticiones nuevas entran primero en 🎯 Leads. ',
        el('a', { href: '/presupuestos.html?archivo=1' }, 'Presupuestos antiguos (archivo)'), ' · ',
        el('a', { href: '#', onclick: (ev) => { ev.preventDefault(); verLista(true); } }, '🗑 Ocultos')),
      ocultos ? el('p', { class: 'ayuda' }, 'Presupuestos y leads borrados que tenían algo asociado (proyecto, correos, envío al cliente…): no se borran para no romper esos datos. Ábrelos para recuperarlos.') : '',
      ps.length ? listaPresupuestos(ps) : el('p', { class: 'ayuda' }, 'Todavía no hay ninguno. Pulsa «Nuevo presupuesto».'));
  }

  /* La lista: un año cada vez (pestañas, el actual por defecto), buscador, filtro por estado con su recuento y su
     importe, y orden por cualquier columna. Lo elegido se recuerda en el navegador. */
  const ESTADOS_P = ['preparacion', 'enviado', 'aceptado', 'perdido'];
  function listaPresupuestos(ps) {
    const guardado = (() => { try { return JSON.parse(localStorage.getItem('p2.lista') || '{}'); } catch { return {}; } })();
    const anios = [...new Set(ps.map((p) => p.anio))].sort((a, b) => b - a);
    const f = { anio: anios.includes(new Date().getFullYear()) ? new Date().getFullYear() : anios[0], q: '', estado: guardado.estado || '', orden: guardado.orden || 'codigo', desc: guardado.desc ?? true, sel: {} };
    // filtro de columna (como en Excel): sel[col] = conjunto de valores marcados; sin entrada = todos
    const FILTRABLES = { cliente: 'sin cliente', obra: 'sin obra' };
    const val = (p, k) => p[k] || `(${FILTRABLES[k]})`;
    const pasa = (p, salvo) => Object.keys(FILTRABLES).every((k) => k === salvo || !f.sel[k] || f.sel[k].has(val(p, k)));
    let abierto = null;   // columna con el desplegable abierto
    const cerrarFuera = (ev) => { if (abierto && !ev.target.closest('.p2-colf, .p2-colf-btn')) { abierto = null; pintar(); } };
    document.addEventListener('mousedown', cerrarFuera);
    const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const caja = el('div', {});
    const COLS = [['codigo', 'Código'], ['titulo', 'Título'], ['cliente', 'Cliente'], ['obra', 'Obra'], ['venta', 'Importe', 'n'], ['creado', 'Creado'], ['actualizado', 'Últ. cambio'], ['estado', 'Estado']];
    const fecha = (d) => (d ? new Date(d).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '');
    const valor = (p, k) => (k === 'venta' ? Number(p.venta) || 0 : ['creado', 'actualizado'].includes(k) ? new Date(p[k] || 0).getTime() : norm(p[k]));
    const pintar = () => {
      if (!document.body.contains(caja) && caja.childElementCount) { document.removeEventListener('mousedown', cerrarFuera); return; }
      try { localStorage.setItem('p2.lista', JSON.stringify({ estado: f.estado, orden: f.orden, desc: f.desc })); } catch { /* sin almacenamiento */ }
      const delAnio = ps.filter((p) => f.anio === 0 || p.anio === f.anio);
      const q = norm(f.q);
      const porTexto = delAnio.filter((p) => !q || norm(`${p.codigo} ${p.titulo} ${p.cliente} ${p.obra} ${p.obra_localidad}`).includes(q));
      const conTexto = porTexto.filter((p) => pasa(p));
      // desplegable de una columna: sus valores (con lo demás ya filtrado), buscador, todos / ninguno
      const desplegable = (k) => {
        const base = porTexto.filter((p) => pasa(p, k) && (!f.estado || p.estado === f.estado));
        const cuenta = new Map(); for (const p of base) cuenta.set(val(p, k), (cuenta.get(val(p, k)) || 0) + 1);
        const todos = [...cuenta.keys()].sort((a, b) => a.localeCompare(b, 'es'));
        const marcado = (v) => !f.sel[k] || f.sel[k].has(v);
        const poner = (conj) => { if (conj.size === todos.length) delete f.sel[k]; else f.sel[k] = conj; pintar(); };
        const lista = el('div', { class: 'p2-colf-lista' });
        const filtro = el('input', { type: 'search', placeholder: 'Buscar…' });
        const pintarLista = () => lista.replaceChildren(...todos.filter((v) => norm(v).includes(norm(filtro.value))).map((v) => {
          const c = el('input', { type: 'checkbox' }); c.checked = marcado(v);
          c.addEventListener('change', () => { const conj = new Set(todos.filter(marcado)); if (c.checked) conj.add(v); else conj.delete(v); poner(conj); });
          return el('label', {}, c, el('span', {}, v), el('small', {}, ` ${cuenta.get(v)}`),
            el('button', { type: 'button', class: 'p2-colf-solo', title: 'Solo este', onclick: (ev) => { ev.preventDefault(); poner(new Set([v])); } }, 'solo'));
        }));
        filtro.addEventListener('input', pintarLista); pintarLista();
        return el('div', { class: 'p2-colf', onclick: (ev) => ev.stopPropagation() },
          filtro,
          el('div', { class: 'p2-colf-acc' },
            el('button', { type: 'button', class: 'ghost mini', onclick: () => { delete f.sel[k]; pintar(); } }, 'Todos'),
            el('button', { type: 'button', class: 'ghost mini', onclick: () => { f.sel[k] = new Set(); pintar(); } }, 'Ninguno'),
            el('button', { type: 'button', class: 'ghost mini', onclick: () => { abierto = null; pintar(); } }, 'Cerrar')),
          lista);
      };
      const filas = conTexto.filter((p) => !f.estado || p.estado === f.estado)
        .sort((a, b) => { const x = valor(a, f.orden); const y = valor(b, f.orden); return (x < y ? -1 : x > y ? 1 : 0) * (f.desc ? -1 : 1); });
      const suma = (l) => l.reduce((s, p) => s + (Number(p.venta) || 0), 0);
      const buscador = el('input', { type: 'search', class: 'p2-lista-q', placeholder: 'Buscar por código, título, cliente u obra…', value: f.q });
      buscador.addEventListener('input', () => { f.q = buscador.value; pintar(); const n = caja.querySelector('.p2-lista-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); });
      const chip = (clave, txt, lista) => el('button', { type: 'button', class: `p2-filtro ${f.estado === clave ? 'activo' : ''}`, onclick: () => { f.estado = clave; pintar(); } },
        txt, el('small', {}, ` ${lista.length}${suma(lista) ? ` · ${eur(suma(lista))}` : ''}`));
      const otros = [...new Set(conTexto.map((p) => p.estado))].filter((e) => !ESTADOS_P.includes(e));
      caja.replaceChildren(
        el('div', { class: 'p2-lista-anios' },
          anios.map((a) => el('button', { type: 'button', class: `p2-anio ${f.anio === a ? 'activo' : ''}`, onclick: () => { f.anio = a; pintar(); } }, String(a), el('small', {}, ` ${ps.filter((p) => p.anio === a).length}`))),
          anios.length > 1 ? el('button', { type: 'button', class: `p2-anio ${f.anio === 0 ? 'activo' : ''}`, onclick: () => { f.anio = 0; pintar(); } }, 'Todos') : null,
          buscador),
        el('div', { class: 'p2-lista-filtros' },
          chip('', 'Todos', conTexto),
          [...ESTADOS_P, ...otros].map((e) => chip(e, e, conTexto.filter((p) => p.estado === e)))),
        filas.length || abierto || Object.keys(f.sel).length ? el('div', { class: 'tabla-scroll', style: abierto ? 'min-height: 430px' : '' }, el('table', { class: 'p2-tabla p2-lista' },
          el('thead', {}, el('tr', {}, COLS.map(([k, t, c]) => el('th', { class: `p2-orden ${c || ''}`, title: 'Ordenar', onclick: () => { if (f.orden === k) f.desc = !f.desc; else { f.orden = k; f.desc = ['venta', 'creado', 'actualizado', 'codigo'].includes(k); } pintar(); } },
            t, f.orden === k ? (f.desc ? ' ▼' : ' ▲') : '',
            FILTRABLES[k] ? el('button', { type: 'button', class: `p2-colf-btn ${f.sel[k] ? 'activo' : ''}`, title: 'Filtrar por lo que hay en esta columna',
              onclick: (ev) => { ev.stopPropagation(); abierto = abierto === k ? null : k; pintar(); } }, f.sel[k] ? `▾ ${f.sel[k].size}` : '▾') : null,
            abierto === k ? desplegable(k) : null)), el('th', {}))),
          el('tbody', {}, filas.map((p) => el('tr', { class: 'p2-fila', onclick: () => abrir(p.id) },
            el('td', {}, p.codigo), el('td', {}, el('b', {}, p.titulo)), el('td', {}, p.cliente || el('small', { class: 'ayuda' }, 'sin cliente')),
            el('td', {}, p.obra ? el('span', {}, p.obra, p.obra_localidad ? el('small', {}, ` · ${p.obra_localidad}`) : null) : el('small', { class: 'ayuda' }, 'sin obra')),
            el('td', { class: 'n' }, p.venta ? eur(p.venta) : el('small', { class: 'ayuda' }, '—')),
            el('td', {}, fecha(p.creado)), el('td', {}, fecha(p.actualizado)),
            el('td', {}, el('span', { class: `p2-chip ${p.estado}` }, p.estado)),
            el('td', { class: 'n' }, el('button', { class: 'ghost mini', onclick: (ev) => { ev.stopPropagation(); abrir(p.id); } }, 'Abrir →'))))),
          el('tfoot', {}, el('tr', {}, el('td', { colspan: 4 }, `${filas.length} presupuesto${filas.length === 1 ? '' : 's'}`), el('td', { class: 'n' }, el('b', {}, eur(suma(filas)))), el('td', { colspan: 4 }, el('small', { class: 'ayuda' }, 'sin IVA'))))))
          : el('p', { class: 'ayuda' }, 'Ninguno con ese filtro. ',
            Object.keys(f.sel).length ? el('button', { type: 'button', class: 'ghost mini', onclick: () => { f.sel = {}; pintar(); } }, 'Quitar filtros de columna') : null));
    };
    pintar();
    return caja;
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
  // 💬 chat con los agentes (presupuestos2-chat.js): lo que necesita de esta pantalla
  window.p2app = {
    est, abierto: () => abierto(),
    pintar: () => { if (est.vista === 'partida' && est.partida) verPartida(est.partida); else if (est.vista === 'presupuesto') verPresupuesto(); },
    recargar: async (p = null) => { if (!est.p) return; est.p = p || await api('GET', `/api/p2/presupuestos/${est.p.id}`); window.p2app.pintar(); },
    verPartida: (id) => verPartida(id),
  };
  const chatBoton = (pa, ev) => { ev?.stopPropagation(); window.p2chat?.abrir(est.p, pa ? { partida: pa } : {}); };

  /* ---------- el presupuesto, en seis pasos (diseño 16-12-2026: canvas «Presupuesto paso a paso») ----------
     Encargo → Qué se pide → Componer → Revisar → Documento → Enviar y seguir. Arriba la barra de pasos (cada uno dice
     si está hecho o qué le falta); a la derecha, siempre: cuánto va, lo pendiente y la acción que toca ahora. Al abrir
     un presupuesto se va al primer paso con algo pendiente. «Enviar» no se abre hasta que no quede nada sin precio, sin
     componer ni sin revisar. */
  const PASOS = ['Encargo', 'Qué se pide', 'Componer', 'Revisar', 'Documento', 'Enviar y seguir'];
  const todas = (p) => p.capitulos.flatMap((c) => c.partidas);
  function estadoPasos(p) {
    const pas = todas(p);
    const preg = (p.preguntas || []).filter((x) => x.estado !== 'contestada').length;
    const aCero = pas.filter((x) => !Number(x.venta) && !x.sin_precio).length;
    const sinPrecio = pas.filter((x) => x.sin_precio).length;
    const sinRevisar = pas.filter((x) => !x.revisada).length;
    const obs = p.avisos_control || 0;
    const redactado = !!(p.redaccion && p.redaccion.resumen);
    const falta = { preg, aCero, sinPrecio, sinRevisar, obs, redactado, partidas: pas.length };
    const e = [];
    e.push(p.cliente_id && (p.encargo || (p.adjuntos || []).length) ? ['hecho', 'Hecho'] : ['aviso', p.cliente_id ? 'Falta el encargo' : 'Falta el cliente']);
    e.push(pas.length ? ['hecho', preg ? `${preg} pregunta${preg > 1 ? 's' : ''} al cliente` : 'Hecho'] : ['pend', 'Sin partidas']);
    e.push(!pas.length ? ['pend', 'Pendiente'] : (aCero + sinPrecio) ? ['aviso', `${aCero + sinPrecio} por completar`] : ['hecho', 'Hecho']);
    e.push(!pas.length ? ['pend', 'Pendiente'] : obs ? ['aviso', `${obs} observación${obs > 1 ? 'es' : ''}`] : sinRevisar ? ['aviso', `${sinRevisar} sin revisar`] : ['hecho', 'Hecho']);
    e.push(redactado ? ['hecho', 'Redactado'] : ['pend', 'Sin redactar']);
    e.push(['aceptado', 'perdido'].includes(p.estado) ? ['hecho', p.estado === 'aceptado' ? 'Aceptado' : 'Perdido'] : p.estado === 'enviado' ? ['aviso', 'Enviado · esperando'] : ['pend', 'Sin enviar']);
    return { e, falta };
  }
  // ¿se puede enviar? (decisión de Pablo: no, hasta que no quede nada sin precio, sin componer ni sin revisar)
  const puedeEnviar = (f) => f.partidas > 0 && !f.aCero && !f.sinPrecio && !f.sinRevisar;
  const motivoNoEnviar = (f) => [f.aCero ? `${f.aCero} partida(s) sin componer` : '', f.sinPrecio ? `${f.sinPrecio} con líneas sin precio` : '', f.sinRevisar ? `${f.sinRevisar} sin revisar` : ''].filter(Boolean).join(', ');
  function verPresupuesto() {
    if (esLead()) return verLead();
    est.vista = 'presupuesto'; const p = est.p;
    const { e: pasos, falta } = estadoPasos(p);
    const q = new URLSearchParams(location.search);
    if (est.pasoDe !== p.id) {
      est.pasoDe = p.id;
      const pedido = Number(q.get('paso'));
      est.paso = pedido >= 1 && pedido <= 6 ? pedido - 1 : Math.max(0, pasos.findIndex(([x]) => x !== 'hecho'));
      if (est.paso < 0) est.paso = 5;
    }
    marcar({ v: 'p', p: p.id, paso: est.paso + 1 });
    const irA = (i) => { est.paso = i; verPresupuesto(); window.scrollTo(0, 0); };
    const put = (b, msg) => guardar('PUT', `/api/p2/presupuestos/${p.id}`, b, msg).then((r) => { est.p = r; verPresupuesto(); });
    if (est.selDe !== p.id) { est.sel.clear(); est.selDe = p.id; }
    const marca = (ids, titulo) => (abierto() ? el('input', { type: 'checkbox', class: 'p2-sel', title: titulo, 'aria-label': titulo,
      checked: ids.length > 0 && ids.every((x) => est.sel.has(x)), onclick: (ev) => ev.stopPropagation(),
      onchange: (ev) => { for (const x of ids) { if (ev.target.checked) est.sel.add(x); else est.sel.delete(x); } verPresupuesto(); } }) : null);
    const chipEstado = (pa) => (pa.sin_precio ? el('span', { class: 'p2-st p2-st-rojo' }, `Sin precio · ${pa.sin_precio}`)
      : !Number(pa.venta) ? el('span', { class: 'p2-st p2-st-nar' }, 'Sin componer')
        : el('span', { class: 'p2-st p2-st-ok' }, '✓ Compuesta'));

    /* la tabla de capítulos y partidas: en «Qué se pide» (sin precios) y en «Componer» (con precios, estado y acción) */
    const tabla = (conPrecio) => {
      const filas = [];
      for (const c of p.capitulos) {
        filas.push(el('tr', { class: 'p2-cap' },
          el('td', { class: 'p2-cod-td' }, conPrecio ? marca(c.partidas.map((x) => x.id), `Marcar todo el capítulo ${c.codigo || c.nombre}`) : null, campo(c.codigo || '', (v) => guardar('PUT', `/api/p2/capitulos/${c.id}`, { codigo: v }).then((r) => { est.p = r; verPresupuesto(); }), { class: 'p2-cod', disabled: !abierto() })),
          el('td', { colspan: conPrecio ? 4 : 2 }, campo(c.nombre, (v) => guardar('PUT', `/api/p2/capitulos/${c.id}`, { nombre: v }).then((r) => { est.p = r; verPresupuesto(); }), { class: 'p2-nom', disabled: !abierto() })),
          conPrecio ? el('td', { class: 'n' }, el('b', {}, eur(c.venta))) : null,
          el('td', { class: 'n' }, abierto() ? el('button', { class: 'ghost mini', title: 'Despiece compone partidas nuevas en este capítulo a partir de lo que escribas', onclick: () => despiece({ capitulo: c }) }, '🤖 Despiece') : null,
            abierto() ? el('button', { class: 'ghost mini', title: 'Añadir una partida a este capítulo', onclick: () => nuevaPartida(c.id) }, '+ partida') : null,
            abierto() ? el('button', { class: 'ghost mini peligro', 'aria-label': `Borrar el capítulo ${c.nombre}`, onclick: () => borrarCap(c) }, '✕') : null)));
        for (const pa of c.partidas) {
          const prop = window.p2chat?.deP(pa.id);
          filas.push(el('tr', { class: `p2-fila${est.sel.has(pa.id) ? ' p2-marcada' : ''}`, onclick: () => verPartida(pa.id) },
            el('td', { class: 'p2-cod-td' }, conPrecio ? marca([pa.id], `Marcar ${pa.codigo || pa.resumen}`) : null, pa.codigo || ''),
            el('td', {}, el('b', {}, pa.resumen), origenChip(pa), controlChip(pa),
              prop ? el('button', { class: 'p2c-chip', title: 'Propuestas de los agentes sin decidir', onclick: (ev) => chatBoton(pa, ev) }, `💬 ${prop} propuesta${prop > 1 ? 's' : ''}`) : null),
            el('td', { class: 'n' }, `${num(pa.medicion)} ${pa.unidad}`),
            conPrecio ? el('td', { class: 'n' }, eur(pa.venta_ud)) : null,
            conPrecio ? el('td', { class: 'n' }, eur(pa.venta)) : null,
            conPrecio ? el('td', {}, chipEstado(pa)) : null,
            el('td', { class: 'n p2c-acc' },
              conPrecio && abierto() && pa.sin_precio ? el('button', { class: 'mini p2-accion', onclick: (ev) => { ev.stopPropagation(); pedirPrecio(pa); } }, '📨 Pedir precio') : null,
              abierto() && window.p2chat ? el('button', { class: 'ghost mini p2c-fila', title: 'Pedir un cambio de esta partida a los agentes', 'aria-label': `Hablar con los agentes de ${pa.codigo || pa.resumen}`, onclick: (ev) => chatBoton(pa, ev) }, '💬') : null,
              el('button', { class: 'ghost mini', 'aria-label': `Abrir ${pa.codigo || pa.resumen}`, onclick: (ev) => { ev.stopPropagation(); verPartida(pa.id); } }, '→'))));
        }
      }
      const cols = conPrecio ? 7 : 4;
      return el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Cód.'), el('th', {}, 'Capítulo / partida'), el('th', { class: 'n' }, 'Medición'),
          conPrecio ? [el('th', { class: 'n' }, 'Venta / ud'), el('th', { class: 'n' }, 'Importe'), el('th', {}, 'Estado')] : null, el('th', {}))),
        el('tbody', {}, filas.length ? filas : el('tr', {}, el('td', { colspan: cols, class: 'ayuda' }, 'Aún no hay partidas: en el paso 1, «🤖 Aparejador: leer el expediente», o empieza por un capítulo.')))));
    };
    const fichaCliente = () => el('div', { class: 'p2-cab p2-cab-ficha' },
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
          (p.contactos || []).map((k) => el('option', { value: k.id, selected: k.id === p.contacto_id }, `${k.nombre}${k.papel ? ` · ${k.papel}` : ''}`)))) : null);
    const margenes = () => el('section', { class: 'p2-bloque' },
      el('h3', {}, 'Márgenes', el('small', {}, ' · se deciden con el presupuesto ya compuesto')),
      el('div', { class: 'p2-cab p2-cab-ficha' },
        ...(p.por_tipo
          ? GRUPOS_M.map(([g, t, ayuda]) => el('label', { title: ayuda }, el('span', {}, `${t} %`),
            campo(nf(p.margenes[g]), (v) => put({ [`margen_${g}`]: leer(v) }, 'Margen guardado'), { class: 'p2-num', inputmode: 'decimal', disabled: !abierto() })))
          : [el('label', {}, el('span', {}, 'Gastos generales %'), campo(nf(p.gg_pct), (v) => put({ gg_pct: leer(v) }), { class: 'p2-num', inputmode: 'decimal', disabled: !abierto() })),
            el('label', {}, el('span', {}, 'Beneficio %'), campo(nf(p.bi_pct), (v) => put({ bi_pct: leer(v) }), { class: 'p2-num', inputmode: 'decimal', disabled: !abierto() })),
            abierto() ? el('button', { class: 'ghost mini', title: 'Material grande 30 %, pequeño material 50 %, mano de obra 50 %, subcontratas 40 %, sobre coste', onclick: () => put({ por_tipo: true }, 'Márgenes por tipo de concepto') }, 'Pasar a margen por tipo') : null]),
        el('label', {}, el('span', {}, 'IVA %'), campo(nf(p.iva_pct), (v) => put({ iva_pct: leer(v) }), { class: 'p2-num', inputmode: 'decimal', disabled: !abierto() }))));
    const vistoBueno = () => el('section', { class: 'p2-bloque' },
      el('h3', {}, 'Visto bueno por partida', el('small', {}, ' · lo que hacen los agentes queda «sin revisar» hasta que lo mira una persona')),
      todas(p).length ? el('div', { class: 'p2-vb' }, todas(p).map((pa) => {
        const listo = Number(pa.venta) && !pa.sin_precio;
        return el('label', { class: `p2-desp-chk${listo ? '' : ' ayuda'}` },
          el('input', { type: 'checkbox', checked: !!pa.revisada, disabled: !abierto() || (!listo && !pa.revisada), onchange: async (ev) => {
            try { await guardar('PUT', `/api/p2/partidas/${pa.id}`, { revisada: ev.target.checked }, ev.target.checked ? 'Partida revisada' : 'Vuelve a «sin revisar»'); await recargar(); verPresupuesto(); } catch (e) { aviso(e.message, true); ev.target.checked = !ev.target.checked; }
          } }),
          ` ${pa.codigo || ''} ${pa.resumen}`, !listo ? el('small', {}, pa.sin_precio ? ' · falta precio' : ' · falta componer') : controlChip(pa));
      })) : el('p', { class: 'ayuda' }, 'Sin partidas todavía.'),
      abierto() && todas(p).length ? el('div', { class: 'p2-acc' }, el('button', { class: 'ghost', title: 'El Interventor revisa cada partida y el Aparejador atiende sus observaciones (como mucho 2 vueltas); lo que quede, para ti', onclick: async () => {
        try { const r = await api('POST', `/api/p2/presupuestos/${p.id}/revisar`, {}); seguirAgente(r.id, null, '🧐 Revisión: Interventor ↔ Aparejador'); } catch (e) { aviso(e.message, true); }
      } }, `🧐 Revisar con el Interventor${p.avisos_control ? ` (${p.avisos_control})` : ''}`)) : null);
    const observaciones = () => {
      const lista = todas(p).flatMap((pa) => [...(pa.control || []).filter((c) => c.gravedad !== 'info').map((c) => ({ pa, texto: c.texto, grave: c.gravedad })),
        ...(pa.observaciones || []).filter((o) => o.estado === 'abierta').map((o) => ({ pa, texto: o.texto, grave: o.gravedad || 'aviso' }))]);
      if (!lista.length) return el('section', { class: 'p2-bloque' }, el('h3', {}, '🧐 Observaciones'), el('p', { class: 'ayuda' }, p.avisos_control ? '' : 'Nada pendiente. Si has cambiado algo, «🧐 Revisar con el Interventor» lo vuelve a mirar.'));
      return el('section', { class: 'p2-bloque' }, el('h3', {}, `🧐 Observaciones · ${lista.length}`, el('small', {}, ' · cada una lleva a su partida')),
        el('ul', { class: 'p2-obs' }, lista.map((o) => el('li', {},
          el('span', { class: `p2-st ${o.grave === 'error' || o.grave === 'grave' ? 'p2-st-rojo' : 'p2-st-nar'}` }, o.grave === 'error' || o.grave === 'grave' ? 'Importante' : 'Revisar'),
          el('span', { style: 'flex:1' }, o.texto, el('small', { class: 'ayuda' }, ` · ${o.pa.codigo || ''} ${o.pa.resumen}`)),
          el('button', { class: 'ghost mini', onclick: () => verPartida(o.pa.id) }, 'Ver la partida →')))));
    };
    const enviar = () => {
      if (!puedeEnviar(falta)) return aviso(`Aún no se puede enviar: ${motivoNoEnviar(falta)}`, true);
      api('GET', `/api/p2/presupuestos/${p.id}/documento`).then((d) => enviarCliente(p, d, d.formato)).catch((e) => aviso(e.message, true));
    };
    const pasoEnviar = () => el('section', { class: 'p2-bloque' },
      el('h3', {}, '📨 Enviar al cliente'),
      puedeEnviar(falta) ? el('p', { class: 'ayuda' }, 'Va el PDF en el formato elegido en «Documento» y, si quieres, el enlace para aceptarlo y firmarlo.')
        : el('p', { class: 'p2-rojo' }, `No se puede enviar todavía: ${motivoNoEnviar(falta)}.`),
      el('div', { class: 'p2-acc' },
        el('button', { class: 'primario', disabled: !puedeEnviar(falta) || !abierto(), onclick: enviar }, p.estado === 'enviado' ? '📨 Enviar otra versión' : '📨 Enviar al cliente'),
        el('label', {}, el('span', { class: 'ayuda' }, 'Estado '),
          el('select', { onchange: (ev) => put({ estado: ev.target.value }, 'Estado guardado') },
            [['preparacion', 'En preparación'], ['enviado', 'Enviado'], ['aceptado', 'Aceptado'], ['perdido', 'Perdido']].map(([v, t]) => el('option', { value: v, selected: v === p.estado }, t)))),
        !p.proyecto_id && (p.composicion_id || p.estado === 'aceptado') && window.s360.tiene('componer')
          ? el('a', { class: p.composicion_id ? 'boton ghost' : 'boton primario', href: p.composicion_id ? `/compositor.html?id=${p.composicion_id}` : `/compositor.html?p2=${p.id}` }, p.composicion_id ? '🏗 Ver la composición' : '🏗 Aceptado → componer el proyecto') : null));

    // el contenido de cada paso
    const CONT = [
      () => [fichaCliente(), bloqueExpediente(p)],
      () => [el('section', { class: 'p2-bloque' }, el('h3', {}, 'Lo que se va a presupuestar', el('small', {}, ' · la lista del Aparejador (o la tuya); se abre cada partida con →')), tabla(false),
        abierto() ? el('div', { class: 'p2-acc' }, el('button', { class: 'ghost', onclick: nuevoCap }, '+ Capítulo')) : null), bloquePreguntas(p)],
      () => [bloqueEsperas(p), el('section', { class: 'p2-bloque' },
        el('h3', {}, 'Componer cada partida', el('small', {}, ` · ${todas(p).filter((x) => Number(x.venta) && !x.sin_precio).length} de ${todas(p).length} compuestas`)), tabla(true),
        abierto() ? el('div', { class: 'p2-acc' }, el('button', { class: 'ghost', onclick: nuevoCap }, '+ Capítulo')) : null)],
      () => [observaciones(), margenes(), vistoBueno()],
      () => [bloqueDocumento(p)],
      () => [pasoEnviar(), bloqueConversacion(p)],
    ];
    const contenido = CONT[est.paso]().filter(Boolean);
    for (const n of contenido) if (n.tagName === 'DETAILS') n.open = true;   // en su paso, los bloques van abiertos

    // lo que toca ahora (el primer paso con algo pendiente)
    const SIG = [
      () => (!p.cliente_id ? 'Elige el cliente y pega lo que pide.' : 'Pega lo que pide el cliente o sube sus archivos. Luego, que el Aparejador lo lea.'),
      () => 'Que el Aparejador lea el expediente y apruebes su lista, o empieza tú por un capítulo.',
      () => (falta.sinPrecio ? `Hay ${falta.sinPrecio} partida(s) con líneas sin precio: márcalas y «📨 Pedir precios» en una sola petición.` : `Faltan ${falta.aCero} partida(s) por componer: ábrelas o pide a Despiece que las componga.`),
      () => (falta.obs ? `Quedan ${falta.obs} observación(es) del Interventor: cada una lleva a su partida.` : `Marca como revisadas las ${falta.sinRevisar} partida(s) que faltan.`),
      () => 'Pide al ✍️ Redactor el resumen, los textos y las condiciones, y revisa el PDF.',
      () => (p.estado === 'enviado' ? 'Enviado: cuando conteste, marca si lo acepta o se pierde.' : 'Todo listo: envíalo al cliente.'),
    ];
    const sig = Math.max(0, pasos.findIndex(([x]) => x !== 'hecho'));
    const todoHecho = pasos.every(([x]) => x === 'hecho');
    const lado = el('aside', { class: 'p2-lado' },
      el('div', { class: 'p2-lado-caja' },
        el('small', { class: 'p2-lado-tit' }, 'Cuánto va'),
        el('dl', {}, el('dt', {}, 'Coste'), el('dd', {}, eur(p.coste)), el('dt', {}, 'Venta'), el('dd', {}, eur(p.venta)),
          el('dt', {}, 'Margen'), el('dd', {}, p.por_tipo ? `${nf(p.margen_pct_venta, 1)} % s/ venta` : `${nf(p.gg_pct + p.bi_pct, 1)} % GG+BI`),
          el('dt', {}, 'IVA'), el('dd', {}, eur(p.iva)), el('dt', {}, 'Total'), el('dd', { class: 'p2-lado-total' }, eur(p.total))),
        p.sin_precio ? el('small', { class: 'p2-rojo' }, `⚠ ${p.sin_precio} línea(s) sin precio: suman 0 €`) : null),
      el('div', { class: 'p2-lado-caja' },
        el('small', { class: 'p2-lado-tit' }, 'Pendiente'),
        falta.preg ? el('button', { class: 'p2-lado-it', onclick: () => irA(1) }, `❓ ${falta.preg} pregunta(s) al cliente`) : null,
        falta.aCero + falta.sinPrecio ? el('button', { class: 'p2-lado-it', onclick: () => irA(2) }, `🧩 ${falta.aCero + falta.sinPrecio} partida(s) por completar`) : null,
        falta.obs ? el('button', { class: 'p2-lado-it', onclick: () => irA(3) }, `🧐 ${falta.obs} observación(es) del Interventor`) : null,
        falta.sinRevisar && !(falta.aCero + falta.sinPrecio) ? el('button', { class: 'p2-lado-it', onclick: () => irA(3) }, `✔ ${falta.sinRevisar} partida(s) sin revisar`) : null,
        !(falta.preg || falta.aCero || falta.sinPrecio || falta.obs || falta.sinRevisar) ? el('small', { class: 'ayuda' }, 'Nada pendiente.') : null),
      el('div', { class: 'p2-lado-caja p2-lado-sig' },
        el('small', { class: 'p2-lado-tit' }, 'Lo siguiente'),
        el('p', {}, todoHecho ? 'Este presupuesto está cerrado.' : SIG[sig]()),
        !todoHecho ? el('button', { class: 'primario', onclick: () => irA(sig) }, sig === est.paso ? `Estás en: ${PASOS[sig]}` : `Ir a: ${PASOS[sig]} →`) : null,
        est.paso < 5 ? el('button', { class: 'ghost', onclick: () => irA(est.paso + 1) }, `Paso siguiente: ${PASOS[est.paso + 1]} →`) : null));

    const COLOR = { hecho: 'ok', aviso: 'aviso', pend: 'pend' };
    $('#p2-panel').replaceChildren(...[
      el('div', { class: 'p2-barra' },
        el('button', { class: 'ghost', onclick: verLista }, '← Presupuestos'),
        el('h2', {}, `${p.codigo} · `, campo(p.titulo, (v) => put({ titulo: v }, 'Guardado'), { class: 'p2-titulo', disabled: !abierto() })),
        el('span', { class: `p2-estado p2-estado-${p.estado}` }, { preparacion: 'En preparación', enviado: 'Enviado', aceptado: 'Aceptado', perdido: 'Perdido' }[p.estado] || p.estado),
        p.proyecto_id ? el('a', { class: 'boton ghost', href: `/proyectos.html?p=${p.proyecto_id}` }, `🏗 Proyecto ${p.proyecto_codigo || ''}`) : null,
        window.s360.tiene('costes') && p.capitulos.some((c) => c.partidas.some((x) => x.origen === 'importado')) ? el('a', { class: 'boton ghost', href: `/costes.html?presupuesto=${p.id}`, title: 'Del PDF solo se sabe el precio. Aquí se ve lo que la IA calcula que va a costar cada partida y se acepta. El cliente no lo ve.' }, '📊 Coste estimado') : null,
        el('button', { class: 'ghost', onclick: verBanco }, '📚 Banco'),
        abierto() && window.p2chat ? el('button', { class: `ghost p2c-btn${window.p2chat.pendientes(p.id) ? ' con' : ''}`, title: 'Hablar con el Aparejador, Despiece y el Proyectista: proponen cambios y tú decides', onclick: () => chatBoton(null) },
          '💬 Agentes', window.p2chat.pendientes(p.id) ? el('span', { class: 'p2c-n' }, String(window.p2chat.pendientes(p.id))) : null) : null,
        !p.oculto_en ? el('button', { class: 'ghost peligro', title: 'Borrar el presupuesto (si tiene algo asociado, se oculta)', onclick: () => borrarPresupuesto(p) }, '🗑 Borrar') : null),
      bandaOculto(p),
      bandaExpediente(p, put, false),
      el('nav', { class: 'p2-pasos', 'aria-label': 'Pasos del presupuesto' }, pasos.map(([estado, nota], i) => el('button', {
        class: `p2-paso p2-paso-${COLOR[estado]}${i === est.paso ? ' actual' : ''}`, 'aria-current': i === est.paso ? 'step' : false, onclick: () => irA(i) },
      el('span', { class: 'p2-paso-n' }, estado === 'hecho' && i !== est.paso ? '✓' : String(i + 1)),
      el('span', { class: 'p2-paso-t' }, el('b', {}, PASOS[i]), el('small', {}, nota))))),
      el('div', { class: 'p2-pasos-cuerpo' }, el('div', { class: 'p2-pasos-main' }, contenido), lado),
      abierto() && est.sel.size && est.paso === 2 ? el('div', { class: 'p2-barra-sel' },
        el('b', {}, `${est.sel.size} partida${est.sel.size > 1 ? 's' : ''} marcada${est.sel.size > 1 ? 's' : ''}`),
        el('button', { class: 'ghost mini', onclick: () => { est.sel.clear(); verPresupuesto(); } }, 'Quitar marcas'),
        el('span', { style: 'flex:1' }),
        el('button', { class: 'primario', onclick: () => pedirPrecios([...est.sel]) }, '📨 Pedir precios')) : null,
    ].filter(Boolean));
  }

  /* ---------- Expediente y Aparejador ----------
     Lo que pide el cliente (texto) y sus archivos (planos, mediciones, fotos, zips). El Aparejador los lee y propone la
     lista de partidas con sus preguntas; se revisa aquí y, al aprobarla, Despiece compone cada partida. */
  /* ---------- 🎯 Leads: la bandeja y la ficha de un lead ---------- */
  const FILTROS_L = [['abiertos', 'Abiertos'], ['mios', 'Míos'], ['convertidos', 'Ya son presupuesto o proyecto'], ['descartados', 'Descartados']];
  const hace = (f) => { const d = Math.floor((Date.now() - new Date(f)) / 86400000); return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`; };
  const hoyISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  function gestionLead(l, usuarios, tras) {
    const put = (b) => api('PUT', `/api/p2/leads/${l.id}`, b).then(() => { aviso('Guardado'); tras && tras(); }).catch((e) => aviso(e.message, true));
    const vencido = l.proximo_en && l.proximo_en.slice(0, 10) <= hoyISO();
    return el('div', { class: 'p2-lead-gest' },
      el('label', {}, el('span', {}, 'Responsable'),
        el('select', { onchange: (ev) => put({ responsable_id: ev.target.value || null }) }, el('option', { value: '' }, '— sin asignar —'),
          usuarios.map((u) => el('option', { value: u.id, selected: u.id === l.responsable_id }, u.nombre)))),
      el('label', { class: 'p2-lead-paso' }, el('span', {}, 'Próximo paso'), campo(l.proximo_paso || '', (v) => put({ proximo_paso: v }), { placeholder: 'Llamar, pedir planos, visitar la obra…' })),
      el('label', {}, el('span', {}, 'Para el'), el('input', { type: 'date', value: l.proximo_en ? String(l.proximo_en).slice(0, 10) : '', class: vencido ? 'p2-rojo' : '', onchange: (ev) => put({ proximo_en: ev.target.value || null }) })));
  }
  async function prepararLead(l) {
    if (!confirm(`¿Pasar ${l.codigo} a presupuesto? Se da de alta el cliente si aún no existe${est.opAg?.aparejador_correo === false ? '' : ' y el Aparejador lee el expediente'}.`)) return;
    try {
      const r = await api('POST', `/api/p2/leads/${l.id}/preparar`, {});
      est.p = await api('GET', `/api/p2/presupuestos/${l.id}`); verPresupuesto();
      if (r.aparejador) seguirAgente(r.aparejador, null, '🤖 El Aparejador lee el expediente', () => verPresupuesto());
      else aviso('Ya es un presupuesto en preparación');
    } catch (e) { aviso(e.message, true); }
  }
  async function descartarLead(l, tras) {
    const m = prompt(`Motivo para descartar ${l.codigo} (no es de lo nuestro, no contesta, precio…)`); if (m === null) return;
    try { await api('POST', `/api/p2/leads/${l.id}/descartar`, { motivo: m }); aviso('Lead descartado'); tras(); } catch (e) { aviso(e.message, true); }
  }
  function telDe(l) { return l.contacto_telefono || l.cliente_telefono || l.lead_datos?.cliente?.telefono || null; }
  /* La bandeja: lista compacta (por defecto), tarjetas o por responsable. Color por el importe que estima la IA
     (solo lo ve Comercial), ⭐ prioridad, orden, «misma obra» y vista previa de los archivos al pasar el ratón. */
  const TRAMOS = [[10, 'g', '< 10 k€'], [50, 'b', '10–50 k€'], [200, 'v', '50–200 k€'], [Infinity, 'a', '> 200 k€']];
  const medio = (l) => { const e = l.lead_estim; return e && e.max_k != null ? (Number(e.min_k) + Number(e.max_k)) / 2 : null; };
  const tramo = (l) => { const m = medio(l); return m == null ? null : TRAMOS.find(([t]) => m < t)[1]; };
  const keur = (v) => (v >= 1000 ? `${(v / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} M€` : `${Math.round(v).toLocaleString('es-ES')} k€`);
  const num1 = (v) => v.toLocaleString('es-ES', { maximumFractionDigits: 1 });
  const rango = (e) => {
    const a = Number(e.min_k); const b = Number(e.max_k);
    if (a === b) return `≈ ${keur(b)}`;
    if (a >= 1000) return `${num1(a / 1000)}–${num1(b / 1000)} M€`;
    if (b >= 1000) return `${num1(a / 1000)}–${num1(b / 1000)} M€`;
    return `${Math.round(a)}–${Math.round(b)} k€`;
  };
  const ddmm = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '');
  const diasA = (s) => (s ? Math.round((new Date(`${s}T12:00`) - new Date(`${hoyISO()}T12:00`)) / 86400000) : null);
  const ORDENES = [['prio', 'Prioridad'], ['imp', 'Importe'], ['plazo', 'Plazo oferta'], ['fecha', 'Llegada']];
  const VISTAS_L = [['lista', '☰ Lista'], ['tarjetas', '▦ Tarjetas'], ['resp', '👥 Por responsable']];
  const pref = (k, def) => { try { return localStorage.getItem(`p2-leads-${k}`) || def; } catch { return def; } };
  const fijar = (k, v) => { try { localStorage.setItem(`p2-leads-${k}`, v); } catch { /* sin almacenamiento */ } };
  function ordenar(ls, o) {
    const vence = (l) => !!(l.proximo_en && String(l.proximo_en).slice(0, 10) <= hoyISO());
    const m = (l) => medio(l) ?? -1;
    const cmp = {
      prio: (a, b) => (b.lead_prioridad - a.lead_prioridad) || (vence(b) - vence(a)) || (m(b) - m(a)) || (new Date(b.lead_en) - new Date(a.lead_en)),
      imp: (a, b) => (m(b) - m(a)) || (b.lead_prioridad - a.lead_prioridad),
      plazo: (a, b) => String(a.lead_estim?.plazo_oferta || '9999').localeCompare(String(b.lead_estim?.plazo_oferta || '9999')) || (m(b) - m(a)),
      fecha: (a, b) => new Date(b.lead_en) - new Date(a.lead_en),
    }[o] || (() => 0);
    const xs = [...ls].sort(cmp);
    // los de un mismo grupo («misma obra») van juntos, donde cae el primero
    const out = []; const hecho = new Set();
    for (const l of xs) {
      if (hecho.has(l.id)) continue;
      if (l.lead_grupo) { const g = xs.filter((x) => x.lead_grupo === l.lead_grupo); g.forEach((x) => hecho.add(x.id)); out.push({ grupo: l.lead_grupo, leads: g }); }
      else { hecho.add(l.id); out.push({ leads: [l] }); }
    }
    return out;
  }
  // Vista previa flotante: imágenes (y lightbox al pulsar), primera página de un PDF, o el resumen en texto
  let prevNodo = null; let prevT = null; let prevDe = null;
  function cerrarPrev() { clearTimeout(prevT); prevNodo?.remove(); prevNodo = null; prevDe = null; }
  const esImg = (a) => /^image\//.test(a.tipo || '') || /\.(jpe?g|png|gif|webp|heic)$/i.test(a.nombre || '');
  const esPdf = (a) => a.tipo === 'application/pdf' || /\.pdf$/i.test(a.nombre || '');
  function lightbox(imgs, i = 0) {
    cerrarPrev();
    const img = el('img', { alt: '' }); const pie = el('div', { class: 'p2-lb-pie' });
    const ir = (k) => { i = (k + imgs.length) % imgs.length; img.src = imgs[i].src; pie.textContent = `${imgs[i].nombre} · ${i + 1} de ${imgs.length}`; };
    const dlg = el('dialog', { class: 'p2-lb', onclick: (ev) => { if (ev.target === dlg) dlg.close(); }, onclose: () => { document.removeEventListener('keydown', tecla); dlg.remove(); } },
      el('button', { class: 'ghost p2-lb-x', 'aria-label': 'Cerrar', onclick: () => dlg.close() }, '✕'),
      imgs.length > 1 ? el('button', { class: 'ghost p2-lb-ant', 'aria-label': 'Anterior', onclick: () => ir(i - 1) }, '‹') : null,
      img,
      imgs.length > 1 ? el('button', { class: 'ghost p2-lb-sig', 'aria-label': 'Siguiente', onclick: () => ir(i + 1) }, '›') : null,
      pie);
    const tecla = (ev) => { if (ev.key === 'ArrowLeft') ir(i - 1); if (ev.key === 'ArrowRight') ir(i + 1); };
    document.addEventListener('keydown', tecla);
    document.body.append(dlg); ir(i); dlg.showModal();
  }
  function contenidoPrev(l) {
    const arch = l.archivos || [];
    const imgs = arch.filter(esImg).map((a) => ({ src: `/api/presupuestos-adjuntos/${a.id}`, nombre: a.nombre }));
    const pdfs = arch.filter(esPdf).map((a) => ({ src: `/api/presupuestos-adjuntos/${a.id}/pagina/1?ancho=grande`, nombre: `${a.nombre} (pág. 1)` }));
    const vis = [...imgs, ...pdfs];
    const ld = l.lead_datos || {};
    const texto = ld.resumen || String(l.encargo || '').replace(/\s+/g, ' ').slice(0, 700);
    return el('div', {},
      el('div', { class: 'p2-lprev-tit' }, l.alias ? `${l.alias} · ${l.titulo}` : l.titulo),
      vis.length ? el('img', { class: 'p2-lprev-img', src: vis[0].src, alt: vis[0].nombre, title: 'Pulsa para verla grande', onclick: () => lightbox(vis, 0) }) : null,
      vis.length > 1 ? el('div', { class: 'p2-lprev-mini' }, vis.slice(1, 8).map((v, k) => el('img', { src: v.src, alt: v.nombre, title: v.nombre, onclick: () => lightbox(vis, k + 1) }))) : null,
      texto ? el('p', { class: 'p2-lprev-txt' }, texto) : null,
      (ld.que_necesita || []).length ? el('p', { class: 'p2-lprev-txt ayuda' }, `Podría necesitar: ${ld.que_necesita.join(' · ')}`) : null,
      l.lead_estim?.motivo ? el('p', { class: 'p2-lprev-txt ayuda' }, `💶 ${l.lead_estim.motivo}`) : null,
      arch.length > vis.length ? el('p', { class: 'ayuda' }, `📎 ${arch.filter((a) => !esImg(a) && !esPdf(a)).map((a) => a.nombre).join(' · ')}`) : null);
  }
  function mostrarPrev(l, ancla, movil) {
    cerrarPrev(); prevDe = l.id;
    prevNodo = el('div', { class: `p2-lprev ${movil ? 'movil' : ''}`, onmouseenter: () => clearTimeout(prevT), onmouseleave: () => { prevT = setTimeout(cerrarPrev, 250); } },
      movil ? el('button', { class: 'ghost p2-lb-x', 'aria-label': 'Cerrar', onclick: cerrarPrev }, '✕') : null, contenidoPrev(l));
    document.body.append(prevNodo);
    if (movil) return;
    const r = ancla.getBoundingClientRect(); const w = Math.min(520, innerWidth - 24);
    const izq = r.right + w + 16 < innerWidth ? Math.min(r.left + 320, innerWidth - w - 12) : Math.max(12, r.left + 40);
    prevNodo.style.left = `${Math.max(12, Math.min(izq, innerWidth - w - 12))}px`;
    // las fotos cargan después: se coloca contando con el alto que tendrá (y se recoloca al cargar)
    const colocar = () => { if (!prevNodo) return; const alto = Math.max(prevNodo.offsetHeight, (l.archivos || []).some((a) => esImg(a) || esPdf(a)) ? 470 : 0);
      prevNodo.style.top = `${Math.max(12, Math.min(r.bottom + 4, innerHeight - alto - 12))}px`; };
    colocar(); prevNodo.querySelectorAll('img').forEach((i) => i.addEventListener('load', colocar));
  }
  function conVistaPrevia(nodo, l) {
    nodo.addEventListener('mouseenter', (ev) => { if (ev.pointerType === 'touch') return; clearTimeout(prevT); if (prevDe === l.id) return; prevT = setTimeout(() => mostrarPrev(l, nodo), 350); });
    nodo.addEventListener('mouseleave', () => { clearTimeout(prevT); prevT = setTimeout(cerrarPrev, 250); });
    let pulsa = null;
    nodo.addEventListener('touchstart', () => { pulsa = setTimeout(() => { pulsa = null; mostrarPrev(l, nodo, true); }, 500); }, { passive: true });
    ['touchend', 'touchmove', 'touchcancel'].forEach((e) => nodo.addEventListener(e, () => clearTimeout(pulsa), { passive: true }));
    nodo.addEventListener('contextmenu', (ev) => { if (prevDe === l.id) ev.preventDefault(); });
    return nodo;
  }
  function chipImporte(l, conImporte) {
    const e = l.lead_estim;
    if (!conImporte) return null;
    if (!e) return el('span', { class: 'p2-limp ayuda', title: 'La IA lo está estimando' }, '…');
    if (e.error) return el('span', { class: 'p2-limp ayuda', title: e.error }, '—');
    if (e.max_k == null) return el('span', { class: 'p2-limp ayuda', title: e.motivo || 'Sin datos para estimar' }, '¿?');
    return el('span', { class: `p2-limp t-${tramo(l)}`, title: `Estimación rápida de la IA (${e.confianza}): ${e.motivo || ''}` },
      el('b', {}, rango(e)), el('small', {}, ` ${e.confianza}`));
  }
  async function verLeads(f = 'abiertos') {
    est.vista = 'leads'; est.p = null; marcar({ v: 'leads', f });
    cerrarPrev();
    const d = await api('GET', `/api/p2/leads?vista=${f}`);
    const tras = () => verLeads(f);
    const panel = $('#p2-panel'); panel.classList.add('p2-ancho');
    const vista = pref('vista', 'lista'); const orden = pref('orden', 'prio');
    const imp = d.importe;
    const put = (l, b, msg = 'Guardado') => api('PUT', `/api/p2/leads/${l.id}`, b).then(() => { aviso(msg); tras(); }).catch((e) => aviso(e.message, true));
    const estrella = (l) => (l.estado === 'lead' ? el('button', { class: `ghost p2-lstar ${l.lead_prioridad ? 'on' : ''}`, title: l.lead_prioridad ? 'Quitar la prioridad' : 'Priorizar: siempre arriba',
      'aria-label': 'Prioridad', 'aria-pressed': String(!!l.lead_prioridad), onclick: (ev) => { ev.stopPropagation(); put(l, { prioridad: !l.lead_prioridad }, l.lead_prioridad ? 'Sin prioridad' : '⭐ Priorizado'); } }, l.lead_prioridad ? '★' : '☆') : el('span', { class: 'p2-lstar' }));
    const acciones = (l) => el('div', { class: 'p2-acc' },
      el('button', { class: 'ghost mini', onclick: () => abrir(l.id) }, 'Abrir →'),
      l.estado === 'lead' ? el('button', { class: 'mini p2-accion', onclick: () => prepararLead(l) }, '➜ Presupuestar') : null,
      l.estado === 'lead' ? el('button', { class: 'ghost mini', title: 'Descartar', 'aria-label': 'Descartar', onclick: () => descartarLead(l, tras) }, '✕') : null,
      l.estado === 'descartado' ? el('button', { class: 'ghost mini', onclick: async () => { await api('POST', `/api/p2/leads/${l.id}/reabrir`, {}); tras(); } }, '↺ Reabrir') : null,
      !['lead', 'descartado'].includes(l.estado) ? el('span', { class: `p2-chip ${l.estado}` }, l.estado) : null);
    const quien = (l) => l.cliente || l.lead_datos?.cliente?.nombre || l.lead_datos?.cliente?.contacto_nombre || 'sin identificar';
    const plazo = (l) => {
      const s = l.lead_estim?.plazo_oferta; if (!s) return el('span', { class: 'ayuda' }, '—');
      const n = diasA(s);
      return el('span', { class: `p2-lplazo ${n < 0 ? 'pasado' : n <= 6 ? 'pronto' : ''}`, title: `Plazo para entregar la oferta: ${s}` }, `${ddmm(s)}${n >= 0 && n <= 6 ? ` · ${n}d` : ''}`);
    };
    // fila de la lista compacta: responsable y próximo paso se editan al pulsar (✎ abre la gestión debajo)
    const fila = (l) => {
      const tel = telDe(l); const t = imp ? tramo(l) : null; const vence = l.proximo_en && String(l.proximo_en).slice(0, 10) <= hoyISO();
      const gest = el('div', { class: 'p2-lrow-gest', hidden: true }, l.estado === 'lead' ? gestionLead(l, d.usuarios, tras) : null);
      const resp = l.estado === 'lead' ? el('select', { class: 'p2-lresp', 'aria-label': 'Responsable', onchange: (ev) => put(l, { responsable_id: ev.target.value || null }) },
        el('option', { value: '' }, 'sin asignar'), d.usuarios.map((u) => el('option', { value: u.id, selected: u.id === l.responsable_id }, u.nombre))) : el('span', { class: 'ayuda' }, l.responsable || '—');
      const nArch = (l.archivos || []).length;
      const row = el('div', { class: `p2-lrow ${t ? `t-${t}` : 'sin'} ${vence ? 'vence' : ''}` },
        estrella(l),
        el('div', { class: 'p2-lrow-imp' }, chipImporte(l, imp)),
        conVistaPrevia(el('div', { class: 'p2-lrow-main' },
          el('a', { class: 'p2-lead-tit', href: `/presupuestos2.html?p=${l.id}`, onclick: (ev) => { ev.preventDefault(); abrir(l.id); } }, l.alias ? `${l.alias} · ${l.titulo}` : l.titulo),
          el('div', { class: 'p2-lrow-sub' }, el('span', { class: 'p2-chip' }, l.origen_txt || 'lead'), ' ', quien(l),
            tel ? el('a', { href: `tel:${tel.replace(/\s/g, '')}`, class: 'p2-lead-tel' }, ` · 📞 ${tel}`) : null,
            nArch ? ` · ${(l.archivos || []).some(esImg) ? '🖼' : '📎'} ${l.adjuntos}` : '', l.correos ? ` · ✉ ${l.correos}` : '',
            l.cliente_estado === 'contestado' ? el('span', { class: 'p2-chip aceptado' }, ' 📧 ha contestado') : null,
            ` · ${l.codigo} · ${hace(l.lead_en)}`)), l),
        el('div', { class: 'p2-lrow-resp' }, resp),
        el('button', { class: `ghost p2-lrow-paso ${vence ? 'p2-rojo' : ''}`, title: 'Próximo paso: pulsa para cambiarlo', onclick: () => { gest.hidden = !gest.hidden; } },
          l.proximo_paso ? `${l.proximo_paso}${l.proximo_en ? ` · ${ddmm(String(l.proximo_en).slice(0, 10))}` : ''}` : el('span', { class: 'ayuda' }, '✎ próximo paso')),
        el('div', { class: 'p2-lrow-plazo' }, plazo(l)),
        acciones(l));
      return el('div', {}, row, gest);
    };
    const tarjeta = (l) => {
      const tel = telDe(l); const ld = l.lead_datos || {}; const t = imp ? tramo(l) : null;
      const resumen = ld.resumen || String(l.encargo || '').replace(/\s+/g, ' ').slice(0, 220);
      return el('article', { class: `p2-lead ${t ? `t-${t}` : ''} ${l.proximo_en && String(l.proximo_en).slice(0, 10) <= hoyISO() ? 'p2-lead-vence' : ''}` },
        el('div', { class: 'p2-lead-cab' }, estrella(l), chipImporte(l, imp),
          el('span', { class: 'p2-chip' }, l.origen_txt || 'lead'), el('small', { class: 'ayuda' }, ` ${l.codigo} · ${hace(l.lead_en)}${l.creado_por_nombre ? ` · ${l.creado_por_nombre}` : ''}`),
          l.cliente_estado === 'contestado' ? el('span', { class: 'p2-chip aceptado' }, '📧 ha contestado') : l.cliente_estado === 'esperando' ? el('span', { class: 'p2-chip' }, '⏳ esperando al cliente') : null,
          ld.leyendo ? el('small', { class: 'ayuda' }, ' · la IA lo está leyendo…') : null, l.lead_estim?.plazo_oferta ? plazo(l) : null),
        conVistaPrevia(el('a', { class: 'p2-lead-tit', href: `/presupuestos2.html?p=${l.id}`, onclick: (ev) => { ev.preventDefault(); abrir(l.id); } }, l.titulo), l),
        el('div', { class: 'p2-lead-quien' }, quien(l), l.contacto ? ` · ${l.contacto}` : '', tel ? el('a', { href: `tel:${tel.replace(/\s/g, '')}`, class: 'p2-lead-tel' }, ` 📞 ${tel}`) : null,
          l.adjuntos ? el('small', { class: 'ayuda' }, ` · 📎 ${l.adjuntos}`) : null, l.correos ? el('small', { class: 'ayuda' }, ` · ✉ ${l.correos}`) : null),
        resumen ? el('p', { class: 'p2-lead-res' }, resumen) : null,
        l.estado === 'lead' ? gestionLead(l, d.usuarios, null) : null,
        l.estado === 'descartado' ? el('p', { class: 'ayuda' }, `✕ Descartado${l.decision_nota ? `: ${l.decision_nota}` : ''}`) : null,
        acciones(l));
    };
    const cabGrupo = (g) => el('div', { class: 'p2-lgrupo-cab' }, `🏢 ${g.grupo} · 1 obra · ${g.leads.length} peticiones · se presupuesta una vez para todas`,
      el('button', { class: 'ghost mini', title: 'Deshacer el grupo', onclick: async () => { for (const l of g.leads) await api('POST', `/api/p2/leads/${l.id}/desagrupar`, {}); tras(); } }, 'Separar'));
    const bloques = ordenar(d.leads, orden);
    let cuerpo;
    if (!d.leads.length) cuerpo = el('p', { class: 'ayuda' }, f === 'abiertos' ? 'No hay leads abiertos. Las peticiones que lleguen por correo y las capturas «🎯 Lead» del móvil aparecerán aquí.' : 'Ninguno.');
    else if (vista === 'tarjetas') {
      // los sueltos seguidos comparten rejilla; un grupo va en su recuadro
      const trozos = [];
      for (const b of bloques) {
        if (b.grupo) trozos.push(el('div', { class: 'p2-lgrupo' }, cabGrupo(b), el('div', { class: 'p2-leads' }, b.leads.map(tarjeta))));
        else { const ult = trozos[trozos.length - 1]; if (ult?.classList.contains('p2-leads-suelto')) ult.append(tarjeta(b.leads[0])); else trozos.push(el('div', { class: 'p2-leads p2-leads-suelto' }, tarjeta(b.leads[0]))); }
      }
      cuerpo = el('div', {}, trozos);
    }
    else if (vista === 'resp') {
      const cols = [{ id: null, nombre: 'Sin asignar' }, ...d.usuarios].map((u) => ({ ...u, ls: bloques.flatMap((b) => b.leads).filter((l) => (l.responsable_id || null) === u.id) })).filter((c) => c.id == null || c.ls.length);
      cuerpo = el('div', { class: 'p2-lresp-cols' }, cols.map((c) => el('div', { class: 'p2-lresp-col' }, el('h3', {}, `${c.nombre} `, el('small', { class: 'ayuda' }, String(c.ls.length))),
        c.ls.length ? c.ls.map((l) => conVistaPrevia(el('div', { class: `p2-lmini ${imp && tramo(l) ? `t-${tramo(l)}` : 'sin'}`, onclick: () => abrir(l.id) },
          el('div', {}, estrella(l), chipImporte(l, imp), ' ', plazo(l)), el('b', {}, l.alias ? `${l.alias} · ${l.titulo}` : l.titulo), el('small', { class: 'ayuda' }, quien(l)),
          l.proximo_paso ? el('small', {}, `➜ ${l.proximo_paso}`) : null), l)) : el('p', { class: 'ayuda' }, 'Nada'))));
    } else cuerpo = el('div', { class: 'p2-lrows' }, bloques.map((b) => (b.grupo ? el('div', { class: 'p2-lgrupo' }, cabGrupo(b), b.leads.map(fila)) : fila(b.leads[0]))));
    const titulos = new Map(d.leads.map((l) => [l.id, l]));
    const props = (d.propuestas || []).map((g) => el('div', { class: 'p2-lprop' },
      el('span', {}, `🤝 ¿Misma obra? «${g.nombre}»: `, g.ids.map((id) => titulos.get(id)).filter(Boolean).map((l) => `${quien(l)} (${l.codigo})`).join(' · '),
        g.a_grupo ? ' → al grupo que ya existe' : ''),
      el('button', { class: 'mini p2-accion', onclick: async () => { await api('POST', '/api/p2/leads/agrupar', { ids: g.ids, nombre: g.nombre, anadir: !!g.a_grupo }); aviso('Agrupados'); tras(); } }, g.a_grupo ? 'Añadir al grupo' : 'Agrupar'),
      el('button', { class: 'ghost mini', onclick: async () => { await api('POST', '/api/p2/leads/agrupar', { ids: g.ids.filter((id) => !titulos.get(id)?.lead_grupo), rechazar: true }); tras(); } }, 'No es la misma')));
    panel.replaceChildren(
      el('div', { class: 'p2-barra' },
        el('button', { class: 'ghost', onclick: verLista }, '← Presupuestos'),
        el('h2', {}, '🎯 Leads'),
        el('button', { class: 'primario', onclick: () => nuevoLead(d.usuarios) }, '+ Nuevo lead')),
      el('div', { class: 'p2-lbarra' },
        el('div', { class: 'p2-tabs' }, FILTROS_L.map(([k, t]) => el('button', { class: k === f ? 'activo' : 'ghost', onclick: () => verLeads(k) }, t, d.n[k] != null ? el('small', {}, ` ${d.n[k]}`) : null))),
        el('div', { class: 'p2-tabs' }, el('small', { class: 'ayuda' }, 'Ordenar '), ORDENES.map(([k, t]) => el('button', { class: k === orden ? 'activo' : 'ghost', onclick: () => { fijar('orden', k); tras(); } }, t))),
        el('div', { class: 'p2-tabs' }, VISTAS_L.map(([k, t]) => el('button', { class: k === vista ? 'activo' : 'ghost', onclick: () => { fijar('vista', k); tras(); } }, t)))),
      imp ? el('div', { class: 'p2-lleyenda ayuda' }, TRAMOS.map(([, k, t]) => el('span', {}, el('i', { class: `p2-ldot t-${k}` }), t)),
        el('span', {}, '· importe estimado por la IA de un vistazo (rango y confianza): orientativo, no es un presupuesto · pasa el ratón por un lead para ver sus fotos o su resumen')) : null,
      ...props,
      cuerpo);
  }
  async function nuevoLead(usuarios) {
    const v = {};
    const inp = (k, ph, tipo = 'text') => (v[k] = el('input', { type: tipo, placeholder: ph, class: 'p2-busca', 'aria-label': ph }));
    const origen = el('select', { 'aria-label': 'Origen' }, [['telefono', '📞 Llamada'], ['visita', '🚗 Visita'], ['web', '🌐 Web'], ['manual', '✎ Otro']].map(([k, t]) => el('option', { value: k }, t)));
    const que = el('textarea', { rows: 5, class: 'p2-desp-ta', placeholder: 'Qué necesita, medidas, plazos, cómo nos ha conocido…' });
    const dlg = el('dialog', { class: 'p2-desp' },
      el('h3', {}, '🎯 Nuevo lead'),
      el('div', { class: 'p2-lead-form' }, origen, inp('nombre', 'Empresa o persona'), inp('contacto', 'Persona de contacto'), inp('telefono', 'Teléfono', 'tel'), inp('email', 'Correo', 'email'), inp('obra', 'Dirección de la obra')),
      que,
      el('div', { class: 'p2-lead-form' }, inp('proximo_paso', 'Próximo paso (p. ej. llamar el lunes)'), inp('proximo_en', 'Fecha', 'date')),
      el('div', { class: 'p2-acc' }, el('button', { class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { class: 'primario', onclick: async () => {
          try {
            const b = Object.fromEntries(Object.entries(v).map(([k, n]) => [k, n.value])); b.origen = origen.value; b.texto = que.value;
            const r = await api('POST', '/api/p2/leads', b); dlg.close(); aviso(`Lead ${r.codigo} creado`); verLeads();
          } catch (e) { aviso(e.message, true); }
        } }, 'Crear')));
    document.body.append(dlg); dlg.showModal(); dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
  }
  /* 📁 Expediente: el código (lo pone Planéalo, no se toca) y el alias, el nombre corto con el que todos lo reconocen.
     El alias es del expediente: lo comparten el lead, sus presupuestos y el proyecto. */
  function bandaExpediente(p, put, conProyecto = true) {
    if (!p.expediente_codigo) return null;
    const alias = el('input', { class: 'p2-busca p2-alias', value: p.alias || '', maxlength: 60, placeholder: 'Alias: «Casa Pons», «Hotel Binibeca»…', 'aria-label': 'Alias del expediente',
      title: 'Nombre corto del expediente: se ve en el lead, los presupuestos, el proyecto, la agenda y las citas' });
    alias.addEventListener('change', () => put({ alias: alias.value }, alias.value.trim() ? `Alias: ${alias.value.trim()}` : 'Alias quitado'));
    return el('div', { class: 'p2-expd' },
      el('span', { class: 'p2-exp-cod', title: 'Código del expediente: el mismo del lead al presupuesto y al proyecto. Lo pone Planéalo.' }, `📁 ${p.expediente_codigo}`),
      alias,
      conProyecto && p.proyecto_id ? el('a', { class: 'boton ghost mini', href: `/proyectos.html?p=${p.proyecto_id}` }, `🏗 Proyecto ${p.proyecto_codigo || ''}`) : null,
      el('a', { class: 'boton ghost mini', title: 'Poner una cita de este expediente (visita, reunión, llamada…)',
        href: `/agenda.html?${new URLSearchParams({ exp: p.expediente_id, txt: `${p.expediente_codigo}${p.alias ? ` · ${p.alias}` : ''}` })}` }, '📅 Cita'),
      (p.capitulos || []).length ? el('button', { class: 'ghost mini', title: 'Hacer una copia entera para otro cliente (la misma obra la piden varias constructoras)', onclick: () => clonar(p) }, '⧉ Clonar') : null);
  }
  /* ⧉ Clonar para otra constructora: copia entera (partidas, mediciones, precios, márgenes y archivos) con su propio
     código, en preparación y para el cliente elegido */
  function clonar(p) {
    let cli = null;
    const titulo = el('input', { class: 'p2-busca', value: p.titulo, maxlength: 200, 'aria-label': 'Título de la copia' });
    const hueco = el('div');
    const pintarCli = () => hueco.replaceChildren(fichaCampo({
      etiqueta: 'Para el cliente', abierto: true, id: cli?.id, nombre: cli?.nombre, sub: cli ? [cli.cif, cli.localidad].filter(Boolean).join(' · ') : '',
      url: '/api/p2/clientes', placeholder: 'Buscar la constructora por nombre o CIF…',
      fila: (c) => [c.nombre, [c.cif, c.localidad].filter(Boolean).join(' · ')],
      poner: (c) => { cli = c; if (titulo.value === p.titulo) titulo.value = `${p.titulo} · ${c.nombre}`.slice(0, 200); pintarCli(); },
      quitar: (ev) => { ev?.preventDefault?.(); cli = null; pintarCli(); },
      crear: async (q) => {
        const nombre = prompt('Nombre o razón social del cliente', q || ''); if (!nombre) return;
        try { cli = await guardar('POST', '/api/p2/clientes', { nombre, cif: prompt('CIF / NIF (puedes dejarlo vacío)', '') || null }, `Cliente «${c0(nombre)}» creado`); pintarCli(); } catch (e) { aviso(e.message, true); }
      },
    }));
    pintarCli();
    const d = el('dialog', { class: 'p2-dlg-clonar' },
      el('h3', {}, `⧉ Clonar ${p.codigo}`),
      el('p', { class: 'ayuda' }, 'Se copia entero: capítulos, partidas, mediciones, descomposición, márgenes, preguntas, redacción y los archivos del expediente. Queda como un presupuesto nuevo, con su propio código y en preparación. No se copian el contacto, el envío, la aceptación ni las observaciones del Interventor.'),
      hueco,
      el('label', { class: 'p2-ficha' }, el('span', {}, 'Título'), titulo),
      el('div', { class: 'p2-barra' },
        el('button', { class: 'ghost', type: 'button', onclick: () => d.close() }, 'Cancelar'),
        el('button', { class: 'primario', type: 'button', onclick: async () => {
          try {
            const n = await guardar('POST', `/api/p2/presupuestos/${p.id}/clonar`, { cliente_id: cli?.id || null, titulo: titulo.value }, 'Copia creada');
            d.close(); est.p = n; est.partida = null; verPresupuesto();
          } catch (e) { aviso(e.message, true); }
        } }, 'Clonar')));
    d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal();
  }
  async function crearProyectoYa(p, tras) {
    if (!confirm(`¿Crear ya el proyecto de «${p.alias || p.titulo}»?\n\nNace con el código del expediente y los datos del lead. El lead sigue abierto para presupuestarlo cuando toque.`)) return;
    try {
      const r = await api('POST', `/api/p2/presupuestos/${p.id}/proyecto`, {});
      aviso(`🏗 Proyecto ${r.codigo} creado`);
      await tras();
    } catch (e) { aviso(e.message, true); }
  }
  async function verLead() {
    const p = est.p; est.vista = 'presupuesto'; marcar({ v: 'p', p: p.id });
    const usuarios = await api('GET', '/api/p2/leads/usuarios').catch(() => []);
    const ld = p.lead_datos || {};
    const tras = async () => { est.p = await api('GET', `/api/p2/presupuestos/${p.id}`); verPresupuesto(); };
    const put = (b, msg) => guardar('PUT', `/api/p2/presupuestos/${p.id}`, b, msg).then((r) => { est.p = r; verPresupuesto(); });
    const k = ld.cliente || {};
    const datoLeido = (t, val) => (val ? el('div', {}, el('small', { class: 'ayuda' }, `${t}: `), val) : null);
    $('#p2-panel').replaceChildren(
      el('div', { class: 'p2-barra' },
        el('button', { class: 'ghost', onclick: () => verLeads() }, '← Leads'),
        el('h2', {}, `🎯 ${p.codigo} · `, campo(p.titulo, (v) => put({ titulo: v }, 'Guardado'), { class: 'p2-titulo', disabled: p.estado !== 'lead' || !!p.oculto_en })),
        !p.oculto_en ? el('button', { class: 'ghost peligro', title: 'Borrar el lead (si tiene algo asociado, se oculta)', onclick: () => borrarPresupuesto(p, () => verLeads()) }, '🗑 Borrar') : null),
      bandaOculto(p),
      bandaExpediente(p, put),
      el('section', { class: 'p2-bloque p2-lead-ficha' },
        el('div', { class: 'p2-lead-cab' }, el('span', { class: 'p2-chip' }, ({ correo: '📧 Correo', captura: '📱 Móvil', telefono: '📞 Teléfono', visita: '🚗 Visita', web: '🌐 Web', v1: '↪ Antiguo' })[p.lead_origen] || '✎ A mano'),
          el('small', { class: 'ayuda' }, ` desde ${new Date(p.lead_en || p.creado).toLocaleDateString('es-ES')}`),
          p.estado === 'descartado' ? el('b', { class: 'p2-rojo' }, ` · ✕ Descartado${p.decision_nota ? `: ${p.decision_nota}` : ''}`) : null),
        ld.leyendo ? el('p', { class: 'ayuda' }, '⏳ La IA está leyendo la nota y los archivos…') : ld.error ? el('p', { class: 'p2-rojo' }, ld.error) : null,
        ld.resumen ? el('p', {}, el('b', {}, ld.resumen)) : null,
        el('div', { class: 'p2-lead-datos' },
          datoLeido('Quién', [k.nombre, k.contacto_nombre, k.contacto_cargo].filter(Boolean).join(' · ')),
          datoLeido('Teléfono', k.telefono ? el('a', { href: `tel:${String(k.telefono).replace(/\s/g, '')}` }, `📞 ${k.telefono}`) : null),
          datoLeido('Correo', k.email), datoLeido('CIF', k.cif),
          datoLeido('Obra', [ld.obra?.nombre, ld.obra?.direccion, ld.obra?.localidad].filter(Boolean).join(', ')),
          datoLeido('Podría necesitar', (ld.que_necesita || []).join(' · ')),
          datoLeido('Otros contactos', (ld.otros_contactos || []).map((o) => [o.papel, o.nombre, o.telefono].filter(Boolean).join(' ')).join(' · ')),
          datoLeido('Dudas', (ld.dudas || []).join(' · '))),
        p.estado === 'lead' ? gestionLead(p, usuarios, tras) : null,
        el('div', { class: 'p2-acc' },
          p.estado === 'lead' ? el('button', { class: 'primario', onclick: () => prepararLead(p) }, '➜ Presupuestar') : null,
          p.estado === 'lead' && !p.proyecto_id ? el('button', { class: 'ghost', title: 'Abre el proyecto ahora, con el mismo código, sin esperar a un presupuesto aceptado (urgencias, administración, garantías)', onclick: () => crearProyectoYa(p, tras) }, '🏗 Crear el proyecto ya') : null,
          p.estado === 'lead' ? el('button', { class: 'ghost', onclick: () => descartarLead(p, tras) }, '✕ Descartar') : null,
          p.estado === 'descartado' ? el('button', { class: 'ghost', onclick: async () => { await api('POST', `/api/p2/leads/${p.id}/reabrir`, {}); tras(); } }, '↺ Reabrir') : null,
          p.estado === 'lead' ? el('button', { class: 'ghost', title: 'La IA vuelve a leer la nota y los archivos del expediente', onclick: async () => { await api('POST', `/api/p2/leads/${p.id}/leer`, {}); aviso('Leyendo…'); setTimeout(tras, 6000); } }, '🤖 Volver a leer') : null)),
      el('div', { class: 'p2-cab p2-cab-ficha' },
        fichaCampo({
          etiqueta: 'Cliente', abierto: p.estado === 'lead', id: p.cliente_id, nombre: p.cliente,
          sub: [p.cliente_cif, p.cliente_localidad].filter(Boolean).join(' · '), href: p.cliente_id ? `/clientes.html?id=${p.cliente_id}` : null,
          url: '/api/p2/clientes', placeholder: 'Buscar cliente por nombre o CIF…',
          fila: (c) => [c.nombre, [c.cif, c.localidad].filter(Boolean).join(' · ')],
          poner: (c) => put({ cliente_id: c.id }, `Cliente: ${c.nombre}`), quitar: () => put({ cliente_id: null }, 'Cliente quitado'), crear: nuevoCliente,
        })),
      bloqueExpediente(p),
      bloqueConversacion(p),
      bloquePreguntas(p));
    if (ld.leyendo) setTimeout(() => { if (est.p?.id === p.id && esLead()) tras(); }, 8000);
  }

  /* ---------- ✉ La conversación con el cliente: lo que ha llegado por correo y lo que le hemos escrito, y escribirle ---------- */
  const fechaCorta = (f) => (f ? new Date(f).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
  function bloqueConversacion(p) {
    const caja = el('details', { class: 'p2-bloque p2-conv' }, el('summary', {}, el('b', {}, '✉ Conversación con el cliente'), el('small', { class: 'ayuda' }, ' · cargando…')));
    (async () => {
      const [cv, borrs] = await Promise.all([api('GET', `/api/p2/presupuestos/${p.id}/conversacion`).catch(() => null), api('GET', `/api/p2/presupuestos/${p.id}/borradores-cliente`).catch(() => [])]);
      if (!cv) return;
      // 🤝 lo que Planéalo ha preparado (para revisar) o enviado solo (⚙ Ajustes › Comunicación con el cliente)
      const pendB = borrs.filter((b) => b.estado === 'pendiente'); const autoB = borrs.filter((b) => b.automatico);
      const bloqueBorr = pendB.length || autoB.length ? el('div', {},
        pendB.map((b) => el('div', { class: 'p2-borr' }, el('b', {}, `✍ Para revisar: ${b.titulo}`), el('small', { class: 'ayuda' }, ` · ${fechaCorta(b.creado)}${b.para ? ` · a ${b.para}` : ''}`),
          b.por_que ? el('div', { class: 'ayuda' }, b.por_que) : null,
          el('details', {}, el('summary', {}, b.asunto || '(sin asunto)'), el('div', { class: 'p2-pre' }, b.texto || '')),
          el('div', { class: 'p2-acc' },
            b.tipo === 'presupuesto' ? el('span', { class: 'ayuda' }, 'Envíalo con «📨 Enviar al cliente» del presupuesto. ') : el('button', { class: 'primario mini', onclick: () => escribirCliente(p, b.modo || 'libre', b) }, '✉ Revisar y enviar'),
            el('button', { class: 'ghost mini', onclick: async () => { try { await api('POST', `/api/p2/borradores-cliente/${b.id}`, { estado: 'descartado' }); verPresupuesto(); } catch (e) { aviso(e.message, true); } } }, b.tipo === 'presupuesto' ? 'Visto' : 'Descartar')))),
        autoB.length ? el('details', { class: 'ayuda' }, el('summary', {}, `⚡ Enviado solo por Planéalo (${autoB.length})`),
          el('ul', {}, autoB.map((b) => el('li', {}, `${fechaCorta(b.creado)} · ${b.titulo}: «${b.asunto}» → ${b.para}`)))) : null) : null;
      const pend = (p.preguntas || []).filter((x) => x.estado !== 'contestada');
      const dias = p.cliente_estado_en ? Math.floor((Date.now() - new Date(p.cliente_estado_en)) / 86400000) : 0;
      const aviso2 = p.cliente_estado === 'contestado'
        ? el('div', { class: 'p2-conv-aviso' }, el('b', {}, `📧 El cliente ha contestado (${fechaCorta(p.cliente_estado_en)}). `),
          el('span', { class: 'ayuda' }, 'Su respuesta está en el encargo y, si contestaba alguna pregunta, apuntada en «Preguntas al cliente». '),
          abierto() ? el('button', { class: 'mini p2-accion', title: 'El Aparejador vuelve a leer el expediente con lo que ha contestado', onclick: async () => {
            try { const r = await api('POST', `/api/p2/presupuestos/${p.id}/aparejador`, {}); await api('PUT', `/api/p2/presupuestos/${p.id}/cliente-estado`, { estado: null }); seguirAgente(r.id, null, '🤖 El Aparejador relee el expediente', () => verPresupuesto()); } catch (e) { aviso(e.message, true); }
          } }, '🤖 Que el Aparejador lo relea') : null,
          el('button', { class: 'ghost mini', onclick: async () => { await api('PUT', `/api/p2/presupuestos/${p.id}/cliente-estado`, { estado: null }); est.p.cliente_estado = null; verPresupuesto(); } }, 'Visto'))
        : p.cliente_estado === 'esperando' ? el('div', { class: 'p2-conv-esp' }, `⏳ Esperando al cliente desde ${fechaCorta(p.cliente_estado_en)}${dias ? ` (${dias} día${dias > 1 ? 's' : ''})` : ''}. `,
          dias >= 3 ? el('button', { class: 'mini p2-accion', onclick: () => escribirCliente(p, 'recordatorio') }, '⏰ Mandar un recordatorio') : null) : null;
      caja.replaceChildren(...[
        el('summary', {}, el('b', {}, '✉ Conversación con el cliente'), el('small', { class: 'ayuda' }, ` · ${cv.n} correo(s)${p.cliente_estado === 'contestado' ? ' · 📧 ha contestado' : p.cliente_estado === 'esperando' ? ' · ⏳ esperando' : ''}`)),
        aviso2, bloqueBorr,
        el('div', { class: 'p2-acc' },
          el('button', { class: 'ghost', onclick: () => escribirCliente(p, 'libre') }, '✉ Escribir al cliente'),
          pend.length ? el('button', { class: 'ghost', onclick: () => escribirCliente(p, 'preguntas') }, `❓ Preguntarle lo pendiente (${pend.length})`) : null,
          p.estado === 'enviado' ? el('button', { class: 'ghost', onclick: () => escribirCliente(p, 'seguimiento') }, '📨 Seguimiento del presupuesto') : null),
        cv.n ? el('div', { class: 'p2-conv-lista' }, cv.mensajes.map((m) => el('div', { class: `p2-msg ${m.clase === 'enviado' ? 'p2-msg-env' : 'p2-msg-rec'}` },
          el('div', { class: 'p2-msg-cab' }, el('b', {}, m.clase === 'enviado' ? `Nosotros${m.usuario && m.usuario !== 'el sistema' ? ` (${m.usuario})` : m.usuario === 'el sistema' ? ' (automático)' : ''}` : m.de),
            el('small', { class: 'ayuda' }, ` · ${fechaCorta(m.fecha)}${m.adjuntos ? ` · 📎 ${m.adjuntos}` : ''}`)),
          m.asunto ? el('div', { class: 'p2-msg-as' }, m.asunto) : null,
          el('details', { open: m === cv.mensajes[cv.mensajes.length - 1] }, el('summary', {}, String(m.texto || '').replace(/\s+/g, ' ').slice(0, 140) + (String(m.texto || '').length > 140 ? '…' : '')),
            el('div', { class: 'p2-pre' }, String(m.texto || '').slice(0, 6000)))))) : el('p', { class: 'ayuda' }, 'Aún no hay correos. Lo que llegue del cliente por correo (respondiendo a algo nuestro o con el código del presupuesto en el asunto) aparecerá aquí.'),
      ].filter(Boolean));
      if (p.cliente_estado === 'contestado' || pendB.length) caja.open = true;
    })();
    return caja;
  }
  // escribir al cliente: la IA deja el borrador (preguntas, recordatorio, seguimiento o libre) y lo envía una persona
  async function escribirCliente(p, modo = 'libre', borr = null) {
    const para = el('input', { class: 'p2-busca', placeholder: 'correo del cliente', 'aria-label': 'Para' });
    const cc = el('input', { class: 'p2-busca', placeholder: 'CC (opcional)', 'aria-label': 'CC' });
    const asunto = el('input', { class: 'p2-busca', 'aria-label': 'Asunto' });
    const cuerpo = el('textarea', { rows: 12, class: 'p2-desp-ta', 'aria-label': 'Texto' });
    const instr = el('input', { class: 'p2-busca', placeholder: 'Qué quieres decirle (opcional): la IA rehace el borrador con esto', 'aria-label': 'Indicación' });
    const porque = el('p', { class: 'ayuda' });
    const marcar = el('input', { type: 'checkbox', checked: borr ? !!borr.marcar_preguntas : modo === 'preguntas' || modo === 'recordatorio' });
    const TIT = { libre: '✉ Escribir al cliente', preguntas: '❓ Preguntar al cliente', recordatorio: '⏰ Recordatorio', seguimiento: '📨 Seguimiento' };
    const generar = async () => {
      cuerpo.value = 'La IA está escribiendo el borrador…'; cuerpo.disabled = true;
      try {
        const d = await api('POST', `/api/p2/presupuestos/${p.id}/correo/borrador`, { modo, instruccion: instr.value });
        if (!para.value) para.value = d.para || '';
        asunto.value = d.asunto; cuerpo.value = d.texto; porque.textContent = d.por_que ? `Por qué: ${d.por_que} · ${d.modelo}` : d.modelo || '';
      } catch (e) { cuerpo.value = ''; aviso(e.message, true); }
      cuerpo.disabled = false;
    };
    const dlg = el('dialog', { class: 'p2-desp' },
      el('h3', {}, TIT[modo] || TIT.libre, el('small', { class: 'ayuda' }, ` · ${p.codigo}`)),
      el('label', { class: 'p2-texto' }, el('span', {}, 'Para'), para), cc,
      el('label', { class: 'p2-texto' }, el('span', {}, 'Asunto'), asunto), cuerpo, porque,
      el('div', { class: 'p2-acc' }, instr, el('button', { class: 'ghost', onclick: generar }, '↻ Rehacer borrador')),
      (p.preguntas || []).some((x) => x.estado !== 'contestada') ? el('label', { class: 'p2-desp-chk' }, marcar, ' Marcar las preguntas pendientes como enviadas') : null,
      el('p', { class: 'ayuda' }, 'Sale desde la cuenta de presupuestos (o dentro del hilo si el cliente ya nos escribió), con el código en el asunto: cuando conteste, su respuesta vuelve a este presupuesto sola.'),
      el('div', { class: 'p2-acc' },
        el('button', { class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { class: 'primario', onclick: async () => {
          try {
            const r = await api('POST', `/api/p2/presupuestos/${p.id}/correo`, { para: para.value, cc: cc.value, asunto: asunto.value, texto: cuerpo.value, marcar_preguntas: marcar.checked });
            if (borr) await api('POST', `/api/p2/borradores-cliente/${borr.id}`, { estado: 'enviado' }).catch(() => {});
            dlg.close(); aviso(`Enviado a ${r.para}`); est.p = await api('GET', `/api/p2/presupuestos/${p.id}`); verPresupuesto();
          } catch (e) { aviso(e.message, true); }
        } }, 'Enviar')));
    document.body.append(dlg); dlg.showModal();
    dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
    para.value = p.contacto_email || p.cliente_email || '';
    if (borr) { para.value = borr.para || para.value; asunto.value = borr.asunto || ''; cuerpo.value = borr.texto || ''; porque.textContent = borr.por_que || 'Preparado por Planéalo: revísalo antes de enviarlo.'; }
    else generar();
  }
  /* ---------- 📄 El documento para el cliente: ✍️ Redactor, marca, formato, condiciones, PDF, envío y aceptación ---------- */
  function bloqueDocumento(p) {
    const caja = el('details', { class: 'p2-bloque p2-doc' }, el('summary', {}, el('b', {}, '📄 Documento para el cliente'), el('small', { class: 'ayuda' }, ' · cargando…')));
    (async () => {
      const d = await api('GET', `/api/p2/presupuestos/${p.id}/documento`).catch(() => null);
      if (!d) return;
      const R = d.redaccion || {}; const C = R.condiciones || {}; const D = R.datos || {};
      const guardarDoc = async (b, msg = 'Guardado') => { await guardar('PUT', `/api/p2/presupuestos/${p.id}/documento`, b, msg); };
      const guardarR = (camino, v) => {
        const r = JSON.parse(JSON.stringify(R)); let o = r;
        for (const k of camino.slice(0, -1)) o = (o[k] ||= {});
        o[camino[camino.length - 1]] = v;
        Object.assign(R, r); return guardarDoc({ redaccion: r });
      };
      const lineasDe = (v) => String(v || '').split('\n').map((x) => x.trim()).filter(Boolean);
      const formatoSel = el('select', { 'aria-label': 'Formato', onchange: (ev) => guardarDoc({ formato: ev.target.value || null }, 'Formato guardado') },
        el('option', { value: '' }, '— formato —'), Object.entries(d.formatos).map(([k, t]) => el('option', { value: k, selected: d.formato === k }, t)));
      const marcaSel = el('select', { 'aria-label': 'Marca', onchange: (ev) => guardarDoc({ marca: ev.target.value }, 'Marca guardada') },
        d.marcas.map((m) => el('option', { value: m.clave, selected: d.marca === m.clave }, m.nombre)));
      const red = d.redactor;
      const ac = d.aceptacion || {};
      const estadoAc = ac.decision ? (ac.decision.estado === 'aceptado'
        ? el('span', { class: 'p2-ok' }, `✍ Aceptado y firmado por ${ac.decision.nombre} el ${new Date(ac.decision.fecha).toLocaleDateString('es-ES')} `, el('a', { href: `/api/p2/presupuestos/${p.id}/aceptacion/${ac.decision.id}/pdf`, target: '_blank' }, 'certificado'))
        : el('span', { class: 'p2-rojo' }, `✕ Rechazado: ${ac.decision.motivo || ''}`))
        : ac.enviado_en ? el('span', { class: 'ayuda' }, `📨 Enviado el ${new Date(ac.enviado_en).toLocaleDateString('es-ES')}${ac.visto_en ? ` · 👁 abierto por el cliente el ${new Date(ac.visto_en).toLocaleDateString('es-ES')}` : ' · aún no lo ha abierto'}`) : null;
      const verPdf = () => window.open(`/api/p2/presupuestos/${p.id}/pdf${formatoSel.value ? `?formato=${formatoSel.value}` : ''}`, '_blank');
      const fotos = (p.adjuntos || []).filter((a) => /^image\/(jpeg|png)$|^application\/pdf$/.test(a.tipo));
      caja.replaceChildren(...[
        el('summary', {}, el('b', {}, '📄 Documento para el cliente'),
          el('small', { class: 'ayuda' }, ` · ${d.formato ? d.formatos[d.formato] : 'sin formato'}${R.resumen ? ' · redactado' : ' · sin redactar'}`), estadoAc ? ' · ' : null, estadoAc),
        el('div', { class: 'p2-acc' },
          abierto() ? el('button', { class: 'primario', title: 'Propone formato, resumen, textos de las partidas, condiciones y el correo; lo revisas antes', onclick: () => redactor(p) }, '✍️ Redactor') : null,
          red && red.estado === 'para_revisar' ? el('button', { class: 'mini p2-accion', onclick: () => revisarRedactor(red.id, p) }, '👀 Revisar la propuesta del Redactor') : null,
          red && red.estado === 'trabajando' ? el('button', { class: 'ghost mini', onclick: () => seguirAgente(red.id, null, '✍️ Redactor trabajando', () => revisarRedactor(red.id, p)) }, '⏳ Redactor trabajando…') : null,
          el('label', {}, 'Marca ', marcaSel), el('label', {}, 'Formato ', formatoSel),
          el('button', { class: 'ghost', onclick: verPdf }, '👁 Ver PDF'),
          el('button', { class: 'ghost', onclick: () => enviarCliente(p, d, formatoSel.value) }, '📨 Enviar al cliente')),
        el('div', { class: 'p2-doc-grid' },
          el('label', { class: 'p2-texto' }, el('span', {}, 'Resumen'), campo(R.resumen || '', (v) => guardarR(['resumen'], v), { multilinea: true, rows: 3, placeholder: 'Qué se hace, dónde y con qué (lo escribe el Redactor)' })),
          el('label', { class: 'p2-texto' }, el('span', {}, 'Por qué recomendamos esta solución'), campo(R.recomendacion || '', (v) => guardarR(['recomendacion'], v), { multilinea: true, rows: 3 })),
          el('label', { class: 'p2-texto' }, el('span', {}, 'Forma de pago'), campo(C.forma_pago || '', (v) => guardarR(['condiciones', 'forma_pago'], v), { multilinea: true, rows: 2 })),
          el('label', { class: 'p2-texto' }, el('span', {}, 'Plazo'), campo(C.plazo || '', (v) => guardarR(['condiciones', 'plazo'], v), { multilinea: true, rows: 2 })),
          el('label', { class: 'p2-texto' }, el('span', {}, 'Garantías (una por línea)'), campo((C.garantias || []).join('\n'), (v) => guardarR(['condiciones', 'garantias'], lineasDe(v)), { multilinea: true, rows: 3 })),
          el('label', { class: 'p2-texto' }, el('span', {}, 'No incluye (una por línea)'), campo((C.exclusiones || []).join('\n'), (v) => guardarR(['condiciones', 'exclusiones'], lineasDe(v)), { multilinea: true, rows: 3 })),
          el('label', { class: 'p2-texto' }, el('span', {}, 'Validez (días)'), campo(C.validez_dias ?? '', (v) => guardarR(['condiciones', 'validez_dias'], Number(v) || null), { inputmode: 'numeric' })),
          el('label', { class: 'p2-texto' }, el('span', {}, 'Condiciones técnicas (licitación, una por línea)'), campo((C.tecnicas || []).join('\n'), (v) => guardarR(['condiciones', 'tecnicas'], lineasDe(v)), { multilinea: true, rows: 3 }))),
        el('details', {}, el('summary', {}, 'Datos de licitación, parámetros y normativa'),
          el('div', { class: 'p2-doc-grid' },
            ...[['expediente', 'Expediente'], ['promotor', 'Promotor'], ['emplazamiento', 'Emplazamiento'], ['documento', 'Documento base (de dónde salen las mediciones)']]
              .map(([k, t]) => el('label', { class: 'p2-texto' }, el('span', {}, t), campo(D[k] || '', (v) => guardarR(['datos', k], v)))),
            el('label', { class: 'p2-texto' }, el('span', {}, 'Parámetros técnicos (Clave: valor, uno por línea)'),
              campo((R.parametros || []).map((x) => `${x.clave}: ${x.valor}`).join('\n'), (v) => guardarR(['parametros'], lineasDe(v).map((l) => { const [k, ...r] = l.split(':'); return { clave: k.trim(), valor: r.join(':').trim() }; }).filter((x) => x.clave && x.valor)), { multilinea: true, rows: 4 })),
            el('label', { class: 'p2-texto' }, el('span', {}, 'Normativa (una por línea)'), campo((R.normativa || []).join('\n'), (v) => guardarR(['normativa'], lineasDe(v)), { multilinea: true, rows: 4 })))),
        fotos.length ? el('details', {}, el('summary', {}, `Fotos y planos en el PDF (${fotos.filter((a) => a.en_pdf).length} de ${fotos.length})`),
          fotos.map((a) => el('label', { class: 'p2-desp-chk' }, el('input', { type: 'checkbox', checked: !!a.en_pdf, onchange: async (ev) => {
            try { await api('PUT', `/api/presupuestos-adjuntos/${a.id}`, { en_pdf: ev.target.checked }); a.en_pdf = ev.target.checked; } catch (e) { aviso(e.message, true); ev.target.checked = !ev.target.checked; }
          } }), ` ${a.nombre}`, el('small', { class: 'ayuda' }, ' (sale en el formato técnico-comercial)')))) : null,
        ac.enlace ? el('p', { class: 'ayuda' }, '🔗 Enlace de aceptación: ', el('a', { href: ac.enlace, target: '_blank' }, 'abrir'), ' · ',
          el('button', { class: 'ghost mini', onclick: () => navigator.clipboard.writeText(ac.enlace).then(() => aviso('Enlace copiado')) }, 'Copiar')) : null].filter(Boolean));
      if (red?.estado === 'para_revisar') caja.open = true;
    })();
    return caja;
  }
  async function redactor(p) {
    const ind = prompt('✍️ Redactor: ¿alguna indicación? (opcional: tono, formato, algo que destacar…)', '');
    if (ind === null) return;
    try {
      const r = await api('POST', `/api/p2/presupuestos/${p.id}/redactor`, { indicaciones: ind || null });
      seguirAgente(r.id, null, '✍️ Redactor trabajando', () => revisarRedactor(r.id, p));
    } catch (e) { aviso(e.message, true); }
  }
  // la propuesta del Redactor: qué te quedas (formato, resumen, condiciones, correo, datos y cada texto de partida)
  async function revisarRedactor(jobId, p) {
    const j = await api('GET', `/api/p2/agentes/${jobId}`);
    const r = j.resultado || {};
    if (j.estado === 'error' || !j.resultado) return aviso(j.error || 'El Redactor no ha dejado propuesta', true);
    const partes = new Set(['formato', 'resumen', 'condiciones', 'correo', 'datos']); const textos = new Set((r.textos || []).map((t) => t.partida_id));
    const chk = (set, k) => el('input', { type: 'checkbox', checked: set.has(k), onchange: (ev) => { if (ev.target.checked) set.add(k); else set.delete(k); } });
    const todas = p.capitulos.flatMap((c) => c.partidas);
    const C = r.condiciones || {};
    const sec = (k, t, ...cont) => el('section', { class: 'p2-red-sec' }, el('label', { class: 'p2-desp-chk' }, chk(partes, k), el('b', {}, ` ${t}`)), ...cont);
    const pre = (t) => (t ? el('div', { class: 'p2-pre' }, t) : null);
    const dlg = el('dialog', { class: 'p2-desp p2-red' },
      el('h3', {}, '✍️ Propuesta del Redactor', el('small', { class: 'ayuda' }, ` · ${p.codigo}`)),
      (r.avisos || []).length ? el('div', { class: 'p2-int' }, el('b', {}, '⚠ Antes de enviar'), el('ul', {}, r.avisos.map((a) => el('li', {}, a)))) : null,
      sec('formato', `Formato: ${({ licitacion: 'Licitación / constructora', tecnico: 'Técnico-comercial', resumido: 'Resumido' })[r.formato] || r.formato}`, pre(r.motivo_formato)),
      sec('resumen', 'Resumen, por qué, parámetros y normativa', pre(r.resumen), pre(r.recomendacion ? `Por qué: ${r.recomendacion}` : ''),
        (r.parametros || []).length ? pre(r.parametros.map((x) => `${x.clave}: ${x.valor}`).join(' · ')) : null, (r.normativa || []).length ? pre(r.normativa.join('\n')) : null),
      sec('condiciones', 'Condiciones', pre([`Validez: ${C.validez_dias || 30} días`, C.forma_pago && `Pago: ${C.forma_pago}`, C.plazo && `Plazo: ${C.plazo}`,
        (C.garantias || []).length && `Garantías: ${C.garantias.join('; ')}`, (C.exclusiones || []).length && `No incluye: ${C.exclusiones.join('; ')}`,
        (C.tecnicas || []).length && `Técnicas: ${C.tecnicas.join('; ')}`].filter(Boolean).join('\n'))),
      Object.values(r.datos || {}).some(Boolean) ? sec('datos', 'Datos de licitación', pre(Object.entries(r.datos).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n'))) : null,
      sec('correo', 'Correo al cliente', pre(r.correo?.asunto ? `Asunto: ${r.correo.asunto}` : ''), pre(r.correo?.cuerpo)),
      (r.textos || []).length ? el('section', { class: 'p2-red-sec' }, el('b', {}, `Textos de las partidas (${r.textos.length})`),
        el('p', { class: 'ayuda' }, 'Marcados = sustituyen al texto actual de la partida.'),
        r.textos.map((t) => { const pa = todas.find((x) => x.id === t.partida_id); return el('div', { class: 'p2-red-txt' },
          el('label', { class: 'p2-desp-chk' }, chk(textos, t.partida_id), el('b', {}, ` ${pa?.codigo || ''} ${pa?.resumen || ''}`)),
          el('div', { class: 'p2-red-cmp' }, el('div', {}, el('small', { class: 'ayuda' }, 'Ahora'), el('div', { class: 'p2-pre' }, pa?.texto || '—')),
            el('div', {}, el('small', { class: 'ayuda' }, 'Propuesto'), el('div', { class: 'p2-pre' }, t.texto)))); })) : null,
      el('div', { class: 'p2-acc' },
        el('button', { class: 'ghost', onclick: () => dlg.close() }, 'Cerrar'),
        el('button', { class: 'primario', onclick: async () => {
          try {
            const x = await api('POST', `/api/p2/agentes/${jobId}/redaccion`, { partes: [...partes], textos: [...textos] });
            dlg.close(); aviso(`Redacción aplicada${x.textos ? ` · ${x.textos} texto(s) de partida` : ''}`);
            est.p = await api('GET', `/api/p2/presupuestos/${p.id}`); verPresupuesto();
          } catch (e) { aviso(e.message, true); }
        } }, 'Quedarme con lo marcado')));
    document.body.append(dlg); dlg.showModal();
    dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
  }
  // 📨 enviar al cliente: el correo del Redactor, el PDF y el enlace para aceptar y firmar
  function enviarCliente(p, d, formato) {
    const f = estadoPasos(est.p || p).falta;
    if (!puedeEnviar(f)) { aviso(`Aún no se puede enviar: ${motivoNoEnviar(f)}`, true); return; }
    const co = d.redaccion?.correo || {};
    const para = el('input', { class: 'p2-busca', value: p.contacto_email || p.cliente_email || '', placeholder: 'correo del cliente', 'aria-label': 'Para' });
    const cc = el('input', { class: 'p2-busca', placeholder: 'CC (opcional)', 'aria-label': 'CC' });
    const asunto = el('input', { class: 'p2-busca', value: co.asunto || `Presupuesto ${p.codigo} · ${p.titulo}`, 'aria-label': 'Asunto' });
    const cuerpo = el('textarea', { rows: 10, class: 'p2-desp-ta', 'aria-label': 'Cuerpo' }); cuerpo.value = co.cuerpo || `Buenos días:\n\nLe adjuntamos el presupuesto ${p.codigo}.\n\nUn saludo.`;
    const enlace = el('input', { type: 'checkbox', checked: true });
    const dlg = el('dialog', { class: 'p2-desp' },
      el('h3', {}, '📨 Enviar al cliente', el('small', { class: 'ayuda' }, ` · ${p.codigo}`)),
      p.sin_precio ? el('p', { class: 'p2-rojo' }, `⚠ Hay ${p.sin_precio} línea(s) sin precio: no se puede enviar hasta ponerlas.`) : null,
      el('label', { class: 'p2-texto' }, el('span', {}, 'Para'), para), cc,
      el('label', { class: 'p2-texto' }, el('span', {}, 'Asunto'), asunto), cuerpo,
      el('label', { class: 'p2-desp-chk' }, enlace, ' Con el enlace para que lo acepte y firme en línea (congela el PDF que se envía)'),
      el('p', { class: 'ayuda' }, `Se adjunta el PDF en formato ${d.formatos[formato || d.formato] || 'técnico-comercial'}. `, el('a', { href: `/api/p2/presupuestos/${p.id}/pdf${formato ? `?formato=${formato}` : ''}`, target: '_blank' }, 'verlo antes')),
      el('div', { class: 'p2-acc' },
        el('button', { class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { class: 'primario', onclick: async () => {
          try {
            const r = await api('POST', `/api/p2/presupuestos/${p.id}/enviar`, { para: para.value, cc: cc.value, asunto: asunto.value, cuerpo: cuerpo.value, formato: formato || null, enlace: enlace.checked });
            dlg.close(); aviso(`Enviado a ${r.para}`); est.p = await api('GET', `/api/p2/presupuestos/${p.id}`); verPresupuesto();
          } catch (e) { aviso(e.message, true); }
        } }, 'Enviar')));
    document.body.append(dlg); dlg.showModal();
    dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
  }
  /* ❓ Preguntas al cliente: las del Aparejador al aprobar su lista y las que se anotan desde una partida; se contestan
     aquí (la respuesta queda para el Redactor y para quien recomponga). */
  function bloquePreguntas(p) {
    const ps = p.preguntas || [];
    if (!ps.length) return el('span', { hidden: true });
    const abiertas = ps.filter((x) => x.estado !== 'contestada').length;
    const put = async (i, b, msg) => { est.p = await guardar('PUT', `/api/p2/presupuestos/${p.id}/preguntas/${i}`, b, msg); verPresupuesto(); };
    return el('details', { class: 'p2-bloque p2-preg', open: abiertas > 0 },
      el('summary', {}, el('b', {}, `❓ Preguntas al cliente`), ` · ${abiertas} sin contestar de ${ps.length}`,
        el('button', { class: 'ghost mini', title: 'Copiar las preguntas sin contestar para mandarlas por correo', onclick: (ev) => {
          ev.preventDefault();
          navigator.clipboard.writeText(ps.filter((x) => x.estado !== 'contestada').map((x, i) => `${i + 1}. ${x.texto}`).join('\n')).then(() => aviso('Preguntas copiadas'));
        } }, '📋 Copiar'),
        abiertas ? el('button', { class: 'mini p2-accion', onclick: (ev) => { ev.preventDefault(); escribirCliente(p, 'preguntas'); } }, '✉ Preguntárselas por correo') : null),
      el('ol', {}, ps.map((x, i) => el('li', { class: x.estado === 'contestada' ? 'p2-preg-ok' : '' },
        x.texto, x.de ? el('small', { class: 'ayuda' }, ` · ${NOMBRE_AG[x.de] || x.de}`) : null,
        x.estado === 'enviada' ? el('small', { class: 'ayuda' }, ` · ✉ preguntada${x.enviada_en ? ` el ${new Date(x.enviada_en).toLocaleDateString('es-ES')}` : ''}`) : null,
        x.respuesta ? el('div', { class: 'p2-preg-r' }, `→ ${x.respuesta}`) : null,
        abierto() ? el('span', { class: 'p2-int-b' },
          x.estado !== 'contestada' ? el('button', { class: 'ghost mini', onclick: () => { const r = prompt('¿Qué ha contestado el cliente?', x.respuesta || ''); if (r) put(i, { respuesta: r, estado: 'contestada' }, 'Respuesta guardada'); } }, '✔ Contestada') : null,
          el('button', { class: 'ghost mini', title: 'Quitar', onclick: () => { if (confirm('¿Quitar esta pregunta?')) put(i, { borrar: true }, 'Pregunta quitada'); } }, '✕')) : null))));
  }
  /* Partidas a 0 € que esperan plantilla del Proyectista: cuántas ya la tienen aprobada, y componerlas ya */
  function bloqueEsperas(p) {
    const caja = el('div', { class: 'p2-apa-proy', hidden: true });
    if (p.estado !== 'preparacion') return caja;
    (async () => {
      const r = await api('GET', `/api/p2/presupuestos/${p.id}/esperas`).catch(() => null);
      if (!r?.esperando) return;
      const lanzar = async (todas) => {
        try {
          const x = await api('POST', `/api/p2/presupuestos/${p.id}/esperas`, { todas });
          aviso(x.componiendo ? `Despiece compone ${x.componiendo} partida(s): tarda unos minutos; vuelve a abrir el presupuesto para verlas` : 'Ninguna tiene aún su plantilla aprobada');
          if (x.componiendo) caja.hidden = true;
        } catch (e) { aviso(e.message, true); }
      };
      caja.replaceChildren(...[
        el('b', {}, `⏳ ${r.esperando} partida(s) a 0 € esperan plantilla del Proyectista. `),
        el('span', {}, r.listas ? `${r.listas} ya la tienen aprobada. ` : ''),
        r.borradores.length ? el('small', { class: 'ayuda' }, `Por aprobar en el banco: ${r.borradores.join(', ')}. `) : null,
        r.listas ? el('button', { class: 'primario mini', onclick: () => lanzar(false) }, `Componer las ${r.listas} que tienen plantilla`) : null,
        el('button', { class: 'ghost mini', title: 'Despiece compone ya todas: las que no tengan plantilla aprobada, con lo que haya en la lista', onclick: () => { if (confirm('¿Componer ya todas, también las que aún no tienen plantilla aprobada?')) lanzar(true); } }, 'Componer todas ya'),
        r.borradores.length ? el('button', { class: 'ghost mini', onclick: verBanco }, 'Ir al banco') : null].filter(Boolean));
      caja.hidden = false;
    })();
    return caja;
  }
  function bloqueExpediente(p) {
    const caja = el('section', { class: 'p2-bloque p2-exp' });
    const subir = async (files) => {
      for (const f of files) {
        try {
          const r = await fetch(`/api/presupuestos-adjuntos?p2=${p.id}`, { method: 'POST', headers: { 'x-nombre': encodeURIComponent(f.name), 'content-type': f.type || 'application/octet-stream' }, body: f });
          const j = await r.json(); if (!r.ok) throw new Error(j.error || 'No se ha podido subir');
          aviso(j.zip ? `${f.name}: ${j.zip.sacados.length} archivo(s) sacados del zip` : `Subido: ${f.name}`);
        } catch (e) { aviso(`${f.name}: ${e.message}`, true); }
      }
      est.p = await api('GET', `/api/p2/presupuestos/${p.id}`); verPresupuesto();
    };
    const input = el('input', { type: 'file', multiple: true, hidden: true, onchange: (ev) => subir([...ev.target.files]) });
    const enc = campo(p.encargo || '', (v) => guardar('PUT', `/api/p2/presupuestos/${p.id}`, { encargo: v }, 'Encargo guardado').then((r) => { est.p = r; }),
      { multilinea: true, rows: 3, disabled: !abierto(), placeholder: 'Lo que pide el cliente: pega su correo o escribe el encargo (qué, dónde, medidas, material, plazos)…' });
    const revision = el('div');
    anadir(caja,
      el('h3', {}, '📁 Expediente', el('small', {}, ' · lo que pide el cliente y sus archivos')),
      el('label', { class: 'p2-texto' }, el('span', {}, 'Encargo'), enc),
      el('div', { class: 'p2-adj' },
        (p.adjuntos || []).map((a) => el('span', { class: 'p2-adj-it' },
          el('a', { href: `/api/presupuestos-adjuntos/${a.id}`, target: '_blank', rel: 'noopener',
            title: /\.(xlsx|xlsm|csv)$/i.test(a.nombre) ? 'Ver la hoja aquí' : '',
            onclick: (ev) => { if (/\.(xlsx|xlsm|csv)$/i.test(a.nombre)) { ev.preventDefault(); verHoja(a); } } }, `${/\.(xlsx|xlsm|csv)$/i.test(a.nombre) ? '📊' : '📄'} ${a.nombre}`),
          /\.pdf$/i.test(a.nombre) && (p.transcritos || []).includes(a.id) ? el('small', { class: 'ayuda', title: 'Sus partidas ya están en el presupuesto' }, ' ✔ pasado') : null,
          abierto() && /\.pdf$/i.test(a.nombre) && !(p.transcritos || []).includes(a.id) ? el('button', { class: 'ghost mini', title: 'Si este PDF es un presupuesto ya emitido (Factusol, Antigravity…), el Aparejador lo pasa tal cual y añade sus capítulos al presupuesto', onclick: () => pasarPDFs(p.id, [a.id]).catch((e) => aviso(e.message, true)) }, '🧾 Pasarlo tal cual') : null,
          abierto() ? el('button', { class: 'p2-x', title: 'Quitar del expediente', onclick: async () => { if (!confirm(`¿Quitar ${a.nombre}?`)) return; await api('DELETE', `/api/presupuestos-adjuntos/${a.id}`); est.p = await api('GET', `/api/p2/presupuestos/${p.id}`); verPresupuesto(); } }, '✕') : null)),
        abierto() ? el('button', { class: 'ghost mini', onclick: () => input.click() }, '＋ Añadir archivos') : null, input,
        (() => {
          const pend = (p.adjuntos || []).filter((a) => /\.pdf$/i.test(a.nombre) && !(p.transcritos || []).includes(a.id));
          return abierto() && pend.length > 1 ? el('button', { class: 'ghost mini', title: 'El Aparejador pasa tal cual todos los PDF que aún no están pasados, uno detrás de otro', onclick: () => pasarPDFs(p.id, pend.map((a) => a.id)).catch((e) => aviso(e.message, true)) }, `🧾 Pasar los ${pend.length} PDF tal cual`) : null;
        })()),
      abierto() ? el('div', { class: 'p2-acc' },
        el('button', { class: 'primario', title: 'El Aparejador lee el encargo y los archivos y propone la lista de partidas con sus preguntas. No compone ni pone precios.', onclick: async () => {
          try {
            const r = await api('POST', `/api/p2/presupuestos/${p.id}/aparejador`, { encargo: enc.value });
            seguirAgente(r.id, null, '🤖 El Aparejador lee el expediente', () => verPresupuesto());
          } catch (e) { aviso(e.message, true); }
        } }, '🤖 Aparejador: leer el expediente'),
        el('a', { class: 'ayuda', href: '/presupuestos2.html?agentes=1', title: 'Modelo de cada agente y qué hacer con lo que no está en el banco' }, '⚙ Ajustes de los agentes')) : null,
      revision);
    // soltar archivos encima
    caja.addEventListener('dragover', (ev) => { if (abierto()) { ev.preventDefault(); caja.classList.add('soltar'); } });
    caja.addEventListener('dragleave', () => caja.classList.remove('soltar'));
    caja.addEventListener('drop', (ev) => { ev.preventDefault(); caja.classList.remove('soltar'); if (abierto()) subir([...ev.dataTransfer.files]); });
    // la última lectura pendiente de revisar
    if (abierto()) api('GET', `/api/p2/presupuestos/${p.id}/aparejador`).then((j) => { if (j && j.estado === 'para_revisar' && j.resultado) revision.replaceChildren(revisionAparejador(p, j)); }).catch(() => {});
    return caja;
  }
  function revisionAparejador(p, j) {
    const d = j.resultado || {};
    const filas = [];
    for (const c of d.capitulos || []) for (const x of c.partidas || []) filas.push({ ...x, capitulo: c.nombre, incluir: true });
    const lista = el('div', { class: 'p2-apa-lista' }, filas.map((x) => {
      const chk = el('input', { type: 'checkbox', checked: true, onchange: (ev) => { x.incluir = ev.target.checked; } });
      const med = el('input', { class: 'p2-num', value: x.medicion ?? '', inputmode: 'decimal', onchange: (ev) => { x.medicion = leer(ev.target.value); } });
      const nom = el('input', { class: 'p2-con', value: x.resumen || '', onchange: (ev) => { x.resumen = ev.target.value; } });
      const ord = el('textarea', { rows: 2, onchange: (ev) => { x.orden = ev.target.value; } }); ord.value = x.orden || '';
      const dd = x.de_donde ? [x.de_donde.archivo, x.de_donde.pagina ? `pág. ${x.de_donde.pagina}` : null, x.de_donde.que_pone ? `«${x.de_donde.que_pone}»` : null].filter(Boolean).join(' · ') : '';
      return el('div', { class: `p2-apa-it c-${x.confianza || 'media'}` },
        el('div', { class: 'p2-apa-fila' }, chk, el('small', { class: 'ayuda' }, x.capitulo || ''), nom, med, el('span', {}, x.unidad || ''),
          x.plantilla ? el('code', {}, x.plantilla) : el('small', { class: 'p2-rojo' }, 'sin plantilla'),
          el('span', { class: `p2-conf c-${x.confianza || 'media'}` }, x.confianza || 'media')),
        el('label', { class: 'p2-apa-orden' }, el('small', { class: 'ayuda' }, 'Orden a Despiece'), ord),
        dd ? el('small', { class: 'ayuda' }, `📎 ${dd}`) : null,
        (x.dudas || []).length ? el('ul', { class: 'p2-apa-dudas' }, x.dudas.map((t) => el('li', {}, t))) : null);
    }));
    /* Productos sin plantilla: se encargan al Proyectista (botón) o ya los está diseñando (Ajustes › automático). Las partidas
       que le esperan se crean igual al aprobar, y Despiece las compone cuando apruebes sus plantillas en el banco. */
    const sinPl = filas.filter((x) => !x.plantilla);
    const cajaProy = el('div', { class: 'p2-apa-proy' });
    const pintarProy = async () => {
      if (!sinPl.length) return;
      const pid = d.proyectista_id;
      if (!pid) {
        cajaProy.replaceChildren(el('span', {}, `📐 ${sinPl.length} producto(s) no están en el banco. `),
          el('button', { class: 'ghost', onclick: async () => {
            try { const r = await api('POST', `/api/p2/agentes/${j.id}/proyectista`, { partidas: sinPl.filter((x) => x.incluir) }); d.proyectista_id = r.id; aviso('El Proyectista se pone a ello'); pintarProy(); }
            catch (e) { aviso(e.message, true); }
          } }, '📐 Encargar al Proyectista'),
          el('small', { class: 'ayuda' }, ' Diseña las plantillas mientras apruebas el resto; esas partidas esperan y Despiece las compone cuando apruebes las plantillas.'));
        return;
      }
      const pj = await api('GET', `/api/p2/agentes/${pid}`).catch(() => null);
      const cods = pj?.resultado?.plantillas || [];
      cajaProy.replaceChildren(...[
        el('span', {}, pj?.estado === 'trabajando' ? `📐 El Proyectista está diseñando ${sinPl.length} producto(s)${pj.resultado?.auto ? ' (automático)' : ''}… ` : pj?.estado === 'error' ? '📐 El Proyectista no ha podido terminar. ' : `📐 Proyectista: ${cods.length ? `plantillas en borrador ${cods.join(', ')}` : 'no ha creado ninguna plantilla'}. `),
        pj?.estado === 'trabajando' ? el('button', { class: 'ghost mini', onclick: () => seguirAgente(pid, null, '📐 Proyectista trabajando', () => pintarProy()) }, 'Ver cómo va') : null,
        cods.length ? el('button', { class: 'ghost mini', onclick: verBanco }, 'Revisarlas en el banco') : null,
        pj?.resumen && pj.estado !== 'trabajando' ? el('p', { class: 'p2-pre ayuda' }, pj.resumen) : null].filter(Boolean));
      if (pj?.estado === 'trabajando') setTimeout(() => { if (cajaProy.isConnected) pintarProy(); }, 8000);
    };
    pintarProy();
    const preg = (d.preguntas || []).length ? el('div', { class: 'p2-apa-preg' }, el('b', {}, `❓ ${d.preguntas.length} pregunta(s)`),
      el('ul', {}, d.preguntas.map((q) => el('li', {}, q.pregunta, q.por_que ? el('small', { class: 'ayuda' }, ` · ${q.por_que}`) : null)))) : null;
    return el('div', { class: 'p2-apa' },
      el('h4', {}, '🤖 Lo que ha leído el Aparejador', el('small', { class: 'ayuda' }, ` · ${d.ambiente ? `ambiente: ${d.ambiente} · ` : ''}${j.modelo || ''}`)),
      d.resumen ? el('p', {}, d.resumen) : null,
      preg,
      (d.supuestos || []).length ? el('p', { class: 'ayuda' }, `Supone: ${d.supuestos.join(' · ')}`) : null,
      (d.no_leido || []).length ? el('p', { class: 'p2-rojo' }, `No ha podido leer: ${d.no_leido.join(' · ')}`) : null,
      sinPl.length ? cajaProy : null,
      lista,
      el('div', { class: 'p2-acc' },
        el('button', { class: 'primario', onclick: async () => {
          const sel = filas.filter((x) => x.incluir);
          if (!sel.length) return aviso('Marca alguna partida', true);
          if (!confirm(`Crear ${sel.length} partida(s) y que Despiece las componga una a una?`)) return;
          try { const r = await api('POST', `/api/p2/agentes/${j.id}/aprobar`, { partidas: sel }); seguirAgente(r.id, null, `🤖 Despiece compone ${sel.length} partida(s)`); } catch (e) { aviso(e.message, true); }
        } }, `✔ Aprobar y componer con Despiece (${filas.length})`),
        el('small', { class: 'ayuda' }, ' Quita las que no van, corrige mediciones u órdenes, y aprueba.')));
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
    if (!manoObra || !bancoCache) { Promise.all([cargarManoObra(), cargarBanco()]).then(() => verPartida(id)); return; }
    est.vista = 'partida'; est.partida = id;
    const pa = partidaDe(id); if (!pa) return verPresupuesto();
    marcar({ v: 'pa', p: est.p.id, pa: id });
    const put = (b, msg) => guardar('PUT', `/api/p2/partidas/${pa.id}`, b, msg).then((r) => { est.p = r; verPartida(id); });
    const tras = (r) => { est.p = r; verPartida(id); };
    $('#p2-panel').replaceChildren(...[
      el('div', { class: 'p2-barra' },
        el('button', { class: 'ghost', onclick: verPresupuesto }, '← Volver al presupuesto'),
        el('h2', {}, `${pa.codigo || ''} · ${pa.resumen}`),
        abierto() && window.p2chat ? el('button', { class: 'ghost p2c-btn', title: 'Pedir un cambio de esta partida al Aparejador, Despiece o el Proyectista', onclick: () => chatBoton(pa) },
          '💬 Agentes', window.p2chat.deP(pa.id) ? el('span', { class: 'p2c-n' }, String(window.p2chat.deP(pa.id))) : null) : null),
      el('div', { class: 'p2-cab' },
        el('label', {}, el('span', {}, 'Código'), campo(pa.codigo || '', (v) => put({ codigo: v }), { class: 'p2-cod', disabled: !abierto() })),
        el('label', { class: 'ancho' }, el('span', {}, 'Resumen'), campo(pa.resumen, (v) => put({ resumen: v }), { disabled: !abierto() })),
        el('label', {}, el('span', {}, 'Unidad'), campo(pa.unidad, (v) => put({ unidad: v }), { class: 'p2-cod', disabled: !abierto() })),
        calc('Medición', `${num(pa.medicion)} ${pa.unidad}`, 'suma de las mediciones'),
        calc('Precio unitario', eur(pa.precio_ud), 'suma de la descomposición'),
        calc('Importe', eur(pa.coste), 'precio × medición'),
        pa.kg_ud ? calc('Peso', `${num(pa.kg, 2)} kg`, `${num(pa.kg_ud, 3)} kg por ${pa.unidad}`) : null),
      pa.origen ? bloqueAgente(pa, put) : null,
      bloqueInterventor(pa),
      bloquePedidos(pa),
      pa.texto_material ? el('div', { class: 'p2-aviso-mat' },
        `⚠ El nombre o el texto dicen «${pa.texto_material.dice.join('», «')}», pero las piezas son de ${pa.texto_material.es}.`,
        abierto() ? el('button', { class: 'ghost mini', onclick: async () => {
          const r = await guardar('POST', `/api/p2/partidas/${pa.id}/texto-material`, {});
          est.p = r.presupuesto; verPartida(id); avisarTextos(r.cambios);
        } }, `Poner ${pa.texto_material.es}`) : null) : null,
      el('label', { class: 'p2-texto' }, el('span', {}, 'Texto para el cliente'),
        campo(pa.texto || '', (v) => put({ texto: v }, 'Texto guardado'), { multilinea: true, rows: 3, disabled: !abierto(), placeholder: 'Barandilla de escalera formada por… Incluye transporte y montaje.' })),
      bloqueMediciones(pa, tras),
      bloqueDescomposicion(pa, tras),
      est.p.por_tipo ? bloqueMargen(pa, put) : null,
      abierto() ? el('div', { class: 'p2-acc' },
        el('button', { class: 'primario', title: 'Despiece compone esta partida con las plantillas del banco a partir de lo que escribas', onclick: () => despiece({ partida: pa }) }, '🤖 Despiece'),
        el('button', { class: 'ghost', title: 'Pedir precio a proveedores de esta partida o de sus líneas (o ponerlo al día desde la tarifa web del proveedor)', onclick: () => pedirPrecios([pa.id]) }, '📨 Pedir precios'),
        pasarA(`/api/p2/partidas/${pa.id}/pasar-a`, (r) => { est.p = r.presupuesto; verPartida(id); }),
        el('button', { class: 'ghost', onclick: () => alBanco(pa) }, '📚 Guardar como compuesto en el banco'),
        el('button', { class: 'ghost peligro', onclick: async () => { if (!confirm('¿Borrar la partida?')) return; est.p = await guardar('DELETE', `/api/p2/partidas/${pa.id}`, null, 'Partida borrada'); verPresupuesto(); } }, 'Borrar partida')) : null,
    ].filter(Boolean));
  }
  /* Lo que hizo un agente en una partida: quién, cuánto se fía, qué supuso y de dónde sale; si una persona la ha
     tocado después y si está revisada. «Revisada» solo la marca una persona. */
  const NOMBRE_AG = { despiece: 'Despiece', aparejador: 'Aparejador', interventor: 'Interventor', redactor: 'Redactor', proyectista: 'Proyectista' };
  function origenChip(pa) {
    if (!pa.origen) return null;
    return el('span', { class: `p2-ag${pa.revisada ? ' ok' : ''}`, title: pa.agente_nota || '' },
      ` 🤖 ${NOMBRE_AG[pa.origen] || pa.origen}${pa.confianza ? ` · ${pa.confianza}` : ''}${pa.revisada ? ' · ✔ revisada' : pa.cambios_persona ? ` · ${pa.cambios_persona} cambio(s) tuyos` : ' · sin revisar'}`);
  }
  function bloqueAgente(pa, put) {
    const hist = el('div', { class: 'p2-hist' });
    return el('div', { class: `p2-agente${pa.revisada ? ' ok' : ''}` },
      el('div', { class: 'p2-ag-cab' },
        el('b', {}, `🤖 ${NOMBRE_AG[pa.origen] || pa.origen}`),
        pa.confianza ? el('span', { class: `p2-conf c-${pa.confianza}` }, `confianza ${pa.confianza}`) : null,
        pa.fuente ? el('small', { class: 'ayuda' }, ` · ${pa.fuente}`) : null,
        pa.cambios_persona ? el('small', { class: 'ayuda' }, ` · ${pa.cambios_persona} cambio(s) tuyos encima`) : null,
        el('span', { style: 'flex:1' }),
        el('button', { class: 'ghost mini', onclick: async () => {
          if (hist.childNodes.length) { hist.replaceChildren(); return; }
          const r = await api('GET', `/api/p2/presupuestos/${est.p.id}/historial?partida=${pa.id}`);
          hist.replaceChildren(...r.map((h) => el('div', {}, el('small', { class: 'ayuda' }, new Date(h.creado).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })),
            ` ${h.agente ? `🤖 ${NOMBRE_AG[h.agente] || h.agente}` : h.usuario || '—'} · ${h.accion}`, h.detalle ? el('small', { class: 'ayuda' }, ` · ${h.detalle}`) : null)));
        } }, '🕘 Historial'),
        abierto() ? el('button', { class: pa.revisada ? 'ghost mini' : 'mini', onclick: () => put({ revisada: !pa.revisada }, pa.revisada ? 'Vuelve a «sin revisar»' : 'Partida revisada') },
          pa.revisada ? '✔ Revisada' : 'Marcar revisada') : null),
      pa.agente_nota ? el('div', { class: 'p2-ag-nota' }, pa.agente_nota) : null,
      (pa.acciones || []).length && abierto() ? el('div', { class: 'p2-ag-sig' }, el('small', { class: 'ayuda' }, 'Siguiente: '), botonesAccion(pa.acciones, pa)) : null,
      hist);
  }
  /* ---------- La acción siguiente: cada cosa que encuentra un agente (o Planéalo) trae su botón ---------- */
  function botonesAccion(acciones, pa, obs = null) {
    if (!abierto() || !(acciones || []).length) return null;
    // si la acción sale de una observación, al hacerla se da por resuelta
    const resolver = async (respuesta) => { if (obs) est.p = await api('PUT', `/api/p2/observaciones/${obs.id}`, { estado: 'resuelta', respuesta }).catch(() => est.p); };
    const hacer = {
      pedir_precio: (a) => pedirPrecio(pa, a.dato, async (r) => resolver(`Precio pedido: ${r.codigo}`)),
      poner_precio: () => { const b = document.querySelector('.p2-bloque-desc'); b?.scrollIntoView({ behavior: 'smooth', block: 'start' }); b?.classList.add('p2-resalta'); setTimeout(() => b?.classList.remove('p2-resalta'), 2500); },
      despiece: (a) => despiece({ partida: pa, encargo: a.dato || '' }),
      pasar_a: () => { const sel = document.querySelector('.p2-pasar'); sel?.scrollIntoView({ behavior: 'smooth', block: 'center' }); sel?.focus(); },
      corregir_texto: async () => { const r = await guardar('POST', `/api/p2/partidas/${pa.id}/texto-material`, {}); est.p = r.presupuesto; await resolver('Texto corregido'); verPartida(pa.id); avisarTextos(r.cambios); },
      aprobar_plantilla: () => verBanco(),
      aplicar_oferta: async (a) => { const r = await guardar('POST', `/api/p2/sol-lineas/${a.dato}/aplicar`, {}, 'Oferta aplicada'); est.p = r.presupuesto; await resolver(`Aplicada la oferta de ${r.aplicado.proveedor}`); verPartida(pa.id); },
      ver_peticion: (a) => { location.href = `/compras.html?vista=precios&sol=${a.dato}`; },
      proyectista: (a) => proyectista(a.dato || [`Plantilla para: ${pa.resumen}`, pa.medicion ? `Medición de esta obra: ${num(pa.medicion)} ${pa.unidad}` : '', pa.texto || '', pa.agente_nota ? `Lo que dice el agente: ${pa.agente_nota.replace(/^⏳[^\n]*\n?/, '')}` : ''].filter(Boolean).join('\n'), pa),
      preguntar_cliente: async (a) => {
        const t = prompt('Pregunta para el cliente (queda en «❓ Preguntas al cliente» del presupuesto):', a.dato || ''); if (!t) return;
        est.p = await guardar('POST', `/api/p2/presupuestos/${est.p.id}/preguntas`, { texto: t, partida_id: pa.id }, 'Pregunta anotada'); await resolver('Anotada como pregunta al cliente'); verPartida(pa.id);
      },
    };
    return el('span', { class: 'p2-acciones' }, acciones.filter((a) => hacer[a.tipo]).map((a) =>
      el('button', { class: 'mini p2-accion', title: a.dato || a.etiqueta, onclick: () => Promise.resolve(hacer[a.tipo](a)).catch((e) => aviso(e.message, true)) }, a.etiqueta)));
  }
  // 📨 pedir precio: la partida entera (lo comprado) o líneas sueltas, a uno o varios proveedores
  // 📨 pedir precio de una partida (botón «Siguiente» de un agente): el mismo cuadro, con esa partida
  async function pedirPrecio(pa, motivo, luego) { return pedirPrecios([pa.id], { motivo, luego }); }
  /* 📨 Pedir precios de varias partidas a la vez (las marcadas en el presupuesto, o la que estás viendo): de cada una, la
     partida entera (lo que se compra hecho: puertas homologadas, ventanas…) o sus líneas. Lo que tiene tarifa de un
     proveedor en el sistema se pone al día leyendo su web (bajo demanda) en vez de pedírselo. */
  const haceDias = (f) => { if (!f) return 'sin leer'; const h = (Date.now() - new Date(f)) / 3600000; return h < 1 ? 'hace un momento' : h < 24 ? `hace ${Math.round(h)} h` : `hace ${Math.round(h / 24)} días`; };
  async function pedirPrecios(ids, { motivo = null, luego = null } = {}) {
    let d; let provs;
    try { [d, provs] = await Promise.all([api('GET', `/api/p2/presupuestos/${est.p.id}/para-pedir?partidas=${ids.join(',')}`), api('GET', '/api/proveedores').catch(() => [])]); }
    catch (e) { return aviso(e.message, true); }
    const marcadas = new Set(); const descs = new Map();
    const elegidos = new Set();
    const sug = new Set(d.sugeridos || []);
    const porDefecto = () => {
      marcadas.clear();
      for (const pa of d.partidas) {
        if (pa.marcada && !pa.lineas.some((l) => l.sin_precio && !l.tarifa)) marcadas.add(`p${pa.id}`);
        else for (const l of pa.lineas) if (l.sin_precio && !l.tarifa) marcadas.add(`l${l.id}`);
      }
    };
    porDefecto();
    const cuerpo = el('div', { class: 'p2-pp-cuerpo' });
    const cuenta = el('b');
    const chk = (k) => el('input', { type: 'checkbox', checked: marcadas.has(k), onchange: (ev) => { if (ev.target.checked) marcadas.add(k); else marcadas.delete(k); cuenta.textContent = String(marcadas.size); } });
    const precioTxt = (l) => (l.sin_precio ? el('small', { class: 'p2-rojo' }, ' · sin precio') : el('small', { class: 'ayuda' }, ` · ${eur(l.precio)} (${l.fuente || 'a mano'})`));
    const pintar = () => {
      const conTarifa = d.partidas.flatMap((pa) => pa.lineas.filter((l) => l.tarifa));
      const cats = [...new Set(conTarifa.map((l) => l.catalogo_id))];
      const web = cats.length ? el('div', { class: 'p2-pp-web' },
        el('div', {}, el('b', {}, `🌐 ${cats.length} material${cats.length > 1 ? 'es' : ''} con tarifa de proveedor en el sistema`),
          el('small', { class: 'ayuda' }, ` (${[...new Set(conTarifa.map((l) => l.tarifa.proveedor))].join(', ')}): no hace falta pedírselo, se lee su web al momento.`)),
        el('button', { type: 'button', class: 'ghost mini', onclick: async (ev) => {
          const b = ev.target; b.disabled = true; b.textContent = `Leyendo la web… (≈${Math.max(5, cats.length * 6)} s)`;
          try {
            const r = await api('POST', `/api/p2/presupuestos/${est.p.id}/tarifas-al-dia`, { catalogo_ids: cats });
            est.p = r.presupuesto;
            aviso([r.leidos ? `${r.leidos} leído(s) de la web` : null, r.frescos ? `${r.frescos} ya estaban al día (menos de 12 h)` : null, r.esperando ? `${r.esperando} en cola: se actualizan solos en unos minutos` : null, r.sin_web ? `${r.sin_web} sin web que leer` : null, r.errores ? `${r.errores} con error` : null].filter(Boolean).join(' · ') || 'Hecho');
            d = await api('GET', `/api/p2/presupuestos/${est.p.id}/para-pedir?partidas=${ids.join(',')}`); pintar();
          } catch (e) { aviso(e.message, true); b.disabled = false; b.textContent = '🌐 Actualizar desde la web'; }
        } }, '🌐 Actualizar desde la web')) : null;
      cuerpo.replaceChildren(...[web, ...d.partidas.map((pa) => {
        const ta = descs.get(pa.id) || el('textarea', { rows: 2, class: 'p2-desp-ta' }); if (!descs.has(pa.id)) { ta.value = pa.descripcion; descs.set(pa.id, ta); }
        return el('div', { class: 'p2-pp-pa' },
          el('div', { class: 'p2-pp-tit' }, el('b', {}, `${pa.codigo || ''} · ${pa.resumen}`), el('small', { class: 'ayuda' }, ` · ${num(pa.cantidad)} ${pa.unidad} · ${eur(pa.venta)}`)),
          el('label', { class: 'p2-desp-chk' }, chk(`p${pa.id}`), ` La partida entera: ${num(pa.cantidad)} ${pa.unidad}`, el('small', { class: 'ayuda' }, ' (lo que se compra hecho)')),
          marcadas.has(`p${pa.id}`) ? ta : null,
          pa.lineas.length ? el('details', { open: !marcadas.has(`p${pa.id}`) }, el('summary', {}, `O líneas sueltas (${pa.lineas.length})`),
            pa.lineas.map((l) => el('label', { class: 'p2-desp-chk' }, chk(`l${l.id}`), ` ${l.descripcion}: ${num(l.cantidad)} ${l.unidad}`, precioTxt(l),
              l.tarifa ? el('span', { class: 'p2-pp-tar', title: 'Tarifa del proveedor en el sistema (Compras › Tarifas de proveedor)' }, `🌐 ${l.tarifa.proveedor}${l.tarifa.precio != null ? ` · ${eur(l.tarifa.precio)}${l.tarifa.formato ? `/${l.tarifa.formato}` : ''}` : ''} · ${haceDias(l.tarifa.visto_en)}`) : null,
              l.ruta.length ? el('small', { class: 'ayuda' }, ` · en ${l.ruta.join(' › ')}`) : null))) : null);
      })].filter(Boolean));
      cuenta.textContent = String(marcadas.size);
    };
    const filtro = el('input', { type: 'search', placeholder: '🔎 Proveedor', class: 'p2-busca' });
    const lista = el('div', { class: 'p2-provs' });
    const pintarP = () => lista.replaceChildren(...provs.filter((x) => x.activo !== false && (!filtro.value || x.nombre.toLowerCase().includes(filtro.value.toLowerCase())))
      .sort((a, b) => (sug.has(b.id) - sug.has(a.id)) || a.nombre.localeCompare(b.nombre)).slice(0, 40)
      .map((x) => el('label', { class: 'p2-desp-chk' }, el('input', { type: 'checkbox', checked: elegidos.has(x.id), onchange: (ev) => { if (ev.target.checked) elegidos.add(x.id); else elegidos.delete(x.id); } }),
        ` ${x.nombre}`, sug.has(x.id) ? el('small', { class: 'p2-pp-sug' }, ' ★ ya nos ha dado precio de esto') : null, x.email ? null : el('small', { class: 'ayuda' }, ' (sin correo)'))));
    filtro.oninput = pintarP; pintarP();
    const enviar = el('input', { type: 'checkbox', checked: true });
    const fecha = el('input', { type: 'date', class: 'p2-busca' });
    pintar();
    const dlg = el('dialog', { class: 'p2-desp p2-pp' },
      el('h3', {}, '📨 Pedir precios', el('small', { class: 'ayuda' }, ` · ${d.partidas.length} partida${d.partidas.length > 1 ? 's' : ''}`)),
      motivo ? el('p', { class: 'ayuda' }, `Motivo: ${motivo}`) : null,
      el('p', { class: 'ayuda' }, 'Marca qué pedir de cada partida. Sale una petición de precio en Compras («para presupuestar», no crea pedidos); cada proveedor la recibe con un enlace para contestar, y sus ofertas vuelven aquí con «Aplicar».'),
      cuerpo,
      el('h4', {}, 'A quién'), filtro, lista,
      el('label', { class: 'p2-desp-chk' }, el('span', {}, 'Responder antes del: '), fecha),
      el('label', { class: 'p2-desp-chk' }, enviar, ' Enviar ya por correo (con el enlace para responder en la plataforma)'),
      el('div', { class: 'p2-acc' },
        el('button', { class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { class: 'primario', onclick: async () => {
          const items = [];
          for (const pa of d.partidas) {
            if (marcadas.has(`p${pa.id}`)) items.push({ tipo: 'partida', id: pa.id, descripcion: descs.get(pa.id)?.value || pa.descripcion });
            for (const l of pa.lineas) if (marcadas.has(`l${l.id}`)) items.push({ tipo: 'linea', id: l.id });
          }
          if (!items.length) return aviso('Marca qué hay que pedir', true);
          if (items.length > 50) return aviso('Como mucho 50 cosas por petición: divídela', true);
          if (!elegidos.size) return aviso('Elige al menos un proveedor', true);
          try {
            const r = await api('POST', `/api/p2/presupuestos/${est.p.id}/pedir-precio`, { items, proveedor_ids: [...elegidos], enviar: enviar.checked, responder_antes: fecha.value || null });
            est.p = r.presupuesto; dlg.close(); est.sel.clear();
            aviso(`Petición ${r.codigo} creada${r.envio.enviados.length ? ` · enviada a ${r.envio.enviados.length}` : ''}${r.envio.sin_correo.length ? ` · sin correo: ${r.envio.sin_correo.join(', ')}` : ''}${r.envio.errores.length ? ` · errores: ${r.envio.errores.join('; ')}` : ''}`, !!r.envio.errores.length);
            if (luego) await luego(r);
            if (est.vista === 'partida' && est.partida) verPartida(est.partida); else verPresupuesto();
          } catch (e) { aviso(e.message, true); }
        } }, '📨 Pedir precio (', cuenta, ')')));
    document.body.append(dlg); dlg.showModal();
    dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
  }
  // lo pedido a proveedores desde esta partida: estado y ofertas, con «Aplicar»
  function bloquePedidos(pa) {
    if (!(pa.pedidos || []).length) return null;
    return el('div', { class: 'p2-int p2-pedidos' },
      el('div', { class: 'p2-ag-cab' }, el('b', {}, '📨 Precio pedido a proveedores')),
      pa.pedidos.map((x) => {
        const of = x.ofertas || [];
        return el('div', { class: 'p2-int-l' },
          el('a', { href: `/compras.html?vista=precios&sol=${x.solicitud_id}` }, x.codigo), ` · ${String(x.descripcion).slice(0, 70)} · ${num(x.cantidad)} ${x.unidad || ''} · `,
          of.length ? el('span', {}, el('b', {}, `${eur(of[0].precio)}/${x.unidad || 'ud'}`), ` de ${of[0].proveedor}${of.length > 1 ? ` (${of.length} ofertas)` : ''} `,
            x.aplicado != null ? el('small', { class: 'ayuda' }, `✔ aplicado ${eur(x.aplicado)}`) : abierto() ? el('button', { class: 'mini', onclick: async () => {
              const r = await guardar('POST', `/api/p2/sol-lineas/${x.id}/aplicar`, {}, `Precio de ${of[0].proveedor} aplicado`); est.p = r.presupuesto; verPartida(pa.id);
            } }, 'Aplicar') : null)
            : el('span', { class: 'ayuda' }, x.estado === 'abierta' ? `esperando respuesta de ${x.proveedores} proveedor(es)` : `petición ${x.estado}, sin ofertas`));
      }));
  }
  /* Interventor: lo que comprueba Planéalo solo (márgenes, lo habitual, horas, lo que falta) y las observaciones que
     deja el Interventor (o cualquiera) con su propuesta y para quién. Son avisos: se resuelven o se descartan. */
  const GRAV = { error: '⛔', aviso: '⚠', info: 'ℹ' };
  function controlChip(pa) {
    const n = (pa.control || []).filter((c) => c.gravedad !== 'info').length + (pa.observaciones || []).filter((o) => o.estado === 'abierta').length;
    if (!n) return null;
    const txt = [...(pa.control || []).filter((c) => c.gravedad !== 'info').map((c) => c.texto), ...(pa.observaciones || []).filter((o) => o.estado === 'abierta').map((o) => o.texto)].join('\n');
    return el('span', { class: 'p2-ctl', title: txt }, ` 🧐 ${n}`);
  }
  function bloqueInterventor(pa) {
    const ctl = pa.control || []; const obs = pa.observaciones || [];
    const abiertas = obs.filter((o) => o.estado === 'abierta'); const cerradas = obs.filter((o) => o.estado !== 'abierta');
    const resolver = (o, estado) => async () => {
      const respuesta = prompt(estado === 'resuelta' ? '¿Qué se ha hecho? (opcional)' : '¿Por qué se descarta? (opcional)') ?? null;
      est.p = await guardar('PUT', `/api/p2/observaciones/${o.id}`, { estado, respuesta }, estado === 'resuelta' ? 'Observación resuelta' : 'Observación descartada'); verPartida(pa.id);
    };
    const nueva = async () => {
      const texto = prompt('Observación sobre esta partida:'); if (!texto) return;
      est.p = await guardar('POST', `/api/p2/presupuestos/${est.p.id}/observaciones`, { partida_id: pa.id, texto, gravedad: 'aviso', para: 'aparejador' }, 'Observación anotada'); verPartida(pa.id);
    };
    if (!ctl.length && !obs.length) return el('div', { class: 'p2-int ok' }, el('span', {}, '🧐 Interventor: nada que objetar'), abierto() ? el('button', { class: 'ghost mini', onclick: nueva }, '＋ Observación') : null);
    return el('div', { class: 'p2-int' },
      el('div', { class: 'p2-ag-cab' }, el('b', {}, '🧐 Interventor'), el('small', { class: 'ayuda' }, ' · avisos, no bloqueos'), el('span', { style: 'flex:1' }),
        abierto() ? el('button', { class: 'ghost mini', onclick: nueva }, '＋ Observación') : null),
      ctl.map((c) => el('div', { class: `p2-int-l g-${c.gravedad}` }, `${GRAV[c.gravedad] || '•'} ${c.texto}`, c.propuesta ? el('small', { class: 'ayuda' }, ` → ${c.propuesta}`) : null, botonesAccion(c.acciones, pa))),
      abiertas.map((o) => el('div', { class: `p2-int-l g-${o.gravedad} obs` },
        `${GRAV[o.gravedad] || '•'} ${o.texto}`, o.propuesta ? el('small', { class: 'ayuda' }, ` → ${o.propuesta}`) : null,
        el('small', { class: 'ayuda' }, ` · ${o.agente ? `🤖 ${NOMBRE_AG[o.agente] || o.agente}` : o.usuario || ''} → ${o.para === 'pablo' ? 'a ti' : NOMBRE_AG[o.para] || o.para}${o.vuelta > 1 ? ` · vuelta ${o.vuelta}` : ''}`),
        botonesAccion(o.acciones, pa, o),
        abierto() ? el('span', { class: 'p2-int-b' },
          el('button', { class: 'ghost mini', onclick: resolver(o, 'resuelta') }, '✔ Resuelta'),
          el('button', { class: 'ghost mini', onclick: resolver(o, 'descartada') }, 'Descartar')) : null)),
      cerradas.length ? el('details', { class: 'p2-int-cerr' }, el('summary', {}, `${cerradas.length} resuelta(s) o descartada(s)`),
        cerradas.map((o) => el('div', { class: 'p2-int-l' }, `${o.estado === 'resuelta' ? '✔' : '✕'} ${o.texto}`,
          el('small', { class: 'ayuda' }, ` · ${o.resuelta_por || ''}${o.respuesta ? `: ${o.respuesta}` : ''}`)))) : null);
  }
  /* 🤖 Despiece dentro de Planéalo: escribes qué hay que componer y el agente lo hace con las plantillas del banco
     (proveedor y modelo de Recursos › IA). Trabaja en segundo plano; aquí se ven sus pasos y, al terminar, el resultado. */
  const PASO_TXT = { banco_buscar: 'Busca en el banco', banco_ver: 'Mira una plantilla', conceptos_buscar: 'Busca en la lista de artículos', presupuesto_v2_leer: 'Lee el presupuesto',
    partida_v2_componer: 'Compone la partida', partida_v2_pasar_a: 'Pasa a otro material', linea_v2_cambiar: 'Cambia una línea', linea_v2_anadir: 'Añade una línea',
    linea_v2_quitar: 'Quita una línea', partida_v2_marcar: 'Deja su nota', presupuesto_v2_controlar: 'Revisa los avisos',
    web_investigar: 'Investiga en internet', tarifa_oficios: 'Mira la tarifa de mano de obra', plantilla_v2_crear: 'Crea la plantilla (borrador)',
    plantilla_v2_probar: 'Prueba la plantilla con medidas', articulo_proponer: 'Propone un artículo nuevo' };
  // lo que se enseña al lado de cada paso: la pregunta, el código… (la plantilla viene entera en JSON)
  function detallePaso(a = {}) {
    if (typeof a.plantilla === 'string' && a.plantilla.trim().startsWith('{')) { try { return JSON.parse(a.plantilla).codigo || ''; } catch { return 'plantilla'; } }
    const t = a.pregunta || a.plantilla || a.codigo || a.nombre || a.texto || '';
    return String(t).slice(0, 120) + (String(t).length > 120 ? '…' : '');
  }
  function despiece({ partida = null, capitulo = null, encargo = null }) {
    const tieneLineas = partida && partida.lineas?.length;
    const inicial = partida
      ? [partida.resumen, partida.medicion ? `${num(partida.medicion)} ${partida.unidad}` : '', partida.texto || ''].filter(Boolean).join('. ')
      : '';
    const ta = el('textarea', { rows: 6, class: 'p2-desp-ta', placeholder: partida
      ? 'Qué es: tipo, medida, material, acabado, ambiente, anclaje… Ej.: 20 ml de barandilla de barrotillo inox 304 pintada, exterior en primera línea de mar, anclaje lateral, h 1,10.'
      : 'Una partida por línea. Ej.:\n20 ml barandilla barrotillo inox 304 pintada C5, anclaje lateral\n1 puerta peatonal 1,00×2,00 con malla, galvanizada y pintada\n12 ml pasamanos de pared inox 316' });
    ta.value = encargo ? `${inicial}\n\n${encargo}`.trim() : inicial;
    const rehacer = tieneLineas ? el('input', { type: 'checkbox' }) : null;
    const dlg = el('dialog', { class: 'p2-desp' },
      el('h3', {}, '🤖 Despiece', el('small', { class: 'ayuda' }, partida ? ` · compone «${partida.resumen}»` : ` · partidas nuevas en «${capitulo.nombre}»`)),
      el('p', { class: 'ayuda' }, 'Usa las plantillas del banco, sus medidas y «Pasar a…». No pone precios: los calcula Planéalo. Lo que haga queda como 🤖 Despiece, sin revisar.'),
      ta,
      rehacer ? el('label', { class: 'p2-desp-chk' }, rehacer, ' Rehacer: quitar antes las líneas que tiene la partida') : null,
      el('div', { class: 'p2-acc' },
        el('button', { class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { class: 'primario', onclick: async () => {
          const encargo = ta.value.trim(); if (!encargo) return;
          const url = partida ? `/api/p2/partidas/${partida.id}/despiece` : `/api/p2/capitulos/${capitulo.id}/despiece`;
          try {
            const r = await api('POST', url, { encargo, rehacer: !!rehacer?.checked });
            dlg.close(); dlg.remove(); seguirAgente(r.id, partida?.id || null);
          } catch (e) { aviso(e.message, true); }
        } }, 'Componer')));
    document.body.append(dlg); dlg.showModal();
    dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
  }
  function seguirAgente(id, partidaId, titulo = '🤖 Despiece trabajando', luego = null, t0 = Date.now()) {
    const lista = el('ol', { class: 'p2-desp-pasos' });
    const estado = el('p', { class: 'ayuda' }, 'Pensando…');
    const fin = el('div', { class: 'p2-acc' });
    let vivo = true;
    // ↘ a segundo plano: el diálogo se cierra y queda una pastilla abajo a la derecha, en cualquier pantalla
    const pid = est.p?.id || null;
    const minimizar = () => {
      window.s360.fondo?.anadir({ id, titulo: titulo.replace(/ trabajando$/, ''), t0, partidaId, presupuestoId: pid,
        url: pid ? `/presupuestos2.html?p=${pid}${partidaId ? `&pa=${partidaId}` : ''}` : '/presupuestos2.html' });
      vivo = false; dlg.close();
    };
    const mini = el('button', { type: 'button', class: 'ghost mini p2-desp-mini', title: 'Sigue trabajando en segundo plano: puedes seguir usando el sistema', onclick: minimizar }, '↘ Segundo plano');
    const dlg = el('dialog', { class: 'p2-desp' }, el('h3', {}, titulo, mini), estado, lista, fin);
    document.body.append(dlg); dlg.showModal();
    window.s360.fondo?.quitar(id);
    dlg.addEventListener('cancel', (ev) => { if (vivo && mini.isConnected) { ev.preventDefault(); minimizar(); } });   // Esc = segundo plano
    const mirar = async () => {
      if (!vivo) return;
      let j; try { j = await api('GET', `/api/p2/agentes/${id}`); } catch (e) { estado.textContent = e.message; return; }
      if (!vivo) return;
      lista.replaceChildren(...(j.pasos || []).map((p) => el('li', { class: p.ok === false ? 'p2-rojo' : '' },
        `${p.ok == null ? '⏳' : p.ok ? '✔' : '✕'} ${PASO_TXT[p.herramienta] || p.herramienta}`,
        detallePaso(p.args) ? el('small', { class: 'ayuda' }, ` · ${detallePaso(p.args)}`) : null,
        p.args?.casos ? el('small', { class: 'ayuda' }, ` (${p.args.casos})`) : null,
        p.error ? el('small', {}, ` · ${p.error}`) : null)));
      if (j.estado === 'trabajando') { estado.textContent = `Trabajando… ${Math.round((Date.now() - t0) / 1000)} s${j.modelo ? ` · ${j.modelo}` : ''}`; setTimeout(mirar, 2500); return; }
      mini.remove();
      dlg.querySelector('h3').textContent = j.estado === 'error' ? `${titulo}: no ha podido terminar` : `${titulo.replace(/ trabajando$/, '')}: hecho`;
      estado.replaceChildren(j.error ? el('span', { class: 'p2-rojo' }, j.error) : el('span', { class: 'p2-desp-res' }, j.resumen || 'Hecho.'),
        el('small', { class: 'ayuda' }, ` · ${Math.round((j.ms || 0) / 1000)} s · ${j.modelo || ''} · ${((j.tokens_entrada || 0) + (j.tokens_salida || 0)).toLocaleString('es-ES')} tokens`));
      if (est.p) est.p = await api('GET', `/api/p2/presupuestos/${est.p.id}`);
      fin.replaceChildren(el('button', { class: 'primario', onclick: () => { dlg.close(); if (luego) luego(); else if (partidaId) verPartida(partidaId); else verPresupuesto(); } }, 'Ver el resultado'));
    };
    dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
    mirar();
  }
  // la pastilla de segundo plano, en esta pantalla, vuelve a abrir el diálogo (si es de otro presupuesto, navega)
  window.s360.fondo?.alAbrir((t) => {
    if (t.presupuestoId && est.p?.id !== t.presupuestoId) return false;
    seguirAgente(t.id, t.partidaId || null, t.titulo, null, t.t0); return true;
  });
  // 👁 Excel o CSV del expediente en una ventana: pestañas por hoja y la tabla tal cual
  async function verHoja(a) {
    let d; try { d = await api('GET', `/api/presupuestos-adjuntos/${a.id}/vista`); } catch (e) { aviso(e.message, true); return; }
    const cuerpo = el('div', { class: 'p2-hoja-cuerpo' });
    const pestanas = el('div', { class: 'p2-hoja-tabs' });
    const pintar = (i) => {
      const h = d.hojas[i];
      [...pestanas.children].forEach((b, k) => b.classList.toggle('activa', k === i));
      const esNum = (v) => typeof v === 'number';
      cuerpo.replaceChildren(...[h.filas.length ? el('table', { class: 'p2-hoja' }, el('tbody', {}, h.filas.map((f, r) => el('tr', {},
        el('th', {}, String(r + 1)), f.map((v) => el('td', { class: esNum(v) ? 'n' : '' }, esNum(v) ? v.toLocaleString('es-ES', { maximumFractionDigits: 4 }) : String(v)))))))
        : el('p', { class: 'ayuda' }, 'Hoja vacía'),
      h.total > h.filas.length ? el('p', { class: 'ayuda' }, `Se ven las primeras ${h.filas.length} filas de ${h.total}. Descárgalo para verlo entero.`) : null].filter(Boolean));
    };
    d.hojas.forEach((h, i) => pestanas.append(el('button', { type: 'button', class: 'ghost mini', onclick: () => pintar(i) }, h.nombre)));
    const dlg = el('dialog', { class: 'p2-hoja-dlg' },
      el('div', { class: 'p2-barra' }, el('h3', {}, `📊 ${d.nombre}`),
        el('a', { class: 'ghost mini', href: `/api/presupuestos-adjuntos/${a.id}?descargar=1` }, '⬇ Descargar'),
        el('button', { type: 'button', class: 'ghost mini', onclick: () => dlg.close() }, '✕ Cerrar')),
      d.hojas.length > 1 ? pestanas : null, cuerpo);
    document.body.append(dlg); dlg.showModal(); if (d.hojas.length) pintar(0);
    dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
  }
  function avisarTextos(cambios) {
    if (!cambios?.length) return;
    aviso(`Texto cambiado: ${cambios.map((c) => `${c.campo} → «${String(c.despues).slice(0, 70)}»`).join(' · ')}`);
  }
  const calc = (t, v, s) => el('label', {}, el('span', {}, t), el('span', { class: 'p2-calc' }, v, el('small', {}, s)));

  /* Margen de la partida: por grupo, sobre coste. Vacío = el del presupuesto; escribir un número lo sube (o lo
     baja) solo en esta partida. */
  function bloqueMargen(pa, put) {
    const filas = GRUPOS_M.map(([g, t, ayuda]) => {
      const x = pa.grupos?.[g] || { coste: 0, venta: 0 };
      const propio = pa.margen_propio?.includes(g);
      return el('tr', { class: x.coste ? '' : 'p2-tenue' },
        el('td', { title: ayuda }, t),
        el('td', { class: 'n' }, eur(x.coste)),
        el('td', { class: 'n' }, campo(propio ? nf(pa.margenes[g]) : '', (v) => put({ [`margen_${g}`]: v.trim() === '' ? null : leer(v) }, 'Margen de la partida guardado'),
          { class: 'p2-num', inputmode: 'decimal', placeholder: nf(est.p.margenes[g]), disabled: !abierto(), title: 'Vacío = el del presupuesto' })),
        el('td', { class: 'n' }, eur(x.venta)),
        el('td', {}, propio && abierto() ? el('button', { class: 'ghost mini', onclick: () => put({ [`margen_${g}`]: null }, 'Vuelve al del presupuesto') }, 'quitar') : null));
    });
    return el('section', { class: 'p2-bloque' },
      el('h3', {}, '💶 Margen', el('small', {}, ' · sobre coste, por tipo de concepto')),
      el('p', { class: 'ayuda' }, 'Vacío = el margen del presupuesto (en gris). Escribe otro para subirlo o bajarlo solo en esta partida.'),
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla p2-margen' },
        el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', { class: 'n' }, 'Coste'), el('th', { class: 'n' }, 'Margen %'), el('th', { class: 'n' }, 'Venta'), el('th', {}))),
        el('tbody', {}, filas),
        el('tfoot', {}, el('tr', {}, el('td', {}, 'Partida'), el('td', { class: 'n' }, eur(pa.coste)),
          el('td', { class: 'n' }, pa.margen_pct_coste == null ? '—' : `${nf(pa.margen_pct_coste, 1)} %`),
          el('td', { class: 'n' }, el('b', { class: 'p2-verde' }, eur(pa.venta))), el('td', {}))))));
  }

  function bloqueMediciones(pa, tras) {
    const med = (m, b, msg) => guardar('PUT', `/api/p2/mediciones/${m.id}`, b, msg).then(tras);
    const col = (m, k, ph) => el('td', { class: 'n' }, campo(m[k] == null ? '' : num(m[k], 4), (v) => med(m, { [k]: leer(v) }), { class: 'p2-num', inputmode: 'decimal', placeholder: ph, disabled: !abierto() }));
    const tramos = pa.mediciones.length >= 2;
    return el('section', { class: 'p2-bloque' },
      el('h3', {}, '📏 Mediciones y tramos', el('small', {}, ' · de dónde sale la cantidad'),
        tramos ? el('span', { class: 'p2-tramos-chip', title: 'En el proyecto, cada tramo será una pieza que se planifica, se monta y se certifica por separado' }, `🧱 ${pa.mediciones.length} tramos`) : null),
      el('p', { class: 'ayuda' }, 'Uds × largo × ancho × alto, como el estado de mediciones de siempre. Deja vacío lo que no aplique. Si pones kg, manda el kg (partidas de estructura). ',
        el('b', {}, 'Tramos: '), 'si se entrega por partes (tramos de barandilla, ventanas, paños), pon una línea por tramo con dónde va. En el proyecto cada línea será una pieza 🧱 que se planifica, se monta y se certifica por separado.'),
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla' },
        el('thead', {}, el('tr', {}, tramos ? el('th', {}, 'Tramo') : null, el('th', {}, tramos ? 'Dónde va' : 'Comentario'), el('th', { class: 'n' }, 'Uds'), el('th', { class: 'n' }, 'Largo'), el('th', { class: 'n' }, 'Ancho'), el('th', { class: 'n' }, 'Alto'), el('th', { class: 'n' }, 'Kg'), el('th', { class: 'n' }, 'Parcial'), el('th', {}))),
        el('tbody', {}, pa.mediciones.map((m, i) => el('tr', {},
          tramos ? el('td', {}, el('span', { class: 'p2-tramos-chip' }, `T${i + 1}`)) : null,
          el('td', {}, campo(m.comentario || '', (v) => med(m, { comentario: v }), { placeholder: 'dónde va', disabled: !abierto() })),
          col(m, 'uds', '1'), col(m, 'largo', '—'), col(m, 'ancho', '—'), col(m, 'alto', '—'), col(m, 'kg', '—'),
          el('td', { class: 'n' }, el('b', { class: 'p2-verde' }, num(m.parcial, 4))),
          el('td', {}, abierto() ? el('button', { class: 'p2-x', onclick: () => guardar('DELETE', `/api/p2/mediciones/${m.id}`, null, 'Línea quitada').then(tras) }, '✕') : null)))),
        el('tfoot', {}, el('tr', {}, el('td', { colspan: tramos ? 7 : 6, class: 'n' }, 'Medición de la partida'),
          el('td', { class: 'n' }, el('b', { class: 'p2-verde' }, `${num(pa.medicion)} ${pa.unidad}`)), el('td', {}))))),
      abierto() ? el('div', { class: 'p2-acc' },
        el('button', { class: 'ghost mini', onclick: () => guardar('POST', `/api/p2/partidas/${pa.id}/mediciones`, { uds: 1 }, tramos ? 'Tramo añadido' : 'Línea añadida').then(tras) }, tramos ? '+ Tramo' : '+ Línea de medición'),
        pa.mediciones.length === 1 && Number(pa.medicion) > 0 ? el('select', { class: 'ghost mini', title: 'Reparte la medición en tramos iguales; luego corrige dónde va y la medida de cada uno',
          onchange: (ev) => { const n = Number(ev.target.value); if (n) guardar('POST', `/api/p2/partidas/${pa.id}/tramos`, { n }, `Partida en ${n} tramos`).then(tras); } },
          el('option', { value: '' }, '➗ Partir en tramos…'), [2, 3, 4, 5, 6, 8, 10].map((n) => el('option', { value: String(n) }, `${n} tramos de ${num(Number(pa.medicion) / n, 2)} ${pa.unidad}`))) : null) : null);
  }

  function bloqueDescomposicion(pa, tras) {
    return el('section', { class: 'p2-bloque p2-bloque-desc' },
      el('h3', {}, '🧱 Descomposición', el('small', {}, ' · de dónde sale el precio')),
      el('p', { class: 'ayuda' }, 'Rendimiento = cantidad por cada unidad de partida. El precio sale de la lista de materiales, de la tarifa o del banco; si lo escribes a mano, manda el tuyo y además sube a la lista de precios, para todos los presupuestos. Un compuesto entra cerrado (ligado al banco) o abierto (se copia dentro y lo editas).'),
      tablaLineas(pa.lineas, { tras, borrar: (l) => guardar('DELETE', `/api/p2/lineas/${l.id}`, null, 'Línea quitada').then(tras), unidad: pa.unidad, total: pa.precio_ud, kg: pa.kg_ud }),
      abierto() ? buscador((c) => guardar('POST', `/api/p2/partidas/${pa.id}/lineas`, conPrecio(c), 'Línea añadida').then(tras)) : null);
  }

  /* tabla de líneas, la misma para una partida y para un compuesto del banco */
  /* Mano de obra: la categoría da el precio (de la tarifa, en vivo) y la capacidad dice qué tiene que saber
     hacer quien vaya. Se cargan una vez por pantalla. */
  let manoObra = null;
  const cargarManoObra = async (forzar) => {
    if (!manoObra || forzar) manoObra = await api('GET', '/api/p2/mano-obra').catch(() => ({ categorias: [], capacidades: [] }));
    return manoObra;
  };
  const fecha = (x) => (x ? new Date(x).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '');
  let bancoCache = null;
  const cargarBanco = async (forzar) => { if (!bancoCache || forzar) bancoCache = await api('GET', '/api/p2/banco').catch(() => []); return bancoCache; };

  /* Una plantilla dentro de otra (la pintura dentro de la barandilla) se cambia por otra de su misma familia
     sin tocar la cantidad: de C3 a C5, de galvanizado a pintado… */
  function cambiarDentro(l, put) {
    const actual = (bancoCache || []).find((c) => c.id === l.compuesto_ref_id);
    if (!actual) return null;
    const hermanos = (bancoCache || []).filter((c) => (c.familia || '') === (actual.familia || '') && c.unidad === actual.unidad);
    if (hermanos.length < 2) return null;
    return el('select', { class: 'p2-cat-sel', title: `Cambiar por otro de «${actual.familia || 'sin familia'}» manteniendo la cantidad`, onchange: (ev) => put(l, { compuesto_ref_id: Number(ev.target.value) }, 'Cambiado') },
      hermanos.map((c) => el('option', { value: String(c.id), selected: c.id === l.compuesto_ref_id }, `${c.codigo || ''} · ${c.resumen}`.slice(0, 90))));
  }

  function selectCapacidad(actual, onchange, { auto = false } = {}) {
    const sel = el('select', { class: 'p2-cap-sel', onchange });
    if (auto) sel.append(el('option', { value: 'auto', selected: actual === 'auto' }, '✨ Según cada línea (automática)'));
    sel.append(el('option', { value: '', selected: actual == null || actual === '' }, '— sin capacidad —'));
    const fams = new Map();
    for (const k of manoObra?.capacidades || []) { if (!fams.has(k.familia)) fams.set(k.familia, []); fams.get(k.familia).push(k); }
    for (const [f, ks] of fams) {
      sel.append(el('optgroup', { label: f || 'Otras' },
        ks.map((k) => el('option', { value: String(k.id), selected: Number(actual) === k.id }, `${k.nombre}${k.personas ? ` · ${k.personas} pers.` : ' · nadie'}`))));
    }
    return sel;
  }

  // lo que se ve debajo de una línea de mano de obra: categoría, capacidad, de dónde sale el precio
  function detalleManoObra(l, put, editable) {
    const t = l.tarifa; const k = l.capacidad;
    const info = [];
    if (t) {
      info.push(el('span', { class: 'p2-mo-tar', title: t.cambiado_en ? `Última vez que se tocó la tarifa de ${t.nombre}: ${fecha(t.cambiado_en)}${t.cambiado_por ? ` por ${t.cambiado_por}` : ''}` : 'Coste de la tarifa' },
        `tarifa ${t.nombre} · ${t.coste == null ? 'sin coste' : `${nf(t.coste)} €/h`}${t.fijo ? ' (fijado)' : ''}${t.cambiado_en ? ` · cambiada ${fecha(t.cambiado_en)}` : ''}`));
      if (t.desfase) {
        info.push(el('span', { class: 'p2-mo-aviso' }, `precio a mano ${nf(l.precio)} € ≠ tarifa de hoy ${nf(t.coste)} €`,
          editable ? el('button', { class: 'ghost mini', title: 'Quitar el precio a mano y seguir a la tarifa: si la tarifa cambia, cambia aquí', onclick: () => put(l, { precio: null }, 'Sigue a la tarifa') }, 'usar el de la tarifa') : null));
      }
    }
    if (k && !k.personas) info.push(el('span', { class: 'p2-mo-aviso', title: 'En Recursos › Capacidades nadie la tiene validada: o se forma a alguien o este trabajo hay que subcontratarlo' }, `⚠ nadie de la plantilla tiene «${k.nombre}»`));
    if (!editable) {
      return el('div', { class: 'p2-mo' }, k ? el('span', { class: 'p2-mo-cap' }, `🛠 ${k.nombre}`) : null, ...info);
    }
    const cat = el('select', { class: 'p2-cat-sel', title: 'Categoría: de ella sale el €/h, de la tarifa', onchange: (ev) => put(l, { tarifa_id: Number(ev.target.value) }, 'Categoría cambiada') },
      (manoObra?.categorias || []).map((c) => el('option', { value: String(c.id), selected: c.id === l.tarifa_id }, `${c.nombre}${c.coste != null ? ` · ${nf(c.coste)} €/h` : ' · sin coste'}`)));
    const cap = selectCapacidad(k?.id ?? null, (ev) => put(l, { capacidad_id: ev.target.value ? Number(ev.target.value) : null }, 'Capacidad guardada'));
    return el('div', { class: 'p2-mo' }, el('span', { class: 'p2-mo-l' }, 'categoría'), cat, el('span', { class: 'p2-mo-l' }, 'sabe'), cap, ...info);
  }

  function tablaLineas(lineas, { tras, borrar, unidad, total, kg = null, enBanco = false }) {
    const put = (l, b, msg) => guardar('PUT', `/api/p2/lineas/${l.id}`, b, msg).then(tras);
    /* Las líneas de dentro de un compuesto ABIERTO también se editan: abrirlo es justo para poder cambiar sus
       piezas. Las de un compuesto cerrado no se ven aquí (viven en el banco). */
    const fila = (l, hijo = false) => { const ed = abiertoEdit(enBanco); return el('tr', { class: hijo ? 'p2-hijo' : (l.tipo === 'compuesto' ? 'p2-comp' : '') },
      el('td', {}, el('span', { class: `p2-tip t-${l.tipo}` }, ETIQ[l.tipo] || l.tipo),
        // la pieza: qué papel hace en el producto (Montante, Pasamanos, Barrotillo…). El material puede cambiar; la pieza no.
        ed ? campo(l.pieza || '', (v) => put(l, { pieza: v }), { class: 'p2-pieza', placeholder: 'pieza', title: 'Qué pieza es: Montante, Pasamanos, Barrotillo…' })
          : l.pieza ? el('span', { class: 'p2-pieza-t' }, l.pieza) : null,
        !ed ? el('span', {}, l.resumen) : campo(l.resumen, (v) => put(l, { resumen: v }), { class: 'p2-con' }),
        ed && l.tipo === 'material' ? el('button', { class: 'ghost mini', title: 'Cambiar el material de esta pieza conservando su cantidad', onclick: (ev) => cambiarMaterial(l, put, ev.currentTarget) }, '⇄') : null,
        l.tipo === 'compuesto' && !hijo ? el('span', { class: 'ayuda' }, l.abierto ? ' ▾ abierto' : ' ▸ cerrado') : null,
        l.tipo === 'compuesto' && !l.abierto && abiertoEdit(enBanco) ? el('button', { class: 'ghost mini', title: 'Desplegarlo aquí dentro y poder editarlo. Se copia: el banco ya no lo moverá.', onclick: () => put(l, { abierto: true }, 'Compuesto abierto y copiado aquí') }, 'abrir') : null,
        l.tipo === 'mano_obra' ? detalleManoObra(l, put, !hijo && abiertoEdit(enBanco)) : null,
        l.tipo === 'compuesto' && !l.abierto && !hijo && abiertoEdit(enBanco) ? (() => { const x = cambiarDentro(l, put); return x ? el('div', { class: 'p2-mo' }, el('span', { class: 'p2-mo-l' }, 'cambiar por'), x) : null; })() : null,
        l.params?.length && !hijo ? bloqueParams(l, put, abiertoEdit(enBanco)) : null),
      el('td', { class: 'n' }, !ed ? num(l.rendimiento, 4) : campo(num(l.rendimiento, 4), (v) => put(l, { rendimiento: /^\s*=/.test(v) ? v.trim() : leer(v) }), { class: `p2-num${l.rend_auto || l.formula ? ' p2-auto' : ''}`, inputmode: 'decimal',
        title: l.rend_auto ? `Automático: ${l.rend_auto === 'superficie' ? 'm² a pintar' : 'kg a galvanizar'} de las piezas de al lado. Si escribes un número, pasa a ser fijo.`
          : l.formula ? `Sale de la fórmula ${l.formula}${Number(l.merma) ? ` más su merma (${num(l.merma * 100, 0)} %)` : ''}. Si escribes un número, pasa a ser fijo.` : 'Un número, o una fórmula con los parámetros empezando por = (=altura/sep_montantes)' }),
        l.rend_auto ? el('small', { class: 'p2-auto-t' }, l.rend_auto === 'superficie' ? 'auto m²' : 'auto kg')
          : l.formula ? el('small', { class: `p2-formula${l.formula_error ? ' p2-rojo' : ''}`, title: l.formula_error || '' }, l.formula_error ? `⚠ ${l.formula_error}` : `= ${l.formula}`)
          : ed && l.formula_prev ? el('button', { class: 'ghost mini', title: `Volver a calcularlo con la fórmula: ${l.formula_prev}`, onclick: () => put(l, { formula: l.formula_prev }, 'Vuelve a la fórmula') }, '↺ fórmula')
          : ed && l.tipo === 'compuesto' && ['m2', 'kg'].includes(l.unidad) ? el('button', { class: 'ghost mini', title: 'Que la cantidad salga sola de las piezas de al lado', onclick: () => put(l, { rend_auto: l.unidad === 'kg' ? 'peso' : 'superficie' }, 'Cantidad automática') }, '↺ auto') : null),
      el('td', {}, l.unidad),
      el('td', { class: 'n' }, l.tipo === 'compuesto' && l.abierto ? precioAbierto(l, put, ed) : !ed ? (l.precio_ef == null ? el('small', { class: 'p2-rojo' }, 'sin precio') : nf(l.precio_ef, 4))
        : celdaPrecio(l, put)),
      el('td', { class: 'n' }, eur(l.importe)),
      el('td', { class: 'n' }, l.kg == null ? el('small', { class: 'ayuda' }, '—')
        : el('span', { title: `${nf(l.kg_unidad, 3)} kg por ${l.unidad}` }, `${num(l.kg, 2)} kg`)),
      el('td', {}, el('small', { class: 'ayuda' }, l.fuente || '')),
      el('td', {}, ed ? el('button', { class: 'p2-x', onclick: () => borrar(l) }, '✕') : null)); };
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
  /* Los parámetros de un compuesto (altura, separación de montantes…): se cambian aquí y las cantidades de sus
     líneas con fórmula se recalculan. Vacío = el valor de serie de la plantilla. */
  function bloqueParams(l, put, ed) {
    return el('div', { class: 'p2-params' },
      el('span', { class: 'p2-mo-l' }, 'medidas'),
      l.params.map((p) => el('label', { class: `p2-param${p.propio ? ' propio' : ''}`, title: `De serie: ${nf(p.serie, 2)} ${p.unidad}${p.propio ? ' · cambiado en esta línea (vacíalo para volver al de serie)' : ''}` },
        el('span', {}, p.nombre, p.formula ? el('small', { class: 'ayuda', title: `= ${p.formula}` }, ' (calc.)') : null),
        ed ? campo(p.propio ? num(p.valor, 3) : '', (v) => put(l, { param_valores: { [p.clave]: leer(v) } }, 'Medidas cambiadas'), { class: 'p2-num', inputmode: 'decimal', placeholder: num(p.serie, 3) })
          : el('b', {}, num(p.valor, 3)),
        p.unidad ? el('small', {}, p.unidad) : null)));
  }
  /* En el banco: los parámetros de la plantilla, con su valor de serie. Las líneas los usan escribiendo en la
     cantidad una fórmula que empiece por = («=altura / sep_montantes»). */
  function bloqueParamsBanco(c, put) {
    const ps = (c.parametros || []).map((p) => ({ ...p }));
    const guardarPs = (msg) => put({ parametros: ps }, msg);
    return el('section', { class: 'p2-bloque' },
      el('h3', {}, '📐 Medidas de la plantilla', el('small', {}, ' · parámetros que se pueden cambiar en cada partida')),
      el('p', { class: 'ayuda' }, 'En la cantidad de una línea escribe una fórmula que empiece por = con estos nombres, por ejemplo ',
        el('code', {}, '=altura / sep_montantes'), ' o ', el('code', {}, '=arriba(altura / sep_barrotes)'),
        '. Vale + − × ÷, paréntesis, arriba(), abajo(), redondear() y raiz(). La fórmula es la medida neta: la merma de la línea se suma sola. En la partida se cambian los valores y las cantidades se recalculan.'),
      ps.length ? el('table', { class: 'p2-tabla p2-ptab' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Nombre'), el('th', {}, 'En la fórmula'), el('th', { class: 'n' }, 'De serie'), el('th', {}, 'Unidad'), el('th', {}))),
        el('tbody', {}, ps.map((p, i) => el('tr', {},
          el('td', {}, campo(p.nombre, (v) => { ps[i].nombre = v; return guardarPs(); }, { class: 'p2-con' })),
          el('td', {}, el('code', {}, p.clave)),
          el('td', { class: 'n' }, p.formula
            ? el('code', { title: 'Medida calculada de las anteriores' }, `= ${p.formula}`)
            : campo(num(p.valor, 3), (v) => { ps[i].valor = leer(v); return guardarPs('Valor de serie guardado'); }, { class: 'p2-num', inputmode: 'decimal' })),
          el('td', {}, campo(p.unidad || '', (v) => { ps[i].unidad = v; return guardarPs(); }, { class: 'p2-cod' })),
          el('td', {}, el('button', { class: 'p2-x', title: 'Quitar el parámetro (las fórmulas que lo usan darán error)', onclick: () => { ps.splice(i, 1); guardarPs('Parámetro quitado'); } }, '✕')))))) : null,
      el('button', { class: 'ghost mini', onclick: () => {
        const nombre = prompt('Nombre del parámetro (p. ej. Altura, Separación de montantes):'); if (!nombre) return;
        const valor = leer(prompt(`Valor de serie de «${nombre}»:`, '1')); if (valor == null) return;
        const unidad = prompt('Unidad (m, cm, ud…):', 'm') || '';
        ps.push({ nombre, valor, unidad }); guardarPs('Parámetro añadido');
      } }, '＋ Parámetro'));
  }
  /* Un compuesto abierto vale lo que suman sus líneas (por eso se abre: para cambiarle piezas). Si alguien le
     fija un precio a mano, se avisa con lo que suman y un botón para volver a ellas. */
  /* El precio se puede escribir en la unidad en que te lo dan (€/kg, €/barra, €/chapa…): se pasa solo a la de
     la línea con las equivalencias del material, y a la lista va en su unidad base, de modo que vale para todas. */
  function celdaPrecio(l, put) {
    const ops = l.precio_en || [];
    const cls = `p2-num${l.precio_ef == null ? ' falta' : ''}`;
    if (ops.length < 2) return campo(l.precio == null ? '' : num(l.precio, 4), (v) => put(l, { precio: leer(v) }), { class: cls, inputmode: 'decimal', placeholder: l.precio_ef == null ? 'sin precio' : nf(l.precio_ef, 4) });
    const fac = (u) => ops.find((o) => o.u === u)?.a_linea || 1;
    const sel = el('select', { class: 'p2-upre', title: 'En qué unidad escribes el precio', 'aria-label': 'Unidad del precio' },
      ops.map((o) => el('option', { value: o.u }, `€/${o.u}`)));
    sel.value = l.unidad_cot && ops.some((o) => o.u === l.unidad_cot) ? l.unidad_cot : ops[0].u;
    const enU = (p, u) => (p == null ? null : p / fac(u));   // precio de la línea → en la unidad u
    const valor = () => (l.precio_cot != null && sel.value === l.unidad_cot ? l.precio_cot : enU(l.precio, sel.value));
    const inp = campo(valor() == null ? '' : num(valor(), 4), (v) => put(l, { precio: leer(v), unidad_precio: sel.value }), { class: cls, inputmode: 'decimal' });
    const eq = el('small', { class: 'p2-upre-eq' });
    const pintar = () => {
      const v = valor(); inp.value = v == null ? '' : num(v, 4);
      inp.placeholder = l.precio_ef == null ? 'sin precio' : nf(enU(l.precio_ef, sel.value), 4);
      eq.textContent = sel.value !== ops[0].u && l.precio_ef != null ? `= ${nf(l.precio_ef, 4)} €/${ops[0].u}` : '';
    };
    sel.addEventListener('change', pintar); pintar();
    return el('div', { class: 'p2-precio-u' }, el('div', { class: 'p2-precio-f' }, inp, sel), eq);
  }
  function precioAbierto(l, put, ed) {
    const suma = (l.hijos || []).reduce((t, h) => t + (h.importe || 0), 0);
    if (l.precio == null) return el('span', { title: 'Suma de sus líneas: cambia al cambiar las piezas' }, nf(suma, 4));
    return el('div', {},
      ed ? campo(num(l.precio, 4), (v) => put(l, { precio: leer(v) }), { class: 'p2-num', inputmode: 'decimal' }) : nf(l.precio, 4),
      el('small', { class: 'p2-mo-aviso', title: 'Con un precio a mano, cambiar sus piezas no mueve la partida' }, `fijo · sus líneas: ${nf(suma, 2)}`),
      ed ? el('button', { class: 'ghost mini', onclick: () => put(l, { precio: null }, 'Vuelve a valer lo que suman sus líneas') }, 'usar sus líneas') : null);
  }
  // al añadir un concepto, su precio solo viaja si es uno escrito a mano (auxiliar, subcontrata)
  const conPrecio = (c) => { const { precio, ...resto } = c; return ['auxiliar', 'subcontrata', 'otro'].includes(c.tipo) ? { ...c, rendimiento: 1 } : { ...resto, rendimiento: 1 }; };

  // ⇄ cambiar el material de una pieza: un buscador debajo de la línea; la cantidad y la nota se quedan
  function cambiarMaterial(l, put, boton) {
    const td = boton.closest('td'); const ya = td.querySelector('.p2-cambio'); if (ya) { ya.remove(); return; }
    const caja = el('div', { class: 'p2-cambio' }, buscador(async (c) => {
      if (!c.catalogo_id) { aviso('Elige un material de la lista', true); return; }
      await put(l, { catalogo_id: c.catalogo_id }, `Cambiado a ${c.resumen}`);
    }, { soloMaterial: true, placeholder: `Cambiar «${String(l.resumen).split(' · ')[0]}» por… (tubo 50×50, inox 316…)` }));
    td.append(caja); caja.querySelector('input')?.focus();
  }

  /* «Pasar a…»: toda la partida (o el compuesto del banco) a otro material. Primero se enseña lo que va a
     cambiar y se confirma. */
  function pasarA(url, tras) {
    const sel = el('select', { class: 'p2-pasar', title: 'Cambiar todas las piezas al mismo material, con su soldadura y su acabado' },
      el('option', { value: '' }, '⇆ Pasar a…'),
      [['s235', 'Acero S235 (negro)'], ['galvanizado', 'Acero galvanizado'], ['inox304', 'Inox 304 (pintado)'], ['inox316', 'Inox 316 pulido'], ['inox316p', 'Inox 316 pintado']].map(([v, t]) => el('option', { value: v }, t)));
    sel.addEventListener('change', async () => {
      const destino = sel.value; sel.value = ''; if (!destino) return;
      const pr = await guardar('POST', url, { destino, previo: true });
      const lin = [
        ...pr.cambios.map((c) => `↻ ${c.de} → ${c.a}${c.aviso ? `  (${c.aviso})` : ''}`),
        ...pr.quitar.map((q) => `✕ ${String(q.resumen).split(' · ')[0]} — ${q.motivo}`),
        ...pr.anadir.map((a) => `＋ ${a.resumen}`),
        ...pr.sin_equivalente.map((x) => `⚠ ${x.resumen}: no hay equivalente, se queda igual`),
      ];
      if (!lin.length) { aviso(`Nada que cambiar para pasarlo a ${pr.destino}`); return; }
      const abrir = pr.abrir?.length ? `\n\nSe abrirán ${pr.abrir.length} compuesto(s) del banco para poder cambiar sus piezas (dejan de estar ligados al banco).` : '';
      if (!confirm(`Pasar a ${pr.destino}:\n\n${lin.join('\n')}${abrir}\n\nLas cantidades no cambian. En el nombre y el texto para el cliente se cambia solo el material.`)) return;
      const r = await guardar('POST', url, { destino }, `Pasado a ${pr.destino}`);
      tras(r); avisarTextos(r.textos);
    });
    return sel;
  }

  /* buscador de conceptos: materiales, tarifa y compuestos del banco */
  function buscador(elegir, { soloMaterial = false, placeholder = null } = {}) {
    const inp = el('input', { placeholder: placeholder || '＋ Concepto: escribe para buscar (tubo 40×40, oficial, barandilla…)', class: 'p2-busca', 'aria-label': 'Buscar concepto' });
    const lista = el('div', { class: 'p2-sug' });
    let t = null;
    inp.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        const q = inp.value.trim();
        if (q.length < 2) { lista.replaceChildren(); return; }
        const r0 = await api('GET', `/api/p2/conceptos?q=${encodeURIComponent(q)}`).catch(() => []);
        const r = soloMaterial ? r0.filter((c) => c.tipo === 'material' && c.catalogo_id) : r0;
        lista.replaceChildren(...r.map((c) => el('button', { class: 'p2-sug-it', type: 'button', onclick: async () => { inp.value = ''; lista.replaceChildren(); await elegir(c); } },
          el('span', { class: `p2-tip t-${c.tipo}` }, ETIQ[c.tipo] || c.tipo),
          el('span', {}, c.resumen),
          el('small', {}, ` ${c.unidad} · ${c.precio == null ? 'sin precio' : nf(c.precio, 4) + ' €'}${c.kg_unidad ? ` · ${nf(c.kg_unidad, 3)} kg/${c.unidad}` : ''}`))));
        /* Lo que no está ni en la lista, ni en la tarifa, ni en el banco: una grúa, una plataforma, una
           herramienta especial, un galvanizado que subcontratas. Se escribe tal cual y se le pone el precio. */
        if (soloMaterial) { if (!r.length) lista.append(el('p', { class: 'ayuda' }, 'Ningún material de la lista con ese nombre.')); return; }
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

  /* ---------- ajustes de los agentes: modelo de cada uno y qué hace el Aparejador con lo que no está en el banco ---------- */
  async function verAjustesAgentes() {
    est.vista = 'agentes'; marcar({ v: 'agentes' });
    const [m, op] = await Promise.all([api('GET', '/api/p2/agentes-modelos'), api('GET', '/api/p2/agentes-opciones')]);
    const admin = window.s360.tiene('usuarios');
    const AG = [['aparejador', '🤖 Aparejador', 'Lee el expediente y dirige'], ['despiece', '🤖 Despiece', 'Compone cada partida'],
      ['interventor', '🧐 Interventor', 'Revisa rentabilidad y adecuación'], ['proyectista', '📐 Proyectista', 'Diseña plantillas nuevas: conviene el más fuerte'],
      ['redactor', '✍️ Redactor', 'Escribe el documento para el cliente y el correo']];
    const selModelo = (ag) => {
      const actual = m.agentes?.[ag]?.modelo || '';
      const sug = m.sugerido?.[ag] || null;
      const lista = [...new Set([...(m.modelos || []), actual, sug].filter(Boolean))];
      return el('select', { disabled: !admin, 'aria-label': `Modelo de ${ag}`, onchange: async (ev) => {
        try { await guardar('PUT', `/api/p2/agentes-modelos/${ag}`, { modelo: ev.target.value }, 'Modelo guardado'); } catch (e) { aviso(e.message, true); }
      } }, el('option', { value: '', selected: !actual }, `El del proveedor (${m.por_defecto || '—'})${sug && sug !== m.por_defecto ? ' · no es el recomendado' : ''}`),
      lista.map((x) => el('option', { value: x, selected: x === actual }, `${x}${x === sug ? ' · recomendado' : ''}`)));
    };
    const radio = (valor, titulo, detalle) => el('label', { class: 'p2-opc' },
      el('input', { type: 'radio', name: 'proy-auto', checked: !!op.proyectista_auto === valor, disabled: !admin, onchange: async () => {
        try { await guardar('PUT', '/api/p2/agentes-opciones', { proyectista_auto: valor }, 'Guardado'); } catch (e) { aviso(e.message, true); }
      } }), el('span', {}, el('b', {}, titulo), el('small', { class: 'ayuda' }, ` · ${detalle}`)));
    $('#p2-panel').replaceChildren(...[
      el('div', { class: 'p2-barra' }, el('button', { class: 'ghost', onclick: () => (est.p ? verPresupuesto() : verLista()) }, '← Volver'), el('h2', {}, '🤖 Agentes de presupuestos')),
      admin ? null : el('p', { class: 'ayuda' }, 'Solo quien administra puede cambiar estos ajustes.'),
      el('section', { class: 'p2-bloque' },
        el('h3', {}, 'Modelo de cada agente', el('small', {}, ` · proveedor: ${m.proveedor || 'ninguno'} (Recursos › IA)`)),
        !(m.modelos || []).length ? el('p', { class: 'ayuda' }, 'Para ver todos los modelos, pulsa «Probar» en Recursos › IA › Proveedor de IA.') : null,
        el('table', { class: 'p2-tabla' }, el('tbody', {}, AG.map(([k, t, d]) => el('tr', {}, el('td', {}, el('b', {}, t)), el('td', {}, el('small', { class: 'ayuda' }, d)), el('td', {}, selModelo(k)),
          el('td', {}, admin && m.sugerido?.[k] && m.agentes?.[k]?.modelo !== m.sugerido[k]
            ? el('button', { class: 'ghost mini', onclick: async () => { await guardar('PUT', `/api/p2/agentes-modelos/${k}`, { modelo: m.sugerido[k] }, 'Modelo guardado'); verAjustesAgentes(); } }, `Usar ${m.sugerido[k]}`) : null))))),
        el('p', { class: 'ayuda' }, 'Recomendado: el más fuerte para quien lee expedientes, diseña o escribe para el cliente (Aparejador, Proyectista, Redactor); uno equilibrado para quien hace muchas llamadas cortas (Despiece, Interventor). Los fuertes gastan más por consulta.')),
      el('section', { class: 'p2-bloque' },
        el('h3', {}, 'Productos que no están en el banco'),
        el('p', { class: 'ayuda' }, 'Cuando el Aparejador lee un expediente y algún producto no encaja con ninguna plantilla:'),
        radio(false, 'Botón «📐 Encargar al Proyectista»', 'sale en la lista del Aparejador y decides tú (predeterminado)'),
        radio(true, 'Automático', 'el Aparejador lanza al Proyectista en cuanto termina de leer; gasta más, porque lo hace siempre'),
        el('p', { class: 'ayuda' }, 'En los dos casos las plantillas quedan en borrador. Las partidas de esos productos se crean al aprobar la lista y esperan: Despiece las compone cuando apruebas sus plantillas en el banco.')),
      el('section', { class: 'p2-bloque' },
        el('h3', {}, 'Peticiones de presupuesto que llegan por correo'),
        el('p', { class: 'ayuda' }, 'A la cuenta de presupuestos (Cuentas de correo con uso «presupuestos»). Siempre se busca o crea el cliente, se guardan sus adjuntos y se le envía el acuse de recibo pidiendo los datos que falten.'),
        ...[['correo_lead', 'Entran en la bandeja de 🎯 Leads', 'si no, pasan directas a presupuesto en preparación'], ['aparejador_correo', 'Que el Aparejador lo lea solo al pasar a presupuesto', 'deja su lista para revisar']]
          .map(([k, t, d2]) => el('label', { class: 'p2-opc' }, el('input', { type: 'checkbox', checked: op[k] !== false, disabled: !admin, onchange: async (ev) => {
            try { await guardar('PUT', '/api/p2/agentes-opciones', { [k]: ev.target.checked }, 'Guardado'); } catch (e) { aviso(e.message, true); }
          } }), el('span', {}, el('b', {}, t), el('small', { class: 'ayuda' }, ` · ${d2}`)))),
        el('p', { class: 'ayuda' }, 'Cuando el cliente contesta (en el mismo hilo o con el código P2- en el asunto), su respuesta se añade al encargo, sus adjuntos al expediente y se apuntan las preguntas que contesta. Sale en «✉ Conversación con el cliente» y en la 🤖.'))].filter(Boolean));
  }

  /* ---------- banco de conceptos ---------- */
  async function verBanco() {
    est.vista = 'banco'; est.compuesto = null; marcar({ v: 'banco' });
    const cs = await api('GET', '/api/p2/banco');
    $('#p2-panel').replaceChildren(
      el('div', { class: 'p2-barra' },
        el('button', { class: 'ghost', onclick: () => (est.p ? verPresupuesto() : verLista()) }, '← Volver'),
        el('h2', {}, '📚 Banco de conceptos'),
        el('button', { class: 'ghost', title: 'El Proyectista investiga y diseña plantillas nuevas (quedan en borrador hasta que las apruebes)', onclick: proyectista }, '📐 Proyectista'),
        el('button', { class: 'ghost', title: 'Importar un archivo de plantillas (.json) con borradores de producto para adaptarlos', onclick: traerPlantillas }, '📥 Importar plantillas'),
        el('button', { class: 'primario', onclick: nuevoCompuesto }, '+ Nuevo compuesto')),
      el('p', { class: 'ayuda' }, 'Los productos compuestos de la casa: se componen una vez y se usan en todos los presupuestos. Los materiales son la lista de precios y la mano de obra y la maquinaria son la tarifa, que ya existen y no se duplican aquí.'),
      cs.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Código'), el('th', {}, 'Resumen'), el('th', {}, 'Ud'), el('th', { class: 'n' }, 'Precio'), el('th', { class: 'n' }, 'Peso'), el('th', { class: 'n' }, 'Líneas'), el('th', {}))),
        el('tbody', {}, conFamilias(cs).map((c) => c.cabecera ? el('tr', { class: 'p2-cap' }, el('td', { colspan: 7 }, c.familia)) : el('tr', { class: 'p2-fila', onclick: () => verCompuesto(c.id) },
          el('td', {}, c.codigo || '—'), el('td', {}, el('b', {}, c.resumen), c.estado === 'borrador' ? el('span', { class: 'p2-borr', title: 'Hecha por el Proyectista: no se usa en presupuestos hasta que la apruebes' }, '📐 borrador') : null), el('td', {}, c.unidad),
          el('td', { class: 'n' }, c.precio == null ? el('small', { class: 'p2-rojo' }, 'sin precio') : el('b', { class: 'p2-verde' }, eur(c.precio))),
          el('td', { class: 'n' }, c.kg ? `${num(c.kg, 2)} kg` : '—'),
          el('td', { class: 'n' }, c.lineas, c.sin_precio ? el('small', { class: 'p2-rojo' }, ` ⚠ ${c.sin_precio}`) : null),
          el('td', { class: 'n' },
            el('button', { class: 'ghost mini', title: 'Duplicarlo para hacer una variante sin tocar el original', onclick: async (ev) => { ev.stopPropagation(); const n = await guardar('POST', `/api/p2/banco/${c.id}/duplicar`, {}, 'Duplicado'); verCompuesto(n.id); } }, '⧉'),
            el('button', { class: 'ghost mini peligro', title: 'Borrarlo del banco', onclick: async (ev) => { ev.stopPropagation(); if (!confirm(`¿Borrar «${c.resumen}» del banco?`)) return; try { await guardar('DELETE', `/api/p2/banco/${c.id}`, null, 'Borrado'); verBanco(); } catch (e) { aviso(e.message, true); } } }, '✕'),
            el('button', { class: 'ghost mini' }, '→')))))))
        : el('p', { class: 'ayuda' }, 'El banco está vacío. Compón una partida y pulsa «Guardar como compuesto», o crea uno aquí.'),
      await bloquePropuestos());
  }
  /* Artículos que el Proyectista echa en falta en la lista: se dan de alta (sin precio; el precio se pone en la lista), se
     SUSTITUYEN por uno que ya existe (queda como «equivale a» y se enlaza en su plantilla) o se descartan.
     Debajo, la lista de «equivale a»: otros nombres con los que se busca un artículo (los usan el buscador y los agentes). */
  function elegirArticulo(titulo, inicial = '') {
    return new Promise((resolve) => {
      const inp = el('input', { type: 'search', placeholder: 'Busca en la lista de materiales: «tornillo autotaladrante 5,5»', value: inicial });
      const lista = el('div', { class: 'p2-elegir-lista' });
      let elegido = null;
      const dlg = el('dialog', { class: 'p2-desp' }, el('h3', {}, titulo), inp, lista,
        el('div', { class: 'p2-acc' }, el('button', { class: 'ghost', onclick: () => dlg.close() }, 'Cancelar')));
      let t = null;
      const buscar = async () => {
        const q = inp.value.trim(); if (q.length < 2) { lista.replaceChildren(); return; }
        const r = (await api('GET', `/api/p2/conceptos?q=${encodeURIComponent(q)}`).catch(() => [])).filter((c) => c.tipo === 'material');
        lista.replaceChildren(...(r.length ? r.map((c) => el('button', { class: 'p2-elegir', onclick: () => { elegido = c; dlg.close(); } },
          el('b', {}, c.resumen), el('small', { class: 'ayuda' }, ` · ${c.unidad}${c.precio != null ? ` · ${nf(c.precio)} €` : ' · sin precio'}${c.equivale_a ? ` · equivale a «${c.equivale_a}»` : ''}`)))
          : [el('p', { class: 'ayuda' }, 'Nada con eso en la lista.')]));
      };
      inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(buscar, 250); });
      document.body.append(dlg); dlg.showModal(); inp.focus(); if (inicial) buscar();
      dlg.addEventListener('close', () => { setTimeout(() => dlg.remove(), 0); resolve(elegido); });
    });
  }
  async function bloquePropuestos() {
    const [ps, eqs] = await Promise.all([api('GET', '/api/p2/articulos-propuestos').catch(() => []), api('GET', '/api/p2/equivalencias').catch(() => [])]);
    const accion = async (a, estado, extra = {}) => {
      try {
        const r = await guardar('PUT', `/api/p2/articulos-propuestos/${a.id}`, { estado, ...extra },
          estado === 'creado' ? 'Dado de alta en la lista' : estado === 'sustituido' ? 'Sustituido' : 'Descartado');
        if (r?.ya_existia) aviso(`Ya estaba en la lista: ${r.nombre}`);
        if (estado === 'sustituido') aviso(`«${a.nombre}» → «${r.nombre}»: queda como «equivale a»${r.lineas ? ` y ${r.lineas} línea(s) de ${a.plantilla} enlazadas` : ''}`);
        verBanco();
      } catch (e) { aviso(e.message, true); }
    };
    const sustituir = async (a) => { const c = await elegirArticulo(`⇄ Sustituir «${a.nombre}» por uno de la lista`, a.nombre.split(/\s+/).slice(0, 2).join(' ')); if (c) accion(a, 'sustituido', { catalogo_id: c.catalogo_id }); };
    const propuestos = ps.length ? el('section', { class: 'p2-bloque' },
      el('h3', {}, '🧾 Artículos propuestos', el('small', {}, ' · los echa en falta el Proyectista. Si ya hay uno igual en la lista, ⇄ sustitúyelo: no se duplica y queda como «equivale a»')),
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Artículo'), el('th', {}, 'Ud'), el('th', { class: 'n' }, 'Ref. €'), el('th', {}, 'Para'), el('th', {}, 'Por qué / fuente'), el('th', {}))),
        el('tbody', {}, ps.map((a) => el('tr', {},
          el('td', {}, el('b', {}, a.nombre),
            (a.parecidos || []).length ? el('div', { class: 'p2-parecidos' }, el('small', { class: 'ayuda' }, '¿Es alguno de estos? '),
              a.parecidos.map((c) => el('button', { class: 'ghost mini', title: `Sustituir por «${c.nombre}»`, onclick: () => accion(a, 'sustituido', { catalogo_id: c.id }) }, `⇄ ${c.nombre}`))) : null),
          el('td', {}, a.unidad || '—'),
          el('td', { class: 'n' }, a.precio_ref != null ? nf(a.precio_ref) : '—'), el('td', {}, a.plantilla || '—'),
          el('td', {}, el('small', {}, a.motivo || ''), a.fuente ? el('small', { class: 'ayuda' }, ' · ', /^https?:/.test(a.fuente) ? el('a', { href: a.fuente, target: '_blank', rel: 'noopener' }, 'fuente') : a.fuente) : null),
          el('td', { class: 'n p2-prop-acc' },
            el('button', { class: 'ghost mini', title: 'Elegir uno que ya está en la lista', onclick: () => sustituir(a) }, '⇄ Sustituir'),
            el('button', { class: 'ghost mini', onclick: () => accion(a, 'creado') }, '＋ Dar de alta'),
            el('button', { class: 'ghost mini peligro', title: 'Descartar', onclick: () => accion(a, 'descartado') }, '✕')))))))) : null;
    const aliasIn = el('input', { placeholder: 'Otro nombre: «autotaladrante 5,5x25 EPDM»' });
    const equivalencias = el('section', { class: 'p2-bloque' },
      el('details', {}, el('summary', {}, el('b', {}, `≈ Equivale a (${eqs.length})`), el('small', { class: 'ayuda' }, ' · otros nombres con los que se busca un artículo de la lista; los usan el buscador y los agentes')),
        el('div', { class: 'p2-fila-eq' }, aliasIn, el('button', { class: 'ghost mini', onclick: async () => {
          const alias = aliasIn.value.trim(); if (!alias) return aviso('Escribe el otro nombre', true);
          const c = await elegirArticulo(`≈ «${alias}» equivale a…`); if (!c) return;
          try { await guardar('POST', '/api/p2/equivalencias', { alias, catalogo_id: c.catalogo_id }, 'Equivalencia guardada'); verBanco(); } catch (e) { aviso(e.message, true); }
        } }, '＋ Añadir')),
        eqs.length ? el('table', { class: 'p2-tabla' }, el('tbody', {}, eqs.map((e) => el('tr', {},
          el('td', {}, `«${e.alias}»`), el('td', {}, '≈'), el('td', {}, el('b', {}, e.nombre), el('small', { class: 'ayuda' }, ` · ${e.unidad || ''}`)),
          el('td', { class: 'ayuda' }, e.origen === 'sustitucion' ? 'al sustituir' : 'a mano'),
          el('td', { class: 'n' }, el('button', { class: 'ghost mini peligro', title: 'Quitar', onclick: async () => { try { await guardar('DELETE', `/api/p2/equivalencias/${e.id}`, null, 'Quitada'); verBanco(); } catch (x) { aviso(x.message, true); } } }, '✕'))))))
          : el('p', { class: 'ayuda' }, 'Aún no hay ninguna.')));
    return el('div', {}, propuestos, equivalencias);
  }
  async function proyectista(inicial = '', partida = null) {
    const m = await api('GET', '/api/p2/agentes-modelos').catch(() => null);
    const actual = m?.agentes?.proyectista?.modelo || m?.por_defecto || '—';
    const ta = el('textarea', { rows: 7, class: 'p2-desp-ta', placeholder: 'Qué producto hay que diseñar y lo que sepas. Ej.:\nEscaleras metálicas: rectas de dos zancas, de zanca central, peldaños volados y escala de gato. Normalmente galvanizadas, peldaño de rejilla o chapa lagrimada. Uso en vivienda y en industria.' });
    const dlg = el('dialog', { class: 'p2-desp' },
      el('h3', {}, '📐 Proyectista', el('small', { class: 'ayuda' }, ' · diseña plantillas nuevas para el banco')),
      el('p', { class: 'ayuda' }, 'Investiga en internet (normativa, fabricantes, precios de referencia), mira la lista de materiales y la tarifa, crea las plantillas con sus medidas y fórmulas, las prueba con varias medidas y propone los artículos que faltan. Todo queda en BORRADOR: no se usa en presupuestos hasta que lo apruebes. Puede tardar varios minutos.'),
      partida ? el('p', { class: 'p2-pre' }, `Para la partida ${partida.codigo}: quedará esperando y, cuando apruebes en el banco sus plantillas (o borres las que no quieras), Despiece la compondrá sola con la que encaje. No hace falta pulsar «Que lo corrija Despiece».`) : null,
      ta,
      el('p', { class: 'ayuda' }, `Modelo: ${actual}${m?.sugerido?.proyectista && m.sugerido.proyectista !== actual ? ` (el recomendado es ${m.sugerido.proyectista})` : ''} · `,
        el('a', { href: '/presupuestos2.html?agentes=1' }, 'cambiar en Ajustes › Agentes de presupuestos')),
      el('div', { class: 'p2-acc' },
        el('button', { class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { class: 'primario', onclick: async () => {
          const encargo = ta.value.trim(); if (!encargo) return;
          try {
            const r = await api('POST', '/api/p2/proyectista', { encargo, partida_id: partida?.id || null }); dlg.close();
            if (partida) { aviso('El Proyectista se pone a ello. La partida queda esperando: cuando apruebes su plantilla en el banco, Despiece la compondrá sola.'); est.p = await api('GET', `/api/p2/presupuestos/${est.p.id}`); verPartida(partida.id); }
            else seguirAgente(r.id, null, '📐 Proyectista trabajando', () => { bancoCache = null; verBanco(); });
          }
          catch (e) { aviso(e.message, true); }
        } }, 'Diseñar')));
    if (inicial) ta.value = inicial;
    document.body.append(dlg); dlg.showModal();
    dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
  }
  // probar una plantilla con varias medidas: «desnivel=1,5 | desnivel=3,5»
  function bloqueProbar(c) {
    if (!(c.parametros || []).length) return null;
    const inp = el('input', { class: 'p2-busca', placeholder: `${c.parametros.filter((p) => !p.formula).slice(0, 2).map((p) => `${p.clave}=${num(p.valor, 3)}`).join('; ')} | …`, 'aria-label': 'Medidas a probar' });
    const out = el('div', {});
    const medidas = (t) => Object.fromEntries(t.split(';').map((x) => x.split('=').map((y) => y.trim())).filter((x) => x[0] && x[1]).map(([k, v]) => [k, Number(v.replace(',', '.'))]));
    const probar = async () => {
      const casos = inp.value.split('|').map((x) => x.trim()).filter(Boolean).map((x) => ({ medidas: medidas(x) }));
      try {
        const r = await api('POST', `/api/p2/banco/${c.id}/probar`, { casos: casos.length ? casos : [{}] });
        const claves = c.parametros.map((p) => p.clave);
        out.replaceChildren(el('div', { class: 'tabla-scroll' }, el('table', { class: 'p2-tabla' },
          el('thead', {}, el('tr', {}, ...claves.map((k) => el('th', { class: 'n' }, k)), el('th', { class: 'n' }, 'Coste'), el('th', { class: 'n' }, 'kg'), el('th', { class: 'n' }, 'Horas propias'))),
          el('tbody', {}, r.casos.map((k) => el('tr', {}, ...claves.map((q) => el('td', { class: 'n' }, num(k.medidas[q], 3))),
            el('td', { class: 'n' }, k.precio == null ? '—' : el('b', {}, eur(k.precio)), k.sin_precio ? el('small', { class: 'p2-rojo' }, ` ⚠ ${k.sin_precio}`) : null),
            el('td', { class: 'n' }, k.kg ? num(k.kg, 1) : '—'), el('td', { class: 'n' }, k.horas ? num(k.horas, 1) : '—')))))));
      } catch (e) { aviso(e.message, true); }
    };
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') probar(); });
    return el('section', { class: 'p2-bloque' },
      el('h3', {}, '🧪 Probar con otras medidas', el('small', {}, ' · coste sin margen; separa los casos con |')),
      el('div', { class: 'p2-acc' }, inp, el('button', { class: 'ghost', onclick: probar }, 'Calcular')), out);
  }
  // una plantilla del Proyectista sin aprobar: qué ha supuesto, de dónde lo ha sacado y aprobarla
  function bloqueBorrador(c, id) {
    if (c.estado !== 'borrador') return null;
    return el('section', { class: 'p2-bloque p2-borr-bloque' },
      el('h3', {}, '📐 Borrador del Proyectista', el('small', {}, ' · no se usa en presupuestos hasta que la apruebes')),
      c.agente_nota ? el('p', { class: 'p2-pre' }, c.agente_nota) : null,
      (c.fuentes || []).length ? el('p', { class: 'ayuda' }, 'Fuentes: ', ...c.fuentes.flatMap((f, i) => [i ? ' · ' : '', /^https?:/.test(f) ? el('a', { href: f, target: '_blank', rel: 'noopener' }, (() => { try { return new URL(f).hostname.replace(/^www\./, ''); } catch { return f; } })()) : f])) : null,
      el('div', { class: 'p2-acc' },
        el('button', { class: 'primario', onclick: async () => { try { await guardar('POST', `/api/p2/banco/${id}/aprobar`, {}, 'Plantilla aprobada'); bancoCache = null; verCompuesto(id); } catch (e) { aviso(e.message, true); } } }, '✔ Aprobar plantilla'),
        el('small', { class: 'ayuda' }, ' Revisa antes la descomposición y pruébala con varias medidas. Si no sirve, bórrala desde el banco.')));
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
      const [previo] = await Promise.all([guardar('POST', '/api/p2/banco/plantillas/previo', { plantillas: datos.plantillas }), cargarManoObra(true)]);
      revisarImport(datos, previo);
    });
    f.click();
  }

  /* Pantalla de antes de importar: cada concepto del archivo, a qué se va a enganchar aquí, y la
     posibilidad de cambiarlo por el de la casa, dar de alta el que falte o dejarlo sin precio.
     Los que coinciden tal cual no se enseñan: solo estorban. */
  function revisarImport(datos, previo) {
    const decision = {};                       // clave -> { tarifa_id } | { catalogo_id } | { crear } | { texto }
    const revisar = previo.conceptos.filter((c) => !c.exacto);
    const solos = previo.conceptos.length - revisar.length;
    const dlg = el('dialog', { class: 'p2-dlg p2-dlg-ancho' });
    const chkReemplazar = el('input', { type: 'checkbox', checked: true });

    const fila = (c) => {
      const sel = el('select', { class: 'p2-imp-sel' });
      const pon = (v, t, sl) => sel.append(el('option', { value: v, selected: sl }, t));
      for (const o of c.opciones) pon(String(o.id), `${o.nombre}${o.coste != null ? ` · ${nf(o.coste)} €/${o.unidad || 'h'}` : ''}`, !!c.match && o.id === c.match.id);
      if (!c.match) pon('', '— no engancha con nada —', true);
      pon('buscar', '🔍 Buscar otro…');
      pon('crear', `➕ Dar de alta «${c.buscar}»`);
      pon('texto', '— dejarlo sin precio (sale en rojo) —');
      const extra = el('div', { class: 'p2-imp-extra' });
      const guardarSel = () => {
        const v = sel.value;
        const cap = decision[c.clave]?.capacidad;     // la capacidad elegida no se pierde al cambiar la categoría
        if (v === 'crear') decision[c.clave] = { crear: true, unidad: c.unidad };
        else if (v === 'texto') decision[c.clave] = { texto: true };
        else if (v === 'buscar') decision[c.clave] = { texto: true };     // hasta que elija uno
        else if (v) decision[c.clave] = c.tipo === 'material' ? { catalogo_id: Number(v) } : { tarifa_id: Number(v) };
        else decision[c.clave] = {};
        if (cap !== undefined) decision[c.clave].capacidad = cap;
      };
      sel.addEventListener('change', () => {
        extra.replaceChildren();
        if (sel.value === 'buscar' && c.tipo === 'material') {
          const inp = el('input', { placeholder: 'Escribe parte del nombre…', class: 'p2-busca' });
          const lis = el('div', { class: 'p2-sug' }); let t = null;
          inp.addEventListener('input', () => {
            clearTimeout(t);
            t = setTimeout(async () => {
              const q = inp.value.trim(); if (q.length < 2) { lis.replaceChildren(); return; }
              const r = await api('GET', `/api/p2/conceptos?q=${encodeURIComponent(q)}&tipo=material`).catch(() => []);
              lis.replaceChildren(...r.filter((x) => x.catalogo_id).slice(0, 8).map((x) => el('button', {
                type: 'button', class: 'p2-sug-it',
                onclick: () => {
                  sel.append(el('option', { value: String(x.catalogo_id), selected: true }, x.resumen));
                  sel.value = String(x.catalogo_id); guardarSel(); extra.replaceChildren();
                },
              }, el('span', {}, x.resumen), x.precio != null ? el('small', {}, ` ${nf(x.precio, 3)} €/${x.unidad}`) : null)));
            }, 250);
          });
          extra.append(inp, lis);
        }
        guardarSel();
      });
      guardarSel();
      /* Mano de obra: además de la categoría (el precio), qué tiene que saber hacer. Por defecto se deduce
         línea a línea —la soldadura de una barandilla de inox es TIG, la de una de acero MIG/MAG— y aquí se
         enseña qué va a salir para que se pueda cambiar. */
      let capBloque = null;
      if (c.tipo === 'mano_obra') {
        const resumenAuto = el('small', { class: 'p2-imp-auto' },
          c.auto?.length ? c.auto.map((a) => `${a.nombre} ×${a.n}`).join(' · ') : 'ninguna línea dice qué hace');
        const capSel = selectCapacidad('auto', () => {
          const v = capSel.value;
          const dd = decision[c.clave] || {};
          if (v === 'auto') delete dd.capacidad; else dd.capacidad = v ? Number(v) : 'ninguna';
          decision[c.clave] = dd;
          resumenAuto.hidden = v !== 'auto';
        }, { auto: true });
        capBloque = el('div', { class: 'p2-imp-capa' }, el('span', { class: 'p2-mo-l' }, 'sabe'), capSel, resumenAuto);
      }
      return el('div', { class: 'p2-imp-fila' },
        el('div', { class: 'p2-imp-que' },
          el('b', {}, c.buscar),
          el('small', {}, `${ETIQ[c.tipo] || c.tipo} · ${c.usos} línea${c.usos === 1 ? '' : 's'} · ${c.donde.join(', ')}${c.usos > c.donde.length ? '…' : ''}`)),
        el('div', { class: 'p2-imp-com' }, '→'),
        el('div', {}, sel, extra, capBloque));
    };

    dlg.append(
      el('h3', {}, '📥 Importar plantillas al banco'),
      el('p', { class: 'ayuda' }, `${previo.total} plantilla(s) en el archivo. Son un punto de partida para adaptar: mira los rendimientos y los precios antes de usarlas en un presupuesto de verdad.`),
      previo.ya.length ? el('div', { class: 'p2-imp-ya' },
        el('label', {}, chkReemplazar, ` Reemplazar las ${previo.ya.length} que ya están en el banco`),
        el('small', {}, `${previo.ya.map((c) => c.codigo).join(', ')}. Si lo marcas se actualizan conservando su ficha, así que los presupuestos que ya las usan recogen la versión nueva. Si no, se dejan como están y solo entran las nuevas.`)) : null,
      previo.faltan_dentro?.length ? el('p', { class: 'p2-mo-aviso' }, `⚠ Hay plantillas que llevan dentro otras que no están ni en el archivo ni en el banco: ${previo.faltan_dentro.join(', ')}. Esas líneas no entrarán.`) : null,
      revisar.length
        ? el('div', {},
          el('h4', {}, `Conceptos a revisar (${revisar.length})`),
          el('p', { class: 'ayuda' }, `El archivo los llama de una manera y aquí se llaman de otra. Esto es lo que se va a usar; cámbialo si no es lo que quieres. La mano de obra es siempre una categoría de la tarifa (de ahí sale el €/h, y si la tarifa cambia, cambia en el banco) más la capacidad que pide el trabajo.${solos ? ` Los otros ${solos} coinciden tal cual y no hace falta tocarlos.` : ''}`),
          el('div', { class: 'p2-imp' }, revisar.map(fila)))
        : el('p', { class: 'ayuda' }, `Los ${previo.conceptos.length} conceptos del archivo enganchan tal cual con los de la casa.`),
      el('div', { class: 'p2-dlg-pie' },
        el('button', { class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { class: 'primario', onclick: async () => {
          dlg.close();
          await importar({ plantillas: datos.plantillas, reemplazar: previo.ya.length ? chkReemplazar.checked : false, mapa: decision });
        } }, 'Importar')));
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
  }
  async function importar(datos) {
    const r = await guardar('POST', '/api/p2/banco/plantillas', datos);
    const partes = [];
    if (r.creados.length) partes.push(`${r.creados.length} plantilla(s) traída(s)`);
    if (r.actualizados?.length) partes.push(`${r.actualizados.length} actualizada(s)`);
    if (r.saltados.length) partes.push(`${r.saltados.length} ya estaban y se dejan como estaban`);
    aviso(partes.join(' · ') || 'No había nada que traer');
    bancoCache = null;
    if (r.nuevos?.length) alert(`Dado de alta por el camino:\n\n· ${r.nuevos.join('\n· ')}\n\nEstán creados pero SIN precio: ponles el precio para que dejen de salir en rojo.`);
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
    est.vista = 'compuesto'; marcar({ v: 'cmp', c: id });
    const [c] = await Promise.all([api('GET', `/api/p2/banco/${id}`), cargarManoObra(), cargarBanco()]);
    est.compuesto = c;
    const tras = async () => { verCompuesto(id); };
    const put = (b, msg) => guardar('PUT', `/api/p2/banco/${id}`, b, msg).then(() => verCompuesto(id));
    $('#p2-panel').replaceChildren(...[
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
      bloqueBorrador(c, id),
      bloqueProyectista(c, id),
      bloquePedidosBanco(c, id),
      bloqueParamsBanco(c, put),
      bloqueProbar(c),
      el('section', { class: 'p2-bloque' },
        el('h3', {}, '🧱 Descomposición', el('small', {}, ` · por ${c.unidad}`)),
        tablaLineas(c.lineas, { tras, borrar: (l) => guardar('DELETE', `/api/p2/lineas/${l.id}`, null, 'Línea quitada').then(tras), unidad: c.unidad, total: c.precio, kg: c.kg, enBanco: true }),
        buscador((x) => guardar('POST', `/api/p2/banco/${id}/lineas`, conPrecio(x), 'Línea añadida').then(tras)),
        el('div', { class: 'p2-acc' },
          pasarA(`/api/p2/banco/${id}/pasar-a`, () => { bancoCache = null; verCompuesto(id); }),
          el('small', { class: 'ayuda' }, ' Para sacar otra versión sin tocar esta, duplícala en el banco y pasa la copia.')))].filter(Boolean));
  }

  /* 📨 Precios de proveedores para una plantilla del banco: se piden sus líneas para una cantidad de referencia. Lo de la
     lista de materiales entra solo en la lista de precios al confirmar la oferta (y de ahí a todo lo que lo usa); lo
     escrito a mano se aplica aquí con «Aplicar». Lo que tiene tarifa web del proveedor se lee al momento. */
  function bloquePedidosBanco(c, id) {
    const caja = el('section', { class: 'p2-bloque' });
    const pintar = async () => {
      const ps = await api('GET', `/api/p2/banco/${id}/pedidos`).catch(() => []);
      const porSol = new Map(); for (const x of ps) { if (!porSol.has(x.sol_id)) porSol.set(x.sol_id, []); porSol.get(x.sol_id).push(x); }
      caja.replaceChildren(
        el('div', { class: 'p2-ag-cab' }, el('h3', {}, '📨 Precios de proveedores', el('small', {}, ' · para dejar en la plantilla precios reales')), el('span', { style: 'flex:1' }),
          el('button', { class: 'ghost', onclick: () => pedirPreciosBanco(c, id, pintar) }, '📨 Pedir precios')),
        ...(porSol.size ? [...porSol.values()].map((ls) => el('div', { class: 'p2-pp-pa' },
          el('div', { class: 'p2-pp-tit' }, el('a', { href: `/compras.html?vista=precios&sol=${ls[0].sol_id}` }, ls[0].codigo),
            el('small', { class: 'ayuda' }, ` · ${ls[0].estado} · ${ls[0].contestados} de ${ls[0].proveedores} proveedor(es) han contestado`)),
          ls.map((x) => el('div', { class: 'p2-bp-fila' },
            el('span', {}, `${x.descripcion}: ${num(x.cantidad)} ${x.unidad}`, x.pedido_texto ? el('small', { class: 'ayuda' }, ` (${x.pedido_texto})`) : null),
            x.mejor ? el('span', {}, `${eur(x.mejor.precio)}/${x.unidad} · ${x.mejor.proveedor}`) : el('small', { class: 'ayuda' }, 'esperando oferta'),
            x.aplicado != null ? el('small', { class: 'p2c-estado ok' }, '✓ aplicado')
              : x.mejor ? el('button', { class: 'primario mini', title: x.catalogo_id ? 'Es de la lista de materiales: la oferta ya está en la lista de precios; la línea toma su precio de ahí' : 'Pone el precio de la oferta en la línea de la plantilla',
                onclick: async () => { try { const r = await api('POST', `/api/p2/banco-sol-lineas/${x.id}/aplicar`, {}); aviso(`Aplicada la oferta de ${r.aplicado.proveedor}${r.aplicado.lista ? ' (desde la lista de precios)' : ''}`); verCompuesto(id); } catch (e) { aviso(e.message, true); } } }, 'Aplicar') : null))))
          : [el('p', { class: 'ayuda' }, 'Marca las líneas que quieras confirmar (materiales, auxiliares, subcontratas) y pide precio a uno o varios proveedores para una cantidad de referencia.')]));
    };
    pintar();
    return caja;
  }
  async function pedirPreciosBanco(c, id, luego) {
    let d; let provs;
    try { [d, provs] = await Promise.all([api('GET', `/api/p2/banco/${id}/para-pedir`), api('GET', '/api/proveedores').catch(() => [])]); } catch (e) { return aviso(e.message, true); }
    const marcadas = new Set(d.lineas.filter((l) => !l.tarifa && (l.sin_precio || /estimado|a mano/.test(l.fuente || ''))).map((l) => l.id));
    const elegidos = new Set(); const sug = new Set(d.sugeridos || []);
    const ref = el('input', { class: 'p2-busca', inputmode: 'decimal', value: d.unidad === 'ud' ? '10' : '100', style: 'width:110px' });
    const cuenta = el('b', {}, String(marcadas.size));
    const filas = el('div', { class: 'p2-pp-cuerpo' });
    const pintar = () => {
      const r = leer(ref.value) || 0;
      const cats = [...new Set(d.lineas.filter((l) => l.tarifa).map((l) => l.catalogo_id))];
      filas.replaceChildren(...[
        cats.length ? el('div', { class: 'p2-pp-web' }, el('div', {}, el('b', {}, `🌐 ${cats.length} material(es) con tarifa web de su proveedor`), el('small', { class: 'ayuda' }, ' : se lee su web al momento, no hace falta pedírselo.')),
          el('button', { type: 'button', class: 'ghost mini', onclick: async (ev) => {
            const b = ev.target; b.disabled = true; b.textContent = `Leyendo la web… (≈${Math.max(5, cats.length * 6)} s)`;
            try { const x = await api('POST', '/api/p2/tarifas-al-dia', { catalogo_ids: cats }); aviso(`${x.leidos} leído(s)${x.frescos ? ` · ${x.frescos} ya al día` : ''}${x.esperando ? ` · ${x.esperando} en cola` : ''}`); d = await api('GET', `/api/p2/banco/${id}/para-pedir`); pintar(); luego?.(); }
            catch (e) { aviso(e.message, true); b.disabled = false; b.textContent = '🌐 Actualizar desde la web'; }
          } }, '🌐 Actualizar desde la web')) : null,
        ...d.lineas.map((l) => el('label', { class: 'p2-desp-chk' },
          el('input', { type: 'checkbox', checked: marcadas.has(l.id), onchange: (ev) => { if (ev.target.checked) marcadas.add(l.id); else marcadas.delete(l.id); cuenta.textContent = String(marcadas.size); } }),
          ` ${l.descripcion}: `, el('b', {}, `${num(Math.round(l.por_ud * r * 1000) / 1000)} ${l.unidad}`),
          l.sin_precio ? el('small', { class: 'p2-rojo' }, ' · sin precio') : el('small', { class: 'ayuda' }, ` · ${eur(l.precio)} (${l.fuente || 'a mano'})`),
          l.tarifa ? el('span', { class: 'p2-pp-tar' }, `🌐 ${l.tarifa.proveedor}${l.tarifa.precio != null ? ` · ${eur(l.tarifa.precio)}` : ''} · ${haceDias(l.tarifa.visto_en)}`) : null,
          l.ruta.length ? el('small', { class: 'ayuda' }, ` · en ${l.ruta.join(' › ')}`) : null)),
      ].filter(Boolean));
    };
    ref.oninput = pintar; pintar();
    const filtro = el('input', { type: 'search', placeholder: '🔎 Proveedor', class: 'p2-busca' });
    const lista = el('div', { class: 'p2-provs' });
    const pintarP = () => lista.replaceChildren(...provs.filter((x) => x.activo !== false && (!filtro.value || x.nombre.toLowerCase().includes(filtro.value.toLowerCase())))
      .sort((a, b) => (sug.has(b.id) - sug.has(a.id)) || a.nombre.localeCompare(b.nombre)).slice(0, 40)
      .map((x) => el('label', { class: 'p2-desp-chk' }, el('input', { type: 'checkbox', checked: elegidos.has(x.id), onchange: (ev) => { if (ev.target.checked) elegidos.add(x.id); else elegidos.delete(x.id); } }),
        ` ${x.nombre}`, sug.has(x.id) ? el('small', { class: 'p2-pp-sug' }, ' ★ ya nos ha dado precio de esto') : null, x.email ? null : el('small', { class: 'ayuda' }, ' (sin correo)'))));
    filtro.oninput = pintarP; pintarP();
    const enviar = el('input', { type: 'checkbox', checked: true });
    const fecha = el('input', { type: 'date', class: 'p2-busca' });
    const dlg = el('dialog', { class: 'p2-desp p2-pp' },
      el('h3', {}, '📨 Pedir precios', el('small', { class: 'ayuda' }, ` · plantilla ${d.codigo || ''}`)),
      el('p', { class: 'ayuda' }, 'Los perfiles y chapas se piden en barras y chapas enteras. Lo de la lista de materiales entra en la lista de precios al confirmar la oferta, y de ahí a todas las plantillas y presupuestos que lo usan.'),
      el('label', { class: 'p2-desp-chk' }, el('span', {}, 'Precio para '), ref, el('span', {}, ` ${d.unidad} de esta plantilla`)),
      filas,
      el('h4', {}, 'A quién'), filtro, lista,
      el('label', { class: 'p2-desp-chk' }, el('span', {}, 'Responder antes del: '), fecha),
      el('label', { class: 'p2-desp-chk' }, enviar, ' Enviar ya por correo (con el enlace para responder en la plataforma)'),
      el('div', { class: 'p2-acc' },
        el('button', { class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { class: 'primario', onclick: async () => {
          if (!marcadas.size) return aviso('Marca qué líneas pedir', true);
          if (!elegidos.size) return aviso('Elige al menos un proveedor', true);
          try {
            const r = await api('POST', `/api/p2/banco/${id}/pedir-precio`, { lineas: [...marcadas], cantidad_ref: leer(ref.value), proveedor_ids: [...elegidos], enviar: enviar.checked, responder_antes: fecha.value || null });
            dlg.close();
            aviso(`Petición ${r.codigo} creada${r.envio.enviados.length ? ` · enviada a ${r.envio.enviados.length}` : ''}${r.envio.sin_correo.length ? ` · sin correo: ${r.envio.sin_correo.join(', ')}` : ''}${r.envio.errores.length ? ` · errores: ${r.envio.errores.join('; ')}` : ''}`, !!r.envio.errores.length);
            luego?.();
          } catch (e) { aviso(e.message, true); }
        } }, '📨 Pedir precio (', cuenta, ')')));
    document.body.append(dlg); dlg.showModal();
    dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 0));
  }

  /* 📐 El Proyectista dentro de la plantilla: le pides cambios, los hace aquí (con copia para deshacer) y aprende los
     criterios que le enseñas. */
  function bloqueProyectista(c, id) {
    const caja = el('section', { class: 'p2-bloque p2-proy' });
    const sigue = () => est.vista === 'compuesto' && est.compuesto?.id === id && document.body.contains(caja);
    let veces = 0;
    const pintar = async () => {
      let d;
      try { d = await api('GET', `/api/p2/banco/${id}/proyectista`); } catch (e) { caja.replaceChildren(el('p', { class: 'ayuda' }, e.message)); return; }
      const ss = d.sesiones.slice(0, 5).reverse();
      const activa = d.sesiones.find((x) => x.estado === 'trabajando');
      const orden = el('textarea', { rows: 2, placeholder: 'Pídele un cambio: «las correas de 120×60×3», «añade el montaje entre dos, 3 h por ud», «la chapa tiene que ser sándwich de 30 mm»…', disabled: !!activa });
      const pedir = async () => {
        const t = orden.value.trim(); if (!t) return;
        try { await guardar('POST', `/api/p2/banco/${id}/proyectista`, { orden: t }, 'El Proyectista se pone con ello'); veces = 0; pintar(); } catch (e) { aviso(e.message, true); }
      };
      orden.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) pedir(); });
      const ap = d.aprendizajes;
      const nuevoAp = el('input', { placeholder: 'Enséñale un criterio tú mismo (vale para todas las plantillas)…' });
      caja.replaceChildren(
        el('h3', {}, '📐 Proyectista', el('small', {}, ' · pídele cambios en esta plantilla; lo que le corrijas como criterio lo aprende')),
        ss.length ? el('div', { class: 'p2-proy-hilo' }, ss.map((x) => el('div', { class: 'p2-proy-sesion' },
          el('div', { class: 'p2-proy-pablo' }, el('b', {}, `${x.usuario || 'Tú'}: `), x.resultado?.orden || x.encargo),
          el('div', { class: `p2-proy-resp ${x.estado}` },
            x.estado === 'trabajando' ? el('span', {}, '⏳ Trabajando…') : x.estado === 'error' ? el('span', { class: 'p2-rojo' }, `⚠ ${x.error || 'Error'}`) : el('span', { class: 'p2-pre' }, x.resumen || 'Hecho'),
            el('div', { class: 'p2-proy-pie' },
              x.cambios ? el('small', {}, `✏️ ${x.cambios} cambio${x.cambios === 1 ? '' : 's'}`) : null,
              (x.aprendio || []).length ? el('small', {}, ` · 🧠 aprendido: ${x.aprendio.join(' · ')}`) : null,
              x.resultado?.deshecho ? el('small', { class: 'p2-rojo' }, ' · ↶ deshecho') : null,
              x.deshacer && x.cambios ? el('button', { class: 'ghost mini', onclick: async () => {
                if (!confirm('¿Volver la plantilla a como estaba antes de esta petición?')) return;
                try { await guardar('POST', `/api/p2/banco/${id}/proyectista/${x.id}/deshacer`, {}, 'Plantilla como estaba'); bancoCache = null; verCompuesto(id); } catch (e) { aviso(e.message, true); }
              } }, '↶ Deshacer') : null))))) : '',
        el('div', { class: 'p2-proy-pedir' }, orden, el('button', { class: 'primario', disabled: !!activa, onclick: pedir }, activa ? '⏳' : 'Pedir')),
        c.estado !== 'borrador' ? el('p', { class: 'ayuda' }, 'Cambia la plantilla aprobada directamente (la usan los presupuestos que la tienen cerrada). Antes guarda una copia: «↶ Deshacer» la deja como estaba.') : '',
        el('details', { class: 'p2-proy-ap' },
          el('summary', {}, `🧠 Lo que ha aprendido (${ap.length})`),
          ap.length ? el('ul', {}, ap.map((x) => el('li', {}, x.texto, x.familia ? el('small', {}, ` · ${x.familia}`) : null, x.plantilla ? el('small', {}, ` · ${x.plantilla}`) : null,
            el('button', { class: 'p2-x', title: 'Olvidar', onclick: async () => { await guardar('DELETE', `/api/p2/aprendizajes/${x.id}`, null, 'Olvidado'); pintar(); } }, '✕')))) : el('p', { class: 'ayuda' }, 'Aún nada. Cuando le corrijas algo que vale para más plantillas, lo guardará aquí.'),
          el('div', { class: 'p2-proy-pedir' }, nuevoAp, el('button', { class: 'ghost mini', onclick: async () => {
            const t = nuevoAp.value.trim(); if (!t) return;
            await guardar('POST', '/api/p2/aprendizajes', { texto: t, familia: c.familia || null, plantilla: c.codigo || null }, 'Aprendido'); pintar();
          } }, '+ Enseñar'))));
      const hilo = caja.querySelector('.p2-proy-hilo'); if (hilo) hilo.scrollTop = hilo.scrollHeight;
      if (activa && sigue()) {
        setTimeout(async () => {
          if (!sigue()) return;
          const j = await api('GET', `/api/p2/agentes/${activa.id}`).catch(() => null);
          if (j && j.estado !== 'trabajando') { bancoCache = null; verCompuesto(id); return; }
          veces++; pintar();
        }, veces < 10 ? 3000 : 6000);
      }
    };
    pintar();
    return caja;
  }

  async function init() {
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    const t = window.s360.tiene;
    if (!t('presupuestos') && !t('costes')) { $('#p2-panel').replaceChildren(el('p', { class: 'ayuda' }, 'No tienes permiso para ver los presupuestos.')); return; }
    // la pantalla de la dirección (al recargar o con un enlace), y si no, la lista
    history.replaceState(estadoDeUrl(), '', location.href);
    const deCostes = Number(new URLSearchParams(location.search).get('costes')) || null;
    await ir(estadoDeUrl()).catch((e) => aviso(e.message, true));
    // se viene de Control de costes a poner el precio de esta partida
    if (deCostes && est.p) {
      const cerrado = !['preparacion', 'lead'].includes(est.p.estado); const NOM = { enviado: 'enviado', aceptado: 'aceptado', perdido: 'perdido' };
      $('#p2-panel').before(el('div', { class: 'p2-de-costes', role: 'note' }, el('span', {}, el('b', {}, 'A esta partida le falta el precio. '), cerrado ? `El presupuesto está ${NOM[est.p.estado] || est.p.estado} y así no se cambia: ponlo «En preparación», haz el cambio y vuelve a dejarlo como estaba.` : 'Ponle su medición y su descomposición, y el precio de venta pasará solo a Costes.'),
        cerrado ? el('a', { class: 'boton ghost', href: `/presupuestos2.html?p=${est.p.id}&paso=6&costes=${deCostes}` }, 'Ir a cambiar el estado') : null, el('a', { class: 'boton ghost', href: `/costes.html?proyecto=${deCostes}` }, '← Volver a Costes')));
    }
  }
  init();
})();
