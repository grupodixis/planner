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
    const p = d.prueba;
    const estado = !p ? el('p', { class: 'ayuda' }, 'Sin probar todavía.')
      : p.ok ? el('p', { class: 'os-ok' }, `✔ Conectado como ${p.usuario}`, d.modelo ? ` · modelo: «${d.modelo}»` : '', ` · ${cuando(p.en)}`, p.aviso ? el('div', { class: 'os-mal' }, `⚠ ${p.aviso}`) : null)
      : el('p', { class: 'os-mal' }, `✕ ${p.error} · ${cuando(p.en)}`);
    const guardarBtn = el('button', { type: 'submit', class: 'primario' }, 'Guardar y probar');
    document.querySelector('#panel-os').replaceChildren(
      el('div', { class: 'aj-cab' }, el('h2', {}, el('a', { href: '/ajustes.html', class: 'ud-volver' }, '⚙ Ajustes'), ' › Planos y Onshape'),
        el('p', { class: 'ayuda' }, 'Para crear desde un proyecto su documento de Onshape (copiando el modelo, en la carpeta cliente / obra / proyecto) y traer sus planos a las OT.')),
      el('form', { class: 'os-form', onsubmit: async (ev) => {
        ev.preventDefault(); guardarBtn.disabled = true;
        const b = { access: access.value, modelo_url: modelo.value, carpeta_url: carpeta.value };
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
