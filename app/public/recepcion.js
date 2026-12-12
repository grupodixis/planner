/* Página pública: quien firma (director de obra o técnico del contratista) completa sus datos, descarga el acta de
   recepción y los certificados de buena ejecución ya rellenos y sube los firmados (sin cuenta ni contraseña). */
(() => {
  'use strict';
  const t = new URLSearchParams(location.search).get('t') || '';
  const app = document.getElementById('app');
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['disabled', 'hidden'].includes(k)) n[k] = !!v; else if (k === 'value') n.value = v ?? ''; else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const base = `/api/recepcion-portal/${encodeURIComponent(t)}`;
  const EST = { ok: ['✔ Recibido y correcto', 'ok'], recibido: ['✔ Recibido, lo revisamos', 'ok'], falta: ['Pendiente', 'aviso'], faltas: ['Le falta algo', 'aviso'] };
  async function cargar() {
    let d;
    try { const r = await fetch(base); d = await r.json(); if (!r.ok) throw new Error(d.error || 'Enlace no válido'); }
    catch (e) { app.replaceChildren(el('div', { class: 'hoja' }, el('p', {}, e.message))); return; }
    const sub = d.modalidad === 'subcontrata';
    const pend = d.documentos.filter((x) => !['ok', 'recibido'].includes(x.estado)).length;
    const f = d.firmante || {}; const vb = d.vb || {};
    const inp = (o, k, ph) => el('input', { value: o[k] || '', placeholder: ph || '', 'data-k': k, style: 'width:100%' });
    const fFirm = el('div', { class: 'rcp-grid' },
      el('label', {}, 'Nombre y apellidos', inp(f, 'nombre')), el('label', {}, 'Titulación', inp(f, 'titulacion', 'Arquitecto, Ingeniero, Arquitecto técnico…')),
      el('label', {}, 'Nº de colegiado', inp(f, 'colegiado')), el('label', {}, 'Colegio', inp(f, 'colegio')),
      el('label', {}, 'Cargo y organismo (si es de una administración)', inp(f, 'cargo')));
    const fVb = el('div', { class: 'rcp-grid' },
      el('label', {}, 'Nombre', inp(vb, 'nombre')), el('label', {}, 'Cargo', inp(vb, 'cargo')), el('label', {}, 'Entidad', inp(vb, 'entidad')), el('label', {}, 'NIF / DNI', inp(vb, 'nif')));
    const leer = (c) => Object.fromEntries([...c.querySelectorAll('input')].map((i) => [i.dataset.k, i.value]));
    const msgDatos = el('small', {});
    app.replaceChildren(el('div', { class: 'hoja' },
      el('div', { class: 'cab' }, el('div', {}, el('div', { class: 'emp' }, d.empresa.nombre), el('div', { class: 'emp-datos' }, [d.empresa.telefono, d.empresa.email].filter(Boolean).join(' · '))),
        el('div', { class: 'ref' }, el('div', { class: 'tit' }, 'Recepción de obra'), el('div', { class: 'cod' }, d.referencia))),
      el('h2', {}, d.obra), el('p', { class: 'intro' }, [d.lugar, sub ? `Contratista principal: ${d.contratista || ''}` : `Para: ${d.entidad || ''}`].filter(Boolean).join(' · ')),
      el('div', { class: `banda ${pend ? 'aviso' : 'ok'}` }, pend ? `Para cerrar la obra necesitamos ${pend === 1 ? 'un documento firmado' : `${pend} documentos firmados`}. 1) Revise sus datos; 2) descargue cada documento; 3) fírmelo y séllelo (todas las hojas) y súbalo aquí.` : '✔ Lo tenemos todo. Muchas gracias.'),
      el('h2', {}, `1 · ${sub ? 'Técnico del contratista que firma' : 'Director de las obras'}`), fFirm,
      el('h2', {}, `2 · Visto bueno de ${sub ? 'la empresa contratista' : 'la entidad contratante'}`), fVb,
      el('p', {}, el('button', { type: 'button', onclick: async () => {
        msgDatos.textContent = 'Guardando…';
        const r = await fetch(`${base}/datos`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ firmante: leer(fFirm), vb: leer(fVb) }) });
        msgDatos.textContent = r.ok ? '✔ Guardado: los documentos ya salen con estos datos' : 'No se ha podido guardar';
      } }, 'Guardar datos'), ' ', msgDatos),
      el('h2', {}, '3 · Documentos'),
      el('table', {}, el('tbody', {}, d.documentos.map((x) => fila(x)))),
      el('p', { class: 'emp-datos' }, 'Los certificados siguen el modelo de la clasificación de contratistas de obras: firma, sello y rúbrica en todas las hojas, con el visto bueno firmado y sellado. Si algo no es correcto, corríjalo a mano sobre el documento o escríbanos.')));
  }
  function fila(x) {
    const [txt, cls] = EST[x.estado] || [x.estado, 'aviso'];
    const inp = el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp', hidden: true });
    const btn = el('button', { type: 'button', onclick: () => inp.click() }, x.estado === 'falta' ? '⬆ Subir firmado' : 'Subir otro');
    const msg = el('small', {});
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      if (f.size > 12 * 1024 * 1024) { msg.textContent = 'Pasa de 12 MB'; return; }
      btn.disabled = true; msg.textContent = 'Subiendo…';
      try {
        const r = await fetch(`${base}/subir/${encodeURIComponent(x.clave)}`, { method: 'POST', headers: { 'Content-Type': f.type, 'X-Nombre': encodeURIComponent(f.name) }, body: f });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'No se ha podido subir');
        cargar();
      } catch (e) { msg.textContent = e.message; btn.disabled = false; }
    };
    return el('tr', {},
      el('td', { class: 'desc' }, el('b', {}, x.nombre), x.faltan?.length ? el('div', { class: 'emp-datos' }, `Falta: ${x.faltan.join(' · ')}`) : null),
      el('td', { 'data-t': 'Estado' }, el('span', { class: `banda ${cls}`, style: 'padding:2px 8px;margin:0;display:inline-block' }, txt)),
      el('td', { class: 'num acc' }, el('a', { href: `${base}/pdf/${encodeURIComponent(x.clave)}`, target: '_blank', rel: 'noopener' }, '📄 Descargar'), ' ', btn, inp, el('div', {}, msg)));
  }
  cargar();
})();
