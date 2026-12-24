/* Planéalo · 📐 Planos y documentos (ficha del proyecto y de la OT).
   window.s360planos.montar(caja, { proyecto_id, orden_id, tareas: [{id, nombre, numero}], editar })
   Se arrastran varios PDF a la vez; si el nº de plano del nombre ya existe, entra como revisión nueva. */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'selected' || k === 'multiple') n[k] = !!v;
      else if (k === 'value') n.value = v;
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  let toast = (m) => window.s360.aviso?.(m);
  const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) : '');
  const kb = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.round((b || 0) / 1024)} KB`);

  const ABIERTOS = new Set();   // documentos del proyecto desplegados (se repinta a menudo)
  async function subir(url, f, nota) {
    const r = await fetch(url, { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': f.type || 'application/pdf', 'X-Nombre': encodeURIComponent(f.name), ...(nota ? { 'X-Nota': encodeURIComponent(nota) } : {}) }, body: f });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d;
  }

  function montar(caja, o) {
    if (o.toast) toast = o.toast;
    const est = { planos: [], tipos: {}, abierto: ABIERTOS.has(o.proyecto_id) };
    const q = o.orden_id ? `orden_id=${o.orden_id}` : `proyecto_id=${o.proyecto_id}`;
    const cajaPaq = el('div', { class: 'paq' }); let paq = null;
    const cargar = async () => {
      api('GET', `/api/proyectos/${o.proyecto_id}/onshape`).then((x) => { est.onshape = x; pintar(); }).catch(() => {});
      try { const d = await api('GET', `/api/planos?${q}`); est.planos = o.orden_id ? d.planos : d.planos.filter((p) => p.de_proyecto); est.tipos = d.tipos; pintar(); }
      catch (e) { caja.replaceChildren(el('p', { class: 'error' }, e.message)); }
    };

    async function subirVarios(files, tipo) {
      const zips = [...files].filter((f) => /\.zip$/i.test(f.name)); const fs = [...files].filter((f) => !zips.includes(f));
      if (zips.length) { if (!paq) toast('El paquete de taller se sube en la OT de diseño, no en el proyecto', true); else await paq.subir(zips[0]); }
      if (!fs.length) return;
      let ok = 0; const nuevos = []; const revs = [];
      for (const [i, f] of fs.entries()) {
        toast(`Subiendo ${i + 1} de ${fs.length}: ${f.name}…`);
        try {
          const d = await subir(`/api/planos?${q}&tipo=${tipo}`, f);
          ok++; (d.nuevo ? nuevos : revs).push(`${d.codigo || d.titulo}${d.nuevo ? '' : ` → Rev. ${d.rev}`}`);
        } catch (e) { toast(`${f.name}: ${e.message}`, true); await new Promise((r) => setTimeout(r, 1500)); }
      }
      if (ok) toast(`${ok} subido${ok > 1 ? 's' : ''}${revs.length ? ` · revisiones nuevas: ${revs.join(', ')}` : ''}`);
      await cargar();
    }

    function nuevaRevision(p) {
      const input = el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png', hidden: true });
      input.onchange = async () => {
        const f = input.files[0];
        if (!f) return;
        const nota = window.prompt(`¿Qué cambia en ${p.codigo || p.titulo}? (lo verán los operarios)`, '') ?? null;
        if (nota === null) return;
        try { const d = await subir(`/api/planos/${p.id}/revision`, f, nota); toast(`Rev. ${d.rev} subida: avisados los operarios que lo tienen planificado`); await cargar(); }
        catch (e) { toast(e.message, true); }
      };
      document.body.append(input); input.click(); setTimeout(() => input.remove(), 60000);
    }

    function dlgTareas(p) {
      const marcadas = new Set(p.tareas || []);
      const d = el('dialog', { class: 'dlg-pregunta pl-dlg-tareas' });
      const cerrar = () => { d.close(); d.remove(); };
      d.append(el('h2', {}, `¿Para qué tareas es «${p.codigo || p.titulo}»?`),
        el('p', { class: 'ayuda' }, 'Sin marcar ninguna, es para toda la OT. Los operarios lo ven en esos trabajos de Mi día.'),
        el('div', { class: 'pl-tareas' }, (o.tareas || []).map((t) => el('label', {},
          el('input', { type: 'checkbox', checked: marcadas.has(t.id), onchange: (ev) => (ev.target.checked ? marcadas.add(t.id) : marcadas.delete(t.id)) }),
          ` ${t.numero ? `${t.numero} · ` : ''}${t.nombre}`))),
        el('div', { class: 'acciones' },
          el('button', { type: 'button', class: 'ghost', onclick: cerrar }, 'Cancelar'),
          el('button', { type: 'button', class: 'primario', onclick: async () => {
            try { await api('PUT', `/api/planos/${p.id}`, { tareas: [...marcadas] }); cerrar(); await cargar(); } catch (e) { toast(e.message, true); }
          } }, 'Guardar')));
      document.body.append(d); d.showModal();
    }

    function fila(p) {
      const v = p.revisiones[0];
      const ed = o.editar;
      const campo = (k, ancho, ph) => (ed ? el('input', { class: `pl-in ${ancho}`, value: p[k] || '', placeholder: ph, 'aria-label': ph,
        onchange: async (ev) => { try { await api('PUT', `/api/planos/${p.id}`, { [k]: ev.target.value }); p[k] = ev.target.value; } catch (e) { toast(e.message, true); ev.target.value = p[k] || ''; } } })
        : el('span', {}, p[k] || ''));
      const para = p.de_proyecto ? 'Todo el proyecto' : p.de_diseno ? 'Toda la partida'
        : !p.tareas?.length ? 'Toda la OT'
          : p.tareas.map((id) => (o.tareas || []).find((t) => t.id === id)).filter(Boolean).map((t) => t.numero || t.nombre).join(' · ') || 'Toda la OT';
      return el('tr', {},
        el('td', {}, v ? el('a', { href: `/api/planos/rev/${v.id}/archivo`, target: '_blank', rel: 'noopener', class: 'pl-mini-pc', title: 'Abrir el PDF' },
          el('img', { src: `/api/planos/rev/${v.id}/pag/1`, alt: '', loading: 'lazy' })) : null),
        el('td', { class: 'pl-doc' }, el('div', { class: 'pl-cod-tit' }, campo('codigo', 'cod', 'Nº plano'), campo('titulo', 'tit', 'Título')),
          v ? el('small', {}, `${v.paginas > 1 ? `${v.paginas} págs · ` : ''}${kb(v.bytes)} · ${fecha(v.creado)}${v.por ? ` · ${v.por}` : ''}`) : null,
          v?.nota ? el('small', { class: 'pl-nota-pc' }, `Rev. ${v.rev_txt}: ${v.nota}`) : null),
        el('td', {}, ed ? el('select', { 'aria-label': 'Tipo', onchange: async (ev) => { try { await api('PUT', `/api/planos/${p.id}`, { tipo: ev.target.value }); } catch (e) { toast(e.message, true); } } },
          Object.entries(est.tipos).map(([k, t]) => el('option', { value: k, selected: p.tipo === k }, t))) : el('span', { class: 'chip' }, est.tipos[p.tipo] || p.tipo)),
        el('td', { class: 'pl-revs' }, p.revisiones.map((r, i) => el('a', { class: `pl-rev${i ? ' vieja' : ''}`, href: `/api/planos/rev/${r.id}/archivo`, target: '_blank', rel: 'noopener',
          title: `${i ? 'Sustituida' : 'Vigente'} · ${fecha(r.creado)}${r.por ? ` · ${r.por}` : ''}${r.nota ? `\n${r.nota}` : ''}` }, r.rev_txt))),
        el('td', {}, ed && !p.de_proyecto && !p.de_diseno && (o.tareas || []).length ? el('button', { type: 'button', class: 'ghost mini', onclick: () => dlgTareas(p) }, para) : para),
        el('td', { class: 'pl-vistos' }, p.de_proyecto && !o.orden_id ? '—'
          : [p.vistos?.length ? el('span', { class: 'ok', title: p.vistos.map((x) => `${x.nombre} · ${new Date(x.visto_en).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`).join('\n') }, `✔ ${p.vistos.length}`) : null,
            p.sin_ver?.length ? el('span', { class: 'no', title: p.sin_ver.join('\n') }, `${p.vistos?.length ? ' · ' : ''}${p.sin_ver.length} sin ver`) : null,
            !p.vistos?.length && !p.sin_ver?.length ? el('span', { class: 'ayuda' }, 'nadie planificado') : null]),
        el('td', { class: 'pl-acc-pc' }, ed ? [
          el('button', { type: 'button', class: 'ghost mini', title: 'Subir una revisión nueva', onclick: () => nuevaRevision(p) }, '⬆ Rev.'),
          el('button', { type: 'button', class: 'ghost mini', title: 'Quitar el plano', 'aria-label': 'Quitar', onclick: async () => {
            if (!window.confirm(`¿Quitar «${p.codigo || p.titulo}»? Dejará de salir a los operarios.`)) return;
            try { await api('DELETE', `/api/planos/${p.id}`); await cargar(); } catch (e) { toast(e.message, true); }
          } }, '🗑')] : null));
    }

    function pintar() {
      const deOT = est.planos.filter((p) => !p.de_proyecto && !p.de_diseno); const deDis = est.planos.filter((p) => p.de_diseno);
      const deProy = est.planos.filter((p) => p.de_proyecto);
      const tipoSel = el('select', { 'aria-label': 'Tipo de lo que subes' }, Object.entries(est.tipos).map(([k, t]) => el('option', { value: k, selected: k === (o.orden_id ? 'fabricacion' : 'ficha') }, t)));
      const input = el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,.zip', multiple: true, hidden: true, onchange: () => { subirVarios(input.files, tipoSel.value); input.value = ''; } });
      const zona = o.editar ? el('div', { class: 'pl-drop', tabindex: 0, role: 'button', onclick: (ev) => { if (ev.target.tagName !== 'SELECT') input.click(); },
        onkeydown: (ev) => { if (ev.key === 'Enter') input.click(); },
        ondragover: (ev) => { ev.preventDefault(); ev.currentTarget.classList.add('encima'); },
        ondragleave: (ev) => ev.currentTarget.classList.remove('encima'),
        ondrop: (ev) => { ev.preventDefault(); ev.currentTarget.classList.remove('encima'); subirVarios(ev.dataTransfer.files, tipoSel.value); } },
      el('span', {}, o.orden_id ? 'Arrastra aquí el ZIP del paquete de taller o los PDF sueltos, o pulsa para elegirlos · los PDF, como ' : 'Arrastra aquí los PDF (varios a la vez) o pulsa para elegirlos · como '), tipoSel,
      el('small', {}, 'Si el nombre trae el nº de plano y la revisión («ESC-02 Rev B.pdf»), se rellenan solos; un nº que ya existe entra como revisión nueva.'),
      o.orden_id ? el('a', { class: 'paq-md', href: '/api/paquetes/instrucciones.md', onclick: (ev) => ev.stopPropagation() }, 'Descargar las instrucciones para Claude o ChatGPT') : null, input) : null;
      const cab = el('tr', {}, ['', 'Documento', 'Tipo', 'Rev.', 'Para', 'Visto por', ''].map((t) => el('th', {}, t)));
      const tabla = est.planos.length ? el('table', { class: 'pl-tabla' }, el('thead', {}, cab), el('tbody', {},
        o.orden_id && deOT.length ? el('tr', { class: 'pl-grupo' }, el('td', { colspan: 7 }, 'De esta OT')) : null, deOT.map(fila),
        deDis.length ? el('tr', { class: 'pl-grupo' }, el('td', { colspan: 7 }, 'De la OT de diseño de esta partida')) : null, deDis.map(fila),
        o.orden_id && deProy.length ? el('tr', { class: 'pl-grupo' }, el('td', { colspan: 7 }, 'Del proyecto (salen en todas sus OT)')) : null, deProy.map(fila)))
        : el('p', { class: 'ayuda' }, o.orden_id ? 'Sin planos todavía.' : 'Sin documentos del proyecto. Lo que subas aquí sale en todas sus OT.');
      const n = est.planos.length;
      const os = est.onshape;
      const lineaOs = !os ? null : os.url
        ? el('p', { class: 'pl-onshape' }, '🟦 Onshape: ', el('a', { href: os.url, target: '_blank', rel: 'noopener' }, 'abrir el documento del proyecto ↗'),
          os.por ? el('span', { class: 'ayuda' }, ` · creado por ${os.por}`) : null,
          !o.orden_id && o.editar ? el('button', { type: 'button', class: 'ghost mini', title: 'Volver a escribir en los rótulos de sus planos el cliente, el código, el responsable… (como esté ahora en Planéalo)', onclick: async (ev) => {
            ev.target.disabled = true;
            try { const r = await api('POST', `/api/proyectos/${o.proyecto_id}/onshape/rotulos`); toast(r.aviso ? `Rótulos: ${r.aviso}` : `🏷 Rótulos actualizados: ${r.cambiadas} dato(s) en ${r.elementos} elemento(s)`, !!r.aviso && !r.cambiadas); }
            catch (e) { toast(e.message, true); }
            ev.target.disabled = false;
          } }, '🏷 Actualizar rótulos') : null,
          os.aviso ? el('div', { class: 'pl-aviso' }, `⚠ ${os.aviso}`) : null)
        : !o.orden_id && o.editar ? (os.conectado
          ? el('p', { class: 'pl-onshape' }, el('button', { type: 'button', class: 'ghost', onclick: async (ev) => {
            ev.target.disabled = true; ev.target.textContent = 'Creando en Onshape…';
            try { const r = await api('POST', `/api/proyectos/${o.proyecto_id}/onshape`); toast(r.aviso ? `Creado, con un aviso: ${r.aviso}` : `Creado en Onshape: «${r.nombre}»`, !!r.aviso); window.open(r.url, '_blank'); cargar(); }
            catch (e) { toast(e.message, true); ev.target.disabled = false; ev.target.textContent = '🟦 Crear su documento en Onshape'; }
          } }, '🟦 Crear su documento en Onshape'), el('span', { class: 'ayuda' }, ' en la carpeta cliente › obra'))
          : el('p', { class: 'ayuda pl-onshape' }, '🟦 Onshape sin conectar (⚙ Ajustes › Planos y Onshape)')) : null;
      const cuerpo = el('div', { class: 'pl-cuerpo' }, lineaOs, zona, o.orden_id ? cajaPaq : null, tabla);
      if (o.orden_id) {
        caja.replaceChildren(el('section', { class: 'pl-bloque' }, el('h3', {}, '📐 Planos y documentos', n ? el('span', { class: 'chip' }, `${n}`) : null), cuerpo));
      } else {
        const det = el('details', { class: 'pl-bloque pl-plegable pl-compacto' }, el('summary', {}, '📐 Documentos del proyecto', n ? el('span', { class: 'chip' }, `${n}`) : null), cuerpo);
        det.open = !!est.abierto;
        det.addEventListener('toggle', () => { est.abierto = det.open; if (det.open) ABIERTOS.add(o.proyecto_id); else ABIERTOS.delete(o.proyecto_id); });
        caja.replaceChildren(det);
      }
    }
    if (o.orden_id && window.s360paquetes) paq = window.s360paquetes.montar(cajaPaq, { orden_id: o.orden_id, proyecto_id: o.proyecto_id, editar: o.editar, toast, alCambiar: () => cargar() });
    cargar();
    return { cargar };
  }

  window.s360planos = { montar };
})();
