/* s360_planificacion · Revisar lo que la IA calcula que va a costar cada partida (Control de costes; también desde un presupuesto importado).
   Nada cuenta en Costes hasta que se acepta. El precio de venta no se toca. */
(() => {
  'use strict';
  let S = null;      // { amb, d, sel, lineas: { clave: [...] }, sucias: Set, texto: {} }
  let X = null; let caja = null; let espera = null; let guardando = Promise.resolve();
  const ORIGEN = { tareas: 'Horas de sus tareas, al coste medio', escandallo: 'Material del proyecto, a precio de lista', lista: 'Lista de precios', hora: 'Al coste medio de la hora', plantilla: 'Plantilla del banco', orientativo: 'Precio orientativo: pide oferta', sin_precio: 'Sin precio: ponlo tú', mano: 'Puesto a mano' };
  const TIPOS = { material: 'Material', mano_obra: 'Mano de obra', subcontratas: 'Subcontratas, talleres y transporte', maquinaria: 'Maquinaria y alquileres', otros: 'Otros' };
  const n = (v) => { const x = Number(v); return v === '' || v == null || !Number.isFinite(x) ? null : x; };
  const coste = (ls) => ls.reduce((s, l) => s + (n(l.cant) || 0) * (n(l.precio) || 0), 0);
  const lin = (p) => S.lineas[p.clave] || p.est?.lineas || [];
  const porAceptar = (p) => p.est && (p.est.estado === 'propuesta' || S.sucias.has(p.clave));
  const amb = () => (S.amb.presupuesto ? { presupuesto: S.amb.presupuesto } : { proyecto: S.amb.proyecto });
  const q = () => new URLSearchParams(amb()).toString();
  const ocupado = () => !!S && (S.sucias.size > 0 || !!(caja?.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName)));

  async function pintar(donde, a, util) {
    X = util; caja = donde;
    const igual = S && S.amb.presupuesto === a.presupuesto && S.amb.proyecto === a.proyecto;
    if (!igual) S = { amb: a, d: null, sel: a.clave || null, lineas: {}, sucias: new Set(), texto: {} };
    else if (a.clave && a !== S.amb) { S.amb = a; S.sel = a.clave; }
    try { S.d = await X.api('GET', `/api/costes/estimar?${q()}`); } catch (e) { X.toast(e.message, true); return; }
    if (!S.d.partidas.some((p) => p.clave === S.sel)) S.sel = (S.d.partidas.find(porAceptar) || S.d.partidas[0])?.clave || null;
    dibujar();
  }
  // guardar lo cambiado sin aceptarlo todavía
  function guardar(clave) {
    guardando = guardando.then(async () => {
      if (!S.sucias.has(clave)) return; const p = S.d.partidas.find((x) => x.clave === clave); const ls = lin(p); if (ls.some((l) => !String(l.que).trim() || n(l.cant) == null)) return;
      try { const r = await X.api('PUT', `/api/costes/estimar/${clave}`, { ...amb(), v: p.est?.v || 0, lineas: ls }); p.est = { ...(p.est || {}), v: r.v, estado: 'propuesta', lineas: ls }; if (S.lineas[clave] === ls) { S.sucias.delete(clave); delete S.lineas[clave]; } } catch (e) { X.toast(e.message, true); }
    });
    return guardando;
  }
  const cambiar = (p, ls, ya = true) => { S.lineas[p.clave] = ls; S.sucias.add(p.clave); if (ya) guardar(p.clave).then(cifras); };
  async function aceptar(ps) {
    await guardando;
    try {
      S.d = await X.api('POST', '/api/costes/estimar/aceptar', { ...amb(), items: ps.map((p) => ({ clave: p.clave, v: p.est?.v || 0, lineas: lin(p) })) });
      for (const p of ps) { S.sucias.delete(p.clave); delete S.lineas[p.clave]; }
      X.toast(ps.length === 1 ? 'Aceptada: ya cuenta en Costes' : `${ps.length} aceptadas: ya cuentan en Costes`);
      const sig = S.d.partidas.find(porAceptar); if (sig) S.sel = sig.clave;
      dibujar();
    } catch (e) { X.toast(e.message, true); }
  }
  async function estimar(claves, instruccion) {
    await guardando;
    try { const r = await X.api('POST', '/api/costes/estimar', { ...amb(), claves, instruccion }); if (!r.estimando) X.toast('No hay ninguna por estimar'); if (claves) for (const c of claves) { delete S.lineas[c]; S.sucias.delete(c); S.texto[c] = ''; } pintar(caja, S.amb, X); } catch (e) { X.toast(e.message, true); }
  }
  // las cifras que cambian al escribir, sin rehacer la pantalla (no se pierde el cursor)
  let cifras = () => {};

  function dibujar() {
    clearTimeout(espera); const { el, nE, pctTxt } = X; const d = S.d; const ps = d.partidas;
    const boton = (t, fn, c = '', mas = {}) => el('button', { type: 'button', class: c, onclick: fn, ...mas }, t);
    const gana = (m) => (m >= 0 ? `Gana ${nE(m)}` : `Pierde ${nE(-m)}`);
    const volver = d.presupuesto ? el('a', { class: 'cest-volver', href: `/presupuestos2.html?p=${d.id}` }, '‹ Volver al presupuesto') : el('a', { class: 'cest-volver', href: `/costes.html?proyecto=${d.id}` }, '‹ Volver a los costes');
    if (ps.some((p) => p.est?.estado === 'estimando')) espera = setTimeout(() => { if (caja.querySelector('.cest') && !ocupado()) pintar(caja, S.amb, X); else if (caja.querySelector('.cest')) dibujarLuego(); }, 3500);
    if (!ps.length) { caja.replaceChildren(el('div', { class: 'cp cest' }, el('header', {}, volver, el('h2', {}, d.nombre)), el('p', {}, 'Aquí no hay ninguna partida por estimar: todas tienen ya su coste, con su descomposición en el presupuesto.'))); return; }

    const tit = el('h2', {}); const sub = el('p', { class: 'cest-sub' });
    const altas = ps.filter((p) => p.est?.estado === 'propuesta' && p.est.confianza === 'alta' && lin(p).length && lin(p).every((l) => n(l.precio) != null)); const sin = ps.filter((p) => !p.est || (p.est.estado === 'error' && !p.est.lineas?.length));
    const lista = el('div', { class: 'cest-lista', role: 'group', 'aria-label': 'Partidas' }); const cel = new Map();
    for (const p of ps) {
      const g = el('b', {}); const c = el('small', {}); const s = p.clave === S.sel; const e = p.est; const est = !e ? 'Sin estimar' : e.estado === 'estimando' ? 'La IA la está estimando…' : e.estado === 'error' ? 'La IA no ha podido' : e.estado === 'aceptada' && !S.sucias.has(p.clave) ? 'Aceptada' : `Por aceptar${e.confianza ? `, confianza ${e.confianza}` : ''}`;
      lista.append(el('button', { type: 'button', 'aria-pressed': s ? 'true' : 'false', onclick: () => { S.sel = p.clave; dibujar(); if (innerWidth <= 900) caja.querySelector('.cest-det')?.scrollIntoView({ block: 'start' }); } },
        el('span', { class: 'cest-n' }, el('b', {}, `${p.codigo ? `${p.codigo} ` : ''}${p.nombre}`), el('small', { class: !e || e.estado === 'error' ? 'cf-baja' : e.estado === 'propuesta' && e.confianza ? `cf-${e.confianza}` : '' }, est)), el('span', { class: 'num' }, g, c)));
      cel.set(p.clave, [g, c]);
    }
    const p = ps.find((x) => x.clave === S.sel); const e = p.est; const mira = e?.estado === 'estimando'; const cerrado = d.cerrado;
    const dg = el('b', {}); const dr = el('small', {}); const dc = el('b', {}); const imp = [];

    cifras = () => {
      const con = ps.filter((x) => lin(x).length); const C = con.reduce((t, x) => t + coste(lin(x)), 0); const conV = con.filter((x) => x.venta != null); const V = conV.reduce((t, x) => t + x.venta, 0); const m = V - conV.reduce((t, x) => t + coste(lin(x)), 0); const f = ps.length - con.length; const na = ps.filter(porAceptar).length;
      tit.textContent = !con.length ? `${d.nombre}: sin estimar` : `${d.nombre}: ${f ? `${con.length} de ${ps.length} partidas costarían` : 'costaría'} ${nE(C)}${V ? ` y se ${m >= 0 ? 'ganarían' : 'perderían'} ${nE(Math.abs(m))}` : ''}`;
      sub.textContent = [V ? `El ${pctTxt(Math.abs(m) / V * 100)} de los ${nE(V)} que paga el cliente por ellas.` : '', na ? `${na === 1 ? 'Queda 1 partida' : `Quedan ${na} partidas`} por aceptar: hasta entonces no cuenta${na === 1 ? '' : 'n'} en Costes.` : con.length === ps.length ? 'Todo aceptado: ya cuenta en Costes.' : ''].filter(Boolean).join(' ');
      for (const x of ps) { const [g, c] = cel.get(x.clave); const l = lin(x); const k = coste(l); g.textContent = !l.length ? '' : x.venta == null ? nE(k) : gana(x.venta - k); g.className = l.length && x.venta != null && x.venta < k ? 'mal' : ''; c.textContent = !l.length ? (x.venta == null ? '' : `se vende por ${nE(x.venta)}`) : x.venta == null ? 'sin precio de venta' : `cuesta ${nE(k)} de ${nE(x.venta)}`; }
      const l = lin(p); const k = coste(l); dc.textContent = nE(k); dg.textContent = !l.length || p.venta == null ? '' : gana(p.venta - k); dg.className = p.venta != null && p.venta < k ? 'mal' : ''; dr.textContent = p.venta == null ? 'Sin precio de venta' : l.length ? `el ${pctTxt(Math.abs(p.venta - k) / (p.venta || 1) * 100)} del precio de venta` : `Se vende por ${nE(p.venta)}`;
      imp.forEach((b, i) => { b.textContent = l[i] && n(l[i].precio) != null ? nE((n(l[i].cant) || 0) * n(l[i].precio)) : '—'; });
    };

    const ls = lin(p); const bloq = mira || cerrado;
    const poner = (i, k, v, ya) => { const l = lin(p).map((x, j) => (j === i ? { ...x, [k]: v, ...(k === 'precio' && x.origen !== 'mano' ? { origen: 'mano', nota: null } : {}) } : x)); cambiar(p, l, ya); cifras(); };
    const campo = (i, k, eti) => el('input', { type: 'number', min: '0', step: 'any', 'aria-label': `${eti} de ${ls[i].que}`, value: ls[i][k] ?? '', placeholder: k === 'precio' ? 'falta' : '', disabled: bloq, class: ls[i][k] == null || ls[i][k] === '' ? 'falta' : '', oninput: (ev) => { poner(i, k, ev.target.value, false); }, onchange: () => guardar(p.clave).then(cifras) });
    const filas = ls.map((l, i) => { const b = el('b', { class: 'num' }); imp.push(b);
      return el('div', { class: 'cest-l' },
        l.nueva ? el('span', { class: 'cest-q' }, el('input', { type: 'text', maxlength: '300', 'aria-label': 'Qué es', placeholder: 'Qué es', value: l.que, oninput: (ev) => poner(i, 'que', ev.target.value, false), onchange: () => guardar(p.clave) }), el('select', { 'aria-label': 'Tipo de coste', 'data-sin-buscar': '', onchange: (ev) => poner(i, 'tipo', ev.target.value, true) }, Object.entries(TIPOS).map(([k, t]) => el('option', { value: k, selected: k === l.tipo }, t))))
          : el('span', { class: 'cest-q' }, el('span', {}, l.que), el('small', { class: l.origen === 'orientativo' || l.precio == null ? 'ojo' : '' }, l.precio == null ? ORIGEN.sin_precio : l.origen === 'plantilla' && l.nota ? `Del banco: ${l.nota.replace('Plantilla', 'plantilla')}` : ORIGEN[l.origen] || ORIGEN.mano), l.nota && l.origen !== 'plantilla' ? el('small', { class: /esperaba/.test(l.nota) ? 'ojo' : '' }, l.nota) : null),
        el('span', { class: 'cest-c' }, campo(i, 'cant', 'Cantidad'), l.nueva ? el('input', { type: 'text', class: 'cest-ud', maxlength: '12', 'aria-label': 'Unidad', value: l.ud, oninput: (ev) => poner(i, 'ud', ev.target.value, false), onchange: () => guardar(p.clave) }) : el('span', {}, l.ud)),
        el('span', { class: 'cest-c' }, campo(i, 'precio', 'Precio de coste'), el('span', {}, '€')), b,
        bloq ? el('span') : boton('✕', () => { cambiar(p, lin(p).filter((_, j) => j !== i)); dibujar(); }, 'cest-x', { 'aria-label': `Quitar ${l.que || 'la línea'}` })); });
    const pedir = el('input', { type: 'text', id: 'cest-pedir', maxlength: '1000', value: S.texto[p.clave] || '', placeholder: ls.length ? 'Por ejemplo: el marco va en inox, y la guía ya la tenemos' : 'Por ejemplo: hueco de 3 × 2,5 m, tubo de 40×40 galvanizado', oninput: () => { S.texto[p.clave] = pedir.value; }, onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); estimar([p.clave], pedir.value.trim()); } } });
    const queda = porAceptar(p) || (!e?.aceptada && ls.length > 0); const primera = e?.primera && Math.abs(e.primera.coste - coste(ls)) > 0.5 ? e.primera : null;
    const avisos = [e?.estado === 'error' ? el('p', { class: 'cest-aviso mal' }, `La IA no ha podido estimarla. ${e.error || ''}`) : null, mira ? el('p', { class: 'cest-aviso', role: 'status' }, 'La IA la está estimando. Suele tardar menos de un minuto; puedes seguir con otra cosa.') : null, !mira && e?.aviso ? el('p', { class: 'cest-aviso ojo' }, e.aviso) : null,
      e?.aceptada && porAceptar(p) && !mira ? el('p', { class: 'cest-aviso' }, `En Costes sigue contando lo que se aceptó: ${nE(e.coste_aceptado)}.`) : null];
    const det = el('section', { class: 'cest-det', 'aria-label': 'Desglose de la partida' },
      el('div', { class: 'cest-dcab' }, el('div', {}, el('h3', {}, `${p.codigo ? `${p.codigo} ` : ''}${p.nombre}`), p.texto ? el('p', {}, p.texto.length > 420 ? `${p.texto.slice(0, 420)}…` : p.texto) : null, p.medicion && !(p.medicion === 1 && p.unidad === 'ud') ? el('p', {}, `Medición: ${p.medicion.toLocaleString('es-ES')} ${p.unidad}`) : null), el('div', { class: 'num' }, dg, dr)),
      avisos,
      ls.length ? el('div', { class: 'cest-tabla' }, el('div', { class: 'cest-l cest-h', 'aria-hidden': 'true' }, el('span', {}, 'Qué lleva'), el('span', {}, 'Cantidad'), el('span', {}, 'Precio de coste'), el('span', { class: 'num' }, 'Importe'), el('span')), filas) : null,
      el('div', { class: 'cest-pie' }, bloq ? el('span') : boton('Añadir una línea', () => { S.lineas[p.clave] = [...lin(p), { tipo: 'material', que: '', cant: 1, ud: 'ud', precio: null, origen: 'mano', nueva: true }]; S.sucias.add(p.clave); dibujar(); caja.querySelector('.cest-tabla .cest-l:last-child input')?.focus(); }, 'cp-enlace'), ls.length ? el('span', {}, 'Coste estimado ', dc) : null),
      bloq ? null : el('div', { class: 'cest-pedir' }, el('label', { for: 'cest-pedir' }, ls.length ? '¿Algo no cuadra? Dile a la IA qué cambiar' : 'Si sabes algo más de la partida, dilo aquí (no hace falta)'), pedir, boton(ls.length ? 'Volver a estimar' : 'Estimar con IA', () => estimar([p.clave], pedir.value.trim()), ls.length ? '' : 'cp-si')),
      el('div', { class: 'cest-ok' }, bloq || !ls.length ? null : queda ? boton(ps.some((x) => x !== p && porAceptar(x)) ? 'Aceptar y pasar a la siguiente' : 'Aceptar', () => aceptar([p]), 'cp-si') : null,
        el('span', {}, [cerrado ? 'El proyecto está cerrado: no se cambia.' : !queda && e?.aceptada && !mira ? `Aceptada${e.aceptada_por ? ` por ${e.aceptada_por}` : ''}${e.aceptada_en ? ` el ${new Date(e.aceptada_en).toLocaleDateString('es-ES')}` : ''}.` : '', p.venta != null ? `El precio de venta no cambia: ${nE(p.venta)}.` : '', primera ? `La primera vez que se aceptó eran ${nE(primera.coste)}.` : ''].filter(Boolean).join(' '))));
    caja.replaceChildren(el('div', { class: 'cp cest' },
      el('header', { class: 'cp-cab' }, el('div', { class: 'cest-tit' }, volver, tit, sub), cerrado ? null : el('div', { class: 'cp-acc' }, sin.length ? boton(sin.length === 1 ? 'Estimar la que falta' : `Estimar las ${sin.length} que faltan`, () => estimar(sin.map((x) => x.clave)), altas.length ? '' : 'cp-si') : null, altas.length > 1 ? boton(`Aceptar las ${altas.length} de confianza alta`, () => aceptar(altas)) : null)),
      el('div', { class: 'cest-dos' }, lista, det)));
    cifras();
  }
  const dibujarLuego = () => { espera = setTimeout(() => { if (!ocupado()) pintar(caja, S.amb, X); else dibujarLuego(); }, 3500); };
  window.costesEstimar = { pintar, ocupado };
})();
