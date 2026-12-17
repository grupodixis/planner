/* 📥 Personas › Correo de RRHH: lo que llega a rrhh@ ya leído por la IA. Lo claro se coloca solo (candidato en
   Selección, documento en el expediente); aquí queda lo que hay que decidir: de quién es, en qué puesto, y los cambios
   del cuadrante (justificar una falta, poner, alargar o cerrar una baja), que siempre aplica una persona. */
(() => {
  'use strict';
  const { api, aviso } = window.s360;
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v ?? ''; else if (k === 'selected' || k === 'checked') n[k] = !!v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const cuando = (f) => (f ? new Date(f).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
  const kb = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);

  async function pintar(det, { personas, abrir, alCambiar }) {
    const est = { vista: 'revisar', sel: Number(new URLSearchParams(location.search).get('correo')) || null };
    let puestos = null;
    const lista = el('div', { class: 'pc-lista' });
    const ficha = el('div', { class: 'pc-ficha' });
    det.replaceChildren(
      el('div', { class: 'pc-cab' }, el('h2', { style: 'margin:0' }, '📥 Correo de RRHH'),
        el('div', { class: 'pe-filtros' }, [['revisar', 'Por revisar'], ['hechos', 'Hechos']].map(([k, t]) => el('button', { type: 'button', class: 'pe-chip', 'aria-pressed': String(est.vista === k), onclick: () => { est.vista = k; est.sel = null; cargar(); det.querySelectorAll('.pc-cab .pe-chip').forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === t))); } }, t)))),
      el('p', { class: 'ayuda', style: 'margin:0' }, 'Lo que llega a la cuenta de RRHH lo lee la IA. Las candidaturas van a Selección y los justificantes, partes, certificados y papeles de la gestoría al expediente de la persona. Lo que cambia el cuadrante lo confirmas tú. Nadie recibe respuesta sin que la mandes.'),
      el('div', { class: 'pc-cuerpo' }, lista, ficha));

    async function cargar() {
      lista.replaceChildren(el('p', { class: 'pe-vacio' }, 'Cargando…'));
      let r; try { r = await api('GET', `/api/rrhh/correo?vista=${est.vista}`); } catch (e) { lista.replaceChildren(el('p', { class: 'pe-vacio' }, e.message)); return; }
      alCambiar?.(r.revisar);
      if (!r.correos.length) { lista.replaceChildren(el('p', { class: 'pe-vacio' }, est.vista === 'revisar' ? 'Nada por revisar. ✓' : 'Aún no hay nada.')); ficha.replaceChildren(); return; }
      lista.replaceChildren(...r.correos.map((c) => el('button', { type: 'button', class: 'pe-it', 'aria-current': String(est.sel === c.id), onclick: () => { est.sel = c.id; lista.querySelectorAll('.pe-it').forEach((b) => b.setAttribute('aria-current', 'false')); lista.querySelector(`[data-id="${c.id}"]`)?.setAttribute('aria-current', 'true'); verFicha(c.id); }, 'data-id': c.id },
        el('b', {}, `${r.tipos[c.tipo]?.ic || '📄'} ${r.tipos[c.tipo]?.nombre || c.tipo}${c.recurso ? ` · ${c.recurso}` : c.candidato ? ` · ${c.candidato}` : ''}`),
        el('span', { class: 'sub' }, `${c.de_nombre || c.de_email || ''} · ${cuando(c.fecha || c.creado)}`),
        el('span', { class: 'sub' }, c.asunto || '(sin asunto)'),
        c.motivo ? el('span', { class: 'av' }, c.motivo) : null)));
      if (!est.sel || !r.correos.some((c) => c.id === est.sel)) est.sel = r.correos[0].id;
      lista.querySelector(`[data-id="${est.sel}"]`)?.setAttribute('aria-current', 'true');
      verFicha(est.sel);
    }

    async function hacer(id, cuerpo, ok) {
      try { await api('POST', `/api/rrhh/correo/${id}`, cuerpo); aviso(ok); await cargar(); } catch (e) { aviso(e.message); }
    }

    async function verFicha(id) {
      ficha.replaceChildren(el('p', { class: 'pe-vacio' }, 'Cargando…'));
      let x; try { x = await api('GET', `/api/rrhh/correo/${id}`); } catch (e) { ficha.replaceChildren(el('p', { class: 'pe-vacio' }, e.message)); return; }
      const d = x.datos || {};
      const partes = [];
      partes.push(el('div', { class: 'pe-panel' },
        el('b', {}, x.asunto || '(sin asunto)'),
        el('span', { class: 'sub' }, `De ${x.de_nombre ? `${x.de_nombre} <${x.de_email}>` : x.de_email} · ${cuando(x.fecha)}`),
        x.resumen ? el('p', { style: 'margin:0' }, `🤖 ${x.resumen}`, x.confianza != null ? el('span', { class: 'sub' }, ` (confianza ${Math.round(x.confianza * 100)} %)`) : null) : null,
        x.motivo ? el('p', { class: 'av', style: 'margin:0' }, x.motivo) : null,
        x.adjuntos.length ? el('div', { class: 'pc-adj' }, x.adjuntos.map((a) => el('a', { href: `/api/rrhh/correo/adjunto/${a.id}`, target: '_blank', rel: 'noopener' }, `📎 ${a.nombre} (${kb(a.bytes)})`))) : null,
        el('details', {}, el('summary', {}, 'Ver el texto del correo'), el('pre', { class: 'pc-texto' }, x.texto || '(vacío)'))));

      // ya colocado
      const hecho = [];
      if (x.candidato_id) hecho.push(el('div', { class: 'pe-item' }, el('span', {}, '🧑‍💼'), el('span', {}, `Candidato: ${x.candidato}`), el('a', { class: 'ghost mini', href: `/seleccion.html?candidato=${x.candidato_id}` }, 'Abrir')));
      if (x.recurso_id) hecho.push(el('div', { class: 'pe-item' }, el('span', {}, '👤'), el('span', {}, `Expediente de ${x.recurso}`, d.quien_por ? el('span', { class: 'sub' }, ` (reconocido por ${d.quien_por})`) : null), el('button', { type: 'button', class: 'ghost mini', onclick: () => abrir(x.recurso_id, 'documentos') }, 'Abrir')));
      for (const doc of x.docs) hecho.push(el('div', { class: 'pe-item' }, el('span', {}, '📄'), el('span', {}, doc.titulo || 'Documento', el('span', { class: 'sub' }, ` · ${doc.tipo || (doc.ia_estado === 'leyendo' ? 'la IA lo está leyendo…' : 'sin tipo: ponlo en el expediente')}`)), el('span')));
      if (hecho.length) partes.push(el('div', { class: 'pe-panel' }, el('b', {}, 'Dónde está'), ...hecho));

      // cambios del cuadrante por confirmar
      if (x.estado === 'revisar' && (x.propuestas || []).length) {
        const marcas = x.propuestas.map(() => el('input', { type: 'checkbox', checked: true }));
        partes.push(el('div', { class: 'pe-panel' }, el('b', {}, 'Cambios en el cuadrante (confírmalos)'),
          ...x.propuestas.map((p, i) => el('label', { class: 'pc-prop' }, marcas[i], ` ${p.texto}`)),
          el('div', { class: 'pc-botones' },
            el('button', { type: 'button', class: 'primario', onclick: () => hacer(id, { accion: 'aplicar', indices: marcas.map((m, i) => (m.checked ? i : -1)).filter((i) => i >= 0) }, 'Aplicado') }, 'Aplicar lo marcado'),
            el('button', { type: 'button', class: 'ghost', onclick: () => hacer(id, { accion: 'aplicar', indices: [] }, 'Hecho, sin cambios') }, 'No cambiar nada'))));
      }

      // colocarlo a mano
      if (x.estado === 'revisar' && !(x.propuestas || []).length) {
        if (!puestos) puestos = await api('GET', '/api/rrhh/puestos').catch(() => []);
        const selP = el('select', {}, el('option', { value: '' }, 'Elige la persona…'), personas().filter((p) => p.estado !== 'baja').map((p) => el('option', { value: p.id, selected: p.id === x.recurso_id }, p.nombre)));
        const selT = el('select', {}, [['justificante', 'Justificante'], ['baja', 'Baja / alta médica'], ['formacion', 'Formación'], ['medico', 'Reconocimiento médico'], ['gestoria', 'Gestoría'], ['otro', 'Otro documento']].map(([k, t]) => el('option', { value: k, selected: x.tipo === k }, t)));
        const abiertos = puestos.filter((p) => p.estado === 'abierto');
        const selPu = el('select', {}, el('option', { value: '' }, 'Elige el puesto…'), abiertos.map((p) => el('option', { value: p.id, selected: p.id === Number(d.candidato?.puesto_id) }, p.nombre)));
        const nom = el('input', { type: 'text', value: d.candidato?.nombre || x.de_nombre || '', placeholder: 'Nombre del candidato' });
        partes.push(el('div', { class: 'pe-panel' }, el('b', {}, 'Colocarlo'),
          el('div', { class: 'pc-fila' }, el('span', {}, '👤 Al expediente de'), selP, selT,
            el('button', { type: 'button', class: 'primario', onclick: () => { if (!selP.value) { aviso('Elige la persona'); return; } hacer(id, { accion: 'expediente', recurso_id: Number(selP.value), tipo: selT.value }, 'Guardado en el expediente'); } }, 'Guardar')),
          el('div', { class: 'pc-fila' }, el('span', {}, '🧑‍💼 Es un candidato para'), selPu, nom,
            el('button', { type: 'button', class: 'ghost', onclick: () => { if (!selPu.value) { aviso(abiertos.length ? 'Elige el puesto' : 'No hay puestos abiertos: créalo en Selección'); return; } hacer(id, { accion: 'candidato', puesto_id: Number(selPu.value), nombre: nom.value }, 'Candidato creado en Selección'); } }, 'Crear candidato')),
          el('div', { class: 'pc-botones' },
            el('button', { type: 'button', class: 'ghost', onclick: () => hacer(id, { accion: 'hecho' }, 'Marcado como hecho') }, '✓ Ya está, no hay que hacer nada'),
            el('button', { type: 'button', class: 'ghost', onclick: () => hacer(id, { accion: 'descartar' }, 'Descartado') }, 'Descartar'))));
      }
      if (x.estado !== 'revisar') partes.push(el('div', { class: 'pc-botones' }, el('button', { type: 'button', class: 'ghost mini', onclick: () => hacer(id, { accion: 'reabrir' }, 'Vuelve a «Por revisar»') }, '↩ Volver a revisar')));
      ficha.replaceChildren(...partes);
    }
    await cargar();
  }
  window.peCorreo = { pintar, contar: async () => (await api('GET', '/api/rrhh/correo').catch(() => ({ revisar: 0 }))).revisar };
})();
