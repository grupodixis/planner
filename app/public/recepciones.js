/* 📜 Recepción de obra y certificados de buena ejecución: la lista de obras terminadas y, por proyecto, los datos,
   los subgrupos, los documentos (borrador, firmado, revisión de la IA) y el envío para firmar. */
(() => {
  'use strict';
  const { api, aviso } = window.s360;
  const el = (t, a = {}, ...h) => {
    const n = document.createElement(t);
    for (const [k, v] of Object.entries(a || {})) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['disabled', 'hidden', 'checked', 'selected'].includes(k)) n[k] = !!v; else if (k === 'value') n.value = v ?? ''; else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const x of h.flat(Infinity)) if (x != null && x !== false) n.append(x);
    return n;
  };
  const eur = (v) => `${Number(v || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
  const fecha = (f) => (f ? new Date(String(f).length > 10 ? f : `${f}T12:00:00`).toLocaleDateString('es-ES') : '');
  const EST = { sin_empezar: ['Sin empezar', 'rcb-gris'], borrador: ['Preparando', 'rcb-azul'], enviada: ['Enviada a firmar', 'rcb-ambar'], revisar: ['Por revisar', 'rcb-ambar'], completa: ['✔ Completa', 'rcb-verde'] };
  const DEST = { falta: ['Falta', 'rcb-gris'], leyendo: ['La IA lo revisa…', 'rcb-azul'], revisar: ['Revísalo tú', 'rcb-ambar'], faltas: ['Le falta algo', 'rcb-rojo'], ok: ['✔ Vale', 'rcb-verde'] };
  let caja = null; let L = null; let R = null; let sondeo = null;
  const chip = ([t, c]) => el('span', { class: `rcb-chip ${c}` }, t);

  async function cargarLista() {
    L = await api('GET', '/api/recepciones');
    pintarLista();
  }
  function pintarLista() {
    const sel = new URLSearchParams(location.search).get('p');
    const izq = caja.querySelector('.rcb-izq');
    izq.replaceChildren(
      el('h2', {}, '📜 Recepción de obra'),
      el('p', { class: 'ayuda' }, 'Obras terminadas: cada una necesita su acta de recepción y un certificado de buena ejecución por subgrupo, firmados. Sin ellos la obra no cuenta para la clasificación.'),
      L.lista.length ? el('div', { class: 'rcb-lista' }, L.lista.map((x) => el('button', { type: 'button', class: `rcb-item ${String(x.id) === sel ? 'sel' : ''}`, onclick: () => abrir(x.id) },
        el('div', { class: 'rcb-item-t' }, el('b', {}, x.alias), chip(EST[x.estado] || [x.estado, 'rcb-gris'])),
        el('small', { class: 'ayuda' }, [x.codigo, x.cliente, x.responsable].filter(Boolean).join(' · '), x.proyecto_estado !== 'activo' ? ' · cerrado' : '')))) : el('p', { class: 'ayuda' }, 'Ninguna obra terminada todavía.'),
      el('div', { class: 'rcb-modelos' },
        el('b', {}, '📄 Ver el formato de los documentos'),
        el('small', { class: 'ayuda' }, 'Con datos de ejemplo. Se abren en otra pestaña.'),
        ...[['', 'Contrato directo'], ['subcontrata', 'Como subcontrata']].map(([m, t]) => el('div', { class: 'rcb-mod-fila' }, el('span', {}, t),
          ...[['acta', 'Acta de recepción'], ['cert:C-9', 'Certificado C-9'], ['cert:C-3', 'Certificado C-3']].map(([c, n]) =>
            el('a', { class: 'rcb-mod-a', target: '_blank', rel: 'noopener', href: `/api/recepciones-modelo/${encodeURIComponent(c)}${m ? `?modalidad=${m}` : ''}` }, n))))),
      el('details', { class: 'rcb-aj' }, el('summary', { class: 'ayuda' }, '⚙ Recordatorios'),
        el('label', {}, el('input', { type: 'checkbox', checked: L.ajustes.recordar, onchange: guardarAj }), ' Recordar solo a quien firma si no ha subido los documentos'),
        el('div', {}, 'Cada ', el('input', { type: 'number', min: 2, max: 60, value: L.ajustes.cada_dias, class: 'rcb-num', 'data-k': 'cada_dias', onchange: guardarAj }), ' días, como mucho ',
          el('input', { type: 'number', min: 1, max: 10, value: L.ajustes.max, class: 'rcb-num', 'data-k': 'max', onchange: guardarAj }), ' veces')));
  }
  async function guardarAj() {
    const d = caja.querySelector('.rcb-aj');
    try { L.ajustes = await api('PUT', '/api/recepciones-ajustes', { recordar: d.querySelector('input[type=checkbox]').checked, cada_dias: d.querySelector('[data-k=cada_dias]').value, max: d.querySelector('[data-k=max]').value }); aviso('Guardado'); } catch (e) { aviso(e.message); }
  }

  async function abrir(pid) {
    clearTimeout(sondeo);
    history.replaceState(null, '', `/recepciones.html?p=${pid}`);
    try { R = await api('GET', `/api/recepciones/proyecto/${pid}`); } catch (e) { aviso(e.message); return; }
    pintarLista(); pintar();
    if (R.documentos.some((d) => d.estado === 'leyendo') || R.ia_subgrupos) sondeo = setTimeout(() => abrir(pid), 5000);
  }
  const put = async (b) => { try { R = await api('PUT', `/api/recepciones/${R.id}`, b); pintar(); aviso('Guardado'); cargarLista(); } catch (e) { aviso(e.message); } };
  const campo = (lbl, valor, guardar, o = {}) => el('label', { class: `rcb-campo ${o.ancho ? 'ancho' : ''}` }, el('span', {}, lbl),
    o.area ? el('textarea', { rows: o.rows || 3, value: valor || '', placeholder: o.ph || '', onchange: (ev) => guardar(ev.target.value) })
      : el('input', { type: o.tipo || 'text', value: valor ? String(valor).slice(0, o.tipo === 'date' ? 10 : 600) : '', placeholder: o.ph || '', onchange: (ev) => guardar(ev.target.value) }));

  function pintar() {
    const der = caja.querySelector('.rcb-der');
    if (!R) { der.replaceChildren(el('p', { class: 'ayuda rcb-vacio' }, 'Elige una obra de la lista.')); return; }
    const c = R.calculo; const sub = R.modalidad === 'subcontrata'; const fm = R.firmante || {}; const vb = R.vb || {};
    const docs = R.documentos;
    der.replaceChildren(...[
      el('div', { class: 'rcb-cab' }, el('div', {}, el('h2', {}, R.proyecto.alias || R.proyecto.nombre), el('small', { class: 'ayuda' }, [R.proyecto.codigo, R.proyecto.cliente, R.proyecto.obra].filter(Boolean).join(' · '))),
        chip(EST[R.estado] || [R.estado, 'rcb-gris'])),
      !c.terminada ? el('p', { class: 'rcb-aviso' }, 'Este proyecto aún tiene tareas sin terminar: puedes prepararlo, pero el acta se firma al acabar.') : null,
      R.faltan_datos.length ? el('p', { class: 'rcb-aviso' }, `Para que el certificado valga falta: ${R.faltan_datos.join(', ')}. Lo puede completar quien firma desde su enlace.`) : null,

      el('section', { class: 'rcb-sec' }, el('h3', {}, '1 · Quién firma'),
        el('div', { class: 'rcb-modo' },
          el('label', {}, el('input', { type: 'radio', name: 'modo', checked: !sub, onchange: () => put({ modalidad: 'principal' }) }), ' Somos el contratista: firma el ', el('b', {}, 'director de las obras'), ' con el visto bueno de la entidad contratante'),
          el('label', {}, el('input', { type: 'radio', name: 'modo', checked: sub, onchange: () => put({ modalidad: 'subcontrata' }) }), ' Somos subcontrata: firma el ', el('b', {}, 'técnico titulado del contratista principal'), ' con su visto bueno')),
        el('div', { class: 'rcb-grid' },
          sub ? campo('Contratista principal', R.contratista, (v) => put({ contratista: v })) : null,
          campo(sub ? 'Técnico del contratista (nombre)' : 'Director de las obras (nombre)', fm.nombre, (v) => put({ firmante: { nombre: v } })),
          campo('Titulación', fm.titulacion, (v) => put({ firmante: { titulacion: v } }), { ph: 'Arquitecto, Ingeniero, Arquitecto técnico…' }),
          campo('Nº de colegiado', fm.colegiado, (v) => put({ firmante: { colegiado: v } })),
          campo('Colegio', fm.colegio, (v) => put({ firmante: { colegio: v } }), { ph: 'Colegio Oficial de… de Illes Balears' }),
          campo('Cargo y organismo (si es de una administración)', fm.cargo, (v) => put({ firmante: { cargo: v } })),
          campo('Visto bueno: nombre', vb.nombre, (v) => put({ vb: { nombre: v } })),
          campo('Visto bueno: cargo', vb.cargo, (v) => put({ vb: { cargo: v } })),
          campo('Visto bueno: entidad', vb.entidad, (v) => put({ vb: { entidad: v } })),
          campo('Visto bueno: NIF / DNI', vb.nif, (v) => put({ vb: { nif: v } })))),

      el('section', { class: 'rcb-sec' }, el('h3', {}, '2 · La obra'),
        el('div', { class: 'rcb-grid' },
          campo('Obra (título completo)', R.obra_titulo, (v) => put({ obra_titulo: v }), { ancho: true }),
          campo('Situación (dirección, municipio, provincia)', R.lugar, (v) => put({ lugar: v }), { ancho: true }),
          campo('Entidad contratante / propiedad', R.entidad, (v) => put({ entidad: v })),
          campo('NIF de la entidad', R.entidad_nif, (v) => put({ entidad_nif: v })),
          campo('Referencia / contrato', R.referencia, (v) => put({ referencia: v })),
          campo('Inicio de los trabajos', R.fecha_inicio, (v) => put({ fecha_inicio: v }), { tipo: 'date' }),
          campo('Terminación', R.fecha_fin, (v) => put({ fecha_fin: v }), { tipo: 'date' }),
          campo('Fecha de recepción', R.fecha_recepcion, (v) => put({ fecha_recepcion: v }), { tipo: 'date' }),
          campo('Garantía (meses)', R.garantia_meses, (v) => put({ garantia_meses: v }), { tipo: 'number' })),
        el('div', { class: 'rcb-modo' },
          el('label', {}, el('input', { type: 'radio', name: 'conf', checked: R.conforme, onchange: () => put({ conforme: true }) }), ' Se recibe de conformidad'),
          el('label', {}, el('input', { type: 'radio', name: 'conf', checked: !R.conforme, onchange: () => put({ conforme: false }) }), ' Con reservas')),
        !R.conforme ? el('div', { class: 'rcb-grid' }, campo('Reservas', R.reservas, (v) => put({ reservas: v }), { area: true, ancho: true }), campo('Plazo para subsanar', R.reservas_plazo, (v) => put({ reservas_plazo: v }), { ph: '15 días' })) : null),

      el('section', { class: 'rcb-sec' }, el('h3', {}, '3 · Importes y subgrupos de clasificación'),
        el('p', { class: 'ayuda' }, c.fuente === 'certificaciones' ? 'Importes ejecutados (IVA excluido) sacados de las certificaciones aprobadas, por año.' : '⚠ Sin certificaciones aprobadas: se usa el importe contratado de cada partida. Lo correcto es certificar antes de firmar.'),
        el('div', { class: 'rcb-envio' },
          el('small', { class: 'ayuda' }, 'Todo lo ejecutado se presenta en el subgrupo que le corresponde, sea cual sea; una partida puede repartirse entre varios. ',
            R.ia_subgrupos ? '🤖 La IA está proponiendo los subgrupos…' : c.por_confirmar ? `${c.por_confirmar} partida(s) por confirmar.` : '✔ Todo confirmado.'),
          el('button', { type: 'button', class: 'ghost mini', title: 'La IA vuelve a proponer los subgrupos de lo que no está confirmado', onclick: async () => { aviso('La IA lo está mirando…'); try { R = await api('POST', `/api/recepciones/${R.id}/proponer-subgrupos`); pintar(); } catch (e) { aviso(e.message); } } }, '🤖 Proponer otra vez')),
        el('table', { class: 'rcb-tab' }, el('thead', {}, el('tr', {}, el('th', {}, 'Partida'), el('th', { class: 'n' }, 'Importe'), el('th', {}, 'Subgrupos'))),
          el('tbody', {}, c.filas.map((f) => filaSg(f))),
          el('tfoot', {}, el('tr', {}, el('td', {}, el('b', {}, 'Total ejecutado')), el('td', { class: 'n' }, el('b', {}, eur(c.total))), el('td', { class: 'ayuda' }, Object.entries(c.por_anio).map(([a, v]) => `${a}: ${eur(v)}`).join(' · '))))),
        c.grupos.length ? el('p', { class: 'ayuda' }, 'Certificados que salen: ', c.grupos.map((g) => `${g.subgrupo} ${g.nombre} (${eur(g.importe)})`).join(' · ')) : null,
        c.grupos.map((g) => el('div', { class: 'rcb-grupo' }, el('b', {}, `${g.subgrupo} ${g.nombre} · ${eur(g.importe)}`),
          campo('Naturaleza y dimensiones principales (punto 3º del certificado): qué se hizo, materiales, medidas, cantidades', (R.naturaleza || {})[g.subgrupo], (v) => put({ naturaleza: { [g.subgrupo]: v } }), { area: true, rows: 3, ancho: true, ph: `Si lo dejas vacío: ${(R.naturaleza_propuesta || {})[g.subgrupo] || ''}` })))),

      el('section', { class: 'rcb-sec' }, el('h3', {}, '4 · Documentos'),
        el('table', { class: 'rcb-tab rcb-docs' }, el('tbody', {}, docs.map((d) => el('tr', {},
          el('td', {}, el('b', {}, d.nombre), d.faltan.length && d.estado !== 'ok' ? el('ul', { class: 'rcb-faltan' }, d.faltan.map((x) => el('li', {}, x))) : null,
            d.ok_manual ? el('small', { class: 'ayuda' }, ' · dado por bueno a mano') : null),
          el('td', {}, chip(DEST[d.estado] || [d.estado, 'rcb-gris'])),
          el('td', { class: 'rcb-acc' },
            el('a', { href: `/api/recepciones/${R.id}/pdf/${encodeURIComponent(d.clave)}`, target: '_blank', rel: 'noopener', class: 'boton ghost mini' }, '📄 Borrador'),
            d.archivo_id ? el('a', { href: `/api/recepciones/${R.id}/archivo/${encodeURIComponent(d.clave)}`, target: '_blank', rel: 'noopener', class: 'boton ghost mini' }, '👁 Firmado') : null,
            el('button', { type: 'button', class: 'ghost mini', onclick: () => subir(d.clave) }, d.archivo_id ? '⬆ Sustituir' : '⬆ Subir firmado'),
            d.archivo_id && d.estado !== 'ok' ? el('button', { type: 'button', class: 'ghost mini', title: 'Si lo has comprobado tú y está bien', onclick: () => docAccion(d.clave, 'bueno') }, '✔ Dar por bueno') : null,
            d.archivo_id ? el('button', { type: 'button', class: 'ghost mini', onclick: () => docAccion(d.clave, 'revisar') }, '🤖 Revisar otra vez') : null)))))),

      el('section', { class: 'rcb-sec' }, el('h3', {}, '5 · Enviar para firmar'),
        el('p', { class: 'ayuda' }, 'Le llega un correo con los documentos que faltan y un enlace donde completa sus datos (los documentos se regeneran con ellos) y sube los firmados. La IA revisa cada uno.'),
        el('div', { class: 'rcb-grid' },
          campo('Correo de quien firma', R.para, (v) => put({ para: v }), { tipo: 'email' }),
          campo('Copia a (opcional)', R.cc, (v) => put({ cc: v }))),
        el('div', { class: 'rcb-envio' },
          el('button', { type: 'button', class: 'primario', onclick: () => enviar(false) }, R.enviada_en ? '✉ Enviar otra vez' : '✉ Enviar para firmar'),
          R.enviada_en ? el('button', { type: 'button', class: 'ghost', onclick: () => enviar(true) }, '🔔 Recordar') : null,
          R.enlace ? el('button', { type: 'button', class: 'ghost', onclick: async () => { try { await navigator.clipboard.writeText(R.enlace); aviso('Enlace copiado'); } catch { prompt('Enlace de quien firma', R.enlace); } } }, '🔗 Copiar su enlace') : null,
          el('small', { class: 'ayuda' }, R.enviada_en ? `Enviado el ${fecha(R.enviada_en)}${R.recordatorios ? ` · ${R.recordatorios} recordatorio(s)` : ''}${R.vista_en ? ` · lo abrió el ${fecha(R.vista_en)}` : ''}` : ''))),
    ].filter(Boolean));
  }
  const ORIGEN = { confirmado: ['✔ confirmado', 'rcb-verde'], ia: ['🤖 propuesto por la IA', 'rcb-azul'], palabras: ['propuesto', 'rcb-gris'], propuesto: ['propuesto', 'rcb-gris'], sin: ['sin asignar', 'rcb-rojo'] };
  const opcionesSg = (sel) => Object.entries(R.grupos_nombres).map(([g, n]) => el('optgroup', { label: `${g} · ${n}` },
    Object.entries(R.subgrupos).filter(([k]) => k[0] === g).map(([k, v]) => el('option', { value: k, selected: k === sel }, `${k} ${v}`))));
  const guardarSg = async (id, b) => { try { R = await api('PUT', `/api/recepciones/partidas/${id}/subgrupo`, b); pintar(); aviso('Guardado'); } catch (e) { aviso(e.message); } };
  function filaSg(f) {
    const ed = el('div', { class: 'rcb-rep', hidden: true });
    const filas = el('div', {});
    const linea = (sg = '', pct = 100) => {
      const n = el('div', { class: 'rcb-rep-f' }, el('select', {}, el('option', { value: '' }, '— subgrupo —'), opcionesSg(sg)),
        el('input', { type: 'number', min: 1, max: 100, value: pct, class: 'rcb-num' }), ' %', el('button', { type: 'button', class: 'ghost mini', onclick: () => n.remove() }, '✕'));
      filas.append(n);
    };
    (f.reparto.length ? f.reparto : [{ sg: '', pct: 100 }]).forEach((r) => linea(r.sg, r.pct));
    ed.append(filas, el('div', { class: 'rcb-envio' },
      el('button', { type: 'button', class: 'ghost mini', onclick: () => linea('', 0) }, '＋ subgrupo'),
      el('button', { type: 'button', class: 'mini', onclick: () => {
        const rep = [...filas.children].map((x) => ({ sg: x.querySelector('select').value, pct: Number(x.querySelector('input').value) })).filter((x) => x.sg && x.pct > 0);
        if (!rep.length) { aviso('Elige al menos un subgrupo'); return; }
        const t = rep.reduce((a, x) => a + x.pct, 0);
        if (Math.abs(t - 100) > 0.5 && !confirm(`Los porcentajes suman ${t} %: ¿los ajusto en proporción para que sumen 100?`)) return;
        guardarSg(f.id, { reparto: rep });
      } }, 'Guardar'),
      el('button', { type: 'button', class: 'ghost mini', title: 'Solo suministro u otra cosa que no es obra: no se presenta', onclick: () => guardarSg(f.id, { subgrupo: 'no' }) }, 'No es obra')));
    return el('tr', {},
      el('td', {}, `${f.codigo || ''} ${f.nombre}`, f.suministro ? el('small', { class: 'ayuda' }, ' · solo suministro') : null),
      el('td', { class: 'n' }, eur(f.importe)),
      el('td', {},
        f.no_obra ? el('span', { class: 'ayuda' }, 'No es obra: no se presenta ') : f.reparto.map((r) => el('span', { class: 'rcb-sg', title: R.subgrupos[r.sg] }, `${r.sg} ${R.subgrupos[r.sg]}${r.pct < 100 ? ` · ${String(r.pct).replace('.', ',')} %` : ''}`)),
        el('span', { class: `rcb-chip ${(ORIGEN[f.origen] || ORIGEN.sin)[1]}`, title: f.motivo || '' }, (ORIGEN[f.origen] || ORIGEN.sin)[0]),
        f.motivo && f.origen === 'ia' ? el('div', { class: 'ayuda rcb-motivo' }, f.motivo) : null,
        el('div', { class: 'rcb-envio' },
          f.origen !== 'confirmado' && (f.reparto.length || f.no_obra) ? el('button', { type: 'button', class: 'mini', onclick: () => guardarSg(f.id, { aceptar: true }) }, '✔ Aceptar') : null,
          el('button', { type: 'button', class: 'ghost mini', onclick: () => { ed.hidden = !ed.hidden; } }, '✎ Cambiar')),
        ed));
  }
  async function enviar(recordatorio) {
    if (!R.para) { aviso('Pon antes el correo de quien firma'); return; }
    if (!confirm(`¿${recordatorio ? 'Recordar' : 'Enviar'} a ${R.para} los documentos para firmar?`)) return;
    try { R = await api('POST', `/api/recepciones/${R.id}/enviar`, { recordatorio }); pintar(); aviso('Enviado'); cargarLista(); } catch (e) { aviso(e.message); }
  }
  async function docAccion(clave, accion) {
    try { R = await api('POST', `/api/recepciones/${R.id}/docs/${encodeURIComponent(clave)}`, { accion }); pintar(); cargarLista(); if (accion === 'revisar') abrir(R.proyecto.id); } catch (e) { aviso(e.message); }
  }
  function subir(clave) {
    const inp = el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp' });
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      aviso('Subiendo…');
      const r = await fetch(`/api/recepciones/${R.id}/subir/${encodeURIComponent(clave)}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': f.type, 'X-Nombre': encodeURIComponent(f.name) }, body: f });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { aviso(d.error || 'No se ha podido subir'); return; }
      R = d; pintar(); cargarLista(); aviso('Subido: la IA lo está revisando'); abrir(R.proyecto.id);
    };
    inp.click();
  }

  async function montar(c) {
    caja = c;
    caja.replaceChildren(el('div', { class: 'rcb-split' }, el('aside', { class: 'rcb-izq' }), el('section', { class: 'rcb-der' })));
    try { await cargarLista(); } catch (e) { caja.textContent = e.message; return; }
    const p = new URLSearchParams(location.search).get('p');
    if (p) abrir(Number(p)); else pintar();
  }
  window.Recepciones = { montar };
})();
