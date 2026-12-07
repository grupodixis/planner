/* Planéalo · ⚙ Ajustes › 🛟 Copias de seguridad.
   1) Google Drive: ID de cliente y secreto (Google Cloud), «Conectar» (OAuth). 2) Contraseña de las copias (cifrado).
   3) Hora de la copia de cada noche. Estado, «Hacer copia ahora», copias hechas y las que hay en el servidor. */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (m) => window.s360.aviso(m);
  const cuando = (f) => (f ? new Date(f).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
  const tam = (b) => (b == null ? '' : b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
  const EST = { ok: '✔ en Drive', local: '◐ solo en el servidor', error: '✕ error', haciendo: '⏳ haciéndose', nada: '— nada nuevo' };
  const CLASE = { diaria: 'de la noche', actualizacion: 'tras actualizar', manual: 'a mano' };
  const panel = () => document.querySelector('#panel-cs');
  let refresco = null;

  async function pintar() {
    const d = await api('GET', '/api/copias');
    clearTimeout(refresco);
    if (d.en_marcha) refresco = setTimeout(pintar, 5000);
    const cid = el('input', { value: d.google.client_id, placeholder: '…apps.googleusercontent.com', autocomplete: 'off' });
    const sec = el('input', { type: 'password', placeholder: d.google.secreto ? 'guardado · escribe otro para cambiarlo' : 'Secreto del cliente', autocomplete: 'new-password' });
    const k1 = el('input', { type: 'password', placeholder: d.clave ? 'puesta · escribe otra para cambiarla' : 'Al menos 12 caracteres', autocomplete: 'new-password' });
    const k2 = el('input', { type: 'password', placeholder: 'Repítela', autocomplete: 'new-password' });
    const hora = el('input', { type: 'time', value: d.hora });
    const buenas = d.copias.filter((c) => c.estado === 'ok' && c.tipo === 'bd');
    const ultimaBuena = buenas[0];
    const estado = !d.clave ? ['⚠', 'Sin contraseña de las copias: no se hace ninguna copia.', 'mal']
      : !d.google.conectado ? ['◐', 'Google Drive sin conectar: las copias solo se guardan en el servidor (si cae, se pierden con él).', 'mal']
        : !ultimaBuena ? ['⏳', 'Conectado. La primera copia se hará esta noche, o pulsa «Hacer copia ahora».', '']
          : Date.now() - new Date(ultimaBuena.fin) > 26 * 3600000 ? ['⚠', `La última copia buena en Drive es del ${cuando(ultimaBuena.fin)}.`, 'mal']
            : ['✔', `Última copia en Drive: ${cuando(ultimaBuena.fin)}.`, 'ok'];
    panel().replaceChildren(...[
      el('div', { class: 'aj-cab' }, el('h2', {}, el('a', { href: '/ajustes.html', class: 'ud-volver' }, '⚙ Ajustes'), ' › 🛟 Copias de seguridad'),
        el('p', { class: 'ayuda' }, 'Cada noche (y al instalar una versión nueva) se copia la base de datos y los archivos (fotos, planos, PDF, correos), cifrados con vuestra contraseña, a vuestro Google Drive. Se guardan los últimos 15 días (uno por día) y, de los 12 meses anteriores, una por mes. Los archivos son incrementales: una copia completa al mes y cada día solo lo nuevo.')),
      el('p', { class: `cs-estado ${estado[2]}` }, el('b', {}, `${estado[0]} `), estado[1]),
      el('div', { class: 'ctb-barra' },
        el('button', { type: 'button', class: 'primario', disabled: !d.clave || d.en_marcha, onclick: async () => { try { await api('POST', '/api/copias/hacer'); aviso('Haciendo la copia…'); setTimeout(pintar, 1500); } catch (e) { aviso(e.message); } } },
          d.en_marcha ? '⏳ Haciendo la copia…' : '🛟 Hacer copia ahora'),
        el('a', { class: 'boton', href: '/recuperar.html' }, '♻ Recuperar desde una copia'),
        d.google.carpeta_id ? el('a', { class: 'boton ghost', href: `https://drive.google.com/drive/folders/${d.google.carpeta_id}`, target: '_blank', rel: 'noopener' }, 'Abrir la carpeta en Drive ↗') : null),

      el('form', { class: 'os-form', onsubmit: (ev) => ev.preventDefault() },
        el('fieldset', {}, el('legend', {}, '🔑 Contraseña de las copias'),
          el('p', { class: 'ayuda' }, el('b', {}, 'Apúntala y guárdala fuera de Planéalo'), ' (en un gestor de contraseñas o en papel, en la caja fuerte). Sin ella no se puede restaurar ninguna copia, ni siquiera nosotros. Si la cambias, las copias anteriores siguen necesitando la anterior.'),
          el('label', {}, 'Contraseña', k1), el('label', {}, 'Repetir', k2),
          el('div', {}, el('button', { type: 'button', onclick: async () => {
            if (!k1.value) return aviso('Escribe la contraseña');
            if (k1.value !== k2.value) return aviso('Las dos no coinciden');
            if (d.clave && !window.confirm('Las copias nuevas usarán esta contraseña. Las anteriores seguirán necesitando la anterior: ¿la tienes apuntada?')) return;
            try { await api('PUT', '/api/copias', { clave: k1.value }); aviso('Contraseña guardada'); pintar(); } catch (e) { aviso(e.message); }
          } }, 'Guardar la contraseña'))),
        el('fieldset', {}, el('legend', {}, '☁ Google Drive'),
          d.google.conectado
            ? el('p', { class: 'os-ok' }, `✔ Conectado${d.google.email ? ` como ${d.google.email}` : ''}. Las copias van a la carpeta «Planéalo · copias de seguridad».`, ' ',
              el('button', { type: 'button', class: 'ghost mini', onclick: async () => { if (!window.confirm('¿Desconectar Google Drive? Las copias dejarán de subirse.')) return; await api('PUT', '/api/copias', { desconectar: true }); pintar(); } }, 'Desconectar'))
            : el('div', {},
              el('p', { class: 'ayuda' }, 'Una vez: en ', el('a', { href: 'https://console.cloud.google.com/apis/credentials', target: '_blank', rel: 'noopener' }, 'Google Cloud › Credenciales ↗'),
                ' crea un «ID de cliente de OAuth» de tipo «Aplicación web», con esta URI de redirección autorizada:'),
              el('code', { class: 'cs-uri' }, d.redireccion),
              el('p', { class: 'ayuda' }, 'Activa la «Google Drive API» en ese proyecto y, en la pantalla de consentimiento, elige «Interno» (cuentas de vuestra empresa) o publícala: en «Prueba» Google corta el acceso a los 7 días.'),
              el('label', {}, 'ID de cliente', cid), el('label', {}, 'Secreto del cliente', sec),
              el('div', { class: 'ctb-barra' },
                el('button', { type: 'button', onclick: async () => { try { const b = { client_id: cid.value }; if (sec.value) b.secret = sec.value; await api('PUT', '/api/copias', b); aviso('Guardado'); pintar(); } catch (e) { aviso(e.message); } } }, 'Guardar'),
                el('a', { class: `boton primario${d.google.client_id && d.google.secreto ? '' : ' desactivado'}`, href: d.google.client_id && d.google.secreto ? '/api/copias/google/conectar' : null }, '☁ Conectar con Google Drive')))),
        el('fieldset', {}, el('legend', {}, '🕑 Hora de la copia de cada noche'),
          el('div', { class: 'ctb-barra' }, hora, el('button', { type: 'button', onclick: async () => { try { await api('PUT', '/api/copias', { hora: hora.value }); aviso('Guardado'); } catch (e) { aviso(e.message); } } }, 'Guardar')))),

      el('h3', {}, 'Copias hechas'),
      d.copias.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla cs-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Cuándo'), el('th', {}, 'Qué'), el('th', {}, 'Estado'), el('th', { class: 'num' }, 'Tamaño'), el('th', {}, ''))),
        el('tbody', {}, d.copias.map((c) => el('tr', { class: c.estado === 'error' ? 'cs-mal' : '' },
          el('td', {}, cuando(c.inicio)),
          el('td', {}, c.tipo === 'bd' ? 'Base de datos' : `Archivos (${c.completa ? 'todos' : 'lo nuevo'}${c.archivos ? `: ${c.archivos}` : ''})`, el('small', { class: 'ayuda' }, ` · ${CLASE[c.clase] || c.clase}${c.por ? ` · ${c.por}` : ''}`)),
          el('td', {}, EST[c.estado] || c.estado, c.error && c.estado === 'error' ? el('div', { class: 'ayuda' }, c.error) : null),
          el('td', { class: 'num' }, tam(c.bytes)),
          el('td', {}, d.local.some((x) => x.nombre === c.nombre) ? el('a', { href: `/api/copias/local/${encodeURIComponent(c.nombre)}`, title: 'Descargar (cifrada)' }, '⬇') : null)))))) : el('p', { class: 'ayuda' }, 'Ninguna todavía.'),
      el('p', { class: 'ayuda' }, 'Para restaurar (por ejemplo, en un servidor nuevo): ', el('a', { href: '/manual.html?doc=recuperacion' }, '📘 Documentación: copias y recuperación'), '. Se descifran con herramientas/copias/descifrar.js y la contraseña.'),
    ].filter(Boolean));
  }

  (async () => {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    const g = new URLSearchParams(location.search).get('google');
    if (g) { aviso(g === 'ok' ? '✔ Google Drive conectado' : `Google no lo ha permitido: ${g}`); history.replaceState(null, '', '/copias.html'); }
    pintar().catch((e) => aviso(e.message));
  })();
})();
