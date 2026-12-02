/* Página pública del cliente: ver el presupuesto, sus cláusulas y aceptarlo con su firma (o rechazarlo).
   1) Datos del firmante → código por correo. 2) Código + «acepto» + firma dibujada → aceptado. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'required'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const t = new URLSearchParams(location.search).get('t') || '';
  const api = async (metodo, ruta, cuerpo) => {
    const r = await fetch(`/api/aceptar/${encodeURIComponent(t)}${ruta}`, { method: metodo, headers: cuerpo ? { 'Content-Type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'No se ha podido completar. Inténtelo de nuevo.');
    return j;
  };
  const eur = (n) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(Number(n) || 0);
  const fecha = (f) => (f ? new Date(String(f).length === 10 ? `${f}T12:00:00` : f).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
  const rico = (s) => { const p = el('span'); String(s || '').split(/(\*\*[^*]+\*\*)/).forEach((x) => p.append(/^\*\*.*\*\*$/.test(x) ? el('b', {}, x.slice(2, -2)) : x)); return p; };
  let D = null;
  // qué opción y qué suplementos ha elegido el cliente (de entrada, la que recomendamos)
  let sel = { opcion_id: null, suplementos: [] };
  const combis = () => D.combinaciones || [];
  const esLaSel = (c) => (c.opcion_id || null) === sel.opcion_id
    && c.suplementos.length === sel.suplementos.length && c.suplementos.every((x) => sel.suplementos.includes(x.id));
  // ya decidido: manda lo que firmó, no lo que se toque ahora en la pantalla
  const cerrado = () => !!(D.decision || ['aceptado', 'rechazado', 'anulado'].includes(D.estado) || D.vencido);
  const importes = () => (D.decision?.importes && D.decision.estado === 'aceptado' ? D.decision.importes : null)
    || combis().find(esLaSel) || { base: D.base, iva: D.iva, total: D.total };

  async function cargar() {
    try { D = await api('GET', ''); } catch (e) { $('#app').replaceChildren(el('div', { class: 'hoja' }, el('p', { class: 'vacio' }, e.message))); return; }
    document.title = `Presupuesto ${D.codigo} · ${D.empresa?.nombre || ''}`;
    const rec = combis().find((c) => c.recomendada && !c.suplementos.length) || combis()[0];
    sel = { opcion_id: rec?.opcion_id || null, suplementos: (rec?.suplementos || []).map((x) => x.id) };
    pintar();
  }

  // Al cambiar de opción solo se refrescan los importes: así no se pierde lo que ya haya escrito abajo
  function refrescar() {
    const i = importes();
    for (const [sel2, v] of [['#ac-t-grande', eur(i.total)], ['#ac-t-sub', `${eur(i.base)} + IVA ${eur(i.iva)}`],
      ['#ac-t-base', eur(i.base)], ['#ac-t-iva', eur(i.iva)], ['#ac-t-total', eur(i.total)]]) {
      const n = document.querySelector(sel2); if (n) n.textContent = v;
    }
    const ac = document.querySelector('#ac-t-frase');
    if (ac) ac.textContent = `He leído y acepto el presupuesto ${D.codigo} por ${eur(i.total)} (IVA incluido) y sus cláusulas.`;
    for (const n of document.querySelectorAll('.ac-op')) n.classList.toggle('ele', n.dataset.id === String(sel.opcion_id || ''));
  }

  /* El cliente elige: una alternativa (excluyentes) y los suplementos que quiera.
     Si ya ha firmado, no se elige nada: se enseña lo que eligió. */
  function bloqueOpciones() {
    const ops = D.opciones || [];
    if (!ops.length || combis().length < 2) return null;
    const alts = ops.filter((o) => !o.suplemento);
    const sups = ops.filter((o) => o.suplemento);
    if (cerrado()) {
      const imp = D.decision?.importes;
      const nombres = imp ? [imp.opcion, ...((imp.suplementos || []).map((x) => x.nombre))].filter(Boolean) : [];
      return el('div', { class: 'ac-opciones' }, el('h2', {}, 'Opciones'),
        ...ops.map((o) => el('div', { class: `ac-op${nombres.includes(o.nombre) ? ' ele' : ''}` },
          el('div', {}, el('b', {}, o.nombre), nombres.includes(o.nombre) ? el('span', { class: 'ac-rec' }, 'Lo que eligió') : null,
            o.descripcion ? el('div', { class: 'emp-datos' }, o.descripcion) : null),
          el('div', { class: 'num' }, `${o.suplemento ? '+ ' : ''}${eur(o.importe)}`, el('small', {}, ' sin IVA')))));
    }
    const caja = (o, control, marcada) => el('label', { class: `ac-op${marcada ? ' ele' : ''}`, 'data-id': o.suplemento ? '' : String(o.id) },
      control,
      el('div', {}, el('b', {}, o.nombre), o.recomendada ? el('span', { class: 'ac-rec' }, 'La que recomendamos') : null,
        o.descripcion ? el('div', { class: 'emp-datos' }, o.descripcion) : null),
      el('div', { class: 'num' }, `${o.suplemento ? '+ ' : ''}${eur(o.importe)}`, el('small', {}, ' sin IVA')));
    const bloques = [];
    if (alts.length) {
      bloques.push(el('h2', {}, 'Elija la solución'));
      for (const o of alts) {
        const r = el('input', { type: 'radio', name: 'ac-opcion', value: o.id, checked: sel.opcion_id === o.id });
        r.addEventListener('change', () => { sel.opcion_id = o.id; refrescar(); });
        bloques.push(caja(o, r, sel.opcion_id === o.id));
      }
    }
    if (sups.length) {
      bloques.push(el('h2', {}, alts.length ? 'Suplementos opcionales' : 'Opciones'));
      for (const o of sups) {
        const c = el('input', { type: 'checkbox', checked: sel.suplementos.includes(o.id) });
        c.addEventListener('change', () => {
          sel.suplementos = c.checked ? [...sel.suplementos, o.id] : sel.suplementos.filter((x) => x !== o.id);
          refrescar();
        });
        bloques.push(caja(o, c, false));
      }
    }
    bloques.push(el('p', { class: 'emp-datos' }, 'Lo que acepte es lo que aparece arriba como Importe. Puede cambiar de opción antes de firmar.'));
    return el('div', { class: 'ac-opciones' }, ...bloques);
  }

  function cabecera() {
    const e = D.empresa || {};
    return el('div', { class: 'cab' },
      el('div', {}, el('div', { class: 'emp' }, e.nombre || ''), el('div', { class: 'emp-datos' }, [e.razon, e.cif && `CIF ${e.cif}`].filter(Boolean).join(' · ')),
        el('div', { class: 'emp-datos' }, [e.telefono, e.email, e.web].filter(Boolean).join(' · '))),
      el('div', { class: 'ref' }, el('div', { class: 'tit' }, 'Presupuesto'), el('div', { class: 'cod' }, D.codigo)));
  }

  function pintar() {
    const hoja = el('div', { class: 'hoja' }, cabecera(),
      el('h2', {}, D.titulo || ''),
      D.alcance ? el('p', { class: 'intro' }, D.alcance) : null,
      el('div', { class: 'ac-resumen' },
        el('div', {}, el('span', {}, 'Cliente'), D.cliente || '—'),
        D.obra ? el('div', {}, el('span', {}, 'Obra'), D.obra) : null,
        el('div', {}, el('span', {}, 'Fecha'), fecha(D.fecha)),
        el('div', {}, el('span', {}, 'Válido hasta'), fecha(D.vence)),
        el('div', {}, el('span', {}, 'Importe'), el('div', { class: 'ac-total', id: 'ac-t-grande' }, eur(importes().total)), el('small', { id: 'ac-t-sub' }, `${eur(importes().base)} + IVA ${eur(importes().iva)}`))),
      el('a', { class: 'ac-pdf', href: `/api/aceptar/${encodeURIComponent(t)}/pdf`, target: '_blank', rel: 'noopener' }, '📄 Ver el presupuesto completo (PDF)'),
      el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Partida'), el('th', { class: 'num' }, 'Importe'))),
        el('tbody', {}, (D.partidas || []).map((p) => el('tr', {}, el('td', { class: 'desc' },
          el('b', {}, `${p.codigo ? `${p.codigo} ` : ''}${p.nombre}`), p.opcion ? el('div', { class: 'emp-datos' }, p.opcion) : null), el('td', { class: 'num' }, eur(p.importe))))),
        el('tfoot', {}, D.dto ? el('tr', {}, el('td', {}, 'Descuento comercial'), el('td', { class: 'num' }, `−${eur(D.dto)}`)) : null,
          el('tr', {}, el('td', {}, 'Base imponible'), el('td', { class: 'num', id: 'ac-t-base' }, eur(importes().base))),
          el('tr', {}, el('td', {}, 'IVA'), el('td', { class: 'num', id: 'ac-t-iva' }, eur(importes().iva))),
          el('tr', {}, el('td', {}, el('b', {}, 'Total')), el('td', { class: 'num' }, el('b', { id: 'ac-t-total' }, eur(importes().total)))))),
      bloqueOpciones(),
      (D.clausulas || []).length ? [el('h2', {}, 'Cláusulas'),
        el('ol', { class: 'ac-clausulas' }, D.clausulas.map((c) => el('li', { class: c.especial ? 'esp' : '' }, el('b', {}, `${c.n}. ${c.titulo}`), rico(c.texto))))] : null,
      parteFinal());
    $('#app').replaceChildren(hoja);
  }

  function parteFinal() {
    if (D.decision?.estado === 'aceptado' || D.estado === 'aceptado') return el('div', { class: 'banda ok ac-fin' }, el('div', { class: 'gr' }, '✔'), el('h2', {}, 'Presupuesto aceptado'),
      el('p', {}, D.decision ? `Firmado por ${D.decision.nombre} el ${fecha(D.decision.fecha)}. Le hemos enviado el justificante por correo.` : 'Este presupuesto ya está aceptado.'));
    if (D.decision?.estado === 'rechazado' || D.estado === 'rechazado') return el('div', { class: 'banda aviso ac-fin' }, el('h2', {}, 'Presupuesto rechazado'), el('p', {}, 'Gracias por su respuesta. Si cambia de idea, escríbanos.'));
    if (D.estado === 'anulado') return el('div', { class: 'banda aviso' }, 'Este presupuesto ya no está vigente.');
    if (D.vencido) return el('div', { class: 'banda aviso' }, 'La validez de esta oferta ha caducado. Escríbanos y se la actualizamos.');
    return formulario();
  }

  function formulario() {
    const nombre = el('input', { type: 'text', autocomplete: 'name', required: true });
    const dni = el('input', { type: 'text', autocomplete: 'off', required: true });
    const cargo = el('input', { type: 'text', placeholder: 'Si firma en nombre de una empresa' });
    const email = el('input', { type: 'email', autocomplete: 'email', required: true });
    const err1 = el('p', { class: 'error', hidden: true });
    const err2 = el('p', { class: 'error', hidden: true });
    const codigo = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, class: 'ac-codigo', 'aria-label': 'Código de 6 cifras' });
    const acepto = el('input', { type: 'checkbox', id: 'ac-acepto' });
    const firma = lienzo();
    const enviado = el('p', { class: 'intro' });
    const paso2 = el('div', { class: 'ac-paso', hidden: true },
      el('h3', {}, '2. Confirme y firme'), enviado,
      el('div', { class: 'campos' }, el('label', {}, el('span', {}, 'Código recibido'), codigo)),
      el('p', {}, el('span', { class: 'emp-datos' }, 'Firme en el recuadro con el dedo o el ratón')), firma.caja,
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'sec', onclick: firma.borrar }, 'Borrar la firma'), el('span', { class: 'esp' }),
        el('button', { type: 'button', class: 'sec', onclick: () => pedir(true) }, 'Reenviar el código')),
      el('label', { class: 'ac-acepto', for: 'ac-acepto' }, acepto, el('span', { id: 'ac-t-frase' }, `He leído y acepto el presupuesto ${D.codigo} por ${eur(importes().total)} (IVA incluido) y sus cláusulas.`)),
      err2,
      el('div', { class: 'acciones' }, el('span', { class: 'esp' }), el('button', { type: 'button', class: 'prim', onclick: aceptar }, '✍ Aceptar y firmar')));
    const btn1 = el('button', { type: 'button', class: 'prim', onclick: () => pedir(false) }, 'Enviarme el código');
    const paso1 = el('div', { class: 'ac-paso' },
      el('h3', {}, '1. Sus datos'),
      el('p', { class: 'intro' }, 'Para aceptar el presupuesto con su firma le enviaremos un código a su correo.'),
      el('div', { class: 'campos' },
        el('label', {}, el('span', {}, 'Nombre y apellidos'), nombre), el('label', {}, el('span', {}, 'DNI / NIE / NIF'), dni),
        el('label', {}, el('span', {}, 'Cargo (opcional)'), cargo), el('label', {}, el('span', {}, 'Correo electrónico'), email)),
      err1, el('div', { class: 'acciones' }, el('span', { class: 'esp' }), btn1));
    async function pedir(otra) {
      err1.hidden = true; btn1.disabled = true;
      try {
        const r = await api('POST', '/codigo', { nombre: nombre.value, dni: dni.value, cargo: cargo.value, email: email.value });
        enviado.textContent = `Le hemos enviado un código de 6 cifras a ${r.email}. Caduca en 30 minutos.${otra ? ' (nuevo código)' : ''}`;
        paso1.classList.add('hecho'); paso2.hidden = false; codigo.focus(); firma.medir();
      } catch (e) { (otra ? err2 : err1).textContent = e.message; (otra ? err2 : err1).hidden = false; }
      btn1.disabled = false;
    }
    async function aceptar(ev) {
      err2.hidden = true;
      const fallo = (m) => { err2.textContent = m; err2.hidden = false; };
      if (!/^\d{6}$/.test(codigo.value.trim())) return fallo('Escriba el código de 6 cifras que le hemos enviado');
      if (firma.vacia()) return fallo('Firme en el recuadro');
      if (!acepto.checked) return fallo('Marque que acepta el presupuesto y sus cláusulas');
      ev.target.disabled = true;
      try { await api('POST', '/aceptar', { codigo: codigo.value.trim(), firma: firma.png(), acepto: true, cargo: cargo.value, opcion_id: sel.opcion_id, suplementos: sel.suplementos }); await cargar(); window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }); }
      catch (e) { fallo(e.message); ev.target.disabled = false; }
    }
    // rechazar
    const motivo = el('textarea', { rows: 3, placeholder: 'Precio, plazo, otra solución…' });
    const quien = el('input', { type: 'text', placeholder: 'Su nombre (opcional)' });
    const err3 = el('p', { class: 'error', hidden: true });
    const rech = el('details', { class: 'ac-rechazar' }, el('summary', {}, 'No me interesa este presupuesto'),
      el('div', { class: 'campos' }, el('label', { class: 'ancho' }, el('span', {}, '¿Por qué? Nos ayuda a mejorar'), motivo), el('label', {}, el('span', {}, 'Nombre'), quien)), err3,
      el('div', { class: 'acciones' }, el('span', { class: 'esp' }), el('button', { type: 'button', class: 'sec', onclick: async (ev) => {
        err3.hidden = true;
        if (!motivo.value.trim()) { err3.textContent = 'Escriba el motivo'; err3.hidden = false; return; }
        if (!confirm('¿Rechazar el presupuesto?')) return;
        ev.target.disabled = true;
        try { await api('POST', '/rechazar', { motivo: motivo.value, nombre: quien.value }); await cargar(); } catch (e) { err3.textContent = e.message; err3.hidden = false; ev.target.disabled = false; }
      } }, 'Rechazar el presupuesto')));
    return el('div', {}, el('h2', {}, 'Aceptar el presupuesto'), paso1, paso2, rech);
  }

  // recuadro de firma (dedo o ratón)
  function lienzo() {
    const cv = el('canvas', { 'aria-label': 'Recuadro para firmar' });
    const caja = el('div', { class: 'ac-firma' }, cv, el('div', { class: 'ac-linea' }), el('div', { class: 'ac-ph' }, 'Firme aquí'));
    const ctx = cv.getContext('2d'); let trazos = 0; let dibujando = false; let ult = null;
    const medir = () => {
      const r = cv.getBoundingClientRect(); if (!r.width) return;
      const k = window.devicePixelRatio || 1;
      cv.width = Math.round(r.width * k); cv.height = Math.round(r.height * k);
      ctx.setTransform(k, 0, 0, k, 0, 0); ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#10204a';
      trazos = 0;
    };
    const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.addEventListener('pointerdown', (e) => { dibujando = true; ult = pos(e); cv.setPointerCapture(e.pointerId); caja.querySelector('.ac-ph').hidden = true; });
    cv.addEventListener('pointermove', (e) => { if (!dibujando) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(ult.x, ult.y); ctx.lineTo(p.x, p.y); ctx.stroke(); ult = p; trazos++; });
    const fin = () => { dibujando = false; };
    cv.addEventListener('pointerup', fin); cv.addEventListener('pointercancel', fin);
    window.addEventListener('resize', () => { if (!trazos) medir(); });
    return {
      caja, medir,
      borrar: () => { ctx.clearRect(0, 0, cv.width, cv.height); trazos = 0; caja.querySelector('.ac-ph').hidden = false; },
      vacia: () => trazos < 8,
      png: () => cv.toDataURL('image/png'),
    };
  }

  cargar();
})();
