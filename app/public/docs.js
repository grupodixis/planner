/* Página pública: la subcontrata sube la documentación que le pedimos (sin cuenta ni contraseña). */
(() => {
  'use strict';
  const t = new URLSearchParams(location.search).get('t') || '';
  const app = document.getElementById('app');
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['disabled', 'hidden'].includes(k)) n[k] = !!v; else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const fecha = (f) => (f ? new Date(`${f}T12:00:00`).toLocaleDateString('es-ES') : '');
  const EST = { ok: ['✔ Recibido', 'ok'], recibido: ['✔ Recibido, lo revisamos', 'ok'], falta: ['Falta', 'aviso'], caducado: ['Caducado', 'aviso'], por_vencer: ['Caduca pronto', 'aviso'], sin_fecha: ['Sin fecha de caducidad', 'aviso'] };
  async function cargar() {
    let d;
    try { const r = await fetch(`/api/docs-portal/${encodeURIComponent(t)}`); d = await r.json(); if (!r.ok) throw new Error(d.error || 'Enlace no válido'); }
    catch (e) { app.replaceChildren(el('div', { class: 'hoja' }, el('p', {}, e.message))); return; }
    const pend = d.items.filter((x) => !['ok', 'recibido'].includes(x.estado)).length;
    const grupos = new Map(); for (const x of d.items) { if (!grupos.has(x.de)) grupos.set(x.de, []); grupos.get(x.de).push(x); }
    const notas = el('textarea', { rows: 3, style: 'width:100%' }); notas.value = d.notas || '';
    app.replaceChildren(el('div', { class: 'hoja' },
      el('div', { class: 'cab' }, el('div', {}, el('div', { class: 'emp' }, d.empresa.nombre), el('div', { class: 'emp-datos' }, [d.empresa.telefono, d.empresa.email].filter(Boolean).join(' · '))),
        el('div', { class: 'ref' }, el('div', { class: 'tit' }, 'Documentación de'), el('div', { class: 'cod' }, d.subcontrata))),
      el('div', { class: `banda ${pend ? 'aviso' : 'ok'}` }, pend ? `Nos falta${pend > 1 ? 'n' : ''} ${pend} documento${pend > 1 ? 's' : ''}. Súbalos aquí (PDF o foto), cada uno en su sitio.` : '✔ Lo tenemos todo. Gracias.'),
      d.mensaje ? el('p', { class: 'nota-pet' }, d.mensaje) : null,
      ...[...grupos].map(([de, items]) => el('section', {}, el('h2', {}, de),
        el('table', {}, el('tbody', {}, items.map((x) => fila(x)))))),
      el('h2', {}, 'Algo que debamos saber'),
      el('p', { class: 'intro' }, 'Si un trabajador ya no trabaja con ustedes, o algo de la lista no les corresponde, díganoslo aquí.'),
      notas, el('p', {}, el('button', { type: 'button', onclick: async () => {
        const r = await fetch(`/api/docs-portal/${encodeURIComponent(t)}/notas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notas: notas.value }) });
        alert(r.ok ? 'Guardado. Gracias.' : 'No se ha podido guardar');
      } }, 'Guardar nota'))));
  }
  function fila(x) {
    const [txt, cls] = EST[x.estado] || [x.estado, 'aviso'];
    const vence = x.caduca ? el('input', { type: 'date', title: 'Fecha de caducidad del documento' }) : null;
    const inp = el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp', hidden: true });
    const btn = el('button', { type: 'button', onclick: () => inp.click() }, ['ok', 'recibido'].includes(x.estado) ? 'Subir otro' : '⬆ Subir');
    const msg = el('small', {});
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      if (f.size > 6 * 1024 * 1024) { msg.textContent = 'Pasa de 6 MB'; return; }
      btn.disabled = true; msg.textContent = 'Subiendo…';
      try {
        const r = await fetch(`/api/docs-portal/${encodeURIComponent(t)}/subir?i=${x.i}${vence?.value ? `&vence=${vence.value}` : ''}`, { method: 'POST', headers: { 'Content-Type': f.type, 'X-Nombre': encodeURIComponent(f.name) }, body: f });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'No se ha podido subir');
        cargar();
      } catch (e) { msg.textContent = e.message; btn.disabled = false; }
    };
    return el('tr', {},
      el('td', { class: 'desc' }, el('b', {}, x.tipo), x.ayuda ? el('div', { class: 'emp-datos' }, x.ayuda) : null),
      el('td', { 'data-t': 'Estado' }, el('span', { class: `banda ${cls}`, style: 'padding:2px 8px;margin:0;display:inline-block' }, txt), x.vence ? el('div', { class: 'emp-datos' }, `caduca el ${fecha(x.vence)}`) : null),
      el('td', { class: 'num acc' }, vence ? el('label', { class: 'emp-datos' }, 'Caduca el ', vence) : null, ' ', btn, inp, el('div', {}, msg)));
  }
  cargar();
})();
