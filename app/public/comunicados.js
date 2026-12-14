/* 📣 Comunicados con acuse (leer o firmar), plantillas de documentos para firmar y ajustes de RRHH. */
(async () => {
  'use strict';
  let yo; try { yo = await window.s360.api('GET', '/api/me'); } catch { return; }
  window.s360.iniciar(yo);
  const { api, aviso } = window.s360;
  const caja = document.getElementById('rh');
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v ?? ''; else if (k === 'selected' || k === 'checked') n[k] = !!v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const fh = (t) => (t ? new Date(t).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const vacio = (t) => el('p', { class: 'rh-vacio' }, t);
  const VISTAS = [['comunicados', '📣 Comunicados'], ['nuevo', '+ Nuevo comunicado'], ['plantillas', '✍ Plantillas para firmar'], ['ajustes', '⚙ Ajustes de RRHH']];
  let vista = (location.hash || '#comunicados').slice(1); if (!VISTAS.some(([k]) => k === vista)) vista = 'comunicados';
  const nav = el('nav', { class: 'rh-nav' }); const cuerpo = el('div', { class: 'rh-cuerpo' });
  caja.replaceChildren(el('div', { class: 'rh-cab' }, el('a', { href: '/personas.html' }, '← Personas'), el('h2', {}, '📣 Comunicados y documentos')), nav, cuerpo);
  const ir = (k) => { vista = k; history.replaceState(null, '', `#${k}`); pintar(); };
  function pintar() {
    nav.replaceChildren(...VISTAS.map(([k, t]) => el('button', { type: 'button', class: 'rh-tab', 'aria-selected': String(vista === k), onclick: () => ir(k) }, t)));
    cuerpo.replaceChildren(vacio('Cargando…'));
    ({ comunicados, nuevo, plantillas, ajustes })[vista]().catch((e) => cuerpo.replaceChildren(vacio(e.message)));
  }

  async function comunicados() {
    const cs = await api('GET', '/api/rrhh/comunicados');
    if (!cs.length) { cuerpo.replaceChildren(vacio('Aún no hay comunicados.'), el('button', { type: 'button', onclick: () => ir('nuevo') }, '+ Nuevo comunicado')); return; }
    const det = el('div', { class: 'rh-det' });
    cuerpo.replaceChildren(el('div', { class: 'rh-dos' }, el('div', { class: 'rh-lista' }, cs.map((c) => {
      const hechos = c.requiere === 'firmar' ? c.firmados : c.leidos;
      return el('button', { type: 'button', class: 'rh-it', onclick: (ev) => { caja.querySelectorAll('.rh-it').forEach((b) => b.removeAttribute('aria-current')); ev.currentTarget.setAttribute('aria-current', 'true'); ver(c.id, det); } },
        el('b', {}, c.titulo), el('span', { class: 'sub' }, `${fh(c.creado)} · ${c.requiere === 'firmar' ? '✍ firmar' : '👁 leer'} · ${c.autor || ''}`),
        el('span', { class: 'rh-barra' }, el('span', { style: `width:${c.total ? Math.round(100 * hechos / c.total) : 0}%` })), el('span', { class: 'sub' }, `${hechos} de ${c.total} ${c.requiere === 'firmar' ? 'firmado' : 'leído'}`));
    })), det));
    cuerpo.querySelector('.rh-it').click();
  }
  async function ver(id, det) {
    det.replaceChildren(vacio('Cargando…'));
    const c = await api('GET', `/api/rrhh/comunicados/${id}`);
    const col = c.requiere === 'firmar' ? 'firmado_en' : 'leido_en';
    const faltan = c.destinatarios.filter((d) => !d[col]);
    const txtWa = `*${c.titulo}*\n\n${c.texto}\n\n${c.requiere === 'firmar' ? 'Fírmalo en la app Planéalo (Hoy).' : 'Lo tienes también en la app Planéalo.'}`;
    det.replaceChildren(el('div', { class: 'rh-panel' }, el('h3', {}, c.titulo), el('p', { class: 'rh-texto' }, c.texto),
      c.archivo_id ? el('a', { href: `/api/rrhh/mio/comunicados/${c.id}/adjunto`, target: '_blank' }, '📎 Adjunto') : null,
      el('div', { class: 'rh-fila' },
        faltan.length ? el('button', { type: 'button', onclick: async () => { const r = await api('POST', `/api/rrhh/comunicados/${c.id}/recordar`); aviso(`Recordado a ${r.recordados}`); } }, `🔔 Recordar a los ${faltan.length} que faltan`) : null,
        el('a', { class: 'boton ghost', href: `/api/rrhh/comunicados/${c.id}/registro.pdf`, target: '_blank' }, '📄 Registro en PDF'),
        el('button', { type: 'button', class: 'ghost', onclick: async () => { await navigator.clipboard.writeText(txtWa); aviso('Copiado: pégalo en el grupo de WhatsApp'); } }, '📋 Copiar para WhatsApp'),
        el('button', { type: 'button', class: 'ghost', onclick: async () => { if (!confirm('¿Archivar este comunicado? Deja de salir en los móviles.')) return; await api('POST', `/api/rrhh/comunicados/${c.id}/archivar`); comunicados(); } }, 'Archivar'))),
    el('table', { class: 'rh-tabla' }, el('thead', {}, el('tr', {}, el('th', {}, 'Persona'), el('th', {}, 'Abierto'), el('th', {}, 'Leído'), c.requiere === 'firmar' ? el('th', {}, 'Firmado') : null)),
      el('tbody', {}, c.destinatarios.map((d) => el('tr', { class: d[col] ? '' : 'falta' }, el('td', {}, d.nombre, d.con_app ? '' : el('span', { class: 'rh-vacio' }, ' · sin app')), el('td', {}, fh(d.abierto_en)), el('td', {}, fh(d.leido_en)), c.requiere === 'firmar' ? el('td', {}, fh(d.firmado_en)) : null)))));
  }

  async function nuevo() {
    const { personas } = await api('GET', '/api/personal');
    const gente = personas.filter((p) => p.estado !== 'baja');
    const f = { titulo: el('input', { placeholder: 'Título (Nuevo horario de verano, normas de la obra X…)' }), texto: el('textarea', { rows: 8, placeholder: 'El mensaje, claro y corto.' }),
      requiere: el('select', {}, el('option', { value: 'leer' }, '👁 Solo leer (queda el acuse de lectura)'), el('option', { value: 'firmar' }, '✍ Leer y firmar «He leído y acepto»')), archivo: el('input', { type: 'file', accept: 'application/pdf,image/*' }),
      destino: el('select', {}, el('option', { value: 'todos' }, 'Todos los operarios'), el('option', { value: 'plantilla' }, 'Solo plantilla (sin subcontratas)'), el('option', { value: 'elegir' }, 'Elegir personas…')) };
    const marcas = new Set();
    const areas = new Map(); for (const p of gente) { const k = p.area || 'Sin área'; if (!areas.has(k)) areas.set(k, []); areas.get(k).push(p); }
    const elegir = el('div', { class: 'rh-elegir', hidden: true }, [...areas].map(([a, ps]) => el('fieldset', {}, el('legend', {}, el('label', {}, el('input', { type: 'checkbox', onchange: (e) => { for (const p of ps) e.target.checked ? marcas.add(p.id) : marcas.delete(p.id); e.target.closest('fieldset').querySelectorAll('input[data-id]').forEach((i) => { i.checked = e.target.checked; }); } }), ` ${a}`)),
      ps.map((p) => el('label', {}, el('input', { type: 'checkbox', 'data-id': p.id, onchange: (e) => (e.target.checked ? marcas.add(p.id) : marcas.delete(p.id)) }), ` ${p.nombre}`)))));
    f.destino.addEventListener('change', () => { elegir.hidden = f.destino.value !== 'elegir'; });
    cuerpo.replaceChildren(el('div', { class: 'rh-panel rh-form' }, el('label', {}, 'Título', f.titulo), el('label', {}, 'Mensaje', f.texto), el('label', {}, 'Qué tiene que hacer', f.requiere), el('label', {}, 'Adjunto (opcional)', f.archivo), el('label', {}, 'Para', f.destino), elegir,
      el('p', { class: 'rh-vacio' }, 'Les llega un aviso al móvil y lo ven en Hoy hasta que lo lean o firmen. Quien no tenga la app, cópialo para WhatsApp desde el comunicado.'),
      el('div', {}, el('button', { type: 'button', onclick: async (ev) => {
        const b = ev.currentTarget; b.disabled = true;
        try {
          let archivo_id = null; if (f.archivo.files[0]) archivo_id = await window.s360.subirArchivo(f.archivo.files[0]);
          const destino = f.destino.value === 'plantilla' ? { vinculo: 'plantilla' } : f.destino.value === 'elegir' ? { recursos: [...marcas] } : {};
          if (f.destino.value === 'elegir' && !marcas.size) throw new Error('Marca a quién se lo envías');
          const r = await api('POST', '/api/rrhh/comunicados', { titulo: f.titulo.value, texto: f.texto.value, requiere: f.requiere.value, destino, archivo_id });
          aviso(`Enviado a ${r.destinatarios} personas`); ir('comunicados');
        } catch (e) { aviso(e.message); b.disabled = false; }
      } }, '📣 Enviar'))));
  }

  async function plantillas() {
    const ps = await api('GET', '/api/rrhh/plantillas');
    let tipos = []; try { tipos = (await api('GET', '/api/documentos/tipos?ambito=operario')).tipos || []; } catch { /* */ }
    const ficha = (p) => {
      const nom = el('input', { value: p?.nombre || '' }); const txt = el('textarea', { rows: 14, value: p?.cuerpo || '' });
      const tipo = el('select', {}, el('option', { value: '' }, '— no va a la documentación —'), tipos.map((t) => el('option', { value: t.clave, selected: p?.doc_tipo === t.clave }, t.nombre)));
      const activo = el('input', { type: 'checkbox', checked: p ? p.activo : true });
      return el('details', { class: 'rh-panel', open: !p }, el('summary', {}, p ? `${p.nombre}${p.activo ? '' : ' (desactivada)'}${p.de_serie ? ' · de serie' : ''}` : '+ Nueva plantilla'),
        el('div', { class: 'rh-form' }, el('label', {}, 'Nombre', nom), el('label', {}, 'Texto', txt), el('label', {}, 'Al firmarse se guarda como', tipo), p ? el('label', { class: 'rh-check' }, activo, ' Activa') : null,
          el('div', {}, el('button', { type: 'button', onclick: async () => { try { if (p) await api('PUT', `/api/rrhh/plantillas/${p.id}`, { nombre: nom.value, cuerpo: txt.value, doc_tipo: tipo.value || null, activo: activo.checked }); else await api('POST', '/api/rrhh/plantillas', { nombre: nom.value, cuerpo: txt.value, doc_tipo: tipo.value || null }); aviso('Guardada'); plantillas(); } catch (e) { aviso(e.message); } } }, 'Guardar'))));
    };
    cuerpo.replaceChildren(el('p', { class: 'rh-vacio' }, 'Campos que se rellenan solos: {{nombre}}, {{dni}}, {{puesto}}, {{empresa}}, {{fecha}}, {{maquina}} (autorización), {{lineas}} (entregas). Revisa los textos de serie con tu servicio de prevención: son un punto de partida.'),
      ...ps.map(ficha), ficha(null));
  }

  async function ajustes() {
    const a = await api('GET', '/api/rrhh/ajustes');
    const diag = el('pre', { class: 'rh-vacio', style: 'white-space:pre-wrap;margin:0' });
    const f = { gestoria_email: el('input', { type: 'email', value: a.gestoria_email, placeholder: 'correo de la gestoría' }), retencion_meses: el('input', { type: 'number', min: 1, max: 48, value: a.retencion_meses }),
      seguimiento_meses: el('select', {}, [3, 6, 12].map((n) => el('option', { value: n, selected: a.seguimiento_meses === n }, `Cada ${n} meses`))),
      voz_nombre: el('select', {}, ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Puck', 'Charon', 'Fenrir', 'Orus'].map((n) => el('option', { value: n, selected: a.voz_nombre === n }, n))),
      voz_modelo: el('input', { value: a.voz_modelo || '', placeholder: 'automático (el de voz en tiempo real más nuevo)' }) };
    cuerpo.replaceChildren(el('div', { class: 'rh-panel rh-form' },
      el('label', {}, 'Correo de la gestoría (hojas de alta, baja y variación)', f.gestoria_email),
      el('label', {}, 'Meses que se guardan los candidatos no contratados (salvo los que pidieron quedar en la bolsa)', f.retencion_meses),
      el('label', {}, 'Entrevista de seguimiento', f.seguimiento_meses),
      el('label', {}, 'Voz de la asistente en la entrevista de selección', f.voz_nombre),
      el('label', {}, 'Modelo de Gemini para la entrevista por voz (déjalo vacío salvo que falle)', f.voz_modelo),
      el('div', {}, el('button', { type: 'button', class: 'ghost', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; diag.textContent = 'Comprobando…'; try { const r = await api('GET', '/api/rrhh/voz/diagnostico?token=1'); diag.textContent = JSON.stringify(r, null, 2); } catch (er) { diag.textContent = er.message; } b.disabled = false; } }, '🩺 Comprobar la entrevista por voz')), diag,
      el('div', {}, el('button', { type: 'button', onclick: async () => { try { await api('PUT', '/api/rrhh/ajustes', { gestoria_email: f.gestoria_email.value, retencion_meses: Number(f.retencion_meses.value), seguimiento_meses: Number(f.seguimiento_meses.value), voz_nombre: f.voz_nombre.value, voz_modelo: f.voz_modelo.value }); aviso('Guardado'); } catch (e) { aviso(e.message); } } }, 'Guardar'))));
  }
  pintar();
})();
