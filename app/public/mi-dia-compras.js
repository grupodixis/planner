/* App del móvil · Compras locales (ferretería…): pedir autorización, ver si está autorizada y subir el ticket.
   Autorizar lo hace Operaciones (Compras › Compras locales); cuadrar con la factura, compras. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'disabled' || k === 'hidden') n[k] = !!v;
      else if (k === 'value') n.value = v;
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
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
    clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'toast'; }, 3000);
  }
  const eur = (v) => (v == null ? '' : `${Number(v).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`);
  const cuando = (t) => new Date(t).toLocaleString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const EST = { pendiente: ['⏳ Esperando autorización', 'cl-pend'], autorizada: ['✔ Autorizada', 'cl-aut'], rechazada: ['✗ No autorizada', 'cl-no'],
    comprada: ['🧾 Con ticket', 'cl-ok'], cuadrada: ['✔ Facturada', 'cl-ok'], anulada: ['Anulada', 'cl-anul'] };

  // fotos: sube cada una al elegirla y guarda su id
  function fotos(texto) {
    const ids = [];
    const input = el('input', { type: 'file', accept: 'image/*,application/pdf', hidden: true, multiple: '' });
    const minis = el('span', { class: 'md-minis' });
    const boton = el('button', { type: 'button', class: 'md-foto', onclick: () => input.click() }, texto);
    input.onchange = async () => {
      for (const f of [...input.files]) {
        boton.disabled = true; boton.textContent = 'Subiendo…';
        try {
          ids.push(await window.s360.subirArchivo(f));
          minis.append(f.type === 'application/pdf' ? el('span', { class: 'md-mini pdf' }, 'PDF') : el('img', { class: 'md-mini', src: URL.createObjectURL(f), alt: 'foto' }));
        } catch (e) { toast(e.message, true); }
      }
      boton.disabled = false; boton.textContent = texto; input.value = '';
    };
    return { nodo: el('div', { class: 'cl-fotos' }, boton, input, minis), ids };
  }

  let op = null; let mias = []; let pidiendo = false; let preTarea = null;

  async function cargar() {
    [op, { compras: mias }] = await Promise.all([op ? Promise.resolve(op) : api('GET', '/api/compras-locales/opciones'), api('GET', '/api/compras-locales/mias')]);
    porAutorizar = op.puede_autorizar ? (await api('GET', '/api/compras-locales?vista=autorizar').catch(() => ({ compras: [] }))).compras : [];
    pintar();
  }

  function formulario() {
    // si se viene desde una tarea de Mi día, esa tarea va la primera
    if (preTarea && !op.trabajos.some((t) => t.id === preTarea.id)) op.trabajos.unshift(preTarea);
    // ¿para qué es?: un solo buscador (tareas, OTs y centros de coste); lo elegido queda con «Cambiar»
    const sel = { tienda: op.tiendas[0]?.id ?? 'otro', para: 'ahora', dest: null };
    const textoTarea = (t) => `${t.codigo} ${t.nombre}`;
    if (preTarea) sel.dest = { tarea_id: preTarea.id, txt: textoTarea(preTarea), sub: preTarea.ot_codigo ? `OT ${preTarea.ot_codigo}` : '' };
    preTarea = null;
    const elegida = el('div', { class: 'cl-elegida', hidden: true });
    const resultados = el('ul', { class: 'cl-resultados' });
    let tBusca;
    const elegir = (d) => {
      sel.dest = d; resultados.replaceChildren(); resultados.hidden = true; busca.hidden = true; elegida.hidden = false;
      elegida.replaceChildren(el('span', {}, el('b', {}, d.txt), d.sub ? el('small', {}, ` · ${d.sub}`) : null),
        el('button', { type: 'button', class: 'ghost mini', onclick: () => { sel.dest = null; elegida.hidden = true; busca.hidden = false; resultados.hidden = false; busca.value = ''; listar(); busca.focus(); } }, 'Cambiar'));
    };
    const grupo = (t) => el('li', { class: 'cl-ot' }, t);
    const opcion = (d, ...cont) => el('li', {}, el('button', { type: 'button', onclick: () => elegir(d) }, ...cont));
    const listar = async () => {
      const q = busca.value.trim();
      try {
        const r = await api('GET', `/api/compras-locales/tareas?q=${encodeURIComponent(q.length >= 2 ? q : '')}`);
        const k = q.toLowerCase();
        const mios = op.trabajos.filter((t) => !k || textoTarea(t).toLowerCase().includes(k));
        const filas = [];
        if (mios.length) { filas.push(grupo('Tus trabajos')); for (const t of mios) filas.push(opcion({ tarea_id: t.id, txt: textoTarea(t), sub: 'tu trabajo' }, el('b', {}, t.codigo), ` ${t.nombre}`)); }
        let otAnt = null;
        for (const t of r.tareas) {
          if (t.orden_id !== otAnt) {
            otAnt = t.orden_id;
            filas.push(grupo(`OT ${t.ot_codigo} · ${t.ot_titulo}${t.obra ? ` · ${t.obra}` : ''}`));
            filas.push(opcion({ orden_id: t.orden_id, txt: `OT ${t.ot_codigo} ${t.ot_titulo}`, sub: 'toda la OT' }, el('b', {}, `OT ${t.ot_codigo}`), ' toda la OT'));
          }
          filas.push(opcion({ tarea_id: t.id, txt: textoTarea(t), sub: `OT ${t.ot_codigo} ${t.ot_titulo}` }, el('b', {}, t.codigo), ` ${t.nombre}`));
        }
        if (r.centros?.length) {
          filas.push(grupo('Centros de coste (sin proyecto)'));
          let cat = null;
          for (const c of r.centros) {
            if (c.categoria !== cat) { cat = c.categoria; filas.push(grupo(`· ${cat || 'Otros'}`)); }
            filas.push(opcion({ centro_id: c.id, txt: c.nombre, sub: `centro de coste${c.categoria ? ` · ${c.categoria}` : ''}` }, '🏢 ', el('b', {}, c.nombre), c.matricula ? el('small', {}, ` · ${c.matricula}`) : null));
          }
        }
        resultados.replaceChildren(...(filas.length ? filas : [el('li', { class: 'ayuda' }, q ? 'Nada con eso.' : 'No hay OTs abiertas ni centros de coste.')]));
      } catch (e) { toast(e.message, true); }
    };
    const busca = el('input', { type: 'search', placeholder: 'Busca OT, tarea, obra o centro de coste (furgoneta, taller…)', 'aria-label': 'Para qué es',
      oninput: () => { clearTimeout(tBusca); tBusca = setTimeout(listar, 250); } });
    if (sel.dest) setTimeout(() => elegir(sel.dest), 0); else setTimeout(listar, 0);
    const destino = () => ({ tarea_id: sel.dest?.tarea_id || null, orden_id: sel.dest?.orden_id || null, centro_id: sel.dest?.centro_id || null });
    const que = el('textarea', { rows: 3, maxlength: 1000, placeholder: 'p. ej. 2 cajas de tacos químicos 12 mm y 4 discos de corte inox', 'aria-label': 'Qué necesitas', required: '' });
    que.addEventListener('invalid', () => toast('Escribe qué necesitas (o, si ya lo has comprado, escanea el albarán)', true));
    const otra = el('input', { type: 'text', maxlength: 120, placeholder: 'Nombre de la tienda', 'aria-label': 'Otra tienda', hidden: sel.tienda !== 'otro' });
    const imp = el('input', { type: 'number', inputmode: 'decimal', min: 0, step: '0.01', placeholder: '≈ €', 'aria-label': 'Importe aproximado' });
    const f = fotos('📷 Foto (opcional)');
    const chips = (lista, clave, alCambiar) => el('div', { class: 'cl-chips', role: 'group' }, lista.map(([v, txt]) => el('button', {
      type: 'button', class: String(sel[clave]) === String(v) ? 'on' : null, 'aria-pressed': String(sel[clave]) === String(v) ? 'true' : 'false',
      onclick: (ev) => { sel[clave] = v; ev.currentTarget.parentNode.querySelectorAll('button').forEach((b) => { const on = b === ev.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); alCambiar?.(); },
    }, txt)));
    const form = el('form', { class: 'md-form', onsubmit: async (ev) => {
      ev.preventDefault();
      if (pidiendo) return;
      if (!sel.dest) { toast('Elige para qué es (tarea, OT o centro de coste)', true); busca.focus(); return; }
      pidiendo = true;
      try {
        const r = await api('POST', '/api/compras-locales/nueva', {
          que: que.value, proveedor_id: sel.tienda === 'otro' ? null : sel.tienda, tienda: sel.tienda === 'otro' ? otra.value : null,
          importe_aprox: imp.value, para: sel.para, ...destino(), archivos: f.ids,
        });
        toast(`${r.codigo}: pedida. Te avisamos cuando la autoricen`);
        await cargar();
      } catch (e) { toast(e.message, true); } finally { pidiendo = false; }
    } },
    el('label', { class: 'md-campo' }, el('span', {}, '¿Qué necesitas?'), que),
    el('div', { class: 'md-campo' }, el('span', {}, '¿Dónde?'),
      op.tiendas.length <= 8
        ? chips([...op.tiendas.map((t) => [t.id, t.nombre]), ['otro', 'Otra…']], 'tienda', () => { otra.hidden = sel.tienda !== 'otro'; if (!otra.hidden) otra.focus(); })
        : el('select', { 'aria-label': 'Tienda', onchange: (ev) => { sel.tienda = ev.target.value === 'otro' ? 'otro' : Number(ev.target.value); otra.hidden = sel.tienda !== 'otro'; if (!otra.hidden) otra.focus(); } },
          op.tiendas.map((t) => el('option', { value: t.id }, `${t.nombre}${t.localidad ? ` · ${t.localidad}` : ''}`)), el('option', { value: 'otro' }, 'Otra…')),
      otra),
    el('div', { class: 'md-campo' }, el('span', {}, '¿Para qué es?'), busca, resultados, elegida),
    el('div', { class: 'cl-dos' },
      el('label', { class: 'md-campo' }, el('span', {}, 'Importe aprox.'), imp),
      el('div', { class: 'md-campo' }, el('span', {}, '¿Para cuándo?'), chips([['ahora', 'Ahora'], ['manana', 'Mañana']], 'para'))),
    f.nodo,
    el('button', { type: 'submit', class: 'primario md-grande' }, 'Pedir autorización'),
    el('button', { type: 'button', class: 'md-grande cl-ya', onclick: yaComprado }, '📄 Ya lo he comprado: escanear el albarán'),
    el('p', { class: 'ayuda' }, 'A cuenta de la empresa (cuenta de crédito en la tienda). Lo autoriza Operaciones; te llega un aviso. Si ya lo has comprado, escanea el albarán: queda para lo elegido (tarea, OT o centro de coste) y lo aprueban después.'));
    // comprado sin pedirlo antes: el albarán escaneado va con la tarea (proyecto y OT) elegida
    function yaComprado() {
      if (pidiendo) return;
      if (!sel.dest) { toast('Elige para qué es (tarea, OT o centro de coste)', true); busca.focus(); return; }
      if (sel.tienda === 'otro' && !otra.value.trim()) { toast('Escribe el nombre de la tienda', true); otra.focus(); return; }
      window.s360Escaner.abrir({
        titulo: '🧾 Albarán o ticket de la compra', tipos: null, pedirNota: false, boton: 'Guardar la compra',
        ayuda: 'Foto del albarán o ticket entero (una por página). Va a la tarea que has elegido; la IA lee lo que pone y Operaciones o Compras lo aprueban.',
        alEnviar: async ({ ids }) => {
          pidiendo = true;
          try {
            const r = await api('POST', '/api/compras-locales/nueva', {
              ya_comprada: true, archivos_ticket: ids, que: que.value, proveedor_id: sel.tienda === 'otro' ? null : sel.tienda, tienda: sel.tienda === 'otro' ? otra.value : null,
              importe_real: imp.value, para: 'ahora', ...destino(), archivos: f.ids,
            });
            toast(r.codigo ? `${r.codigo}: guardada con su albarán` : 'Guardada: se enviará al tener cobertura');
            await cargar();
          } finally { pidiendo = false; }
        },
      });
    }
    return form;
  }

  function tarjeta(c) {
    const [txt, cls] = EST[c.estado] || [c.estado, ''];
    const hijos = [
      el('div', { class: 'cl-cab' }, el('b', {}, c.codigo), el('span', { class: `cl-est ${cls}` }, c.sin_enviar ? '⏳ sin enviar' : txt)),
      el('div', {}, c.que),
      el('small', {}, [c.tienda_nombre, c.importe_aprox != null ? `≈ ${eur(c.importe_aprox)}` : null, c.destino || null, cuando(c.creado)].filter(Boolean).join(' · ')),
    ];
    if (c.nota_decision) hijos.push(el('div', { class: c.estado === 'rechazada' ? 'cl-motivo no' : 'cl-motivo' }, `${c.decidido_por_nombre || 'Operaciones'}: «${c.nota_decision}»`));
    if (c.estado === 'autorizada') {
      hijos.push(el('div', { class: 'cl-decir' }, 'Da este código en la tienda (a cuenta de la empresa):', el('div', { class: 'cl-codigo' }, c.codigo_aut || c.codigo)));
      const imp = el('input', { type: 'number', inputmode: 'decimal', min: 0, step: '0.01', placeholder: '€', 'aria-label': 'Importe del ticket' });
      const alb = el('input', { type: 'text', maxlength: 60, placeholder: 'nº', 'aria-label': 'Número de albarán' });
      const aviso = el('small', { class: 'cl-desvio', hidden: true });
      imp.oninput = () => {
        const v = Number(String(imp.value).replace(',', '.'));
        const d = c.importe_aprox ? v / c.importe_aprox - 1 : 0;
        aviso.hidden = !(d > 0.15);
        aviso.textContent = `+${Math.round(d * 100)} % sobre lo autorizado: se avisará a Operaciones`;
      };
      // el albarán o ticket con el escáner: va a Compras › Facturas y gastos ya enlazado con esta compra (y se avisa si ya estaba cargado)
      const escanear = () => window.s360Escaner.abrir({
        titulo: `🧾 Albarán o ticket · ${c.codigo}`, tipos: null, pedirNota: false, boton: 'Ya lo he comprado',
        ayuda: 'Foto del albarán o ticket entero (una por página). La IA lee lo que pone; si compraste algo que no estaba autorizado, Operaciones o Compras lo tendrán que aprobar.',
        alEnviar: async ({ ids }) => {
          await api('POST', `/api/compras-locales/${c.id}/ticket`, { importe_real: imp.value || null, num_albaran: alb.value || null, archivos: ids });
          toast('Guardado, gracias'); await cargar();
        },
      });
      hijos.push(
        el('div', { class: 'cl-dos' }, el('label', { class: 'md-campo' }, el('span', {}, 'Importe (opcional)'), imp), el('label', { class: 'md-campo' }, el('span', {}, 'Nº albarán (opcional)'), alb)),
        aviso,
        el('button', { type: 'button', class: 'primario md-grande', onclick: escanear }, '📄 Escanear el albarán o ticket'),
        el('small', { class: 'ayuda' }, 'Sin el albarán no se da por comprada. Si no lo pones, el importe lo lee la IA.'));
    }
    if (c.estado === 'comprada' || c.estado === 'cuadrada') hijos.push(el('small', {}, `Ticket: ${eur(c.importe_real)}${c.num_albaran ? ` · albarán ${c.num_albaran}` : ''}${c.codigo_aut ? ` · código ${c.codigo_aut}` : ''}`));
    if (['pendiente', 'autorizada'].includes(c.estado)) {
      hijos.push(el('button', { type: 'button', class: 'ghost mini', onclick: async () => {
        if (!confirm('¿Ya no hace falta? Se anula la petición.')) return;
        try { await api('POST', `/api/compras-locales/${c.id}/anular`); await cargar(); } catch (e) { toast(e.message, true); }
      } }, 'Ya no hace falta'));
    }
    return el('li', { class: `cl-tarjeta ${cls}` }, hijos);
  }

  // Para quien autoriza (Operaciones): las que esperan, con botones grandes
  let porAutorizar = [];
  function tarjetaAutorizar(c) {
    const nota = el('input', { type: 'text', maxlength: 300, placeholder: 'Nota (si es que no, el motivo)', 'aria-label': 'Nota o motivo' });
    const decidir = async (decision, boton) => {
      boton.disabled = true;
      try {
        const r = await api('POST', `/api/compras-locales/${c.id}/decidir`, { decision, nota: nota.value });
        toast(r.offline ? 'Guardado sin conexión: se enviará al volver la cobertura (el código se crea entonces)' : decision === 'si' ? `Autorizada · código ${r.codigo_aut}` : 'No autorizada');
        await cargar();
      } catch (e) { toast(e.message, true); boton.disabled = false; }
    };
    return el('li', { class: 'cl-tarjeta cl-pend' },
      el('div', { class: 'cl-cab' }, el('b', {}, c.usuario_nombre || '—'), el('small', {}, cuando(c.creado))),
      el('div', {}, c.que, ' ', c.archivos.map((a) => el('a', { href: `/api/archivos/${a.id}`, target: '_blank', rel: 'noopener' }, '📷'))),
      el('small', {}, [c.tienda_nombre, c.importe_aprox != null ? `≈ ${eur(c.importe_aprox)}` : null, c.para === 'manana' ? 'para mañana' : 'para ahora'].filter(Boolean).join(' · ')),
      c.destino ? el('small', {}, `${c.destino}${c.tarea_codigo ? ` · OT ${c.ot_codigo} ${c.ot_titulo}` : ''}`) : null,
      nota,
      el('div', { class: 'cl-botones' },
        el('button', { type: 'button', class: 'si', onclick: (ev) => decidir('si', ev.currentTarget) }, '✔ Autorizar'),
        el('button', { type: 'button', class: 'no', onclick: (ev) => decidir('no', ev.currentTarget) }, '✗ No')));
  }

  function pintar() {
    const abiertas = mias.filter((c) => ['pendiente', 'autorizada'].includes(c.estado));
    const resto = mias.filter((c) => !['pendiente', 'autorizada'].includes(c.estado));
    $('#v-compras').replaceChildren(...[
      porAutorizar.length ? el('section', { class: 'md-bloque cl-autorizar' }, el('h2', {}, `Por autorizar (${porAutorizar.length})`), el('ul', { class: 'md-lista' }, porAutorizar.map(tarjetaAutorizar))) : null,
      abiertas.length ? el('section', { class: 'md-bloque' }, el('h2', {}, 'Mis compras en marcha'), el('ul', { class: 'md-lista' }, abiertas.map(tarjeta))) : null,
      el('section', { class: 'md-bloque' }, el('h2', {}, '🛒 Pedir una compra'), formulario()),
      op.puede_autorizar ? el('p', { class: 'ayuda' }, porAutorizar.length ? null : '✔ Nada por autorizar. ', el('a', { href: '/compras.html?vista=locales' }, 'Ver todas en Compras ↗')) : null,
      resto.length ? el('section', { class: 'md-bloque' }, el('h2', {}, 'Anteriores'), el('ul', { class: 'md-lista' }, resto.map(tarjeta))) : null].filter(Boolean));
  }

  // cuántas esperan algo de mí (para el menú)
  const pendientes = () => mias.filter((c) => c.estado === 'autorizada').length;

  // desde el botón de una tarea de Mi día
  function pedirPara(t) {
    preTarea = t?.id ? t : null;
    window.midiaMas.mostrar('compras');
    setTimeout(() => document.querySelector('#v-compras form textarea')?.scrollIntoView({ block: 'center' }), 400);
  }

  window.addEventListener('planealo:sincronizado', () => { if (!document.querySelector('#v-compras')?.hidden) cargar().catch(() => {}); });
  const porAutorizarN = () => porAutorizar.length;
  const precargar = () => Promise.all([
    api('GET', '/api/compras-locales/mias').then((d) => { mias = d.compras; }).catch(() => {}),
    api('GET', '/api/compras-locales?vista=autorizar').then((d) => { porAutorizar = d.compras || []; }).catch(() => {}),
  ]);
  window.midiaCompras = { pedirPara, cargar, pendientes, porAutorizarN, precargar };
})();
