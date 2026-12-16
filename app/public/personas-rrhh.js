/* 👥 Personas · pestañas de RRHH del expediente: firmas, EPIs y herramienta, formación, entrevistas, incorporación y salida
   (con las hojas de la gestoría). Lo usa personas.js: window.peRrhh.pintar(tab, caja, d, ctx). */
(() => {
  'use strict';
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v ?? ''; else if (k === 'selected' || k === 'checked') n[k] = !!v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const fecha = (f) => (f ? new Date(`${String(f).slice(0, 10)}T12:00:00`).toLocaleDateString('es-ES') : '—');
  const fh = (t) => (t ? new Date(t).toLocaleString('es-ES', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const panel = (t, ...c) => el('div', { class: 'pe-panel' }, el('b', {}, t), ...c);
  const item = (ic, texto, sub, accion) => el('div', { class: 'pe-item' }, el('span', {}, ic), el('span', {}, texto, sub ? el('br') : null, sub ? el('span', { class: 'sub' }, sub) : null), accion || el('span'));
  const vacio = (t) => el('p', { class: 'pe-vacio' }, t);
  const EPIS = ['Botas de seguridad', 'Guantes de trabajo', 'Gafas de protección', 'Protectores auditivos', 'Casco', 'Chaleco reflectante', 'Ropa de trabajo', 'Chaqueta de agua', 'Pantalla de soldar', 'Guantes de soldador', 'Mandil de soldador', 'Mascarilla FFP2', 'Arnés anticaídas', 'Rodilleras'];
  const HERR = ['Amoladora', 'Taladro de batería', 'Atornillador', 'Remachadora', 'Nivel', 'Metro', 'Llaves', 'Caja de herramientas', 'Teléfono de empresa', 'Llaves de la furgoneta'];
  let cache = { id: null, r: null };

  async function datos(ctx, d, forzar) {
    if (forzar || cache.id !== d.id) cache = { id: d.id, r: await ctx.api('GET', `/api/rrhh/personas/${d.id}`) };
    return cache.r;
  }
  async function pintar(tab, c, d, ctx) {
    c.replaceChildren(vacio('Cargando…'));
    let r; try { r = await datos(ctx, d, true); } catch (e) { c.replaceChildren(vacio(e.message)); return; }
    const recargar = () => pintar(tab, c, d, ctx);
    ({ firmas, formacion, entrevistas, procesos, bajas })[tab](c, d, r, ctx, recargar);
  }

  /* ---------- firmas, EPIs y herramienta ---------- */
  async function firmas(c, d, r, ctx, recargar) {
    const { api, aviso } = ctx;
    let pls = []; try { pls = await api('GET', '/api/rrhh/plantillas'); } catch { /* sin permiso */ }
    const enviar = el('select', {}, el('option', { value: '' }, 'Documento…'), pls.filter((p) => p.activo && !['entrega', 'devolucion'].includes(p.clave)).map((p) => el('option', { value: p.id }, p.nombre)));
    const maquina = el('input', { placeholder: 'Máquina o equipo (para la autorización)', style: 'display:none' });
    enviar.addEventListener('change', () => { maquina.style.display = pls.find((p) => String(p.id) === enviar.value)?.clave === 'autorizacion' ? '' : 'none'; });
    const ESTADO = { pendiente: '⏳ Pendiente', firmado: '✅ Firmado' };
    const lineas = []; const tablaL = el('div', { class: 'pe-lin' });
    const pintaL = () => tablaL.replaceChildren(...lineas.map((l, i) => el('div', { class: 'pe-lin-f' },
      el('input', { list: 'pe-epis', value: l.articulo, placeholder: 'Artículo', oninput: (e) => { l.articulo = e.target.value; } }),
      el('input', { type: 'number', min: 1, value: l.cantidad, style: 'width:70px', oninput: (e) => { l.cantidad = Number(e.target.value) || 1; } }),
      el('input', { value: l.talla || '', placeholder: 'Talla', style: 'width:80px', oninput: (e) => { l.talla = e.target.value; } }),
      el('button', { type: 'button', class: 'ghost mini', onclick: () => { lineas.splice(i, 1); pintaL(); } }, '✕'))));
    const tipoE = el('select', {}, el('option', { value: 'epi' }, 'EPIs'), el('option', { value: 'herramienta' }, 'Herramienta y equipos'));
    const lista = el('datalist', { id: 'pe-epis' }, [...EPIS, ...HERR].map((x) => el('option', { value: x })));
    lineas.push({ articulo: '', cantidad: 1 }); pintaL();
    c.replaceChildren(el('div', { class: 'pe-grid' },
      panel('✍ Documentos para firmar',
        el('p', { class: 'pe-vacio', style: 'margin:0' }, 'Le llegan a su móvil (Hoy › Firmar). Firma con el dedo y el PDF firmado, con fecha, dispositivo y huella del texto, queda en su documentación.'),
        ...(r.firmas.length ? r.firmas.map((f) => item(f.estado === 'firmado' ? '✅' : '⏳', f.titulo, f.estado === 'firmado' ? `firmado ${fh(f.firmado_en)}` : `enviado ${fh(f.enviado_en)}${f.abierto_en ? ' · lo ha abierto' : ' · sin abrir'}`,
          f.estado === 'firmado' ? el('a', { class: 'boton ghost mini', href: `/api/rrhh/firmas/${f.id}/pdf`, target: '_blank' }, 'PDF')
            : el('button', { type: 'button', class: 'ghost mini', onclick: async () => { if (!confirm('¿Anular este documento pendiente?')) return; await api('DELETE', `/api/rrhh/firmas/${f.id}`); recargar(); } }, 'Anular'))) : [vacio('Nada enviado todavía.')]),
        pls.length ? el('div', { class: 'pe-fila' }, enviar, maquina, el('button', { type: 'button', onclick: async () => {
          if (!enviar.value) return aviso('Elige el documento');
          try { await api('POST', `/api/rrhh/personas/${d.id}/firmas`, { plantilla_id: Number(enviar.value), maquina: maquina.value }); aviso('Enviado a su móvil'); recargar(); } catch (e) { aviso(e.message); }
        } }, 'Enviar a firmar')) : null,
        pls.length ? el('a', { href: '/comunicados.html#plantillas', class: 'pe-vacio' }, 'Editar los textos de las plantillas ↗') : null),
      panel('🦺 EPIs y herramienta',
        ...(r.entregas.length ? r.entregas.map((e) => item(e.tipo === 'epi' ? '🦺' : '🧰', `${fecha(e.fecha)} · ${e.lineas.map((l) => `${l.cantidad > 1 ? `${l.cantidad}× ` : ''}${l.articulo}${l.talla ? ` (${l.talla})` : ''}`).join(', ')}`,
          [e.firma_estado === 'firmado' ? 'firmada' : 'falta su firma', e.devuelto_en ? `devuelto ${fecha(e.devuelto_en)}` : null].filter(Boolean).join(' · '),
          e.devuelto_en ? el('span') : el('button', { type: 'button', class: 'ghost mini', onclick: async () => { const n = prompt('Devolución: ¿alguna nota? (estado, lo que falta…)', ''); if (n === null) return; try { await api('POST', `/api/rrhh/entregas/${e.id}/devolver`, { nota: n }); aviso('Devolución registrada: le llega para firmar'); recargar(); } catch (er) { aviso(er.message); } } }, 'Devuelto'))) : [vacio('Sin entregas.')]),
        el('small', { class: 'pe-vacio' }, 'Nueva entrega (se le envía para firmar):'), tipoE, tablaL, lista,
        el('div', { class: 'pe-fila' }, el('button', { type: 'button', class: 'ghost', onclick: () => { lineas.push({ articulo: '', cantidad: 1 }); pintaL(); } }, '+ Línea'),
          el('button', { type: 'button', onclick: async () => {
            try { await api('POST', `/api/rrhh/personas/${d.id}/entregas`, { tipo: tipoE.value, lineas }); aviso('Entrega registrada: le llega para firmar'); recargar(); } catch (e) { aviso(e.message); }
          } }, 'Registrar entrega'))),
      panel('📣 Comunicados', ...(r.comunicados.length ? r.comunicados.map((x) => item(x.firmado_en || (x.requiere === 'leer' && x.leido_en) ? '✅' : '⏳', x.titulo, x.requiere === 'firmar' ? (x.firmado_en ? `firmado ${fh(x.firmado_en)}` : 'falta su firma') : (x.leido_en ? `leído ${fh(x.leido_en)}` : 'sin leer'))) : [vacio('Ninguno.')]),
        el('a', { href: '/comunicados.html' }, 'Comunicados ↗'))));
  }

  /* ---------- formación ---------- */
  async function formacion(c, d, r, ctx, recargar) {
    const { api, aviso } = ctx;
    let tipos = []; try { tipos = ((await api('GET', '/api/documentos/tipos?ambito=operario')).tipos || []).filter((t) => t.activo !== false); } catch { /* */ }
    const f = { curso: el('input', { placeholder: 'Curso (PRL metal 20 h, carretilla, PEMP…)' }), entidad: el('input', { placeholder: 'Entidad (FLC, mutua…)' }), horas: el('input', { type: 'number', min: 0, step: 0.5, placeholder: 'Horas' }),
      fecha: el('input', { type: 'date' }), caduca: el('input', { type: 'date' }), tipo: el('select', {}, el('option', { value: '' }, '— solo historial —'), tipos.map((t) => el('option', { value: t.clave }, t.nombre))), archivo: el('input', { type: 'file', accept: 'application/pdf,image/*' }) };
    c.replaceChildren(el('div', { class: 'pe-grid' },
      panel('🎓 Formación', ...(r.formacion.length ? r.formacion.map((x) => item('🎓', `${x.curso}${x.horas ? ` · ${Number(x.horas)} h` : ''}`, [x.entidad, x.fecha ? fecha(x.fecha) : null, x.caduca ? `caduca ${fecha(x.caduca)}` : null, x.documento_id ? 'en su documentación' : null].filter(Boolean).join(' · '),
        el('button', { type: 'button', class: 'ghost mini', onclick: async () => { if (!confirm('¿Quitar esta formación del historial?')) return; await api('DELETE', `/api/rrhh/formacion/${x.id}`); recargar(); } }, '✕'))) : [vacio('Sin formación registrada.')])),
      panel('Apuntar formación',
        el('div', { class: 'pe-form' }, el('label', { class: 'ancho' }, 'Curso', f.curso), el('label', {}, 'Entidad', f.entidad), el('label', {}, 'Horas', f.horas), el('label', {}, 'Fecha', f.fecha), el('label', {}, 'Caduca', f.caduca),
          el('label', { class: 'ancho' }, 'Cuenta como documento de…', f.tipo), el('label', { class: 'ancho' }, 'Certificado (PDF o foto)', f.archivo)),
        el('p', { class: 'pe-vacio', style: 'margin:0' }, 'Con certificado y tipo, entra en su documentación (la IA lee las fechas) y cuenta para la CAE.'),
        el('div', {}, el('button', { type: 'button', onclick: async () => {
          try {
            let archivo_id = null; const fi = f.archivo.files[0];
            if (fi) archivo_id = await window.s360.subirArchivo(fi);
            await api('POST', `/api/rrhh/personas/${d.id}/formacion`, { curso: f.curso.value, entidad: f.entidad.value, horas: f.horas.value, fecha: f.fecha.value, caduca: f.caduca.value, doc_tipo: f.tipo.value || null, archivo_id });
            aviso('Formación apuntada'); recargar();
          } catch (e) { aviso(e.message); }
        } }, 'Guardar')))));
  }

  /* ---------- entrevistas ---------- */
  function entrevistas(c, d, r, ctx, recargar) {
    const { api, aviso } = ctx;
    const tipo = el('select', {}, [['seguimiento', 'Seguimiento'], ['semana', 'Primera semana'], ['mes', 'Primer mes'], ['salida', 'Salida']].map(([k, t]) => el('option', { value: k }, t)));
    const ficha = (e) => {
      const ev = e.eval_encargado;
      const caja = el('div', { class: 'pe-panel' }, el('b', {}, `🗣 ${e.tipo_txt} · ${e.estado === 'hecha' ? `contestada ${fh(e.hecha_en)}` : e.programada && e.programada.slice(0, 10) > new Date().toISOString().slice(0, 10) ? `programada ${fecha(e.programada)}` : 'pendiente de contestar'}`));
      if (e.resumen) caja.append(el('p', { class: 'pe-ia' }, '✨ ', e.resumen));
      if (e.estado === 'hecha') caja.append(el('details', {}, el('summary', {}, 'Sus respuestas'), ...e.preguntas.map((q, i) => el('p', { style: 'margin:6px 0' }, el('small', { class: 'pe-vacio' }, q), el('br'), e.respuestas[i] || '—'))));
      if (e.tipo === 'seguimiento') {
        if (ev) caja.append(el('div', { class: 'pe-vacio' }, `Evaluación de ${e.eval_nombre || 'su encargado'}: `, ev.puntos.map((p) => `${p.que} ${'★'.repeat(p.nota)}`).join(' · '), ev.comentario ? ` — ${ev.comentario}` : '', ev.formacion ? ` · formación: ${ev.formacion}` : ''));
        const PUNTOS = ['Calidad del trabajo', 'Seguridad', 'Puntualidad', 'Autonomía', 'Trabajo en equipo'];
        const notas = PUNTOS.map((p) => ({ que: p, sel: el('select', {}, [1, 2, 3, 4, 5].map((n) => el('option', { value: n, selected: (ev?.puntos.find((x) => x.que === p)?.nota || 3) === n }, `${n}`))) }));
        const com = el('textarea', { rows: 2, placeholder: 'Comentario del encargado', value: ev?.comentario || '' }); const form = el('input', { placeholder: 'Formación recomendada', value: ev?.formacion || '' });
        caja.append(el('details', {}, el('summary', {}, ev ? 'Cambiar la evaluación del encargado' : 'Evaluación del encargado'),
          el('div', { class: 'pe-form' }, notas.map((n) => el('label', {}, n.que, n.sel)), el('label', { class: 'ancho' }, 'Comentario', com), el('label', { class: 'ancho' }, 'Formación', form)),
          el('button', { type: 'button', onclick: async () => { try { await api('PUT', `/api/rrhh/entrevistas/${e.id}/evaluacion`, { puntos: notas.map((n) => ({ que: n.que, nota: Number(n.sel.value) })), comentario: com.value, formacion: form.value }); aviso('Evaluación guardada'); recargar(); } catch (er) { aviso(er.message); } } }, 'Guardar evaluación')));
      }
      return caja;
    };
    c.replaceChildren(el('div', { class: 'pe-fila' }, el('span', { class: 'pe-vacio' }, 'Preguntas que contesta por escrito en su móvil; la IA resume y señala lo que hay que hacer. Las de la primera semana y el primer mes salen solas al incorporarse; el seguimiento, cada 6 meses.'),
      tipo, el('button', { type: 'button', onclick: async () => { try { await api('POST', `/api/rrhh/personas/${d.id}/entrevistas`, { tipo: tipo.value }); aviso('Le llega a su móvil'); recargar(); } catch (e) { aviso(e.message); } } }, 'Pedir ahora')),
    el('div', { class: 'pe-grid' }, r.entrevistas.length ? r.entrevistas.map(ficha) : vacio('Sin entrevistas.')));
  }

  /* ---------- incorporación y salida ---------- */
  function procesos(c, d, r, ctx, recargar) {
    const { api, aviso } = ctx;
    const abiertos = r.procesos.filter((p) => !p.cerrado_en);
    const ENLACE = { datos: ['datos', 'Datos'], laboral: ['laboral', 'Laboral'], firma_riesgos: ['firmas', 'Firmas'], firma_normas: ['firmas', 'Firmas'], firma_datos: ['firmas', 'Firmas'], epis: ['firmas', 'Entregar'], devolucion: ['firmas', 'Devolución'],
      medico: ['documentos', 'Documentos'], prl: ['formacion', 'Formación'], entrevista_semana: ['entrevistas', 'Ver'], entrevista_mes: ['entrevistas', 'Ver'], entrevista_salida: ['entrevistas', 'Ver'], laboral_baja: ['laboral', 'Laboral'] };
    const hoja = (tipo) => el('span', { class: 'pe-fila' }, el('a', { class: 'boton ghost mini', href: `/api/rrhh/personas/${d.id}/gestoria.pdf?tipo=${tipo}`, target: '_blank' }, 'PDF'),
      el('button', { type: 'button', class: 'mini', onclick: async () => { const m = prompt('Se enviará por correo a la gestoría. ¿Algún mensaje?', ''); if (m === null) return; try { await api('POST', `/api/rrhh/personas/${d.id}/gestoria`, { tipo, mensaje: m }); aviso('Enviado a la gestoría'); recargar(); } catch (e) { aviso(e.message); } } }, '📨 Enviar'));
    const paso = (s) => el('div', { class: `pe-item pe-paso ${s.estado}` },
      el('input', { type: 'checkbox', checked: s.estado !== 'pendiente', title: s.estado === 'no_aplica' ? 'No aplica' : '', onchange: async (e) => { await api('PUT', `/api/rrhh/pasos/${s.id}`, { estado: e.target.checked ? 'hecho' : 'pendiente' }); recargar(); } }),
      el('span', {}, s.texto, s.estado === 'no_aplica' ? el('span', { class: 'sub' }, ' · no aplica') : s.hecho_en ? el('span', { class: 'sub' }, ` · ${fecha(s.hecho_en)}${s.por ? '' : ' (solo)'}`) : null),
      el('span', { class: 'pe-fila' },
        s.clave === 'gestoria_alta' ? hoja('alta') : s.clave === 'gestoria_baja' ? hoja('baja') : null,
        s.clave === 'cuadrante' && s.estado === 'pendiente' ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => { const f = prompt('Quitarle del cuadrante desde (AAAA-MM-DD):', d.laboral?.baja_fecha || new Date(Date.now() + 864e5).toISOString().slice(0, 10)); if (!f) return; const x = await api('POST', `/api/rrhh/personas/${d.id}/quitar-cuadrante`, { desde: f }); aviso(`${x.quitadas} asignaciones quitadas`); recargar(); } }, 'Quitar') : null,
        ENLACE[s.clave] && s.estado === 'pendiente' ? el('button', { type: 'button', class: 'ghost mini', onclick: () => ctx.irTab(ENLACE[s.clave][0]) }, ENLACE[s.clave][1]) : null,
        s.estado === 'pendiente' ? el('button', { type: 'button', class: 'ghost mini', title: 'No aplica a esta persona', onclick: async () => { await api('PUT', `/api/rrhh/pasos/${s.id}`, { estado: 'no_aplica' }); recargar(); } }, 'N/A') : null));
    const bloque = (p) => {
      const hechos = p.pasos.filter((s) => s.estado !== 'pendiente').length;
      return panel(`${p.tipo === 'salida' ? '👋 Salida' : '🤝 Incorporación'} · ${hechos}/${p.pasos.length}${p.cerrado_en ? ` · cerrada ${fecha(p.cerrado_en)}` : ''}`,
        el('div', { class: 'pe-barra' }, el('span', { style: `width:${Math.round(100 * hechos / p.pasos.length)}%` })),
        ...p.pasos.map(paso),
        p.cerrado_en ? null : el('div', {}, el('button', { type: 'button', onclick: async () => {
          const faltan = p.pasos.length - hechos;
          if (!confirm(faltan ? `Quedan ${faltan} pasos sin hacer. ¿Cerrar igualmente?${p.tipo === 'salida' ? ' La persona pasa a baja y deja de salir en el cuadrante.' : ''}` : p.tipo === 'salida' ? '¿Cerrar la salida? La persona pasa a baja y deja de salir en el cuadrante.' : '¿Cerrar la incorporación? Pasa a activo.')) return;
          await api('POST', `/api/rrhh/procesos/${p.id}/cerrar`); aviso('Cerrado'); ctx.recargarTodo();
        } }, p.tipo === 'salida' ? 'Cerrar la salida (pasa a baja)' : 'Terminar la incorporación')));
    };
    c.replaceChildren(...[
      abiertos.length ? null : el('div', { class: 'pe-fila' }, el('span', { class: 'pe-vacio' }, 'La lista se abre sola al poner su estado en «Incorporación» o «Salida». También puedes empezarla aquí:'),
        el('button', { type: 'button', onclick: async () => { await api('POST', `/api/rrhh/personas/${d.id}/proceso`, { tipo: 'incorporacion' }); aviso('Incorporación empezada: le llegan las firmas'); ctx.recargarTodo('procesos'); } }, '🤝 Empezar incorporación'),
        el('button', { type: 'button', class: 'ghost', onclick: async () => { if (!confirm('¿Empezar la salida de esta persona?')) return; await api('POST', `/api/rrhh/personas/${d.id}/proceso`, { tipo: 'salida' }); ctx.recargarTodo('procesos'); } }, '👋 Empezar salida')),
      el('div', { class: 'pe-grid' }, r.procesos.map(bloque),
        panel('📨 Gestoría', item('📄', 'Hoja de alta', 'datos personales y laborales', hoja('alta')), item('📄', 'Hoja de variación de datos', 'cuando cambia algo del contrato o sus datos', hoja('variacion')), item('📄', 'Hoja de baja', 'con vacaciones pendientes y horas extra del año', hoja('baja')),
          el('p', { class: 'pe-vacio', style: 'margin:0' }, 'El envío lo pulsas tú; nunca sale solo. El correo de la gestoría se pone en Personas › ⚙ Ajustes.')))].filter(Boolean));
  }

  /* ---------- 🩺 bajas (incapacidad temporal): solo fechas y trámites, nada médico ---------- */
  async function bajas(c, d, r, ctx, recargar) {
    const { api, aviso } = ctx;
    let x; try { x = await api('GET', `/api/rrhh/personas/${d.id}/bajas`); } catch (e) { c.replaceChildren(vacio(e.message)); return; }
    const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
    const mas = (f, n) => new Date(Date.parse(`${f}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
    const sel = (obj, v, vacioTxt) => el('select', {}, vacioTxt ? el('option', { value: '' }, vacioTxt) : null, Object.entries(obj).map(([k, t]) => el('option', { value: k, selected: k === v }, t)));
    const abierta = x.bajas.find((b) => !b.alta);
    const RES = { baja: ['🩺', 'Parte de baja'], confirmacion: ['🔁', 'Confirmación: sigue de baja'], alta: ['✅', 'Alta'] };
    const linea = (b, v, ultima) => item(RES[v.resultado][0], `${fecha(v.fecha)} · ${RES[v.resultado][1]}`,
      [v.proxima ? `próxima revisión ${fecha(v.proxima)}` : null, v.notas, v.por_nombre ? `apuntado por ${v.por_nombre}` : null].filter(Boolean).join(' · '),
      el('span', { class: 'pe-fila' }, ...(v.archivos || []).map((a) => el('a', { class: 'boton ghost mini', href: `/api/archivos/${a.id}`, target: '_blank' }, '📄 Parte')),
        ultima && v.resultado !== 'baja' ? el('button', { type: 'button', class: 'ghost mini', title: 'Quitar esta revisión (si se apuntó por error)', onclick: async () => {
          if (!confirm(v.resultado === 'alta' ? '¿Quitar el alta? La baja vuelve a quedar abierta.' : '¿Quitar esta revisión?')) return;
          try { await api('DELETE', `/api/rrhh/bajas/revisiones/${v.id}`); aviso('Quitada'); recargar(); } catch (e) { aviso(e.message); } } }, '✕') : null));
    const ficha = (b) => {
      const caja = panel(`${b.alta ? '✅ Baja cerrada' : '🩺 De baja'} · ${b.dias} días${b.alta ? ` · alta el ${fecha(b.alta)}` : ''}`,
        el('div', { class: 'pe-vacio' }, [`Desde el ${fecha(b.inicio)}`, b.contingencia_txt, b.duracion_txt ? `duración estimada ${b.duracion_txt.toLowerCase()}` : null, b.mutua ? `mutua ${b.mutua}` : null, `${b.confirmaciones} confirmación(es)`].filter(Boolean).join(' · ')),
        !b.alta ? el('div', { class: b.revision_pasada ? 'pe-aviso' : 'pe-vacio' }, b.proxima_revision ? `${b.revision_pasada ? '⚠ La revisión era' : '📅 Próxima revisión:'} ${fecha(b.proxima_revision)}${b.revision_pasada ? ': apunta si sigue de baja o el alta' : ''}` : 'Sin fecha de próxima revisión',
          ` · 365 días el ${fecha(b.dia_365)}`) : null,
        b.notas ? el('p', { class: 'pe-vacio', style: 'margin:0' }, b.notas) : null,
        ...b.revisiones.map((v, i) => linea(b, v, i === b.revisiones.length - 1)));
      if (!b.alta) {
        // apuntar revisión
        const f = el('input', { type: 'date', value: b.proxima_revision && b.proxima_revision <= hoy ? b.proxima_revision : hoy });
        const res = el('select', {}, el('option', { value: 'confirmacion' }, 'Sigue de baja (confirmación)'), el('option', { value: 'alta' }, 'Alta'));
        const prox = el('input', { type: 'date' });
        const sug = () => { prox.value = mas(f.value || hoy, x.cada[b.duracion] || 14); };
        sug(); f.addEventListener('change', sug);
        const etProx = el('label', {}, 'Próxima revisión', prox);
        res.addEventListener('change', () => { etProx.style.display = res.value === 'alta' ? 'none' : ''; });
        const notas = el('input', { placeholder: 'Nota (sin datos médicos)' });
        const archivo = el('input', { type: 'file', accept: 'application/pdf,image/*' });
        caja.append(el('details', { open: !!b.revision_pasada }, el('summary', {}, '➕ Apuntar revisión o alta'),
          el('div', { class: 'pe-form' }, el('label', {}, 'Fecha del parte', f), el('label', {}, 'Resultado', res), etProx, el('label', { class: 'ancho' }, 'Nota', notas), el('label', { class: 'ancho' }, 'Parte (PDF o foto, opcional)', archivo)),
          el('p', { class: 'pe-vacio', style: 'margin:0' }, 'Con el alta, la ausencia del cuadrante termina ese día (vuelve al siguiente), se avisa a quien planifica y le llega una entrevista de vuelta al móvil.'),
          el('button', { type: 'button', onclick: async () => {
            try {
              let archivo_id = null; if (archivo.files[0]) archivo_id = await window.s360.subirArchivo(archivo.files[0]);
              await api('POST', `/api/rrhh/bajas/${b.id}/revision`, { fecha: f.value, resultado: res.value, proxima: res.value === 'alta' ? null : prox.value || null, notas: notas.value, archivo_id });
              aviso(res.value === 'alta' ? 'Alta apuntada' : 'Revisión apuntada'); recargar();
            } catch (e) { aviso(e.message); }
          } }, 'Guardar')));
      }
      // corregir datos
      const ed = { inicio: el('input', { type: 'date', value: b.inicio }), cont: sel(x.contingencias, b.contingencia), dur: sel(x.duraciones, b.duracion, '— sin indicar —'), mutua: el('input', { value: b.mutua || '' }),
        prox: el('input', { type: 'date', value: b.proxima_revision || '' }), notas: el('input', { value: b.notas || '' }) };
      caja.append(el('details', {}, el('summary', {}, '✎ Corregir los datos'),
        el('div', { class: 'pe-form' }, el('label', {}, 'Inicio', ed.inicio), el('label', {}, 'Tipo', ed.cont), el('label', {}, 'Duración estimada', ed.dur), el('label', {}, 'Mutua', ed.mutua),
          b.alta ? null : el('label', {}, 'Próxima revisión', ed.prox), el('label', { class: 'ancho' }, 'Notas', ed.notas)),
        el('div', { class: 'pe-fila' },
          el('button', { type: 'button', onclick: async () => { try { await api('PUT', `/api/rrhh/bajas/${b.id}`, { inicio: ed.inicio.value, contingencia: ed.cont.value, duracion: ed.dur.value, mutua: ed.mutua.value, proxima_revision: ed.prox.value || null, notas: ed.notas.value }); aviso('Guardado'); recargar(); } catch (e) { aviso(e.message); } } }, 'Guardar'),
          el('button', { type: 'button', class: 'ghost', onclick: async () => { if (!confirm('¿Borrar esta baja entera (con sus revisiones y su ausencia del cuadrante)? Solo si se apuntó por error.')) return; try { await api('DELETE', `/api/rrhh/bajas/${b.id}`); aviso('Borrada'); recargar(); } catch (e) { aviso(e.message); } } }, 'Borrar la baja'))));
      return caja;
    };
    const nueva = () => {
      const f = { inicio: el('input', { type: 'date', value: hoy }), cont: sel(x.contingencias, 'comun'), dur: sel(x.duraciones, '', '— lo que diga el parte —'), mutua: el('input', { placeholder: 'Mutua (si la lleva)' }),
        prox: el('input', { type: 'date' }), notas: el('input', { placeholder: 'Nota (sin datos médicos)' }) };
      return panel('🩺 Abrir una baja',
        el('div', { class: 'pe-form' }, el('label', {}, 'Primer día de baja', f.inicio), el('label', {}, 'Tipo', f.cont), el('label', {}, 'Duración estimada', f.dur), el('label', {}, 'Mutua', f.mutua),
          el('label', {}, 'Próxima revisión', f.prox), el('label', { class: 'ancho' }, 'Notas', f.notas)),
        el('p', { class: 'pe-vacio', style: 'margin:0' }, 'Solo fechas y trámites: nada de diagnósticos. La ausencia «Baja» del cuadrante se lleva sola hasta la próxima revisión y, al llegar, te avisa para apuntar la confirmación o el alta.'),
        el('div', {}, el('button', { type: 'button', onclick: async () => {
          try { await api('POST', `/api/rrhh/personas/${d.id}/bajas`, { inicio: f.inicio.value, contingencia: f.cont.value, duracion: f.dur.value || null, mutua: f.mutua.value, proxima_revision: f.prox.value || null, notas: f.notas.value }); aviso('Baja abierta'); recargar(); } catch (e) { aviso(e.message); }
        } }, 'Abrir la baja')));
    };
    c.replaceChildren(el('div', { class: 'pe-grid' }, abierta ? ficha(abierta) : nueva(), ...x.bajas.filter((b) => b.alta).map(ficha)),
      el('p', { class: 'pe-vacio' }, 'Desde 2023 los partes no los trae el trabajador: el INSS los manda a la empresa (Sistema RED, normalmente a la gestoría). Confirmaciones como máximo cada 14 días (duración corta), 28 (media) o 35 (larga). A los 365 días el control pasa al INSS.'));
  }

  window.peRrhh = { pintar, TABS: [['firmas', 'Firmas y EPIs'], ['formacion', 'Formación'], ['entrevistas', 'Entrevistas'], ['procesos', 'Alta y baja'], ['bajas', '🩺 Bajas médicas']] };
})();
