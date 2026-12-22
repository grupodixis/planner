/* Mostrador de la herrería: venta rápida (material, cortes, otros), cobro, justificante, caja del día y paso a Factusol.
   Una sola pantalla para el PC y el móvil. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (k === 'class') n.className = v;
      else if (k === 'value') n.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') n[k] = !!v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const toast = (m, err) => { const t = $('#toast'); t.textContent = m; t.className = `toast visible${err ? ' error' : ''}`; clearTimeout(toast.t); toast.t = setTimeout(() => { t.className = 'toast'; }, 3500); };
  const eur = (n) => (n == null ? '—' : `${Number(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`);
  const n2 = (n) => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',');
  const leerNum = (v) => { const x = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? x : NaN; };
  const fechaTxt = (f) => (f ? new Date(`${f}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'numeric' }) : '');
  const sumarDias = (f, d) => { const x = new Date(`${f}T12:00:00`); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };

  let op = null;            // opciones (ajustes, tarifa, personas)
  let yo = null;
  const est = { vista: new URLSearchParams(location.search).get('vista') === 'caja' ? 'caja' : 'nueva', fecha: null };
  let v = nuevaVenta();     // la venta que se está apuntando
  function nuevaVenta() { return { cliente: null, lineas: [], para: 'ahora', recoger_el: '', nota: '' }; }

  /* ---------- cuentas ---------- */
  const importe = (l) => Math.round(leerNum(l.cantidad) * leerNum(l.precio) * 100) / 100 || 0;
  function totales() {
    const base = Math.round(v.lineas.reduce((s, l) => s + importe(l), 0) * 100) / 100;
    const iva = Math.round(base * (op.ajustes.iva_pct / 100) * 100) / 100;
    const conCoste = v.lineas.filter((l) => l.coste != null);
    const coste = conCoste.reduce((s, l) => s + l.coste * (leerNum(l.cantidad) || 0), 0);
    return { base, iva, total: Math.round((base + iva) * 100) / 100, margen: conCoste.length ? Math.round((conCoste.reduce((s, l) => s + importe(l), 0) - coste) * 100) / 100 : null };
  }

  /* ---------- pintar ---------- */
  function pintar() {
    document.querySelectorAll('#ms-tabs button').forEach((b) => { const a = b.dataset.v === est.vista; b.classList.toggle('activo', a); b.setAttribute('aria-pressed', a ? 'true' : 'false'); });
    if (est.vista === 'caja') return pintarCaja();
    pintarVenta();
  }

  function pintarVenta() {
    const t = totales();
    $('#ms-main').replaceChildren(el('div', { class: 'ms-venta' },
      el('div', { class: 'ms-col' }, cajaCliente(), cajaLineas(), cajaCuando()),
      el('div', { class: 'ms-col ms-lado' },
        el('section', { class: 'panel ms-total' },
          el('div', { class: 'ms-fila' }, el('span', {}, 'Base'), el('span', {}, eur(t.base))),
          el('div', { class: 'ms-fila' }, el('span', {}, `IVA ${n2(op.ajustes.iva_pct)} %`), el('span', {}, eur(t.iva))),
          el('div', { class: 'ms-fila ms-grande' }, el('b', {}, 'Total'), el('b', {}, eur(t.total))),
          t.margen != null ? el('small', { class: 'ayuda' }, `Margen de esta venta: ${eur(t.margen)}`) : null,
          el('button', { type: 'button', class: 'ms-cobrar', disabled: !v.lineas.length, onclick: () => guardar(true) }, 'Cobrar'),
          el('button', { type: 'button', disabled: !v.lineas.length, onclick: () => guardar(false) }, 'Guardar sin cobrar (lo paga al recoger)'),
          v.lineas.length ? el('button', { type: 'button', class: 'ghost mini', onclick: () => { if (confirm('¿Borrar lo apuntado y empezar otra venta?')) { v = nuevaVenta(); pintar(); } } }, 'Empezar de nuevo') : null),
        op.editar_ajustes ? cajaAjustes() : null)));
  }

  /* ---------- cliente ---------- */
  function cajaCliente() {
    const caja = el('section', { class: 'panel' }, el('h3', {}, 'Cliente'));
    if (v.cliente) {
      const c = v.cliente;
      caja.append(el('div', { class: 'ms-cliente-sel' },
        el('span', {}, el('b', {}, c.nombre), c.compras ? ` · ${c.compras} compra${c.compras > 1 ? 's' : ''} en mostrador` : c.origen === 'mostrador' ? ' · cliente de mostrador' : '',
          c.cif ? el('small', {}, ` · ${c.cif}`) : null),
        el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Quitar cliente', onclick: () => { v.cliente = null; pintar(); } }, '✕')));
      return caja;
    }
    const lista = el('ul', { class: 'ms-sug', hidden: true });
    const inp = el('input', { type: 'search', placeholder: 'Nombre, teléfono, empresa o NIF…', 'aria-label': 'Buscar cliente', autocomplete: 'off' });
    let tm;
    inp.addEventListener('input', () => {
      clearTimeout(tm);
      const q = inp.value.trim();
      if (q.length < 2) { lista.hidden = true; return; }
      tm = setTimeout(async () => {
        let r = [];
        try { r = await api('GET', `/api/mostrador/clientes?q=${encodeURIComponent(q)}`); } catch (e) { toast(e.message, true); }
        lista.replaceChildren(...r.map((c) => el('li', {}, el('button', { type: 'button', onclick: () => { v.cliente = c; pintar(); } },
          el('b', {}, c.nombre), el('small', {}, [c.nombre_comercial, c.movil || c.telefono, c.cif, c.compras ? `${c.compras} compras` : null].filter(Boolean).join(' · '))))),
        el('li', {}, el('button', { type: 'button', class: 'ms-crear', onclick: () => fichaNuevoCliente(q) }, `+ Crear «${q}»`)));
        lista.hidden = false;
      }, 250);
    });
    caja.append(inp, lista,
      el('div', { class: 'ms-fila-bots' }, el('button', { type: 'button', class: 'ghost mini', onclick: () => fichaNuevoCliente('') }, '+ Cliente nuevo'),
        el('small', { class: 'ayuda' }, 'Sin cliente, la venta va como «Sin datos» (factura simplificada).')));
    return caja;
  }

  function fichaNuevoCliente(nombre, { completa = false } = {}) {
    const d = el('dialog', { class: 'ms-dlg' });
    const f = { nombre: el('input', { value: /^\d[\d\s]+$/.test(nombre) ? '' : nombre, required: true, maxlength: 160 }),
      telefono: el('input', { type: 'tel', value: /^\d[\d\s]+$/.test(nombre) ? nombre : '', maxlength: 40 }),
      tipo: el('select', {}, el('option', { value: 'particular' }, 'Particular'), el('option', { value: 'empresa' }, 'Empresa')),
      cif: el('input', { maxlength: 20 }), direccion: el('input', { maxlength: 300 }) };
    const fiscal = el('div', { class: 'ms-fiscal', hidden: !completa },
      el('label', {}, 'NIF', f.cif), el('label', {}, 'Dirección fiscal', f.direccion));
    const aviso = el('div');
    const crear = async (forzar) => {
      try {
        const c = await api('POST', '/api/mostrador/clientes', { nombre: f.nombre.value, telefono: f.telefono.value, tipo: f.tipo.value, cif: f.cif.value, direccion: f.direccion.value, forzar });
        v.cliente = c; d.close(); pintar(); toast('Cliente creado');
      } catch (e) {
        if (e.status === 409 && e.datos?.posibles) {
          aviso.replaceChildren(el('div', { class: 'ms-aviso' }, el('b', {}, '¿Es alguno de estos?'),
            ...e.datos.posibles.map((p) => el('button', { type: 'button', onclick: () => { v.cliente = p; d.close(); pintar(); } },
              `${p.nombre}${p.movil || p.telefono ? ` · ${p.movil || p.telefono}` : ''}${p.cif ? ` · ${p.cif}` : ''}${p.desde ? ` · cliente desde ${new Date(p.desde).getFullYear()}` : ''}`)),
            el('button', { type: 'button', class: 'ghost', onclick: () => crear(true) }, 'No, es otra persona: crear igualmente')));
        } else toast(e.message, true);
      }
    };
    d.append(el('form', { method: 'dialog', class: 'ms-form', onsubmit: (ev) => { ev.preventDefault(); crear(false); } },
      el('h3', {}, 'Cliente nuevo'),
      el('label', {}, 'Nombre', f.nombre),
      el('label', {}, 'Teléfono (para mandarle el justificante por WhatsApp)', f.telefono),
      el('label', {}, 'Es', f.tipo),
      el('label', { class: 'ms-chk' }, el('input', { type: 'checkbox', checked: completa, onchange: (ev) => { fiscal.hidden = !ev.target.checked; } }), ' Quiere factura completa (NIF y dirección)'),
      fiscal, aviso,
      el('div', { class: 'ms-pie' }, el('button', { type: 'button', onclick: () => d.close() }, 'Cancelar'), el('button', { type: 'submit', class: 'primario' }, 'Crear cliente'))));
    document.body.append(d);
    d.addEventListener('close', () => d.remove());
    d.showModal();
    (f.nombre.value ? f.telefono : f.nombre).focus();
  }

  /* ---------- líneas ---------- */
  function cajaLineas() {
    const caja = el('section', { class: 'panel' },
      el('div', { class: 'ms-cab' }, el('h3', {}, 'Qué se lleva'),
        el('button', { type: 'button', onclick: buscarMaterial }, '+ Material'),
        el('button', { type: 'button', onclick: () => { v.lineas.push({ tipo: 'taller', descripcion: 'Corte / trabajo de taller', cantidad: 0.25, unidad: 'h', minutos: 15, precio: op.tarifa_hora.precio ?? '', coste: op.tarifa_hora.coste ?? null, recurso_id: yo.recurso_id || '' }); pintar(); } }, '+ Corte / taller'),
        el('button', { type: 'button', onclick: () => { v.lineas.push({ tipo: 'otro', descripcion: '', cantidad: 1, unidad: 'ud', precio: '' }); pintar(); setTimeout(() => document.querySelector('.ms-linea:last-child .ms-desc')?.focus(), 30); } }, '+ Otro')));
    if (!v.lineas.length) caja.append(el('p', { class: 'ayuda' }, 'Añade material de la lista, un corte o trabajo de taller, u otra cosa.'));
    v.lineas.forEach((l, i) => caja.append(fila(l, i)));
    return caja;
  }
  function fila(l, i) {
    const repintarTotal = () => { const t = totales(); const a = document.querySelector(`.ms-linea[data-i="${i}"] .ms-imp`); if (a) a.textContent = eur(importe(l)); pintarResumen(t); };
    const inNum = (k, attrs = {}) => el('input', { inputmode: 'decimal', value: l[k] === '' ? '' : n2(l[k]), 'aria-label': k, ...attrs,
      oninput: (e) => { l[k] = e.target.value; repintarTotal(); } });
    let cuerpo;
    if (l.tipo === 'taller') {
      cuerpo = [
        el('input', { class: 'ms-desc', value: l.descripcion, 'aria-label': 'Qué se hace', oninput: (e) => { l.descripcion = e.target.value; } }),
        el('label', { class: 'ms-mini' }, 'Minutos', el('input', { inputmode: 'numeric', value: l.minutos, 'aria-label': 'Minutos',
          oninput: (e) => { l.minutos = e.target.value; l.cantidad = Math.round((leerNum(e.target.value) || 0) / 60 * 1000) / 1000; repintarTotal(); } })),
        el('label', { class: 'ms-mini' }, '€/h', inNum('precio')),
        el('label', { class: 'ms-mini' }, 'Quién', el('select', { onchange: (e) => { l.recurso_id = e.target.value; } }, el('option', { value: '' }, '—'),
          op.personas.map((p) => el('option', { value: p.id, selected: String(p.id) === String(l.recurso_id) }, p.nombre)))),
      ];
    } else {
      cuerpo = [
        l.tipo === 'material' ? el('div', { class: 'ms-desc-fija' }, el('span', {}, l.descripcion),
          el('small', { class: l.aviso ? 'ms-amarillo' : 'ayuda' }, [l.stockTxt, l.sugerido != null ? `sugerido ${eur(l.sugerido)}/${l.unidad}` : 'sin precio en la lista', l.ultimo, l.aviso].filter(Boolean).join(' · ')))
          : el('input', { class: 'ms-desc', value: l.descripcion, placeholder: 'Qué es', 'aria-label': 'Qué es', oninput: (e) => { l.descripcion = e.target.value; } }),
        el('label', { class: 'ms-mini' }, 'Cantidad', inNum('cantidad')),
        l.tipo === 'material'
          ? el('label', { class: 'ms-mini' }, 'Ud', el('select', { onchange: (e) => cambiarUnidad(l, e.target.value) },
            [...new Set([l.unidadBase, 'ml', 'ud', 'barra', 'kg', 'm2'])].map((u) => el('option', { value: u, selected: u === l.unidad }, u))))
          : el('label', { class: 'ms-mini' }, 'Ud', el('input', { value: l.unidad, oninput: (e) => { l.unidad = e.target.value; } })),
        el('label', { class: 'ms-mini' }, 'Precio', inNum('precio')),
      ];
    }
    return el('div', { class: 'ms-linea', 'data-i': i }, ...cuerpo,
      el('b', { class: 'ms-imp' }, eur(importe(l))),
      el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Quitar línea', onclick: () => { v.lineas.splice(i, 1); pintar(); } }, '✕'));
  }
  function pintarResumen(t) {
    const caja = document.querySelector('.ms-total'); if (!caja) return;
    const filas = caja.querySelectorAll('.ms-fila span:last-child, .ms-grande b:last-child');
    if (filas[0]) filas[0].textContent = eur(t.base); if (filas[1]) filas[1].textContent = eur(t.iva); if (filas[2]) filas[2].textContent = eur(t.total);
    const m = caja.querySelector('small.ayuda'); if (m && t.margen != null) m.textContent = `Margen de esta venta: ${eur(t.margen)}`;
  }
  async function cambiarUnidad(l, u) {
    l.unidad = u;
    try {
      const r = await api('GET', `/api/mostrador/precio?catalogo_id=${l.catalogo_id}&unidad=${encodeURIComponent(u)}`);
      l.coste = r.coste?.coste ?? null; l.sugerido = r.sugerido;
      if (r.sugerido != null) l.precio = r.sugerido;
    } catch { /* se queda el precio */ }
    pintar();
  }

  function buscarMaterial() {
    const d = el('dialog', { class: 'ms-dlg ms-dlg-alto' });
    const res = el('ul', { class: 'ms-res' });
    const inp = el('input', { type: 'search', placeholder: 'p. ej. tubo 40 20, pletina 40x5…', 'aria-label': 'Buscar material', autocomplete: 'off' });
    let tm;
    inp.addEventListener('input', () => {
      clearTimeout(tm);
      tm = setTimeout(async () => {
        const q = inp.value.trim();
        if (q.length < 2) { res.replaceChildren(); return; }
        let r = [];
        try { r = await api('GET', `/api/mostrador/material?q=${encodeURIComponent(q)}`); } catch (e) { toast(e.message, true); }
        res.replaceChildren(...(r.length ? r.map((m) => {
          const stock = m.stock.length ? `en almacén: ${m.stock.map((s) => `${n2(s.cantidad)} ${s.unidad}`).join(', ')}` : 'sin stock en almacén';
          const ult = m.ultimo[0];
          return el('li', {}, el('button', { type: 'button', onclick: () => {
            v.lineas.push({ tipo: 'material', catalogo_id: m.id, descripcion: m.nombre, cantidad: 1, unidad: m.unidad, unidadBase: m.unidad,
              precio: m.sugerido ?? '', sugerido: m.sugerido, coste: m.coste?.coste ?? null, stockTxt: stock,
              ultimo: ult ? `la última vez ${eur(ult.precio)}/${ult.unidad} (${fechaTxt(ult.fecha)}${ult.cliente ? `, ${ult.cliente}` : ''})` : null,
              aviso: m.coste && m.coste.dias > 90 ? `precio de proveedor de hace ${m.coste.dias} días: míralo` : m.coste?.estimado ? 'precio estimado' : null });
            d.close(); pintar();
          } }, el('b', {}, m.nombre), el('small', { class: m.stock.length ? 'ms-verde' : 'ayuda' }, stock),
          el('small', { class: 'ayuda' }, m.sugerido != null ? `sugerido ${eur(m.sugerido)}/${m.unidad}${ult ? ` · la última vez ${eur(ult.precio)}` : ''}` : 'sin precio en la lista')));
        }) : [el('li', { class: 'ayuda' }, 'Nada con eso. Usa «+ Otro» para ponerlo a mano.')]));
      }, 250);
    });
    d.append(el('div', { class: 'ms-form' }, el('div', { class: 'ms-cab' }, el('h3', {}, 'Material'), el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Cerrar', onclick: () => d.close() }, '✕')), inp, res));
    document.body.append(d);
    d.addEventListener('close', () => d.remove());
    d.showModal(); inp.focus();
  }

  function cajaCuando() {
    return el('section', { class: 'panel' }, el('h3', {}, 'Para cuándo'),
      el('div', { class: 'ms-seg' },
        el('button', { type: 'button', class: v.para === 'ahora' ? 'activo' : '', onclick: () => { v.para = 'ahora'; pintar(); } }, 'Se lo lleva ahora'),
        el('button', { type: 'button', class: v.para === 'recoger' ? 'activo' : '', onclick: () => { v.para = 'recoger'; pintar(); } }, 'Lo recoge otro día')),
      v.para === 'recoger' ? el('label', { class: 'ms-mini' }, 'Lo recoge el', el('input', { type: 'date', value: v.recoger_el, min: op.hoy, onchange: (e) => { v.recoger_el = e.target.value; } })) : null,
      el('input', { type: 'text', value: v.nota, placeholder: 'Nota (opcional): para la barandilla de su terraza…', 'aria-label': 'Nota', oninput: (e) => { v.nota = e.target.value; } }));
  }

  /* ---------- guardar y cobrar ---------- */
  function cuerpoVenta() {
    return { cliente_id: v.cliente?.id || null, para: v.para, recoger_el: v.recoger_el || null, nota: v.nota,
      lineas: v.lineas.map((l) => ({ tipo: l.tipo, catalogo_id: l.catalogo_id || null, descripcion: l.descripcion, cantidad: leerNum(l.cantidad), unidad: l.unidad, precio: leerNum(l.precio), recurso_id: l.recurso_id || null, minutos: l.tipo === 'taller' ? leerNum(l.minutos) || null : null })) };
  }
  async function guardar(cobrar) {
    const mal = v.lineas.find((l) => !String(l.descripcion || '').trim() || !(leerNum(l.cantidad) > 0) || !(leerNum(l.precio) >= 0) || l.precio === '');
    if (mal) return toast(`Revisa la línea «${mal.descripcion || 'sin nombre'}»: falta qué es, la cantidad o el precio`, true);
    if (!cobrar) {
      try { const r = await api('POST', '/api/mostrador/ventas', cuerpoVenta()); toast(r.aviso || `${r.codigo} guardada sin cobrar`, !!r.aviso && !r.aviso.startsWith('✂️')); v = nuevaVenta(); pintar(); } catch (e) { toast(e.message, true); }
      return;
    }
    dialogoCobro({ total: totales().total, cliente: v.cliente, alCobrar: async (cobro) => api('POST', '/api/mostrador/ventas', { ...cuerpoVenta(), cobro }) });
  }

  function dialogoCobro({ total, cliente, codigo = '', alCobrar }) {
    const d = el('dialog', { class: 'ms-dlg' });
    let forma = 'tarjeta';
    const oper = el('input', { placeholder: 'para cuadrar con el banco', maxlength: 60 });
    const completa = el('input', { type: 'checkbox' });
    const fiscal = { cif: el('input', { value: cliente?.cif || '', maxlength: 20 }), direccion: el('input', { value: cliente?.direccion_fiscal || '', maxlength: 300 }) };
    const cajaFiscal = el('div', { class: 'ms-fiscal', hidden: true }, cliente
      ? [el('label', {}, 'NIF', fiscal.cif), el('label', {}, 'Dirección fiscal', fiscal.direccion)]
      : el('p', { class: 'ms-amarillo' }, 'Para factura completa, cierra esto y elige o crea el cliente.'));
    completa.addEventListener('change', () => { cajaFiscal.hidden = !completa.checked; });
    const formas = el('div', { class: 'ms-formas' });
    const pintarFormas = () => formas.replaceChildren(...Object.entries(op.formas).map(([k, t]) => el('button', { type: 'button', class: forma === k ? 'activo' : '', 'aria-pressed': forma === k ? 'true' : 'false', onclick: () => { forma = k; pintarFormas(); txt.textContent = AYUDA[forma]; } }, t)));
    const AYUDA = { efectivo: 'Cobra en efectivo y pulsa «Cobrado».', tarjeta: `Cobra ${eur(total)} en el datáfono (o con Tap to Pay en el móvil) y, cuando salga aprobado, pulsa «Cobrado». Planéalo no toca el datáfono: solo apunta el cobro.`, bizum: 'Cuando te llegue el Bizum, pulsa «Cobrado».' };
    const txt = el('p', { class: 'ms-ayuda-cobro' }, AYUDA[forma]);
    pintarFormas();
    d.append(el('form', { method: 'dialog', class: 'ms-form', onsubmit: async (ev) => {
      ev.preventDefault();
      try {
        if (completa.checked && cliente && (fiscal.cif.value !== (cliente.cif || '') || fiscal.direccion.value !== (cliente.direccion_fiscal || ''))) {
          await api('PUT', `/api/mostrador/clientes/${cliente.id}`, { cif: fiscal.cif.value, direccion: fiscal.direccion.value });
        }
        const r = await alCobrar({ forma_pago: forma, operacion: oper.value, factura_completa: completa.checked });
        d.close();
        v = nuevaVenta(); pintar();
        if (r.aviso) toast(r.aviso, !r.aviso.startsWith('✂️'));
        justificante(r);
      } catch (e) { toast(e.message, true); }
    } },
    el('div', { class: 'ms-cab' }, el('h3', {}, `Cobrar${codigo ? ` · ${codigo}` : ''}`), el('b', { class: 'ms-grande' }, eur(total))),
    formas, txt,
    el('label', {}, 'Nº de operación del datáfono (opcional)', oper),
    el('label', { class: 'ms-chk' }, completa, ' Quiere factura completa (si no, va como factura simplificada)'), cajaFiscal,
    el('div', { class: 'ms-pie' }, el('button', { type: 'button', onclick: () => d.close() }, 'Cancelar'), el('button', { type: 'submit', class: 'ms-cobrar' }, 'Cobrado'))));
    document.body.append(d);
    d.addEventListener('close', () => d.remove());
    d.showModal();
  }

  /* ---------- justificante ---------- */
  function textoJustificante(r) {
    return [`DIXIS · HAM Menorca`, `Justificante de entrega y cobro`, `${r.codigo} · ${new Date(r.cobrado_en || r.creado).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}`,
      r.cliente ? `Cliente: ${r.cliente}` : null, '',
      ...r.lineas.map((l) => `${n2(l.cantidad)} ${l.unidad} ${l.descripcion} … ${eur(l.importe)}`), '',
      `Base ${eur(r.base)} · IVA ${n2(r.iva_pct)} % ${eur(r.iva)}`, `TOTAL ${eur(r.total)}${r.forma_pago ? ` · ${op.formas[r.forma_pago]}` : ' · pendiente de cobro'}`,
      'La factura se emite aparte.', op.ajustes.texto_privacidad || null].filter((x) => x != null).join('\n');
  }
  function justificante(r) {
    const d = el('dialog', { class: 'ms-dlg' });
    const tel = String(r.cliente_movil || r.cliente_telefono || '').replace(/\D/g, '');
    const txt = textoJustificante(r);
    d.append(el('div', { class: 'ms-form' },
      el('p', { class: 'ms-ok' }, `✓ ${r.codigo} ${r.estado === 'cobrada' ? `cobrada · ${op.formas[r.forma_pago]}` : 'guardada'}`),
      el('pre', { class: 'ms-ticket' }, txt),
      el('div', { class: 'ms-pie ms-pie-3' },
        el('button', { type: 'button', onclick: () => imprimir(txt) }, 'Imprimir'),
        el('a', { class: 'boton', target: '_blank', rel: 'noopener', href: `https://wa.me/${tel ? (tel.length === 9 ? `34${tel}` : tel) : ''}?text=${encodeURIComponent(txt)}` }, 'Enviar por WhatsApp'),
        el('button', { type: 'button', class: 'primario', onclick: () => d.close() }, 'Nueva venta'))));
    document.body.append(d);
    d.addEventListener('close', () => d.remove());
    d.showModal();
  }
  function imprimir(txt) {
    const w = window.open('', '_blank', 'width=420,height=640');
    if (!w) return toast('El navegador ha bloqueado la ventana de imprimir', true);
    const pre = w.document.createElement('pre');
    pre.style.cssText = 'font:12px ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;margin:16px';
    pre.textContent = txt;
    w.document.body.append(pre);
    w.document.title = 'Justificante';
    w.focus(); w.print();
  }

  /* ---------- ajustes ---------- */
  function cajaAjustes() {
    const a = op.ajustes;
    const inp = (k, ph) => el('input', { inputmode: 'decimal', value: a[k] ?? '', placeholder: ph, 'aria-label': k });
    const f = { margen_pct: inp('margen_pct', '30'), tarifa_hora: inp('tarifa_hora', op.tarifa_hora.precio != null ? n2(op.tarifa_hora.precio) : ''), iva_pct: inp('iva_pct', '21'),
      texto_privacidad: el('textarea', { rows: 3, placeholder: 'Texto de protección de datos para el justificante (que lo redacte la asesoría)' }, a.texto_privacidad || '') };
    return el('details', { class: 'panel ms-ajustes' }, el('summary', {}, '⚙ Ajustes del mostrador'),
      el('label', {}, 'Margen sobre el coste del material (%)', f.margen_pct),
      el('label', {}, `Tarifa del taller (€/h) · vacío = ${op.tarifa_hora.origen}`, f.tarifa_hora),
      el('label', {}, 'IVA (%)', f.iva_pct), el('label', {}, 'Texto de privacidad', f.texto_privacidad),
      el('button', { type: 'button', onclick: async () => {
        try {
          await api('PUT', '/api/mostrador/ajustes', { margen_pct: f.margen_pct.value, tarifa_hora: f.tarifa_hora.value || null, iva_pct: f.iva_pct.value, texto_privacidad: f.texto_privacidad.value });
          op = await api('GET', '/api/mostrador/opciones'); toast('Ajustes guardados'); pintar();
        } catch (e) { toast(e.message, true); }
      } }, 'Guardar ajustes'));
  }

  /* ---------- 👷 quién hizo el trabajo ---------- */
  async function dialogoQuien(ventaId) {
    let r;
    try { r = await api('GET', `/api/mostrador/ventas/${ventaId}`); } catch (e) { return toast(e.message, true); }
    const taller = r.lineas.filter((l) => l.tipo === 'taller');
    const selPersona = (val) => el('select', { 'aria-label': 'Quién' }, el('option', { value: '' }, '— nadie —'),
      op.personas.map((p) => el('option', { value: p.id, selected: String(p.id) === String(val || '') }, p.nombre)));
    const hm = (h) => (h == null ? '' : `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`);
    const filas = taller.map((l) => ({ l, sel: selPersona(l.recurso_id), min: el('input', { type: 'number', min: 30, step: 15, value: Math.max(30, Math.round((l.minutos || l.cantidad * 60) / 15) * 15), 'aria-label': 'Minutos' }),
      de: el('input', { type: 'time', step: 900, value: hm(l.real_desde), 'aria-label': 'Desde' }) }));
    const nueva = { sel: selPersona(yo.recurso_id), min: el('input', { type: 'number', min: 30, step: 15, value: 30, 'aria-label': 'Minutos' }), desc: el('input', { value: 'Corte / preparación (incluido en el precio)', 'aria-label': 'Qué hizo' }) };
    const d = el('dialog', { class: 'ms-dlg' });
    d.append(el('form', { method: 'dialog', class: 'ms-form', onsubmit: async (ev) => {
      ev.preventDefault();
      try {
        const out = await api('PUT', `/api/mostrador/ventas/${ventaId}/taller`, {
          lineas: filas.map((f) => ({ id: f.l.id, recurso_id: f.sel.value || null, minutos: leerNum(f.min.value) || null,
            ...(f.de.value !== hm(f.l.real_desde) ? { desde: f.de.value ? Number(f.de.value.slice(0, 2)) + Number(f.de.value.slice(3, 5)) / 60 : null } : {}) })),
          ...(!taller.length && nueva.sel.value ? { nueva: { recurso_id: nueva.sel.value, minutos: leerNum(nueva.min.value), descripcion: nueva.desc.value } } : {}) });
        d.close(); toast(out.aviso || 'Apuntado en su parte (Mostrador)', !!out.aviso && !out.aviso.startsWith('✂️')); pintar();
      } catch (e) { toast(e.message, true); }
    } },
    el('h3', {}, `Quién hizo el trabajo · ${r.codigo}`),
    el('p', { class: 'ayuda' }, 'Sus minutos van a su parte del día como «Mostrador» (centro de coste Mostrador), acabando a la hora de la venta o desde la hora que pongas. Si estaba con otra tarea, se parte y conserva su hora de fin. En la supervisión de partes se ven en «Fuera del plan».'),
    taller.length ? filas.map((f) => el('div', { class: 'ms-quien' }, el('b', {}, f.l.descripcion), el('label', {}, 'Quién', f.sel), el('label', {}, 'Desde', f.de), el('label', {}, 'Minutos', f.min)))
      : el('div', { class: 'ms-quien' }, el('label', {}, 'Qué hizo (no se cobra aparte)', nueva.desc), el('label', {}, 'Quién', nueva.sel), el('label', {}, 'Minutos', nueva.min)),
    el('div', { class: 'ms-pie' }, el('button', { type: 'button', onclick: () => d.close() }, 'Cancelar'), el('button', { type: 'submit', class: 'primario' }, 'Guardar'))));
    document.body.append(d);
    d.addEventListener('close', () => d.remove());
    d.showModal();
  }

  /* ---------- caja del día ---------- */
  async function pintarCaja() {
    est.fecha = est.fecha || op.hoy;
    let d;
    try { d = await api('GET', `/api/mostrador/caja?fecha=${est.fecha}`); } catch (e) { return toast(e.message, true); }
    const ESTADO = { pendiente: 'Sin cobrar', cobrada: 'Cobrada', anulada: 'Anulada' };
    const tarjeta = (titulo, t, sub, clase = '') => el('div', { class: `panel ms-kpi ${clase}` }, el('small', {}, titulo), el('b', {}, eur(t)), el('small', {}, sub));
    const efectivo = d.por_forma.efectivo.total;
    const contado = el('input', { inputmode: 'decimal', placeholder: n2(efectivo), 'aria-label': 'Efectivo contado' });
    const motivo = el('input', { placeholder: 'Si no cuadra, por qué', 'aria-label': 'Motivo' });
    $('#ms-main').replaceChildren(
      el('div', { class: 'ms-dia' },
        el('button', { type: 'button', onclick: () => { est.fecha = sumarDias(est.fecha, -1); pintar(); } }, '‹'),
        el('b', {}, fechaTxt(est.fecha)),
        el('button', { type: 'button', disabled: est.fecha >= op.hoy, onclick: () => { est.fecha = sumarDias(est.fecha, 1); pintar(); } }, '›'),
        est.fecha !== op.hoy ? el('button', { type: 'button', class: 'ghost mini', onclick: () => { est.fecha = op.hoy; pintar(); } }, 'Hoy') : null),
      el('div', { class: 'ms-kpis' },
        ...Object.entries(op.formas).map(([k, t]) => tarjeta(t, d.por_forma[k].total, `${d.por_forma[k].n} venta${d.por_forma[k].n === 1 ? '' : 's'}${k === 'tarjeta' ? ' · cuadrar con el datáfono' : ''}`)),
        tarjeta('Pendiente de cobro', d.pendiente.total, `${d.pendiente.n} sin cobrar`, d.pendiente.n ? 'ms-naranja' : '')),
      el('section', { class: 'panel ms-tabla-caja' }, d.ventas.length ? el('table', { class: 'ms-tabla' },
        el('thead', {}, el('tr', {}, ['Nº', 'Hora', 'Cliente', 'Qué', 'Quién', 'Estado', 'Total', 'Factusol', ''].map((h) => el('th', {}, h)))),
        el('tbody', {}, d.ventas.map((x) => el('tr', { class: `ms-${x.estado}` },
          el('td', { class: 'ms-cod' }, x.codigo),
          el('td', {}, new Date(x.cobrado_en || x.creado).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })),
          el('td', {}, x.cliente), el('td', { class: 'ms-que' }, x.que || ''),
          el('td', {}, x.estado === 'anulada' ? '' : el('button', { type: 'button', class: `mini ${x.quien ? 'ghost' : 'ms-sin-quien'}`, title: 'Quién hizo el trabajo: va a su parte', onclick: () => dialogoQuien(x.id) }, x.quien ? `👷 ${x.quien}` : '👷 ¿Quién?')),
          el('td', {}, x.estado === 'cobrada' ? op.formas[x.forma_pago] : ESTADO[x.estado], x.estado === 'pendiente' && x.recoger_el ? el('small', {}, ` · recoge ${fechaTxt(x.recoger_el)}`) : null),
          el('td', { class: 'num' }, eur(x.total)),
          el('td', {}, x.estado !== 'cobrada' ? '—' : x.factusol_lote ? `Pasada · lote ${x.factusol_lote}` : `${x.factura_completa ? 'Completa' : 'Simplificada'} · por pasar`),
          el('td', { class: 'ms-acc' },
            x.estado === 'pendiente' ? el('button', { type: 'button', class: 'mini', onclick: async () => {
              const r = await api('GET', `/api/mostrador/ventas/${x.id}`);
              dialogoCobro({ total: r.total, codigo: r.codigo, cliente: r.cliente_id ? { id: r.cliente_id, cif: r.cliente_cif } : null,
                alCobrar: async (cobro) => { const out = await api('POST', `/api/mostrador/ventas/${x.id}/cobrar`, cobro); est.vista = 'caja'; setTimeout(pintar, 50); return out; } });
            } }, 'Cobrar') : null,
            x.estado !== 'anulada' ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => { const r = await api('GET', `/api/mostrador/ventas/${x.id}`); justificante(r); } }, 'Justificante') : null,
            x.estado !== 'anulada' && !x.factusol_lote ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => {
              const m = prompt(`¿Por qué se anula ${x.codigo}?`); if (!m) return;
              try { await api('POST', `/api/mostrador/ventas/${x.id}/anular`, { motivo: m }); toast('Anulada'); pintar(); } catch (e) { toast(e.message, true); }
            } }, 'Anular') : null))))) : el('p', { class: 'ayuda' }, 'Sin ventas este día.')),
      el('div', { class: 'ms-dos' },
        el('section', { class: 'panel' }, el('h3', {}, 'Cerrar la caja'),
          d.cierre ? el('p', { class: 'ms-ok' }, `Cerrada por ${d.cierre.cerrado_por_nombre || '—'}: contado ${eur(d.cierre.efectivo_contado)} de ${eur(d.cierre.efectivo_apuntado)} apuntado${d.cierre.motivo ? ` · ${d.cierre.motivo}` : ''}`) : null,
          el('label', {}, `Efectivo contado (apuntado: ${eur(efectivo)})`, contado), motivo,
          el('button', { type: 'button', onclick: async () => {
            try { await api('POST', '/api/mostrador/caja/cerrar', { fecha: est.fecha, efectivo_contado: contado.value || efectivo, motivo: motivo.value }); toast('Caja cerrada'); pintar(); } catch (e) { toast(e.message, true); }
          } }, d.cierre ? 'Volver a cerrar' : 'Cerrar caja del día')),
        el('section', { class: 'panel' }, el('h3', {}, 'Pasar a Factusol'),
          el('p', {}, d.sin_pasar.n ? `${d.sin_pasar.n} venta${d.sin_pasar.n > 1 ? 's' : ''} cobrada${d.sin_pasar.n > 1 ? 's' : ''} por pasar (${eur(d.sin_pasar.total)}).` : 'Todo lo cobrado está pasado.'),
          el('button', { type: 'button', class: 'primario', disabled: !d.sin_pasar.n, onclick: async () => {
            try { const r = await api('POST', '/api/mostrador/factusol/lote'); location.href = `/api/mostrador/factusol/lote/${r.lote}.xlsx`; toast(`Lote ${r.lote}: ${r.ventas} ventas`); setTimeout(pintar, 800); } catch (e) { toast(e.message, true); }
          } }, 'Crear lote y descargar Excel'),
          el('details', {}, el('summary', {}, 'Lotes anteriores'), el('ul', { class: 'ms-lotes', id: 'ms-lotes' })),
          el('small', { class: 'ayuda' }, 'El formato exacto para importar en Factusol se ajusta cuando tengamos su plantilla.'))));
    try {
      const lotes = await api('GET', '/api/mostrador/factusol/lotes');
      $('#ms-lotes')?.replaceChildren(...lotes.map((l) => el('li', {}, `Lote ${l.id} · ${new Date(l.creado).toLocaleDateString('es-ES')} · ${l.ventas} ventas · ${eur(l.total)} `,
        el('a', { href: `/api/mostrador/factusol/lote/${l.id}.xlsx` }, 'Excel'), ' ',
        el('button', { type: 'button', class: 'ghost mini', onclick: async () => { if (!confirm(`¿Deshacer el lote ${l.id}? Sus ventas vuelven a «por pasar».`)) return; await api('POST', `/api/mostrador/factusol/lote/${l.id}/deshacer`); pintar(); } }, 'Deshacer'))));
    } catch { /* sin lotes */ }
  }

  /* ---------- arranque ---------- */
  (async () => {
    try { yo = await api('GET', '/api/me'); } catch { location.href = '/login.html'; return; }
    window.s360.iniciar(yo);
    if (!(yo.permisos || []).includes('mostrador')) { $('#ms-main').replaceChildren(el('p', { class: 'ayuda' }, 'No tienes el permiso de Mostrador.')); return; }
    try { op = await api('GET', '/api/mostrador/opciones'); } catch (e) { return toast(e.message, true); }
    document.querySelectorAll('#ms-tabs button').forEach((b) => b.addEventListener('click', () => { est.vista = b.dataset.v; history.replaceState(null, '', est.vista === 'caja' ? '?vista=caja' : location.pathname); pintar(); }));
    pintar();
  })();
})();
