/* 👥 RRHH en el móvil del operario: firmar documentos (con el dedo), leer o firmar comunicados, contestar entrevistas
   y ver sus documentos firmados, EPIs y formación. Hoja a pantalla completa propia. window.midiaRrhh. */
(() => {
  'use strict';
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v ?? ''; else if (k === 'checked') n.checked = !!v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const api = async (m, u, b) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'No se pudo'); return j; };
  const aviso = (t) => (window.s360?.aviso ? window.s360.aviso(t) : alert(t));
  const fecha = (f) => (f ? new Date(`${String(f).slice(0, 10)}T12:00:00`).toLocaleDateString('es-ES') : '');
  let ult = null;
  let hoja = null;

  async function resumen() { try { ult = await api('GET', '/api/rrhh/mio'); } catch { ult = null; } return ult; }
  const ultimo = () => ult;
  const refrescarApp = () => resumen().then(() => window.midiaNav?.refrescar?.());

  function abrirHoja(titulo, ...cuerpo) {
    cerrar();
    hoja = el('div', { class: 'mr-hoja', role: 'dialog', 'aria-modal': 'true', 'aria-label': titulo },
      el('div', { class: 'mr-cab' }, el('button', { type: 'button', class: 'mr-x', 'aria-label': 'Cerrar', onclick: cerrar }, '←'), el('b', {}, titulo)),
      el('div', { class: 'mr-cuerpo' }, ...cuerpo));
    document.body.append(hoja); document.body.style.overflow = 'hidden';
    return hoja;
  }
  function cerrar() { if (hoja) { hoja.remove(); hoja = null; document.body.style.overflow = ''; } }

  // lienzo para firmar con el dedo
  function lienzo() {
    const c = el('canvas', { class: 'mr-firma', width: 600, height: 220, 'aria-label': 'Firma aquí con el dedo' });
    const x = c.getContext('2d'); x.lineWidth = 3; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#111';
    let dib = false; let trazos = 0;
    const pos = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]; };
    c.addEventListener('pointerdown', (e) => { dib = true; c.setPointerCapture(e.pointerId); const [a, b] = pos(e); x.beginPath(); x.moveTo(a, b); trazos += 1; e.preventDefault(); });
    c.addEventListener('pointermove', (e) => { if (!dib) return; const [a, b] = pos(e); x.lineTo(a, b); x.stroke(); e.preventDefault(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => c.addEventListener(ev, () => { dib = false; }));
    return { c, vacio: () => trazos === 0, borrar: () => { x.clearRect(0, 0, c.width, c.height); trazos = 0; }, png: () => c.toDataURL('image/png') };
  }
  const zonaFirma = (texto, alFirmar) => {
    const f = lienzo(); const leido = el('input', { type: 'checkbox' });
    const b = el('button', { type: 'button', class: 'mr-btn', onclick: async () => {
      if (!leido.checked) return aviso('Marca que lo has leído');
      if (f.vacio()) return aviso('Firma en el recuadro con el dedo');
      b.disabled = true; try { await alFirmar(f.png()); } catch (e) { aviso(e.message); b.disabled = false; }
    } }, '✍ Firmar');
    return el('div', { class: 'mr-zona' }, el('label', { class: 'mr-check' }, leido, ` ${texto}`), el('small', {}, 'Firma aquí:'), f.c,
      el('div', { class: 'mr-fila' }, el('button', { type: 'button', class: 'mr-btn ghost', onclick: f.borrar }, 'Borrar'), b));
  };

  async function firmar(id) {
    let f; try { f = await api('GET', `/api/rrhh/mio/firmas/${id}`); } catch (e) { return aviso(e.message); }
    abrirHoja(f.titulo, el('div', { class: 'mr-doc' }, f.cuerpo),
      zonaFirma('He leído el documento y lo acepto', async (png) => { await api('POST', `/api/rrhh/mio/firmas/${id}/firmar`, { leido: true, firma: png }); aviso('Firmado. Tienes una copia en Yo › Mis documentos'); cerrar(); await refrescarApp(); siguiente(); }));
  }
  async function comunicado(c) {
    fetch(`/api/rrhh/mio/comunicados/${c.id}/abierto`, { credentials: 'same-origin' }).catch(() => {});
    const adj = c.archivo_id ? el('a', { class: 'mr-btn ghost', href: `/api/rrhh/mio/comunicados/${c.id}/adjunto`, target: '_blank' }, '📎 Ver el adjunto') : null;
    abrirHoja(`📣 ${c.titulo}`, el('div', { class: 'mr-doc' }, c.texto), adj,
      c.requiere === 'firmar' ? zonaFirma('He leído y acepto', async (png) => { await api('POST', `/api/rrhh/mio/comunicados/${c.id}`, { firma: png }); aviso('Firmado'); cerrar(); await refrescarApp(); siguiente(); })
        : el('button', { type: 'button', class: 'mr-btn', onclick: async (e) => { e.currentTarget.disabled = true; await api('POST', `/api/rrhh/mio/comunicados/${c.id}`, {}); aviso('Gracias'); cerrar(); await refrescarApp(); siguiente(); } }, '✔ Leído'));
  }
  function entrevista(e) {
    const cajas = e.preguntas.map(() => el('textarea', { rows: 3, placeholder: 'Tu respuesta…' }));
    abrirHoja(`🗣 ${e.tipo_txt}`, el('p', { class: 'mr-nota' }, 'Unas preguntas de la empresa. Contesta con tus palabras; lo lee RRHH y tu encargado.'),
      ...e.preguntas.map((p, i) => el('label', { class: 'mr-preg' }, p, cajas[i])),
      el('button', { type: 'button', class: 'mr-btn', onclick: async (ev) => { ev.currentTarget.disabled = true; try { await api('POST', `/api/rrhh/mio/entrevistas/${e.id}`, { respuestas: cajas.map((x) => x.value) }); aviso('Enviado. ¡Gracias!'); cerrar(); await refrescarApp(); siguiente(); } catch (er) { aviso(er.message); ev.currentTarget.disabled = false; } } }, 'Enviar'));
  }
  // después de firmar uno, abre el siguiente pendiente (si lo hay)
  function siguiente() {
    if (!ult) return;
    if (ult.firmas[0]) firmar(ult.firmas[0].id);
    else if (ult.comunicados[0]) comunicado(ult.comunicados[0]);
  }
  function abrirHoy(que) {
    if (!ult) return;
    if (que === 'entrevista' && ult.entrevistas[0]) return entrevista(ult.entrevistas[0]);
    if (que === 'comunicado' && ult.comunicados[0]) return comunicado(ult.comunicados[0]);
    if (ult.firmas[0]) return firmar(ult.firmas[0].id);
    siguiente();
  }
  // tarjetas para Hoy: [prioridad, icono, título, detalle, acción]
  function tarjetas() {
    if (!ult) return [];
    const n = ult.firmas.length; const c = ult.comunicados.length; const e = ult.entrevistas.length;
    return [
      n && [1, '✍', `Firmar · ${n}`, ult.firmas.map((f) => f.titulo).slice(0, 2).join(' · '), () => abrirHoy('firma')],
      c && [1, '📣', c === 1 ? ult.comunicados[0].titulo : `Comunicados · ${c}`, ult.comunicados.some((x) => x.requiere === 'firmar') ? 'Léelo y fírmalo' : 'Léelo', () => abrirHoy('comunicado')],
      e && [2, '🗣', `Preguntas de RRHH`, `${ult.entrevistas[0].tipo_txt} · unos minutos`, () => abrirHoy('entrevista')],
    ].filter(Boolean);
  }
  async function misDocs() {
    await resumen();
    const u = ult || { firmados: [], entregas: [], formacion: [], firmas: [] };
    abrirHoja('📄 Mis documentos y firmas',
      u.firmas.length ? el('button', { type: 'button', class: 'mr-btn', onclick: () => firmar(u.firmas[0].id) }, `✍ Tienes ${u.firmas.length} para firmar`) : null,
      el('h4', {}, 'Firmados'), ...(u.firmados.length ? u.firmados.map((f) => el('a', { class: 'mr-it', href: `/api/rrhh/firmas/${f.id}/pdf`, target: '_blank' }, `📄 ${f.titulo}`, el('small', {}, fecha(f.firmado_en)))) : [el('p', { class: 'mr-nota' }, 'Nada todavía.')]),
      el('h4', {}, 'EPIs y herramienta'), ...(u.entregas.length ? u.entregas.map((e) => el('div', { class: 'mr-it' }, `${e.tipo === 'epi' ? '🦺' : '🧰'} ${e.lineas.map((l) => `${l.cantidad > 1 ? `${l.cantidad}× ` : ''}${l.articulo}`).join(', ')}`, el('small', {}, `${fecha(e.fecha)}${e.devuelto_en ? ' · devuelto' : ''}`))) : [el('p', { class: 'mr-nota' }, 'Nada registrado.')]),
      el('h4', {}, 'Formación'), ...(u.formacion.length ? u.formacion.map((f) => el('div', { class: 'mr-it' }, `🎓 ${f.curso}${f.horas ? ` · ${Number(f.horas)} h` : ''}`, el('small', {}, [fecha(f.fecha), f.caduca ? `caduca ${fecha(f.caduca)}` : null].filter(Boolean).join(' · ')))) : [el('p', { class: 'mr-nota' }, 'Nada registrado.')]));
  }

  const css = `.mr-hoja{position:fixed;inset:0;z-index:2000;background:var(--fondo,#111);color:var(--texto,#eee);display:flex;flex-direction:column}
.mr-cab{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid var(--borde,#333);padding-top:max(12px,env(safe-area-inset-top))}
.mr-x{font-size:20px;background:transparent;border:0;color:inherit;padding:4px 10px}
.mr-cuerpo{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:12px;padding-bottom:max(24px,env(safe-area-inset-bottom))}
.mr-doc{white-space:pre-line;line-height:1.5;font-size:15px;background:var(--panel,#1b1b1b);border:1px solid var(--borde,#333);border-radius:12px;padding:14px}
.mr-zona{display:flex;flex-direction:column;gap:8px}
.mr-firma{width:100%;height:auto;aspect-ratio:600/220;background:#fff;border-radius:10px;touch-action:none;border:2px dashed #999}
.mr-check{display:flex;gap:8px;align-items:center;font-size:15px}
.mr-check input{width:22px;height:22px}
.mr-fila{display:flex;gap:10px}
.mr-btn{flex:1;font:inherit;font-weight:700;padding:14px;border-radius:12px;border:0;background:var(--azul,#2f6fed);color:#fff;text-align:center;text-decoration:none}
.mr-btn.ghost{background:transparent;color:inherit;border:1px solid var(--borde,#444)}
.mr-btn:disabled{opacity:.5}
.mr-preg{display:flex;flex-direction:column;gap:6px;font-weight:600}
.mr-preg textarea{font:inherit;font-weight:400;padding:10px;border-radius:10px;border:1px solid var(--borde,#444);background:var(--panel,#1b1b1b);color:inherit}
.mr-nota{color:var(--suave,#999);font-size:13px;margin:0}
.mr-it{display:flex;flex-direction:column;padding:10px 12px;border:1px solid var(--borde,#333);border-radius:10px;color:inherit;text-decoration:none}
.mr-it small{color:var(--suave,#999)}
.mr-cuerpo h4{margin:8px 0 0}`;
  document.head.append(el('style', {}, css));
  window.midiaRrhh = { resumen, ultimo, tarjetas, abrirHoy, misDocs, cerrar };
})();
