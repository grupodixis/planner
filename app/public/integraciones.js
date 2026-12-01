/* Planéalo · ⚙ Ajustes › 🔌 Integraciones (API v1).
   Claves de integración: una por programa (Contasol, Excel, Power BI, una web…), con lo que puede leer o escribir,
   si ve costes, desde qué IP y hasta cuándo. La clave solo se ve al crearla. Abajo, el registro de llamadas. */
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
  const cuando = (f) => (f ? new Date(f).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const MANUAL = 'https://claude.ai/artifact/KKukEkr4cNKdKRws3PPstw';
  const panel = () => document.querySelector('#panel-in');
  let nueva = null;   // la clave recién creada (solo se enseña una vez)

  function formulario(d, k, alGuardar) {
    const nombre = el('input', { value: k?.nombre || '', placeholder: 'Para qué programa es (p. ej. «Power BI dirección»)', maxlength: 80 });
    const marcas = {};
    const filas = Object.entries(d.areas).map(([a, txt]) => {
      const l = el('input', { type: 'checkbox', checked: k ? k.leer.includes(a) || k.escribir.includes(a) : false });
      const e = el('input', { type: 'checkbox', checked: k ? k.escribir.includes(a) : false, onchange: () => { if (e.checked) l.checked = true; } });
      l.addEventListener('change', () => { if (!l.checked) e.checked = false; });
      marcas[a] = { l, e };
      return [el('span', {}, el('b', {}, a), el('small', { class: 'ayuda' }, ` · ${txt}`)), l, e];
    });
    const costes = el('input', { type: 'checkbox', checked: !!k?.costes });
    const ips = el('input', { value: (k?.ips || []).join(', '), placeholder: 'Vacío = desde cualquier sitio. P. ej. 81.45.10.20, 192.168.1.0/24' });
    const caduca = el('input', { type: 'date', value: k?.caduca ? String(k.caduca).slice(0, 10) : '' });
    const notas = el('input', { value: k?.notas || '', placeholder: 'Quién la usa, contacto del informático…' });
    return el('form', { class: 'os-form', onsubmit: async (ev) => {
      ev.preventDefault();
      const b = { nombre: nombre.value, costes: costes.checked, ips: ips.value, caduca: caduca.value || null, notas: notas.value,
        leer: Object.keys(marcas).filter((a) => marcas[a].l.checked), escribir: Object.keys(marcas).filter((a) => marcas[a].e.checked) };
      try { await alGuardar(b); } catch (e) { aviso(e.message); }
    } },
    el('fieldset', {}, el('legend', {}, k ? `✎ ${k.nombre}` : '➕ Nueva clave'),
      el('label', {}, 'Nombre', nombre),
      el('p', { class: 'ayuda' }, 'Qué puede hacer. Da solo lo que necesite ese programa: un informe de Power BI solo lee; Contasol lee facturas y marca las pasadas.'),
      el('div', { class: 'in-areas' }, el('span', { class: 'cab' }, 'Área'), el('span', { class: 'cab' }, 'Leer'), el('span', { class: 'cab' }, 'Escribir'), filas),
      el('label', { class: 'check' }, costes, ' Ver costes (coste/hora de personas y máquinas, coste de las horas)'),
      el('label', {}, 'IPs permitidas', ips),
      el('label', {}, 'Caduca el (opcional)', caduca),
      el('label', {}, 'Notas', notas),
      el('div', { class: 'ctb-barra' }, el('button', { type: 'submit', class: 'primario' }, k ? 'Guardar' : 'Crear la clave'),
        k ? el('button', { type: 'button', class: 'ghost', onclick: () => pintar() }, 'Cancelar') : null)));
  }

  async function pintar(editando = null) {
    const d = await api('GET', '/api/integraciones');
    const base = `${location.origin}/api/v1`;
    const activas = d.claves.filter((k) => !k.revocada);
    panel().replaceChildren(...[
      el('div', { class: 'aj-cab' }, el('h2', {}, el('a', { href: '/ajustes.html', class: 'ud-volver' }, '⚙ Ajustes'), ' › 🔌 Integraciones (API)'),
        el('p', { class: 'ayuda' }, 'Para que otros programas (Contasol/Factusol, Excel, Power BI, una web…) saquen datos de Planéalo o metan algunos. Cada programa con su clave: si uno se pierde o deja de usarse, se revoca solo esa. ',
          el('a', { href: MANUAL, target: '_blank', rel: 'noopener' }, 'Manual de integración ↗'))),
      el('p', { class: 'cs-estado' }, 'Dirección: ', el('code', {}, base), ` · Límite: ${d.limite_por_minuto} peticiones por minuto y clave · Se guarda cada llamada 90 días.`),
      nueva ? el('div', { class: 'cs-estado ok' },
        el('b', {}, `✔ Clave «${nueva.nombre}» creada. Cópiala ahora: no se vuelve a mostrar.`),
        el('code', { class: 'in-clave' }, nueva.clave),
        el('div', { class: 'ctb-barra' },
          el('button', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(nueva.clave); aviso('Copiada'); } catch { aviso('Selecciónala y cópiala'); } } }, '📋 Copiar'),
          el('button', { type: 'button', class: 'ghost', onclick: () => { nueva = null; pintar(); } }, 'Ya la he guardado')),
        el('p', { class: 'ayuda' }, 'Dásela al programa por un canal seguro (no por correo ni WhatsApp). Va en la cabecera Authorization: Bearer …')) : null,

      el('h3', {}, 'Claves'),
      d.claves.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla in-tabla' },
        el('thead', {}, el('tr', {}, ['Nombre', 'Puede', 'Último uso', 'Usos', ''].map((t) => el('th', {}, t)))),
        el('tbody', {}, d.claves.map((k) => el('tr', { class: k.revocada ? 'in-revocada' : '' },
          el('td', {}, el('b', {}, k.nombre), el('br'), el('small', {}, `${k.prefijo}… · ${k.creado_por || ''} · ${cuando(k.creado)}`), k.notas ? [el('br'), el('small', {}, k.notas)] : null),
          el('td', {}, k.leer.filter((a) => !k.escribir.includes(a)).length ? el('div', {}, '👁 ', k.leer.filter((a) => !k.escribir.includes(a)).join(', ')) : null,
            k.escribir.length ? el('div', {}, '✎ ', k.escribir.join(', ')) : null,
            el('small', {}, [k.costes ? '€ ve costes' : null, k.ips.length ? `IP: ${k.ips.join(', ')}` : 'cualquier IP', k.caduca ? `caduca ${String(k.caduca).slice(0, 10)}` : null].filter(Boolean).join(' · '))),
          el('td', {}, cuando(k.ultimo_uso), k.ultima_ip ? el('small', {}, ` · ${k.ultima_ip}`) : null),
          el('td', { class: 'num' }, String(k.usos)),
          el('td', {}, k.revocada ? el('small', {}, `revocada ${cuando(k.revocada)}`) : [
            el('button', { type: 'button', class: 'ghost mini', onclick: () => pintar(k.id) }, '✎'), ' ',
            el('button', { type: 'button', class: 'ghost mini', onclick: async () => {
              if (!window.confirm(`¿Revocar «${k.nombre}»? El programa que la use dejará de poder entrar al momento. No se puede deshacer (habría que crear otra).`)) return;
              await api('DELETE', `/api/integraciones/${k.id}`); aviso('Revocada'); pintar();
            } }, 'Revocar')]))))))
        : el('p', { class: 'ayuda' }, 'Ninguna todavía.'),

      editando ? formulario(d, d.claves.find((k) => k.id === editando), async (b) => { await api('PUT', `/api/integraciones/${editando}`, b); aviso('Guardado'); pintar(); })
        : formulario(d, null, async (b) => { const r = await api('POST', '/api/integraciones', b); nueva = { nombre: b.nombre, clave: r.clave }; pintar(); window.scrollTo(0, 0); }),

      el('h3', {}, 'Lo que se puede escribir'),
      el('ul', { class: 'ayuda' }, d.escrituras.map((e) => el('li', {}, el('code', {}, e.ruta), ` (${e.area}) · ${e.descripcion}`))),

      el('h3', {}, 'Últimas llamadas'),
      d.registro.length ? el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla in-reg' },
        el('thead', {}, el('tr', {}, ['Cuándo', 'Clave', 'Llamada', 'Resultado', 'Filas', 'ms', 'IP'].map((t) => el('th', {}, t)))),
        el('tbody', {}, d.registro.map((g) => el('tr', { class: g.estado >= 400 ? 'in-err' : '' },
          el('td', {}, cuando(g.en)), el('td', {}, g.clave || '—'), el('td', {}, el('code', {}, `${g.metodo} ${g.ruta}`)),
          el('td', {}, String(g.estado), g.error ? el('small', {}, ` · ${g.error}`) : null), el('td', { class: 'num' }, g.filas ?? ''), el('td', { class: 'num' }, String(g.ms ?? '')), el('td', {}, g.ip || ''))))))
        : el('p', { class: 'ayuda' }, 'Todavía no ha llamado ningún programa.'),
      activas.length ? null : el('p', { class: 'ayuda' }, 'Consejo: crea primero una clave de solo lectura y pruébala en el navegador con una extensión o en Excel (Datos › Desde la web › Avanzado, cabecera Authorization).'),
    ].filter(Boolean));
  }

  (async () => {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    pintar().catch((e) => aviso(e.message));
  })();
})();
