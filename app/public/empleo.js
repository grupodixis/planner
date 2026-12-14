/* Página pública de empleo (sin sesión).
   ?o=<token>  la oferta: datos de contacto, consentimiento y CV
   ?c=<token>  su entrevista por escrito, una pregunta cada vez (se guarda cada respuesta) */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v ?? ''; else if (k === 'checked') n.checked = !!v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const q = new URLSearchParams(location.search);
  const api = async (m, u, b) => { const r = await fetch(u, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'No se pudo'); return j; };
  const hoja = (...h) => app.replaceChildren(el('div', { class: 'hoja em' }, ...h));
  const error = (m) => hoja(el('p', { class: 'vacio' }, m));

  async function oferta(t) {
    let d; try { d = await api('GET', `/api/empleo/o/${encodeURIComponent(t)}`); } catch (e) { return error(e.message); }
    const p = d.puesto; document.title = `${p.nombre} · ${d.empresa}`;
    const f = { nombre: el('input', { autocomplete: 'name', required: true }), telefono: el('input', { type: 'tel', autocomplete: 'tel' }), email: el('input', { type: 'email', autocomplete: 'email' }), localidad: el('input', { autocomplete: 'address-level2' }),
      consentimiento: el('input', { type: 'checkbox' }), bolsa: el('input', { type: 'checkbox' }), cv: el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp' }) };
    const msg = el('p', { class: 'error' });
    hoja(el('span', { class: 'emp' }, d.empresa), el('h1', {}, p.nombre),
      p.descripcion ? el('p', { class: 'txt' }, p.descripcion) : null,
      (p.requisitos || []).length ? [el('b', {}, 'Buscamos'), el('ul', {}, p.requisitos.map((r) => el('li', {}, r.texto)))] : null,
      el('p', {}, [p.zona && `📍 ${p.zona}`, p.jornada && `🕐 ${p.jornada}`, p.incorporacion && `📅 ${p.incorporacion}`].filter(Boolean).join('   ')),
      el('form', { onsubmit: async (e) => {
        e.preventDefault(); msg.textContent = '';
        const b = e.submitter; b.disabled = true;
        try {
          const r = await api('POST', `/api/empleo/o/${encodeURIComponent(t)}`, { nombre: f.nombre.value, telefono: f.telefono.value, email: f.email.value, localidad: f.localidad.value, consentimiento: f.consentimiento.checked, bolsa: f.bolsa.checked });
          const fi = f.cv.files[0];
          if (fi) { if (fi.size > 6e6) throw new Error('El CV pasa de 6 MB'); await fetch(`/api/empleo/c/${r.token}/cv`, { method: 'POST', headers: { 'Content-Type': fi.type }, body: fi }); }
          location.replace(`/empleo.html?c=${r.token}`);
        } catch (er) { msg.textContent = er.message; b.disabled = false; }
      } },
      el('b', {}, 'Apúntate (5 minutos)'),
      el('label', {}, 'Nombre y apellidos', f.nombre), el('label', {}, 'Teléfono', f.telefono), el('label', {}, 'Correo', f.email), el('label', {}, 'Localidad', f.localidad), el('label', {}, 'CV (opcional: PDF o foto)', f.cv),
      el('label', { class: 'check' }, f.consentimiento, el('span', {}, `Acepto que ${d.empresa} trate mis datos para este proceso de selección. Se guardan como máximo 12 meses y después se borran; puedo pedir que se borren antes.`)),
      el('label', { class: 'check' }, f.bolsa, el('span', {}, 'Quiero que me tengáis en cuenta para otros puestos (bolsa de empleo).')),
      msg, el('button', { type: 'submit' }, 'Seguir: unas preguntas'),
      el('p', { class: 'legal' }, 'Después te hacemos unas preguntas sobre tu experiencia. Las contestas por escrito, a tu ritmo; si cierras, puedes seguir luego con el mismo enlace.')));
  }

  async function entrevista(t) {
    let d; try { d = await api('GET', `/api/empleo/c/${encodeURIComponent(t)}`); } catch (e) { return error(e.message); }
    document.title = `Entrevista · ${d.empresa}`;
    if (d.hecha) return hoja(el('span', { class: 'emp' }, d.empresa), el('h1', {}, '¡Gracias!'), el('p', {}, `Hemos recibido tus respuestas${d.puesto ? ` para ${d.puesto}` : ''}. Si encajas, te llamaremos para conocernos.`), cvBloque(t, d));
    const rs = [...(d.respuestas || [])];
    let i = rs.findIndex((x, k) => k < d.preguntas.length && (x == null)); if (i < 0) i = rs.length < d.preguntas.length ? rs.length : d.preguntas.length - 1;
    const pinta = () => {
      const caja = el('textarea', { value: rs[i] || '', placeholder: 'Escribe tu respuesta…' });
      const ultima = i === d.preguntas.length - 1;
      const enviar = async (b, terminar) => {
        b.disabled = true;
        try { const r = await api('POST', `/api/empleo/c/${encodeURIComponent(t)}/responder`, { i, respuesta: caja.value, terminar }); rs[i] = caja.value; if (r.fin) return entrevista(t); i += 1; pinta(); } catch (e) { alert(e.message); b.disabled = false; }
      };
      hoja(el('span', { class: 'emp' }, `${d.empresa}${d.puesto ? ` · ${d.puesto}` : ''}`), el('p', {}, `Hola, ${d.nombre.split(' ')[0]}. Contesta con tus palabras; no hay respuestas buenas o malas.`),
        el('div', { class: 'prog' }, el('span', { style: `width:${Math.round(100 * i / d.preguntas.length)}%` })),
        el('div', { class: 'chat' }, d.preguntas.slice(0, i).map((p, k) => [el('div', { class: 'q' }, p), el('div', { class: 'a' }, rs[k] || '—')]), el('div', { class: 'q' }, el('b', {}, `${i + 1}/${d.preguntas.length} · `), d.preguntas[i])),
        el('div', { class: 'form' }, caja, el('div', { class: 'fila' },
          i > 0 ? el('button', { type: 'button', class: 'ghost', onclick: () => { i -= 1; pinta(); } }, '← Anterior') : null,
          el('button', { type: 'button', onclick: (e) => enviar(e.currentTarget, ultima) }, ultima ? 'Enviar y terminar' : 'Siguiente →'),
          !ultima ? el('button', { type: 'button', class: 'ghost', onclick: (e) => { if (confirm('¿Terminar ya? Las preguntas que queden se envían en blanco.')) enviar(e.currentTarget, true); } }, 'Terminar aquí') : null)),
        cvBloque(t, d));
      caja.focus();
    };
    pinta();
  }
  function cvBloque(t, d) {
    if (d.cv) return el('p', { class: 'legal' }, '📄 CV recibido.');
    const f = el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp', onchange: async () => { const fi = f.files[0]; if (!fi) return; if (fi.size > 6e6) return alert('Pasa de 6 MB'); const r = await fetch(`/api/empleo/c/${encodeURIComponent(t)}/cv`, { method: 'POST', headers: { 'Content-Type': fi.type }, body: fi }); if (r.ok) { d.cv = true; f.replaceWith(el('span', {}, '📄 CV recibido. ¡Gracias!')); } else alert('No se pudo subir'); } });
    return el('label', {}, '¿Quieres añadir tu CV? (opcional)', f);
  }

  if (q.get('o')) oferta(q.get('o'));
  else if (q.get('c')) entrevista(q.get('c'));
  else error('Enlace no válido.');
})();
