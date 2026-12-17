/* 🧑‍💼 Selección: puestos con enlace público, candidatos por columnas, entrevista guiada con resumen de la IA y «Contratar». */
(async () => {
  'use strict';
  let yo; try { yo = await window.s360.api('GET', '/api/me'); } catch { return; }
  window.s360.iniciar(yo);
  const { api, aviso } = window.s360;
  const caja = document.getElementById('rh');
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v ?? ''; else if (k === 'selected' || k === 'checked') n[k] = !!v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) : '');
  const vacio = (t) => el('p', { class: 'rh-vacio' }, t);
  const url = (p) => `${location.origin}${p}`;
  const COLS = ['nuevo', 'entrevistado', 'preseleccionado', 'citado', 'oferta', 'contratado', 'descartado'];
  const est = { puestos: [], puesto: null, cands: [], estados: {} };

  async function cargar() {
    est.puestos = await api('GET', '/api/rrhh/puestos');
    const r = await api('GET', `/api/rrhh/candidatos${est.puesto ? `?puesto_id=${est.puesto}` : ''}`);
    est.cands = r.candidatos; est.estados = r.estados;
    pintar();
  }
  function pintar() {
    const p = est.puestos.find((x) => x.id === est.puesto);
    caja.replaceChildren(...[
      el('div', { class: 'rh-cab' }, el('a', { href: '/personas.html' }, '← Personas'), el('h2', {}, '🧑‍💼 Selección'),
        el('select', { onchange: (e) => { est.puesto = Number(e.target.value) || null; cargar(); } }, el('option', { value: '' }, 'Todos los puestos'), est.puestos.map((x) => el('option', { value: x.id, selected: x.id === est.puesto }, `${x.nombre} (${x.candidatos})${x.estado === 'cerrado' ? ' · cerrado' : ''}`))),
        el('button', { type: 'button', onclick: nuevoPuesto }, '+ Puesto'),
        est.puestos.length ? el('button', { type: 'button', class: 'ghost', onclick: nuevoCandidato }, '+ Candidato a mano') : null),
      p ? fichaPuesto(p) : null,
      est.puestos.length ? null : el('div', { class: 'rh-panel' }, el('b', {}, 'Cómo funciona'), el('p', {}, 'Crea un puesto con sus requisitos. Planéalo te da un enlace para ponerlo en la oferta (portales, redes, WhatsApp). El candidato deja sus datos, acepta la protección de datos, sube el CV si quiere y contesta unas preguntas por escrito. La IA resume y puntúa solo lo profesional; decidís vosotros.')),
      el('div', { class: 'rh-kanban' }, COLS.map((k) => {
        const cs = est.cands.filter((c) => c.estado === k);
        const col = el('div', { class: 'rh-col', 'data-estado': k, ondragover: (e) => e.preventDefault(), ondrop: async (e) => { const id = Number(e.dataTransfer.getData('text')); if (!id) return; await api('PUT', `/api/rrhh/candidatos/${id}`, { estado: k }); cargar(); } },
          el('b', {}, `${est.estados[k] || k} ${cs.length}`),
          cs.map((c) => el('button', { type: 'button', class: 'rh-cand', draggable: 'true', ondragstart: (e) => e.dataTransfer.setData('text', String(c.id)), onclick: () => verCand(c.id) },
            el('span', { class: 'rh-cand-cab' }, el('b', {}, c.nombre), c.puntuacion != null ? el('span', { class: `rh-nota n${Math.round(c.puntuacion / 2.5)}` }, Number(c.puntuacion).toFixed(1)) : null),
            el('span', { class: 'sub' }, [est.puesto ? null : c.puesto, c.localidad, fecha(c.creado), c.bolsa ? 'bolsa' : null].filter(Boolean).join(' · ')),
            c.resumen ? el('span', { class: 'sub rh-res' }, c.resumen) : null)));
        return col;
      }))].filter(Boolean));
  }
  function fichaPuesto(p) {
    const enlace = url(`/empleo.html?o=${p.token}`);
    const txt = el('textarea', { rows: 7, value: (p.texto_oferta || '').replaceAll('{{enlace}}', enlace), placeholder: 'Texto de la oferta para portales y WhatsApp' });
    return el('details', { class: 'rh-panel' }, el('summary', {}, `📌 ${p.nombre} · ${p.estado === 'abierto' ? 'abierto' : 'cerrado'} · enlace y texto de la oferta`),
      el('div', { class: 'rh-fila' }, el('code', { class: 'rh-enlace' }, enlace),
        el('button', { type: 'button', class: 'ghost', onclick: async () => { await navigator.clipboard.writeText(enlace); aviso('Enlace copiado'); } }, '📋 Copiar enlace'),
        el('a', { class: 'boton ghost', href: enlace, target: '_blank' }, 'Ver como candidato ↗'),
        el('button', { type: 'button', class: 'ghost', title: 'Crea un candidato «Prueba» y abre su entrevista de voz para que la hagas tú. Bórralo después.', onclick: async () => { try { const r = await api('POST', '/api/rrhh/candidatos', { puesto_id: p.id, nombre: `Prueba ${new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`, notas: 'Prueba de la entrevista de voz' }); window.open(r.enlace, '_blank'); cargar(); } catch (e) { aviso(e.message); } } }, '🎙 Probar la entrevista'),
        el('button', { type: 'button', class: 'ghost', onclick: async () => { await api('PUT', `/api/rrhh/puestos/${p.id}`, { estado: p.estado === 'abierto' ? 'cerrado' : 'abierto' }); cargar(); } }, p.estado === 'abierto' ? 'Cerrar el puesto' : 'Reabrir')),
      el('p', { class: 'rh-vacio' }, `Requisitos: ${(p.requisitos || []).map((r) => r.texto).join(' · ') || '—'}`),
      txt,
      el('div', { class: 'rh-fila' }, el('button', { type: 'button', class: 'ghost', onclick: async (e) => { e.currentTarget.disabled = true; try { const r = await api('POST', `/api/rrhh/puestos/${p.id}/redactar`); p.texto_oferta = r.texto; txt.value = r.texto.replaceAll('{{enlace}}', enlace); } catch (er) { aviso(er.message); } e.currentTarget.disabled = false; } }, '✨ Redactar oferta'),
        el('button', { type: 'button', class: 'ghost', onclick: async () => { await api('PUT', `/api/rrhh/puestos/${p.id}`, { texto_oferta: txt.value.replaceAll(enlace, '{{enlace}}') }); aviso('Guardado'); } }, 'Guardar texto'),
        el('button', { type: 'button', class: 'ghost', onclick: async () => { await navigator.clipboard.writeText(txt.value); aviso('Texto copiado'); } }, '📋 Copiar texto')));
  }
  function dialogo(titulo, cuerpo, acciones) {
    const d = el('dialog', { class: 'rh-dlg' }, el('h3', {}, titulo), cuerpo, el('div', { class: 'rh-fila' }, ...acciones(() => d.close()), el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, 'Cerrar')));
    d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal(); return d;
  }
  function nuevoPuesto() {
    const f = { nombre: el('input', { placeholder: 'Oficial de cerrajería, montador, soldador…' }), descripcion: el('textarea', { rows: 3, placeholder: 'Qué hará' }), requisitos: el('textarea', { rows: 4, placeholder: 'Un requisito por línea (experiencia en soldadura MIG, carnet B, interpretar planos…)' }),
      preguntas: el('textarea', { rows: 2, placeholder: 'Preguntas propias, una por línea (opcional)' }), zona: el('input', { value: 'Menorca' }), jornada: el('input', { placeholder: 'Completa, L-V' }), incorporacion: el('input', { placeholder: 'Inmediata' }) };
    dialogo('Nuevo puesto', el('div', { class: 'rh-form' }, Object.entries({ nombre: 'Puesto', descripcion: 'Descripción', requisitos: 'Requisitos', preguntas: 'Preguntas propias', zona: 'Zona', jornada: 'Jornada', incorporacion: 'Incorporación' }).map(([k, t]) => el('label', {}, t, f[k])),
      el('p', { class: 'rh-vacio' }, 'Nada de edad, sexo, nacionalidad o situación familiar: solo lo profesional.')),
    (cerrar) => [el('button', { type: 'button', onclick: async () => { try { const p = await api('POST', '/api/rrhh/puestos', Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value]))); cerrar(); est.puesto = p.id; cargar(); } catch (e) { aviso(e.message); } } }, 'Crear')]);
  }
  function nuevoCandidato() {
    const f = { puesto_id: el('select', {}, est.puestos.filter((p) => p.estado === 'abierto').map((p) => el('option', { value: p.id, selected: p.id === est.puesto }, p.nombre))), nombre: el('input'), telefono: el('input', { type: 'tel' }), email: el('input', { type: 'email' }), notas: el('textarea', { rows: 2, placeholder: 'De dónde viene (llamó, vino al taller, por correo…)' }) };
    dialogo('Candidato a mano', el('div', { class: 'rh-form' }, Object.entries({ puesto_id: 'Puesto', nombre: 'Nombre', telefono: 'Teléfono', email: 'Correo', notas: 'Notas' }).map(([k, t]) => el('label', {}, t, f[k])),
      el('p', { class: 'rh-vacio' }, 'Te damos su enlace para que conteste la entrevista y acepte la protección de datos.')),
    (cerrar) => [el('button', { type: 'button', onclick: async () => { try { const r = await api('POST', '/api/rrhh/candidatos', Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value]))); cerrar(); await navigator.clipboard.writeText(url(r.enlace)).catch(() => {}); aviso('Creado. Enlace de la entrevista copiado: envíaselo'); cargar(); } catch (e) { aviso(e.message); } } }, 'Crear')]);
  }
  async function verCand(id) {
    const c = await api('GET', `/api/rrhh/candidatos/${id}`);
    const ev = c.evaluacion || {};
    const E = c.entrevista;
    const estado = el('select', {}, COLS.map((k) => el('option', { value: k, selected: c.estado === k }, est.estados[k])));
    const cita = el('input', { value: c.cita || '', placeholder: 'Cita: lunes 9:00 en el taller' }); const notas = el('textarea', { rows: 3, value: c.notas || '' }); const bolsa = el('input', { type: 'checkbox', checked: c.bolsa });
    const CUMPLE = { si: '✅', no: '❌', dudoso: '❔' };
    dialogo(`${c.nombre} · ${c.puesto || ''}`, el('div', { class: 'rh-cand-det' },
      el('p', { class: 'rh-vacio' }, [c.telefono, c.email, c.localidad, c.consentimiento_en ? 'aceptó la protección de datos' : 'sin consentimiento todavía', c.borrar_en && !c.bolsa ? `se borra el ${new Date(c.borrar_en).toLocaleDateString('es-ES')}` : null].filter(Boolean).join(' · ')),
      c.telefono ? el('div', { class: 'rh-fila' }, el('a', { class: 'boton ghost mini', href: `tel:${c.telefono}` }, '📞 Llamar'), el('a', { class: 'boton ghost mini', href: `https://wa.me/${c.telefono.replace(/\D/g, '').replace(/^(?!34)(\d{9})$/, '34$1')}`, target: '_blank' }, '💬 WhatsApp')) : null,
      c.puntuacion != null ? el('div', { class: 'rh-panel' }, el('b', {}, `✨ ${Number(c.puntuacion).toFixed(1)} / 10 · resumen de la IA (orientativo)`), el('p', {}, c.resumen || ''),
        (ev.requisitos || []).map((r) => el('div', {}, `${CUMPLE[r.cumple] || '•'} ${r.texto}`, r.detalle ? el('span', { class: 'rh-vacio' }, ` — ${r.detalle}`) : '')),
        (ev.comprobar || []).length ? el('p', { class: 'rh-vacio' }, `Comprobar en persona: ${ev.comprobar.join(' · ')}`) : null) : el('p', { class: 'rh-vacio' }, c.resumen || (E?.estado === 'hecha' ? 'Sin resumen.' : 'Aún no ha contestado la entrevista.')),
      (c.audios || []).map((a, i) => el('div', { class: 'rh-audio' }, el('small', { class: 'rh-vacio' }, `🎙 Grabación de la entrevista${c.audios.length > 1 ? ` (parte ${i + 1})` : ''}${E?.segundos ? ` · ${Math.max(1, Math.round(E.segundos / 60))} min` : ''}`), el('audio', { controls: true, preload: 'metadata', src: `/api/rrhh/candidatos/${c.id}/audio/${a.id}` }))),
      E?.conversacion?.length ? el('details', { open: c.puntuacion == null && E.estado === 'hecha' }, el('summary', {}, `Conversación (${E.conversacion.length} intervenciones${E.estado === 'hecha' ? '' : ' · sin terminar'})`),
        el('p', { class: 'rh-vacio' }, 'Transcrita automáticamente: puede haber palabras mal entendidas. Ante la duda, escucha la grabación.'),
        el('div', { class: 'rh-conv' }, E.conversacion.map((x) => el('p', { class: x.rol === 'agente' ? 'ag' : 'ca' }, el('b', {}, x.rol === 'agente' ? 'Sara: ' : `${c.nombre.split(' ')[0]}: `), x.texto))))
        : E && (E.respuestas || []).some(Boolean) ? el('details', { open: c.puntuacion == null && E.estado === 'hecha' }, el('summary', {}, `Entrevista escrita (${(E.respuestas || []).filter(Boolean).length}/${E.preguntas.length})`), E.preguntas.map((q, i) => el('p', {}, el('small', { class: 'rh-vacio' }, q), el('br'), E.respuestas?.[i] || '—')))
          : el('p', { class: 'rh-vacio' }, E?.sesiones ? `Empezó la entrevista de voz (${E.sesiones} conexión${E.sesiones > 1 ? 'es' : ''}) pero no hay nada transcrito.` : 'Aún no ha hecho la entrevista.'),
      c.cv_archivo_id ? el('a', { href: `/api/archivos/${c.cv_archivo_id}`, target: '_blank' }, '📄 Ver su CV') : null,
      el('div', { class: 'rh-form' }, el('label', {}, 'Estado', estado), el('label', {}, 'Cita', cita), el('label', {}, 'Notas', notas), el('label', { class: 'rh-check' }, bolsa, ' Guardar en la bolsa (no se borra)'))),
    (cerrar) => [
      el('button', { type: 'button', onclick: async () => { await api('PUT', `/api/rrhh/candidatos/${c.id}`, { estado: estado.value, cita: cita.value, notas: notas.value, bolsa: bolsa.checked }); cerrar(); cargar(); } }, 'Guardar'),
      el('button', { type: 'button', class: 'ghost', onclick: async () => { const r = await api('GET', `/api/rrhh/candidatos/${c.id}/enlace`); await navigator.clipboard.writeText(url(r.enlace)); aviso('Enlace de su entrevista copiado'); } }, '🔗 Enlace entrevista'),
      E?.estado === 'hecha' || E?.conversacion?.length ? el('button', { type: 'button', class: 'ghost', onclick: async (e) => { e.currentTarget.disabled = true; await api('POST', `/api/rrhh/candidatos/${c.id}/evaluar`); cerrar(); verCand(c.id); } }, '✨ Reevaluar') : null,
      c.recurso_id ? el('a', { class: 'boton', href: `/personas.html?id=${c.recurso_id}&tab=procesos` }, 'Ver su expediente ↗')
        : el('button', { type: 'button', onclick: async () => { const alta = prompt('Fecha de alta (AAAA-MM-DD). Se crea su ficha de operario y empieza la incorporación (firmas, EPIs, entrevistas).', new Date().toISOString().slice(0, 10)); if (!alta) return; try { const r = await api('POST', `/api/rrhh/candidatos/${c.id}/contratar`, { alta }); location.href = `/personas.html?id=${r.recurso_id}&tab=procesos`; } catch (e) { aviso(e.message); } } }, '🤝 Contratar'),
      el('button', { type: 'button', class: 'ghost peligro', onclick: async () => { if (!confirm('¿Borrar este candidato y sus datos? No se puede deshacer.')) return; await api('DELETE', `/api/rrhh/candidatos/${c.id}`); cerrar(); cargar(); } }, 'Borrar')]);
  }
  try { await cargar(); } catch (e) { caja.replaceChildren(vacio(e.message)); }
  { const k = Number(new URLSearchParams(location.search).get('candidato')); if (k) verCand(k); }   // desde Personas › Correo de RRHH
})();
