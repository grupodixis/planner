/* Planéalo · ⚙ Ajustes › Comunicación con el cliente: el nivel de automatización de cada correo al cliente. */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (m) => window.s360.aviso(m);
  const NIV = [['manual', '✋ Manual', 'Planéalo no prepara nada: lo escribes tú desde el presupuesto cuando quieras.'],
    ['asistido', '✍ Asistido', 'La IA lo deja preparado en el presupuesto y te avisa; lo revisas y lo envías con un clic.'],
    ['automatico', '⚡ Automático', 'Sale solo, queda en la conversación con el cliente y te avisa de que se ha enviado.']];

  function pintar(d, editar) {
    const niveles = { ...d.niveles };
    const dias = el('input', { type: 'number', min: 1, max: 30, value: d.recordatorio_dias, class: 'cc-num' });
    const max = el('input', { type: 'number', min: 1, max: 5, value: d.recordatorios_max, class: 'cc-num' });
    const horario = el('input', { type: 'checkbox', checked: d.horario });
    const filas = Object.entries(d.tipos).map(([k, t]) => el('div', { class: 'cc-fila' },
      el('div', { class: 'cc-que' }, el('b', {}, t.t), el('p', { class: 'ayuda' }, t.d)),
      el('div', { class: 'cc-niveles', role: 'radiogroup', 'aria-label': t.t }, NIV.map(([v, txt, ayuda]) => el('label', { class: `cc-nivel ${v}`, title: ayuda },
        el('input', { type: 'radio', name: `n-${k}`, value: v, checked: niveles[k] === v, disabled: !editar, onchange: () => { niveles[k] = v; } }), el('span', {}, txt))))));
    document.querySelector('#panel-cc').replaceChildren(
      el('div', { class: 'aj-cab' }, el('h2', {}, el('a', { href: '/ajustes.html', class: 'ud-volver' }, '⚙ Ajustes'), ' › Comunicación con el cliente'),
        el('p', { class: 'ayuda' }, 'Cuánto hace Planéalo solo con los clientes de los presupuestos. Lo que queda «para revisar» sale en el presupuesto, en «✉ Conversación con el cliente».')),
      el('div', { class: 'cc-leyenda' }, NIV.map(([v, txt, ayuda]) => el('div', {}, el('b', {}, txt), el('span', { class: 'ayuda' }, ` ${ayuda}`)))),
      el('div', { class: 'cc-lista' }, filas),
      el('fieldset', {}, el('legend', {}, 'Recordatorios'),
        el('label', {}, 'Si no contesta en ', dias, ' días'), el('label', {}, 'Como mucho ', max, ' recordatorio(s) por presupuesto')),
      el('label', { class: 'chk' }, horario, ' Enviar lo automático solo en horario de oficina (lunes a viernes, de 8 a 19 h)'),
      el('p', { class: 'ayuda' }, '⚡ En «Responder a sus correos», antes de enviar, un revisor de la IA comprueba que la respuesta no comprometa nada (precios, plazos, descuentos, decisiones técnicas, quejas…). Si no lo ve seguro, se queda como borrador para revisar y te dice por qué.'),
      editar ? el('div', { class: 'ctb-barra' }, el('button', { class: 'primario', onclick: async (ev) => {
        ev.target.disabled = true;
        try { pintar(await api('PUT', '/api/comunicacion-cliente', { niveles, recordatorio_dias: Number(dias.value), recordatorios_max: Number(max.value), horario: horario.checked }), editar); aviso('Guardado'); }
        catch (e) { aviso(e.message); ev.target.disabled = false; }
      } }, 'Guardar')) : el('p', { class: 'ayuda' }, 'Solo administración puede cambiarlo.'));
  }

  (async () => {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    try { pintar(await api('GET', '/api/comunicacion-cliente'), (yo.permisos || []).includes('usuarios')); } catch (e) { aviso(e.message); }
  })();
})();
