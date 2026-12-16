/* Planéalo · ⚙ Ajustes › Planos y Onshape: claves de la API, documento modelo y carpeta raíz.
   La clave secreta se escribe aquí y se guarda cifrada en el servidor; nunca vuelve a la pantalla (solo sus 4 últimas letras). */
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
  const cuando = (f) => (f ? new Date(f).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

  function pintar(d) {
    const access = el('input', { value: d.access, placeholder: 'on_…', autocomplete: 'off', spellcheck: 'false' });
    const secret = el('input', { type: 'password', placeholder: d.secreta ? `guardada (${d.secreta}) · escribe otra para cambiarla` : 'Clave secreta', autocomplete: 'new-password' });
    const modelo = el('input', { value: d.modelo_url, placeholder: 'https://cad.onshape.com/documents/…/w/…' });
    const carpeta = el('input', { value: d.carpeta_url, placeholder: 'https://cad.onshape.com/documents?nodeId=…&resourceType=folder' });
    const actividad = el('input', { type: 'checkbox', checked: d.actividad !== false });
    const p = d.prueba;
    const estado = !p ? el('p', { class: 'ayuda' }, 'Sin probar todavía.')
      : p.ok ? el('p', { class: 'os-ok' }, `✔ Conectado como ${p.usuario}`, d.modelo ? ` · modelo: «${d.modelo}»` : '', ` · ${cuando(p.en)}`, p.aviso ? el('div', { class: 'os-mal' }, `⚠ ${p.aviso}`) : null)
      : el('p', { class: 'os-mal' }, `✕ ${p.error} · ${cuando(p.en)}`);
    const guardarBtn = el('button', { type: 'submit', class: 'primario' }, 'Guardar y probar');
    // 🏷 rótulos: qué propiedad de Onshape lleva qué dato del proyecto
    const filas = el('div', { class: 'os-rotulo' });
    const fila = (r = { prop: '', campo: 'cliente', fijo: '' }) => {
      const prop = el('input', { value: r.prop, placeholder: 'Propiedad en Onshape (p. ej. Project)', class: 'os-r-prop' });
      const fijo = el('input', { value: r.fijo, placeholder: 'Texto', class: 'os-r-fijo' });
      const campo = el('select', { class: 'os-r-campo', onchange: () => { fijo.hidden = campo.value !== 'fijo'; } }, (d.campos || []).map((c) => el('option', { value: c.k, selected: c.k === r.campo }, c.t)));
      fijo.hidden = campo.value !== 'fijo';
      const f = el('div', { class: 'os-r-fila' }, prop, el('span', {}, '←'), campo, fijo, el('button', { type: 'button', class: 'ghost mini', title: 'Quitar', onclick: () => f.remove() }, '✕'));
      filas.append(f);
    };
    (d.rotulo || []).forEach(fila);
    const leidas = el('div', { class: 'os-leidas' });
    const leer = el('button', { type: 'button', class: 'ghost', disabled: !d.prueba?.ok || !d.modelo_url, onclick: async () => {
      leer.disabled = true; leidas.replaceChildren(el('p', { class: 'ayuda' }, 'Leyendo el modelo en Onshape…'));
      try {
        const r = await api('GET', '/api/onshape/propiedades');
        leidas.replaceChildren(el('p', { class: 'ayuda' }, `En ${r.elementos.length} plano(s), ensamblaje(s) y estudio(s) del modelo. Pulsa una para añadirla:`),
          el('div', { class: 'os-props' }, r.propiedades.map((p) => el('button', { type: 'button', class: `ghost mini${p.editable ? '' : ' os-no-edit'}`, disabled: !p.editable,
            title: `${p.en.slice(0, 4).join(', ')}${p.editable ? '' : ' · no se puede cambiar'}`, onclick: () => fila({ prop: p.nombre, campo: 'cliente', fijo: '' }) },
          el('b', {}, p.nombre), p.ejemplo ? el('small', {}, ` = ${p.ejemplo}`) : null))));
      } catch (e) { leidas.replaceChildren(el('p', { class: 'os-mal' }, e.message)); }
      leer.disabled = false;
    } }, '🔎 Leer las propiedades del modelo');
    document.querySelector('#panel-os').replaceChildren(
      el('div', { class: 'aj-cab' }, el('h2', {}, el('a', { href: '/ajustes.html', class: 'ud-volver' }, '⚙ Ajustes'), ' › Planos y Onshape'),
        el('p', { class: 'ayuda' }, 'Para crear desde un proyecto su documento de Onshape (copiando el modelo, en la carpeta cliente / obra / proyecto) y traer sus planos a las OT.')),
      el('form', { class: 'os-form', onsubmit: async (ev) => {
        ev.preventDefault(); guardarBtn.disabled = true;
        const b = { access: access.value, modelo_url: modelo.value, carpeta_url: carpeta.value, actividad: actividad.checked,
          rotulo: [...filas.querySelectorAll('.os-r-fila')].map((f) => ({ prop: f.querySelector('.os-r-prop').value, campo: f.querySelector('.os-r-campo').value, fijo: f.querySelector('.os-r-fijo').value })) };
        if (secret.value.trim()) b.secret = secret.value;
        try { pintar(await api('PUT', '/api/onshape', b)); aviso('Guardado'); } catch (e) { aviso(e.message); guardarBtn.disabled = false; }
      } },
        el('fieldset', {}, el('legend', {}, '🔑 Claves de la API'),
          el('p', { class: 'ayuda' }, 'Se crean en Onshape › ', el('a', { href: 'https://dev-portal.onshape.com/keys', target: '_blank', rel: 'noopener' }, 'Developer Portal › API keys ↗'),
            ' con permiso de lectura y escritura. La secreta solo se ve al crearla: cópiala aquí directamente.'),
          el('label', {}, 'Clave de acceso', access), el('label', {}, 'Clave secreta', secret)),
        el('fieldset', {}, el('legend', {}, '📄 Documento modelo'),
          el('p', { class: 'ayuda' }, 'El documento que se copia para cada proyecto nuevo. Ábrelo en Onshape y pega aquí la dirección.'), modelo),
        el('fieldset', {}, el('legend', {}, '📁 Carpeta de los clientes'),
          el('p', { class: 'ayuda' }, 'De la que cuelgan las carpetas de cada cliente. Ábrela en Onshape y pega la dirección. Vacío = en «Mis documentos».'), carpeta),
        el('fieldset', {}, el('legend', {}, '🔄 Parte automático'),
          el('label', { class: 'os-check' }, actividad, ' Leer cada día qué documentos de proyecto ha modificado cada persona'),
          el('p', { class: 'ayuda' }, 'Para el parte automático de oficina técnica: el modelado en Onshape cuenta como trabajo de ese proyecto. Gasta una llamada a la API de Onshape al día (Onshape limita las llamadas al año).')),
        el('fieldset', {}, el('legend', {}, '🏷 Rótulos de los planos'),
          el('p', { class: 'ayuda' }, 'Al crear el documento de un proyecto, Planéalo escribe estos datos en las propiedades de sus planos, ensamblajes y estudios de piezas, y el rótulo los enseña solo. ',
            'Para eso, en el rótulo del modelo cada casilla tiene que ser una ', el('b', {}, 'propiedad'), ' (en Onshape: editar el rótulo › insertar propiedad), no texto escrito. Las piezas sueltas no se tocan.'),
          leer, leidas, filas,
          el('button', { type: 'button', class: 'ghost mini', onclick: () => fila() }, '＋ Añadir propiedad')),
        el('div', { class: 'ctb-barra' }, guardarBtn,
          el('button', { type: 'button', class: 'ghost', disabled: !d.secreta, onclick: async () => { try { pintar(await api('POST', '/api/onshape/probar')); } catch (e) { aviso(e.message); } } }, '🔌 Probar')),
        estado,
        d.por ? el('p', { class: 'ayuda' }, `Cambiado por ${d.por} · ${cuando(d.en)}`) : null));
  }

  (async () => {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    try { pintar(await api('GET', '/api/onshape')); } catch (e) { aviso(e.message); }
  })();
})();
