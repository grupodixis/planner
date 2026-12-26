/* Mi día: el operario apunta lo que hizo. Pensado para el móvil y para la tablet del taller. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'selected' || k === 'disabled') n[k] = !!v;
      else if (k === 'value') n.value = v;
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  const deHora = (s) => { const [h, m] = String(s).split(':').map(Number); return h + m / 60; };
  const durTxt = (h) => { const x = Math.round(h * 4) / 4; const hh = Math.floor(x), mm = Math.round((x - hh) * 60); return mm ? `${hh} h ${mm}` : `${hh} h`; };
  const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
  const fechaLarga = (f) => new Date(`${f}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

  let toastT;
  function toast(msg, error) {
    const t = $('#toast');
    t.textContent = msg; t.className = `toast ver${error ? ' error' : ''}`;
    clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'toast'; }, 2600);
  }
  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, { method: metodo, credentials: 'same-origin', headers: cuerpo ? { 'Content-Type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    if (r.status === 401) { location.replace('/pin.html'); throw new Error('Sesión caducada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || `Error ${r.status}`), { status: r.status, datos: d });
    return d;
  }

  const estado = { fecha: null, d: null, abiertos: new Set() };
  const puede = () => estado.d?.editable;

  // al enviarse lo que estaba apuntado sin conexión, se vuelve a cargar el día
  window.addEventListener('planealo:sincronizado', () => { cargar().catch(() => {}); });

  async function salir() {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    location.replace('/pin.html');
  }

  // En la tablet común: si nadie toca nada en 3 min, se sale sola
  let quieto;
  function vigilarInactividad() {
    const reiniciar = () => { clearTimeout(quieto); quieto = setTimeout(salir, 3 * 60 * 1000); };
    ['pointerdown', 'keydown', 'scroll'].forEach((e) => document.addEventListener(e, reiniciar, { passive: true }));
    reiniciar();
  }

  async function cargar() {
    if (estado.oficina) { window.midiaNav?.pintarHoy(); return; }
    estado.d = await api('GET', `/api/mi-dia${estado.fecha ? `?fecha=${estado.fecha}` : ''}`);
    estado.fecha = estado.d.fecha;
    pintar();
    window.midiaNav?.pintarHoy();
    window.midiaPlanos?.precargar(estado.d.tramos, estado.d.fecha === estado.d.hoy);
  }

  /* ---------- pintar ---------- */
  function pintar() {
    const d = estado.d;
    $('#md-nombre').textContent = d.recurso.nombre;
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    $('#fecha-txt').textContent = d.fecha === d.hoy ? `Hoy, ${fechaLarga(d.fecha)}` : d.fecha === sumarDias(d.hoy, -1) ? `Ayer, ${fechaLarga(d.fecha)}` : cap(fechaLarga(d.fecha));
    // se puede mirar lo planificado hasta 30 días por delante (solo consulta)
    $('#dia-sig').disabled = d.fecha >= sumarDias(d.hoy, 30);
    const futuro = d.fecha > d.hoy;

    const plan = d.tramos.reduce((s, t) => s + (t.hasta - t.desde), 0);
    const apuntado = d.tramos.reduce((s, t) => {
      const x = t.declaracion;
      if (!x || x.estado === 'no') return s;
      return s + (x.hasta - x.desde);
    }, 0) + d.extra.reduce((s, x) => s + (x.hasta - x.desde), 0);
    $('#resumen').textContent = d.tramos.length || d.extra.length
      ? (futuro ? `Planificado ${durTxt(plan)}` : `Planificado ${durTxt(plan)} · Apuntado ${durTxt(apuntado)}`) : '';

    const aviso = !d.editable ? d.no_editable : d.ausente ? 'Hoy constas como ausente. Si has venido, díselo al encargado.' : null;
    $('#aviso').hidden = !aviso;
    $('#aviso').classList.toggle('info', futuro);
    $('#aviso').textContent = aviso || '';

    // 👥 reuniones y citas de trabajo del día: dónde, con quién y a qué hora hay que salir
    const reu = (d.reuniones || []).map((r) => el('article', { class: `md-reunion${r.corte === 'pendiente' ? ' pendiente' : ''}` },
      el('div', { class: 'md-reu-h' }, `${hhmm(r.desde)}–${hhmm(r.hasta)}`),
      el('div', {}, el('b', {}, `${r.icono} ${r.titulo}`), r.viaje_ida ? el('div', {}, `🚐 Sal a las ${hhmm(r.desde - r.viaje_ida / 60)}`) : null, r.sala || r.lugar ? el('div', {}, `📍 ${[r.sala, r.lugar].filter(Boolean).join(' · ')}`) : null,
        r.con.length || r.externos ? el('small', {}, `Con ${[...r.con, r.externos].filter(Boolean).join(', ')}`) : null, r.notas ? el('p', {}, r.notas) : null,
        r.corte === 'pendiente' ? el('small', { class: 'md-reu-pend' }, '⏳ Por confirmar: sigue con lo planificado hasta que te avisen') : null,
        r.enlace && /^https?:/i.test(r.enlace) ? el('a', { href: r.enlace, target: '_blank', rel: 'noopener' }, '🎥 Entrar en la videollamada') : null)));
    let zr = $('#md-reuniones'); if (!zr) { zr = el('div', { id: 'md-reuniones' }); $('#tramos').before(zr); }
    zr.replaceChildren(...reu);

    $('#tramos').replaceChildren(...(d.tramos.length ? d.tramos.map(tarjeta)
      : [el('p', { class: 'md-vacio' }, futuro ? 'Todavía no tienes nada planificado este día.' : 'No tienes nada planificado este día.')]));

    // trabajo no planificado
    $('#extra').replaceChildren(...d.extra.map((x) => el('li', {},
      el('span', { class: 'md-ex-h' }, `${hhmm(x.desde)}–${hhmm(x.hasta)}`),
      el('span', { class: 'md-ex-que' }, x.tipo === 'productivo' ? `${x.orden_codigo} · ${x.tarea}` : d.no_productivo[x.motivo] || x.motivo,
        x.notas ? el('small', {}, ` · ${x.notas}`) : null),
      x.resuelto ? el('span', { class: 'md-ok' }, x.resuelto === 'confirmado' ? '✔' : 'descartado')
        : puede() ? el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Quitar', onclick: () => quitarExtra(x) }, '✕') : null,
      // compra local también para la tarea de un trabajo no planificado
      estado.pedirCompras && x.tarea_id && x.tarea_estado !== 'hecha' ? el('button', { type: 'button', class: 'md-inc-link md-cl-link md-ex-cl',
        onclick: () => window.midiaCompras?.pedirPara({ id: x.tarea_id, codigo: x.tarea_codigo || x.orden_codigo, nombre: x.tarea }) }, '🛒 Compra local para esta tarea') : null)));
    $('#extra-abrir').hidden = !puede();
    if (!puede()) $('#form-extra').hidden = true;

    $('#extra').closest('section').hidden = futuro;
    $('#bloque-manana').hidden = !d.manana.length;
    if (d.manana.length) {
      $('#tit-manana').textContent = `Lo siguiente · ${fechaLarga(d.manana[0].fecha)}`;
      $('#manana').replaceChildren(...d.manana.map((m) => el('li', {}, el('b', {}, hhmm(m.desde)), ` ${m.orden_codigo} · ${m.tarea}`, m.area ? el('small', {}, ` · ${m.area}`) : null)));
    }

    const faltan = d.tramos.filter((t) => !t.cierre && !t.declaracion).length;
    $('#enviar').hidden = !puede() || (!d.tramos.length && !d.extra.length);
    $('#enviar').disabled = faltan > 0;
    $('#enviar').textContent = d.enviado ? 'Volver a enviar' : 'Enviar mi día';
    $('#enviar-txt').hidden = !puede();
    $('#enviar-txt').textContent = faltan ? `Te falta apuntar ${faltan} trabajo${faltan > 1 ? 's' : ''}.`
      : d.enviado ? `Enviado a las ${new Date(d.enviado).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}. El encargado lo revisará; hasta entonces puedes cambiarlo.`
        : 'Cuando lo tengas todo, envíalo al encargado.';
  }

  // Lo que necesita para este trabajo: materiales (con su estado) y herramientas
  const EST_MAT = {
    disponible: ['ok', '✔ en almacén'],
    pedido: ['pedido', '🚚 pedido'],
    por_pedir: ['falta', '✗ falta'],
    sin_revisar: ['revisar', '? sin revisar'],
  };
  const cantTxt = (n, u) => (n ? `${String(Math.round(n * 1000) / 1000).replace('.', ',')}${u ? ` ${u}` : ''}` : '');
  const diaTxt = (f) => new Date(`${f}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  // marcar: material recibido / herramienta preparada / equipo cogido (cada operario lo suyo)
  async function marcar(tipo, item, hecho, caja, tramoId) {
    caja.disabled = true;
    try { await api('PUT', '/api/mi-dia/llevar', { tipo, id: item.id, hecho, tramo_id: tramoId }); item.mio = hecho; pintar(); }
    catch (e) { toast(e.message, true); caja.checked = !hecho; caja.disabled = false; }
  }
  function bloqueLlevar(t, dia) {
    const L = t.llevar || { materiales: [], herramientas: [] };
    const maqs = t.maquinas || [];
    const enArea = [...(t.area_maquinas || []), ...(t.area_equipamiento || [])];
    if (!L.materiales.length && !L.herramientas.length && !maqs.length && !enArea.length) return null;
    const falta = L.materiales.filter((m) => m.estado !== 'disponible' && !m.mio).length;
    const recib = L.materiales.filter((m) => m.mio).length;
    const prep = L.herramientas.filter((h) => h.mio).length + maqs.filter((m) => m.mio).length;
    const nPrep = L.herramientas.length + maqs.length;
    const todo = recib === L.materiales.length && prep === nPrep && (L.materiales.length + nPrep) > 0;
    const fila = (tipo, item, desc, est) => {
      const caja = el('input', { type: 'checkbox', checked: item.mio, onchange: (ev) => marcar(tipo, item, ev.target.checked, ev.target, t.id),
        'aria-label': `${tipo === 'material' ? 'Recibido' : 'Preparado'}: ${item.descripcion || item.nombre}` });
      return el('li', { class: item.mio ? 'hecho' : '' }, el('label', { class: 'md-ll-check' }, caja, el('span', { class: 'md-ll-desc' }, ...desc)), est);
    };
    return el('div', { class: `md-llevar${todo ? ' todo' : falta ? ' con-falta' : ''}` },
      el('div', { class: 'md-ll-tit' }, '🧰 Necesitas',
        todo ? el('span', { class: 'md-ll-okt' }, ' · todo listo ✔')
          : falta ? el('span', { class: 'md-ll-aviso' }, ` · ${falta} material${falta > 1 ? 'es' : ''} aún no disponible${falta > 1 ? 's' : ''}`) : null),
      L.materiales.length ? el('div', { class: 'md-ll-sub' }, `Material · recibido ${recib}/${L.materiales.length}`,
        L.materiales.some((m) => m.catalogo_id) && dia <= (estado.d?.hoy || dia) ? el('button', { type: 'button', class: 'md-ll-esc', onclick: () => window.midiaInv?.escanearPara(t) }, '🔍 Escanear lo que uso') : null) : null,
      L.materiales.length ? el('ul', { class: 'md-ll-lista' }, L.materiales.map((m) => {
        const tarde = m.estado === 'pedido' && m.fecha_prevista && m.fecha_prevista > dia;
        const [cl, txt] = m.mio ? ['ok', '✔ recibido'] : tarde ? ['falta', ''] : EST_MAT[m.estado] || ['', ''];
        const uso = !m.catalogo_id ? null : (m.usado || 0) >= m.cantidad - 0.0005 ? el('span', { class: 'md-ll-uso ok' }, '✂ usado')
          : m.uso === 'op_usado' ? el('span', { class: 'md-ll-uso' }, '✂ usado sin escanear') : m.uso === 'op_no' ? el('span', { class: 'md-ll-uso' }, 'no usado')
            : (m.usado ? el('span', { class: 'md-ll-uso' }, `✂ ${cantTxt(m.usado, m.unidad)} usado`) : null);
        return fila('material', m, [window.s360?.fotoArt?.(m.catalogo_id, m.foto_id, { clase: 'grande' }) || null, el('b', {}, cantTxt(m.cantidad, m.unidad)), ` ${m.descripcion}`, uso ? [' ', uso] : null],
          el('span', { class: `md-ll-est ${m.incidencias?.length && !m.mio ? 'falta' : cl}` }, m.incidencias?.length && !m.mio ? `⚠ ${m.incidencias[m.incidencias.length - 1].texto}`
            : !m.mio && m.estado === 'pedido' && m.fecha_prevista ? `${tarde ? '⚠' : '🚚'} llega ${diaTxt(m.fecha_prevista)}` : txt));
      })) : null,
      nPrep ? el('div', { class: 'md-ll-sub' }, `Herramientas y equipos · preparados ${prep}/${nPrep}`) : null,
      nPrep ? el('ul', { class: 'md-ll-lista herr' },
        maqs.map((m) => fila('equipo', m, ['⚙️ ', el('b', {}, m.nombre)], el('span', { class: 'md-ll-est revisar' }, 'equipo'))),
        L.herramientas.map((h) => fila('herramienta', h, ['🔧 ', h.cantidad > 1 ? el('b', {}, `${cantTxt(h.cantidad)}× `) : null, h.descripcion], null))) : null,
      enArea.length ? el('div', { class: 'md-ll-area' }, el('b', {}, `Ya está en ${t.area || 'el área'}: `), enArea.join(', ')) : null);
  }

  // lo asignado que no es operario ni máquina (subcontratas…): las máquinas van en «Necesitas»
  const otrosEquipos = (t) => t.equipos.filter((n) => !(t.maquinas || []).some((m) => m.nombre === n) && !(t.area_maquinas || []).includes(n));

  // 🧱 Las piezas (tramos, ventanas…) de la tarea: el operario marca cuáles ha dejado hechas hoy
  const PASO_TXT = { montada: ['🔧', 'colocado'], soldada: ['🏭', 'fabricado'], tratada: ['🎨', 'pintado'], planos: ['📐', 'planos hechos'] };
  function bloquePiezas(t, editar) {
    const ps = t.piezas || [];
    if (!ps.length) return null;
    const corto = (m) => String(m).replace(/^[0-9A-Z]+-(?=[A-Z]+\d+$)/, '');
    const [ico, verbo] = PASO_TXT[ps[0].paso] || PASO_TXT.soldada;
    const cuenta = el('span', { class: 'md-pz-n' });
    const contar = () => { const n = ps.filter((z) => z.hecho_en).length; cuenta.textContent = `${n}/${ps.length}`; cuenta.classList.toggle('ok', n === ps.length); };
    const lista = el('ul', { class: 'md-pz' }, ps.map((z) => {
      const caja = el('input', { type: 'checkbox', checked: !!z.hecho_en, disabled: !editar || z.cert, 'aria-label': `${corto(z.marca)} ${verbo}` });
      caja.onchange = async () => {
        caja.disabled = true;
        try {
          await api('POST', `/api/tareas/${t.tarea_id}/piezas/${z.id}/hecho`, { hecho: caja.checked });
          z.hecho_en = caja.checked ? new Date().toISOString() : null; contar();
          toast(caja.checked ? `${corto(z.marca)}: ${verbo}` : `${corto(z.marca)} desmarcada`);
        } catch (e) { toast(e.message, true); caja.checked = !caja.checked; }
        caja.disabled = !editar || z.cert;
      };
      // 📷 foto del tramo (queda en la pieza: sale en su ficha, en el dossier y en el parte)
      const nf = el('span', { class: 'md-pz-m' }, z.fotos ? ` 📷${z.fotos}` : '');
      const archivo = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, multiple: true, onchange: async () => {
        try {
          const ids = []; for (const f of archivo.files) ids.push(await window.s360.subirArchivo(f));
          await api('POST', `/api/piezas/${z.id}/nota`, { archivos: ids, nota: `${t.tarea_codigo || t.orden_codigo} ${t.tarea}` });
          z.fotos = (z.fotos || 0) + ids.length; nf.textContent = ` 📷${z.fotos}`; toast(`Foto de ${corto(z.marca)} guardada`);
        } catch (e) { toast(e.message, true); }
        archivo.value = '';
      } });
      return el('li', {}, el('label', {}, caja, el('b', {}, corto(z.marca)), z.ubicacion ? ` ${z.ubicacion}` : '',
        z.medida ? el('span', { class: 'md-pz-m' }, ` · ${String(z.medida).replace('.', ',')} ${z.unidad || ''}`) : null,
        z.cert ? el('span', { class: 'md-pz-m' }, ' · certificada') : null, nf),
        editar ? el('button', { type: 'button', class: 'md-pz-foto', 'aria-label': `Foto de ${corto(z.marca)}`, onclick: () => archivo.click() }, '📷') : null, archivo);
    }));
    contar();
    return el('details', { class: 'md-piezas', open: ps.some((z) => !z.hecho_en) && t.tarea_estado !== 'hecha' },
      el('summary', {}, `${ico} Piezas de esta tarea · marca las que quedan ${verbo === 'planos hechos' ? 'con planos' : verbo + 's'} `, cuenta), lista);
  }

  function tarjeta(t) {
    const x = t.declaracion;
    const cerrado = !!t.cierre;
    const editar = puede() && !cerrado;
    const est = x?.estado || null;
    const guardar = (cambios) => declarar(t, { estado: est, desde: x?.desde, hasta: x?.hasta, terminada: x?.terminada, motivo: x?.motivo, notas: x?.notas, ...cambios });

    const boton = (valor, txt, clase) => el('button', {
      type: 'button', class: `md-est ${clase}${est === valor ? ' activo' : ''}`, 'aria-pressed': est === valor ? 'true' : 'false', disabled: !editar,
      onclick: async () => {
        // planos: hay que haber visto la revisión vigente
        if (valor !== 'no' && window.midiaPlanos && !window.midiaPlanos.exigir(t)) return;
        // material: escaneado lo que se ha usado (aviso en rojo, o bloqueo, según ⚙ Ajustes › Inventario)
        if (valor === 'hecho' && window.midiaInv && !(await window.midiaInv.exigirUso(t))) return;
        if (valor === 'parcial') return guardar({ estado: 'parcial', desde: x?.estado === 'parcial' ? x.desde : t.desde, hasta: x?.estado === 'parcial' ? x.hasta : t.hasta });
        if (valor === 'no') { estado.abiertos.add(t.id); return pintarNo(t); }
        return guardar({ estado: 'hecho', desde: undefined, hasta: undefined, motivo: null });
      },
    }, txt);

    const card = el('article', { class: `md-tramo${cerrado ? ' cerrado' : ''}${est ? ` e-${est}` : estado.d.fecha > estado.d.hoy ? '' : ' pendiente'}`, style: `--c:${t.color || 'var(--azul)'}`, 'data-tramo': t.id },
      el('div', { class: 'md-t-cab' },
        el('span', { class: 'md-t-hora' }, `${hhmm(t.desde)}–${hhmm(t.hasta)}`),
        el('span', { class: 'md-t-area' }, t.area || '')),
      el('div', { class: 'md-t-tarea' }, el('b', {}, t.orden_codigo), ` ${t.tarea}`),
      t.alias || t.partida || t.orden_titulo ? el('div', { class: 'md-t-obra' }, t.alias ? el('b', {}, `🏗 ${t.alias}`) : null,
        t.partida || t.orden_titulo ? `${t.alias ? ' · ' : ''}${t.partida || t.orden_titulo}` : null) : null,
      t.listo && !t.listo.ok ? el('ul', { class: 'lst-q' }, t.listo.items.filter((x) => !x.ok).map((x) => el('li', { class: 'no' }, x.texto))) : null,
      window.midiaPlanos?.boton(t),
      t.horas_extra && t.horas_extra.estado !== 'rechazada' ? el('div', { class: `md-t-extra ${t.horas_extra.estado}` },
        t.horas_extra.estado === 'autorizada' ? `⏱ ${hhmm(t.horas_extra.desde)}–${hhmm(t.horas_extra.hasta)} horas extra autorizadas`
          : `⏳ ${hhmm(t.horas_extra.desde)}–${hhmm(t.horas_extra.hasta)} horas extra pendientes de autorizar`) : null,
      t.companeros.length || otrosEquipos(t).length ? el('div', { class: 'md-t-con' },
        t.companeros.length ? `con ${t.companeros.join(', ')}` : null,
        otrosEquipos(t).length ? el('span', {}, `${t.companeros.length ? ' · ' : ''}${otrosEquipos(t).join(', ')}`) : null) : null,
      bloqueLlevar(t, estado.d.fecha),
      estado.d.fecha > estado.d.hoy ? null : bloquePiezas(t, editar),
      t.tarea_notas ? el('details', { class: 'md-t-notas' }, el('summary', {}, 'Notas de la tarea'), el('p', {}, t.tarea_notas)) : null,
      cerrado ? el('p', { class: 'md-ok' }, '✔ Confirmado por el encargado') : null,
      estado.d.fecha === estado.d.hoy ? el('button', { type: 'button', class: 'md-inc-link', onclick: () => window.midiaMas.incidencia(t.id) }, '＋ Capturar algo de este trabajo') : null,
      // compra local para esta tarea (solo roles con permiso para pedirlas)
      estado.pedirCompras && t.tarea_estado !== 'hecha' ? el('button', { type: 'button', class: 'md-inc-link md-cl-link',
        onclick: () => window.midiaCompras?.pedirPara({ id: t.tarea_id, codigo: t.tarea_codigo || t.orden_codigo, nombre: t.tarea }) }, '🛒 Compra local para esta tarea') : null,
      estado.d.fecha > estado.d.hoy ? null : el('div', { class: 'md-botones', role: 'group', 'aria-label': 'Cómo fue' },
        boton('hecho', '✓ Hecho', 'ok'), boton('parcial', '◐ En parte', 'parcial'), boton('no', '✗ No', 'no')),
      el('div', { class: 'md-detalle' }));
    const det = card.querySelector('.md-detalle');

    if (est === 'parcial') {
      det.append(el('div', { class: 'md-horas' },
        el('label', {}, 'De ', el('input', { type: 'time', step: 900, value: hhmm(x.desde), disabled: !editar, onchange: (ev) => ev.target.value && guardar({ desde: deHora(ev.target.value) }) })),
        el('label', {}, 'a ', el('input', { type: 'time', step: 900, value: hhmm(x.hasta), disabled: !editar, onchange: (ev) => ev.target.value && guardar({ hasta: deHora(ev.target.value) }) }))));
    }
    if (est === 'hecho' || est === 'parcial') {
      det.append(el('div', { class: 'md-terminada' },
        el('span', {}, '¿Queda terminada la tarea?', (t.piezas || []).length ? el('small', { class: 'md-pz-m' }, (t.piezas || []).every((z) => z.hecho_en) ? ' (todas las piezas marcadas)' : ' (al terminarla se marcan las piezas que falten)') : null),
        el('div', { class: 'md-sino' },
          el('button', { type: 'button', class: `md-si${x.terminada === true ? ' activo' : ''}`, 'aria-pressed': x.terminada === true ? 'true' : 'false', disabled: !editar, onclick: () => guardar({ terminada: true }) }, 'Sí, terminada'),
          el('button', { type: 'button', class: `md-si${x.terminada === false ? ' activo' : ''}`, 'aria-pressed': x.terminada === false ? 'true' : 'false', disabled: !editar, onclick: () => guardar({ terminada: false }) }, 'No, sigue'))));
    }
    if (est === 'no' || (est === null && estado.abiertos.has(t.id))) det.append(selectorMotivo(t, x, editar, guardar, true));
    if (est === 'parcial') det.append(selectorMotivo(t, x, editar, guardar, false));
    if (est) {
      det.append(el('input', {
        class: 'md-nota', maxlength: 500, placeholder: 'Nota para el encargado (opcional)', value: x.notas || '', disabled: !editar, 'aria-label': 'Nota',
        onchange: (ev) => guardar({ notas: ev.target.value }),
      }));
    }
    return card;
  }

  function selectorMotivo(t, x, editar, guardar, obligatorio) {
    const d = estado.d;
    return el('label', { class: 'md-motivo' }, obligatorio ? '¿Por qué no se hizo?' : '¿Por qué? (opcional)',
      el('select', {
        disabled: !editar,
        onchange: (ev) => {
          if (!ev.target.value) return;
          if (obligatorio) guardar({ estado: 'no', motivo: ev.target.value, terminada: null });
          else guardar({ motivo: ev.target.value });
        },
      }, el('option', { value: '' }, 'Elige…'),
      Object.entries(d.motivos).map(([k, v]) => el('option', { value: k, selected: x?.motivo === k }, v))));
  }

  // «✗ No» necesita el motivo antes de guardarse
  function pintarNo(t) {
    pintar();
    document.querySelector(`[data-tramo="${t.id}"] .md-motivo select`)?.focus();
  }

  async function declarar(t, datos) {
    try {
      const cuerpo = { estado: datos.estado, terminada: datos.terminada ?? null, motivo: datos.motivo || null, notas: datos.notas || null };
      if (datos.estado === 'parcial') { cuerpo.desde = datos.desde; cuerpo.hasta = datos.hasta; }
      await api('PUT', `/api/mi-dia/tramos/${t.id}`, cuerpo);
      estado.abiertos.delete(t.id);
      await cargar();
    } catch (e) { toast(e.message, true); await cargar(); }
  }

  /* ---------- trabajo no planificado ---------- */
  function prepararExtra() {
    const f = $('#form-extra');
    $('#extra-abrir').onclick = () => {
      const d = estado.d;
      const mias = d.tareas.filter((t) => t.mias), otras = d.tareas.filter((t) => !t.mias);
      const opt = (t) => el('option', { value: t.id }, `${t.orden_codigo} · ${t.nombre}`);
      f.tarea_id.replaceChildren(el('option', { value: '' }, '¿En qué tarea?'),
        mias.length ? el('optgroup', { label: 'Mis tareas' }, mias.map(opt)) : null,
        otras.length ? el('optgroup', { label: 'Otras' }, otras.map(opt)) : null);
      f.motivo.replaceChildren(el('option', { value: '' }, '¿Qué hiciste?'), ...Object.entries(d.no_productivo).map(([k, v]) => el('option', { value: k }, v)));
      const fin = d.tramos.reduce((m, t) => Math.max(m, t.hasta), 0) || 15;
      f.desde.value = hhmm(Math.min(fin, 22)); f.hasta.value = hhmm(Math.min(fin + 1, 23));
      f.hidden = false; $('#extra-abrir').hidden = true;
      f.tarea_id.focus();
    };
    $('#extra-cancelar').onclick = () => { f.hidden = true; f.reset(); $('#extra-abrir').hidden = !puede(); };
    f.addEventListener('change', (ev) => {
      if (ev.target.name !== 'tipo') return;
      const np = f.tipo.value === 'no_productivo';
      f.tarea_id.hidden = np; f.motivo.hidden = !np;
    });
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        await api('POST', '/api/mi-dia/extra', {
          fecha: estado.fecha, tipo: f.tipo.value, tarea_id: Number(f.tarea_id.value) || null, motivo: f.motivo.value || null,
          desde: deHora(f.desde.value), hasta: deHora(f.hasta.value), notas: f.notas.value,
        });
        f.reset(); f.hidden = true; f.tarea_id.hidden = false; f.motivo.hidden = true;
        toast('Añadido');
        await cargar();
      } catch (e) { toast(e.message, true); }
    };
  }

  async function quitarExtra(x) {
    try { await api('DELETE', `/api/mi-dia/extra/${x.id}`); await cargar(); } catch (e) { toast(e.message, true); }
  }

  /* ---------- enviar ---------- */
  async function enviar() {
    try {
      await api('POST', '/api/mi-dia/enviar', { fecha: estado.fecha });
      if (estado.d.comun) {
        // en la tablet común se sale sola para el siguiente
        document.body.replaceChildren(el('main', { class: 'md-gracias' }, el('p', {}, '✔ Enviado'), el('p', { class: 'ayuda' }, 'Gracias. Cerrando…')));
        setTimeout(salir, 1800);
        return;
      }
      toast('Enviado al encargado');
      await cargar();
    } catch (e) { toast(e.message, true); }
  }

  async function init() {
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360Tema?.deCuenta(yo);
    estado.yo = yo;
    // sin ficha de operario (oficina, Dirección…): en el móvil, solo lo suyo (supervisar, autorizar, recibir, capturar)
    estado.oficina = !((yo.permisos || []).includes('mi_dia') && yo.recurso_id);
    $('#salir').onclick = salir;
    if (estado.oficina) {
      document.body.classList.add('md-oficina');
      $('#md-nombre').textContent = yo.nombre;
      $('#v-dia').replaceChildren($('#instalar'), $('#activar-avisos'), $('#md-pend'));
    }
    estado.pedirCompras = (yo.permisos || []).some((k) => ['pedir_compras_locales', 'autorizar_compras_locales'].includes(k));
    // quien tiene otro rol además (Logística, Operaciones…) vuelve a sus pantallas desde aquí
    const otros = (yo.permisos || []).filter((k) => k !== 'mi_dia');
    if (otros.length) {
      if (otros.every((k) => ['asignar_equipo', 'ver_obras'].includes(k))) estado.misPantallas = null;
      else estado.misPantallas = otros.includes('planificar') ? '/' : otros.some((k) => ['logistica', 'compras', 'escandallo'].includes(k)) ? '/logistica.html' : '/proyectos.html';
    }
    window.s360pwa?.boton($('#instalar'));
    const fq = new URLSearchParams(location.search).get('fecha');
    if (/^\d{4}-\d{2}-\d{2}$/.test(fq || '')) estado.fecha = fq;
    if (!estado.oficina) {
    $('#dia-ant').onclick = () => { estado.fecha = sumarDias(estado.fecha, -1); cargar().catch((e) => toast(e.message, true)); };
    $('#dia-sig').onclick = () => { estado.fecha = sumarDias(estado.fecha, 1); cargar().catch((e) => toast(e.message, true)); };
    $('#enviar').onclick = enviar;
    prepararExtra();
    }
    window.midiaInv?.iniciar({ toast, dia: () => (estado.oficina ? null : estado.d), permisos: yo.permisos || [], alUsar: () => cargar().catch(() => {}) });
    const btnEsc = $('#md-escanear'); if (btnEsc) btnEsc.onclick = () => window.midiaInv?.leer();
    window.midiaPlanos?.iniciar({ repintar: () => { if (estado.d?.tramos) pintar(); window.midiaNav?.pintarHoy(); }, toast });
    window.midiaMas.iniciar({
      irADia: (f) => { estado.fecha = f; cargar().catch((e) => toast(e.message, true)); },
      recargarDia: () => cargar().catch(() => {}),
    });
    if (!estado.oficina) await cargar(); else estado.d = { comun: false };
    const logistica = (yo.permisos || []).includes('logistica');
    const usaIA = !estado.d.comun && (yo.permisos || []).some((k) => k === 'ia' || k === 'usuarios');
    if (usaIA) window.s360chat?.prepararMovil(yo.nombre);
    await window.midiaMenu?.iniciar({ comun: !!estado.d.comun, oficina: estado.oficina });
    await window.midiaSuper?.iniciar(yo.permisos);
    const p = yo.permisos || [];
    const equipo = !estado.d.comun && (p.includes('planificar') || p.includes('asignar_equipo'));
    await window.midiaEquipo?.iniciar({ equipo, ops: p.includes('planificar') });
    const obras = !estado.d.comun && ['ver_obras', 'proyectos', 'planificar', 'asignar_equipo'].some((k) => p.includes(k));
    await window.midiaObras?.iniciar({ obras });
    await window.midiaCarga?.iniciar({ logistica: !estado.d.comun && p.includes('logistica') });
    const comprar = !estado.d.comun && ['compras', 'aprobar_compras'].some((k) => p.includes(k));
    await window.midiaComprar?.iniciar({ activo: comprar, autorizar: () => window.midiaNav?.filasAutorizar() || [], fila: (f) => window.midiaNav.fila(f) });
    await window.midiaNav?.iniciar({
      nombre: yo.nombre, oficina: estado.oficina, comun: !!estado.d.comun, logistica, compras: estado.pedirCompras, mostrador: !estado.d.comun && p.includes('mostrador'),
      autoriza: p.includes('autorizar_compras_locales'), miDia: p.includes('mi_dia'), leads: p.includes('presupuestos'), equipo, ops: p.includes('planificar'), obras, comprar, tecnico: p.includes('escandallo'),
      misRoles: estado.d.comun ? [] : yo.mis_roles || [], permisosMas: yo.permisos_mas || [],
      ia: usaIA && !!window.s360chat, misPantallas: estado.d.comun ? null : estado.misPantallas || null, dia: () => (estado.oficina ? null : estado.d),
    });
    // enlaces de los avisos: /mi-dia.html?vista=compras
    const vq = new URLSearchParams(location.search).get('vista');
    const cq = new URLSearchParams(location.search).get('codigo');
    if (cq) window.midiaInv?.abrirCodigo(cq).catch((e) => toast(e.message, true));
    if (vq === 'inventario') window.midiaInv?.porCompletar();
    if (vq === 'recibir') window.midiaNav?.recibir('envios');
    else if (vq === 'stock') window.midiaStock?.ver('recibir', true);
    else if (['compras', 'capturar', 'vac', 'avisar', 'mes', 'parte', 'aprobar', 'donde', 'gestionar', 'yo', 'perfil', 'pendientes', 'estado', 'equipo', 'whatsapp', 'equipo-cambios', 'obras', 'carga', 'almacen', 'comprar'].includes(vq)) window.midiaMas.mostrar(vq);
    // ayuda: novedades y recorrido de la primera vez (el «?» está en el menú)
    window.s360ayuda?.iniciar({ sinBoton: true, sinPista: estado.oficina, permisos: yo.permisos || [] }).catch(() => {});
    if (estado.d.comun) vigilarInactividad();
    // avisos al móvil: solo en el móvil de cada uno (en la tablet común no tiene sentido)
    if (!estado.d.comun) {
      window.s360pwa?.avisos($('#activar-avisos'));
      window.s360pwa?.renovar();
    }
    // si el encargado confirma o cambia el plan (o aprueba algo), se ve al momento
    window.s360.alCambiar(() => Promise.all([cargar(), window.midiaMas.recargar()]));
  }
  init();
})();
