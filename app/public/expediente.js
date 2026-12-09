/* Expediente de un presupuesto o de un proyecto (expediente.html?p2=ID o ?proyecto=ID): los documentos de la obra,
   de dónde salen y lo que la IA ha leído de ellos, y las notas de agentes y personas. Lo que escribe una persona
   manda sobre lo de los agentes. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'selected'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (t) => window.s360.aviso(t);
  const q = new URLSearchParams(location.search);
  const ref = q.get('proyecto') ? { proyecto: Number(q.get('proyecto')) } : { p2: Number(q.get('p2')) };
  const qs = () => (ref.proyecto ? `proyecto=${ref.proyecto}` : `p2=${ref.p2}`);
  const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: '2-digit' }) : '');
  const TIPO = { lectura: '📖 Lectura', supuesto: '💭 Supuesto', duda: '❓ Duda', decision: '✅ Decisión', respuesta_cliente: '💬 Respuesta del cliente', aviso: '⚠ Aviso', nota: '📝 Nota' };
  const DE = { expediente: null, partida: 'nota de la partida', observacion: 'observación', pregunta: 'pregunta al cliente' };
  const filtro = { vigentes: true, partida: '', quien: '' };
  let D = null;

  async function cargar() {
    try { D = await api('GET', `/api/expediente?${qs()}`); } catch (e) { $('#exp').replaceChildren(el('p', { class: 'ayuda' }, e.message)); return; }
    pintar();
  }

  function pintar() {
    const titulo = D.proyecto ? `${D.proyecto.codigo} · ${D.proyecto.nombre || ''}` : D.presupuestos.map((p) => `${p.codigo} · ${p.titulo || ''}`).join(' · ');
    $('#exp').replaceChildren(
      el('div', { class: 'exp-cab' }, el('h2', {}, `📁 Expediente · ${titulo}`),
        D.proyecto ? el('a', { href: `/proyectos.html?p=${D.proyecto.id}` }, 'Abrir el proyecto →') : null,
        ...D.presupuestos.map((p) => el('a', { href: `/presupuestos2.html?p=${p.id}` }, `Presupuesto ${p.codigo} →`))),
      el('p', { class: 'ayuda' }, 'Todo lo que se sabe de la obra: los documentos de cada módulo (no se copian: se reúnen aquí) y las notas de las personas y de los agentes. Los agentes leen lo vigente; lo que escribe o corrige una persona manda.'),
      el('div', { class: 'exp-dos' }, el('section', { class: 'panel exp-docs' }, ...documentos()), el('section', { class: 'panel exp-notas' }, ...notas())));
  }

  /* ---------- documentos ---------- */
  function documentos() {
    const subir = el('input', { type: 'file', multiple: true, hidden: true, onchange: async (ev) => {
      const ids = [];
      try {
        for (const f of ev.target.files) {
          const r = await fetch('/api/archivos', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Nombre': encodeURIComponent(f.name) }, body: f });
          const j = await r.json(); if (!r.ok) throw new Error(`${f.name}: ${j.error || 'no se pudo subir'}`); ids.push(j.id);
        }
        await api('POST', '/api/expediente/documentos', { ...ref, archivo_ids: ids }); aviso(`${ids.length} documento(s) añadido(s)`); cargar();
      } catch (e) { aviso(e.message); }
    } });
    const etapas = [['presupuesto', 'Del presupuesto (cliente, mediciones, planos de partida)'], ['proyecto', 'Del proyecto (planos de fabricación, talleres, incidencias, envíos, albaranes, facturas)']];
    return [
      el('h3', {}, `Documentos (${D.documentos.length})`, el('button', { type: 'button', class: 'ghost mini', onclick: () => subir.click(), title: 'Actas, fotos de obra, certificados… (hasta 12 a la vez)' }, '＋ Subir'), subir),
      D.documentos.length ? null : el('p', { class: 'ayuda' }, 'Aún no hay documentos.'),
      ...etapas.map(([k, t]) => {
        const ds = D.documentos.filter((d) => d.etapa === k);
        return ds.length ? [el('div', { class: 'exp-etapa' }, t), ...ds.map((d) => el('div', { class: 'exp-doc' },
          el('div', {}, el('span', { class: 'exp-chip' }, d.categoria), d.lectura ? el('span', { class: 'exp-chip lei', title: `Leído por ${d.lectura.agente || 'la IA'}${d.lectura.modelo ? ` (${d.lectura.modelo})` : ''}` }, '📖 leído') : null,
            el('a', { href: d.url, target: '_blank', rel: 'noopener' }, d.nombre)),
          el('small', {}, [fecha(d.fecha), d.donde].filter(Boolean).join(' · ')),
          d.lectura ? el('details', {}, el('summary', { class: 'ayuda' }, 'Lo que ha leído la IA'), el('p', {}, d.lectura.resumen || '')) : null))] : null;
      }),
    ];
  }

  /* ---------- notas ---------- */
  function notas() {
    const ns = D.notas.filter((n) => (!filtro.vigentes || n.vigente !== false)
      && (!filtro.partida || String(n.partida_id || '') === filtro.partida || (filtro.partida === 'general' && !n.partida_id))
      && (!filtro.quien || (filtro.quien === 'personas' ? n.persona : !n.persona)));
    const selPartida = (attrs = {}) => el('select', attrs, el('option', { value: '' }, 'Todo el expediente'), el('option', { value: 'general' }, 'Solo lo general'),
      D.partidas.map((p) => el('option', { value: String(p.id) }, `${p.codigo || ''} ${p.resumen}`.trim())));
    const fP = selPartida({ 'aria-label': 'Partida', onchange: (ev) => { filtro.partida = ev.target.value; pintar(); } }); fP.value = filtro.partida;
    // nueva nota
    const tipo = el('select', { 'aria-label': 'Tipo' }, ['nota', 'decision', 'respuesta_cliente', 'duda', 'aviso', 'supuesto'].map((t) => el('option', { value: t }, TIPO[t])));
    const part = el('select', { 'aria-label': 'Partida de la nota' }, el('option', { value: '' }, 'General'), D.partidas.map((p) => el('option', { value: String(p.id) }, `${p.codigo || ''} ${p.resumen}`.trim())));
    const ta = el('textarea', { placeholder: 'Decisión, respuesta del cliente, algo que hay que saber… Los agentes lo tendrán en cuenta y manda sobre lo suyo.' });
    const nueva = el('div', { class: 'exp-nueva' }, ta, tipo, D.partidas.length ? part : null,
      el('button', { type: 'button', class: 'primario', onclick: async () => {
        if (!ta.value.trim()) return;
        try { await api('POST', '/api/expediente/notas', { ...ref, p2: ref.p2 || D.presupuestos[0]?.id || null, partida: Number(part.value) || null, tipo: tipo.value, texto: ta.value }); cargar(); } catch (e) { aviso(e.message); }
      } }, 'Añadir'));
    return [
      el('h3', {}, `Notas (${ns.length})`),
      nueva,
      el('div', { class: 'exp-filtros' },
        el('label', { class: 'co-chk' }, el('input', { type: 'checkbox', checked: filtro.vigentes, onchange: (ev) => { filtro.vigentes = ev.target.checked; pintar(); } }), ' Solo lo vigente'),
        D.partidas.length ? fP : null,
        el('select', { 'aria-label': 'Quién', onchange: (ev) => { filtro.quien = ev.target.value; pintar(); } },
          [['', 'Personas y agentes'], ['personas', 'Solo personas'], ['agentes', 'Solo agentes']].map(([v, t]) => el('option', { value: v, selected: filtro.quien === v }, t)))),
      ns.length ? [...ns].reverse().map(nota) : el('p', { class: 'ayuda' }, 'No hay notas con estos filtros.'),
    ];
  }
  function nota(n) {
    const quien = n.persona ? `👤 ${n.usuario || 'persona'}` : `🤖 ${n.agente || 'agente'}`;
    const acc = [];
    if (n.editable) {
      acc.push(el('button', { type: 'button', class: 'ghost mini', onclick: () => cambiar(n, { vigente: !n.vigente }) }, n.vigente ? '✔ Resuelta' : '↺ Reabrir'));
      acc.push(el('button', { type: 'button', class: 'ghost mini', title: n.persona ? 'Corregir' : 'Corregir lo del agente: pasa a ser tuya y manda', onclick: () => { const t = prompt('Nota', n.texto); if (t != null && t.trim()) cambiar(n, { texto: t }); } }, '✎ Corregir'));
      acc.push(el('button', { type: 'button', class: 'ghost mini', onclick: () => { const t = prompt('Respuesta', n.respuesta || ''); if (t != null) cambiar(n, { respuesta: t }); } }, '💬 Responder'));
    } else if (n.url) acc.push(el('a', { class: 'ghost mini', href: n.url }, 'Abrir donde está →'));
    return el('div', { class: `exp-nota ${n.tipo} ${n.persona ? 'persona' : ''} ${n.vigente === false ? 'cerrada' : ''}` },
      el('div', { class: 'meta' }, el('b', {}, TIPO[n.tipo] || n.tipo), el('span', {}, quien), n.partida ? el('span', { class: 'exp-chip' }, n.partida) : null,
        DE[n.de] ? el('span', { class: 'exp-chip' }, DE[n.de]) : null, n.gravedad ? el('span', { class: 'exp-chip' }, n.gravedad) : null,
        n.vigente === false ? el('span', { class: 'exp-chip' }, 'resuelta') : null, el('span', {}, fecha(n.fecha))),
      el('div', { class: 'txt' }, n.texto),
      n.fuente ? el('small', { class: 'ayuda' }, `Fuente: ${n.fuente}${n.confianza ? ` · confianza ${n.confianza}` : ''}`) : null,
      n.respuesta ? el('div', { class: 'resp' }, `→ ${n.respuesta}`) : null,
      acc.length ? el('div', { class: 'acc' }, acc) : null);
  }
  async function cambiar(n, cambios) {
    try { await api('PUT', `/api/expediente/notas/${n.id}`, cambios); cargar(); } catch (e) { aviso(e.message); }
  }

  (async () => {
    let yo;
    try { yo = await api('GET', '/api/me'); } catch { location.href = '/login.html'; return; }
    window.s360.iniciar(yo);
    if (!ref.proyecto && !ref.p2) { $('#exp').replaceChildren(el('p', { class: 'ayuda' }, 'Abre el expediente desde un presupuesto, una composición o un proyecto.')); return; }
    cargar();
  })();
})();
