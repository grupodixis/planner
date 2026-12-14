/* 🔐 Verificación en dos pasos en el navegador.
   · window.dosPasos.entrar(respuesta, form, alEntrar): el segundo paso de la entrada (código, o configurarla si es obligatoria)
   · window.dosPasos.cuenta(caja): el bloque de «Mi cuenta» (activar, códigos de recuperación, quitar)
   · window.dosPasos.admin(caja, api): el panel de Usuarios › Seguridad */
(() => {
  'use strict';
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v ?? ''; else if (k === 'checked') n.checked = !!v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const pedir = async (m, u, b) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'No se pudo'); return j; };
  const campoCodigo = (ph = '123 456') => el('input', { inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: ph, maxlength: 12, class: 'dp-codigo', required: true });
  const qrBloque = (d) => el('div', { class: 'dp-qr' }, el('img', { src: d.qr, alt: 'Código QR para la app', width: 200, height: 200 }),
    el('details', {}, el('summary', {}, '¿No puedes escanear? Escribe la clave'), el('code', { class: 'dp-clave' }, d.secreto.replace(/(.{4})/g, '$1 ').trim())));
  const verCodigos = (codigos) => el('div', { class: 'dp-codigos' }, el('b', {}, 'Guarda estos códigos de recuperación'),
    el('p', { class: 'ayuda' }, 'Si pierdes el móvil, cada uno sirve una vez para entrar. Guárdalos fuera del móvil (impresos o en tu gestor de contraseñas). No se volverán a mostrar.'),
    el('pre', {}, codigos.join('\n')),
    el('button', { type: 'button', class: 'ghost', onclick: () => navigator.clipboard?.writeText(codigos.join('\n')) }, '📋 Copiar'));

  // después de la contraseña
  function entrar(d, form, alEntrar) {
    const cod = campoCodigo(d.dos_pasos === 'codigo' ? '123 456 o código de recuperación' : '123 456');
    const err = el('p', { class: 'error', role: 'alert' });
    const btn = el('button', { type: 'submit' }, d.dos_pasos === 'alta' ? 'Activar y entrar' : 'Entrar');
    const nuevo = el('form', { class: form.className, id: form.id },
      form.querySelector('.marca')?.cloneNode(true),
      el('h2', { class: 'dp-tit' }, d.dos_pasos === 'alta' ? '🔐 Configura la verificación en dos pasos' : '🔐 Verificación en dos pasos'),
      d.dos_pasos === 'alta' ? [el('p', { class: 'ayuda' }, 'En tu puesto es obligatoria. Instala en el móvil una app de códigos (Google Authenticator, Microsoft Authenticator…), pulsa «+» y escanea este código. Después escribe las 6 cifras que te salen.'), qrBloque(d)]
        : el('p', { class: 'ayuda' }, 'Abre la app de códigos de tu móvil y escribe las 6 cifras de Planéalo.'),
      el('label', {}, 'Código', cod), err, btn,
      el('p', { class: 'pie' }, el('a', { href: location.pathname + location.search }, '← Volver')));
    nuevo.addEventListener('submit', async (ev) => {
      ev.preventDefault(); err.textContent = ''; btn.disabled = true;
      try {
        const r = await pedir('POST', '/api/login/2fa', { reto: d.reto, codigo: cod.value });
        if (r.codigos_recuperacion) {
          nuevo.replaceChildren(form.querySelector('.marca')?.cloneNode(true) || '', el('h2', { class: 'dp-tit' }, '✅ Activada'), verCodigos(r.codigos_recuperacion),
            el('button', { type: 'button', onclick: alEntrar }, 'Ya los he guardado: entrar'));
        } else alEntrar();
      } catch (e) { err.textContent = e.message; btn.disabled = false; cod.select(); }
    });
    form.replaceWith(nuevo); cod.focus();
  }

  // bloque de «Mi cuenta»
  async function cuenta(caja) {
    let s; try { s = await pedir('GET', '/api/me/2fa'); } catch { caja.replaceChildren(); return; }
    if (s.modo === 'desactivada' && !s.activa) { caja.replaceChildren(); return; }
    const leg = el('legend', {}, '🔐 Verificación en dos pasos');
    const msg = el('p', { class: 'error', role: 'alert' });
    if (s.activa) {
      const cod = campoCodigo(); const pass = el('input', { type: 'password', autocomplete: 'current-password' });
      caja.replaceChildren(el('fieldset', {}, leg, el('p', { class: 'ayuda' }, `Activada${s.obligatoria ? ' (obligatoria en tu puesto)' : ''}. Te quedan ${s.recuperacion_quedan} códigos de recuperación.`),
        el('label', {}, 'Código de la app', cod), msg,
        el('div', { class: 'acciones' },
          el('button', { type: 'button', class: 'ghost', onclick: async () => { msg.textContent = ''; try { const r = await pedir('POST', '/api/me/2fa/codigos', { codigo: cod.value }); caja.replaceChildren(el('fieldset', {}, leg, verCodigos(r.codigos_recuperacion))); } catch (e) { msg.textContent = e.message; } } }, 'Códigos de recuperación nuevos'),
          s.obligatoria ? null : el('button', { type: 'button', class: 'ghost', onclick: () => { if (!pass.isConnected) cod.closest('fieldset').insertBefore(el('label', {}, 'Tu contraseña', pass), msg); else quitar(); } }, 'Quitarla'))));
      async function quitar() { msg.textContent = ''; try { await pedir('POST', '/api/me/2fa/desactivar', { password: pass.value, codigo: cod.value }); cuenta(caja); } catch (e) { msg.textContent = e.message; } }
      return;
    }
    caja.replaceChildren(el('fieldset', {}, leg, el('p', { class: 'ayuda' }, s.obligatoria ? 'Es obligatoria en tu puesto: actívala ya para no tener que hacerlo al entrar.' : 'Además de la contraseña, al entrar te pedirá un código de 6 cifras de una app del móvil. Si alguien consigue tu contraseña, no podrá entrar.'),
      msg, el('button', { type: 'button', class: 'ghost', onclick: async () => {
        msg.textContent = '';
        let d; try { d = await pedir('POST', '/api/me/2fa/iniciar'); } catch (e) { msg.textContent = e.message; return; }
        const cod = campoCodigo();
        caja.replaceChildren(el('fieldset', {}, leg, el('p', { class: 'ayuda' }, 'Instala una app de códigos (Google Authenticator, Microsoft Authenticator…), pulsa «+» y escanea el código. Escribe las 6 cifras que te salen.'), qrBloque(d),
          el('label', {}, 'Código', cod), msg,
          el('button', { type: 'button', class: 'primario', onclick: async () => { msg.textContent = ''; try { const r = await pedir('POST', '/api/me/2fa/activar', { codigo: cod.value }); caja.replaceChildren(el('fieldset', {}, leg, el('p', {}, '✅ Activada.'), verCodigos(r.codigos_recuperacion))); } catch (e) { msg.textContent = e.message; } } }, 'Activar')));
        cod.focus();
      } }, 'Activarla')));
  }

  // panel de administración
  async function admin(caja) {
    let d; try { d = await pedir('GET', '/api/seguridad/ajustes'); } catch { caja.closest('section')?.remove(); return; }
    const modo = el('select', {}, [['desactivada', 'Desactivada'], ['opcional', 'Opcional: cada uno la activa en Mi cuenta'], ['obligatoria', 'Obligatoria para los roles marcados']].map(([k, t]) => el('option', { value: k, selected: d.ajustes.dos_pasos === k }, t)));
    const marcados = new Set(d.ajustes.roles || []);
    const roles = el('div', { class: 'dp-roles' }, d.roles.filter((r) => r.clave !== 'operario').map((r) => el('label', {}, el('input', { type: 'checkbox', checked: marcados.has(r.clave), onchange: (e) => (e.target.checked ? marcados.add(r.clave) : marcados.delete(r.clave)) }), ` ${r.nombre}`)));
    const verRoles = () => { roles.hidden = modo.value !== 'obligatoria'; };
    modo.addEventListener('change', verRoles); verRoles();
    const msg = el('p', { class: 'ayuda', role: 'status' });
    caja.replaceChildren(
      el('p', { class: 'ayuda' }, 'Además de la contraseña, un código de 6 cifras de una app del móvil (Google o Microsoft Authenticator…). No afecta a la entrada con PIN de los operarios ni a las claves de la IA. Si la haces obligatoria, quien no la tenga la configura la próxima vez que entre.'),
      el('label', {}, 'Verificación en dos pasos ', modo), roles,
      el('div', {}, el('button', { type: 'button', class: 'primario', onclick: async () => { try { await pedir('PUT', '/api/seguridad/ajustes', { dos_pasos: modo.value, roles: [...marcados] }); msg.textContent = 'Guardado'; } catch (e) { msg.textContent = e.message; } } }, 'Guardar')), msg,
      el('table', { class: 'tabla' }, el('thead', {}, el('tr', {}, el('th', {}, 'Usuario'), el('th', {}, 'Rol'), el('th', {}, 'Dos pasos'), el('th', {}))),
        el('tbody', {}, d.usuarios.map((u) => el('tr', {}, el('td', {}, u.nombre, el('br'), el('small', { class: 'ayuda' }, u.email)), el('td', {}, u.rol), el('td', {}, u.con_2fa ? '✅ activada' : '—'),
          el('td', {}, u.con_2fa ? el('button', { type: 'button', class: 'ghost mini', title: 'Si ha perdido el móvil: se la quita y se le cierran las sesiones', onclick: async (e) => { if (!confirm(`¿Quitar la verificación en dos pasos a ${u.nombre}? Se le cerrarán las sesiones.`)) return; await pedir('DELETE', `/api/usuarios/${u.id}/2fa`); admin(caja); } }, 'Quitar') : null))))));
  }

  const css = `.dp-tit{font-size:18px;margin:4px 0}.dp-qr{display:flex;flex-direction:column;align-items:center;gap:8px}.dp-qr img{background:#fff;padding:8px;border-radius:10px}
.dp-clave{font-size:15px;letter-spacing:1px;word-break:break-all}.dp-codigo{font-size:22px;letter-spacing:4px;text-align:center;box-sizing:border-box;width:100%}
.dp-codigos pre{font-size:15px;background:rgba(127,127,127,.12);padding:10px;border-radius:8px}.dp-roles{display:flex;flex-wrap:wrap;gap:6px 14px;margin:8px 0}`;
  document.head.append(el('style', {}, css));
  window.dosPasos = { entrar, cuenta, admin };
})();
