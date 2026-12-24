/* Planéalo · 📦 Paquete de taller en la ficha de la OT: subir el ZIP, revisar lo pendiente, darlo por válido y liberar el corte.
   window.s360paquetes.montar(caja, { orden_id, proyecto_id, editar, toast, alCambiar }) → { subir(file), cargar } */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'selected', 'open', 'required'].includes(k)) n[k] = !!v; else if (k === 'value') n.value = v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) : '');
  const peso = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);
  const pl = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const nombre = (r) => r.split('/').pop();

  // pregunta con una nota: { titulo, texto, etiqueta, boton, obligatoria } → la nota, o null si se cancela
  function pedir({ titulo, texto, etiqueta, boton, obligatoria = false }) {
    return new Promise((ok) => {
      const t = el('textarea', { rows: 3, required: obligatoria, maxlength: 500, id: 'paq-nota' });
      const d = el('dialog', { class: 'dlg-pregunta paq-dlg' }, el('form', { onsubmit: (ev) => { ev.preventDefault(); fin(t.value.trim()); } }, el('h2', {}, titulo), texto ? el('p', {}, texto) : null,
        el('label', { for: 'paq-nota' }, etiqueta), t, el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: () => fin(null) }, 'Cancelar'), el('button', { type: 'submit', class: 'primario' }, boton))));
      const fin = (v) => { d.close(); d.remove(); ok(v); }; d.addEventListener('cancel', (ev) => { ev.preventDefault(); fin(null); });
      document.body.append(d); d.showModal(); t.focus();
    });
  }

  function montar(caja, o) {
    const est = { d: null, subiendo: null, avisos: [], abiertos: new Set() };
    const toast = (m, e) => (o.toast || window.s360.aviso)?.(m, e);
    const cargar = async () => { try { est.d = await api('GET', `/api/paquetes?orden_id=${o.orden_id}`); } catch (e) { if (est.d) toast(e.message, true); est.d ||= { paquetes: [], viejas: [], puede: {} }; } pintar(); };
    const hacer = async (fn, ok) => { try { const r = await fn(); if (ok) toast(typeof ok === 'function' ? ok(r) : ok); await cargar(); o.alCambiar?.(); } catch (e) { toast(e.message, true); } };

    async function subir(f) {
      if (est.subiendo) return; est.avisos = []; est.subiendo = { txt: 'Subiendo', p: 0 }; pintar();
      try {
        const s = await api('POST', '/api/paquetes/subidas', { orden_id: o.orden_id, nombre: f.name, bytes: f.size });
        for (let i = 0, n = 0; i < f.size; i += s.trozo, n++) {
          let r; for (let k = 0; k < 3; k++) { try { r = await fetch(`/api/paquetes/subidas/${s.id}/${n}`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: f.slice(i, i + s.trozo) }); break; } catch (e) { if (k === 2) throw new Error('Se ha cortado la conexión: prueba otra vez'); await new Promise((x) => setTimeout(x, 1500)); } }
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Error ${r.status}`);
          est.subiendo.p = Math.min(1, (i + s.trozo) / f.size); pintar();
        }
        est.subiendo = { txt: 'Abriendo y ordenando los archivos', p: 1 }; pintar();
        const r = await api('POST', `/api/paquetes/subidas/${s.id}/fin`, {}); est.avisos = r.avisos || []; toast('Paquete subido: revísalo y dalo por válido');
      } catch (e) { toast(e.message, true); }
      est.subiendo = null; await cargar();
    }

    const enlace = (p, a, txt) => el('a', { href: `/api/paquetes/${p.id}/archivos/${a.id}`, target: '_blank', rel: 'noopener' }, txt || nombre(a.ruta));
    function pendientes(p, puede) {
      if (!p.pendientes.length && !(p.estado === 'borrador' && o.editar)) return null;
      const FR = { todo: 'Frena todo', corte: 'Frena parte del corte', aviso: 'Solo aviso' };
      return el('div', { class: 'paq-sec' }, el('h4', {}, 'Pendiente de confirmar'),
        p.pendientes.length ? el('ul', { class: 'paq-pend' }, p.pendientes.map((x) => el('li', { class: x.resuelto ? 'ok' : x.frena },
          el('div', {}, el('b', {}, x.texto), el('small', {}, x.resuelto ? `${x.resuelto === 'hecho' ? 'Resuelto' : 'Se sigue sin resolverlo'} · ${x.resuelto_nombre || ''} · ${fecha(x.resuelto_en)}${x.nota ? ` · ${x.nota}` : ''}`
            : `${FR[x.frena]}${x.frena === 'corte' && x.claves.length ? `: ${p.archivos.filter((a) => x.claves.includes(a.clave)).map((a) => nombre(a.ruta)).join(', ')}` : ''}`)),
          !puede.validar || p.estado === 'sustituido' ? null : x.resuelto ? (p.estado === 'borrador' ? el('button', { type: 'button', class: 'ghost mini', onclick: () => hacer(() => api('PATCH', `/api/paquetes/${p.id}/pendientes/${x.id}`, { resuelto: null })) }, 'Volver a abrir') : null)
            : el('span', { class: 'paq-bts' }, el('button', { type: 'button', class: 'mini', onclick: () => hacer(() => api('PATCH', `/api/paquetes/${p.id}/pendientes/${x.id}`, { resuelto: 'hecho' })) }, 'Resuelto'),
              el('button', { type: 'button', class: 'ghost mini', onclick: async () => { const nota = await pedir({ titulo: 'Seguir sin resolverlo', texto: x.texto, etiqueta: 'Por qué se puede seguir (queda con tu nombre)', boton: 'Seguir', obligatoria: true }); if (nota) hacer(() => api('PATCH', `/api/paquetes/${p.id}/pendientes/${x.id}`, { resuelto: 'aceptado', nota })); } }, 'Seguir con nota'))))) : null,
        p.estado === 'borrador' && o.editar ? el('button', { type: 'button', class: 'ghost mini', onclick: async () => { const texto = await pedir({ titulo: 'Añadir algo pendiente', etiqueta: 'Qué hay que confirmar antes de fabricar', boton: 'Añadir', obligatoria: true }); if (texto) hacer(() => api('POST', `/api/paquetes/${p.id}/pendientes`, { texto })); } }, 'Añadir pendiente') : null);
    }
    function corte(p, puede) {
      const xs = p.archivos.filter((a) => a.uso === 'corte'); if (!xs.length) return null; const lib = xs.filter((a) => a.liberado_en).length;
      return el('div', { class: 'paq-sec' }, el('h4', {}, `Para cortar · ${pl(xs.length, 'archivo', 'archivos')}`),
        !p.usos_ok && p.estado === 'borrador' ? el('div', { class: 'paq-duda' }, el('span', {}, 'El ZIP no dice con seguridad qué DXF son para cortar. Puede haber plantillas o piezas repetidas. Cambia el uso de los que no lo sean y confírmalo.'),
          o.editar ? el('button', { type: 'button', class: 'mini', onclick: () => hacer(() => api('POST', `/api/paquetes/${p.id}/usos-ok`), 'Confirmado') }, 'Los de esta lista se cortan') : null) : null,
        el('ul', { class: 'paq-corte' }, xs.map((a) => el('li', {}, el('div', {}, enlace(p, a), el('small', {}, [a.detalle.material, a.detalle.espesor && `${String(a.detalle.espesor).replace('.', ',')} mm`, a.detalle.piezas && `piezas ${a.detalle.piezas}`, a.detalle.unidades > 1 && `${a.detalle.unidades} unidades`, a.detalle.nota, a.cambio === 'cambia' && 'cambia en esta revisión', a.cambio === 'nuevo' && 'nuevo en esta revisión',
          a.liberado_nota && `liberado con nota: ${a.liberado_nota}`, !a.liberado_en && a.frena.length && `espera: ${a.frena[0]}`].filter(Boolean).join(' · '))),
          p.estado === 'borrador' ? (o.editar ? uso(p, a) : null) : p.estado === 'valido' ? (a.liberado_en
            ? el('span', { class: 'paq-bts' }, el('b', { class: 've' }, 'Liberado'), puede.validar ? el('button', { type: 'button', class: 'ghost mini', onclick: () => hacer(() => api('POST', `/api/paquetes/${p.id}/archivos/${a.id}/liberar`, { liberado: false }), 'Retenido: ya no sale en el ZIP de corte') }, 'Retener') : null)
            : el('span', { class: 'paq-bts' }, el('b', { class: 'am' }, 'Retenido'), puede.validar ? el('button', { type: 'button', class: 'mini', onclick: async () => { const nota = a.frena.length ? await pedir({ titulo: `Liberar ${nombre(a.ruta)}`, texto: `Sigue pendiente: ${a.frena.join(' · ')}`, etiqueta: 'Por qué se libera (queda con tu nombre)', boton: 'Liberar', obligatoria: true }) : ''; if (nota !== null) hacer(() => api('POST', `/api/paquetes/${p.id}/archivos/${a.id}/liberar`, { nota }), 'Liberado'); } }, 'Liberar') : null)) : null))),
        p.estado === 'valido' && lib ? el('a', { class: 'btn paq-zip', href: `/api/paquetes/${p.id}/corte.zip` }, `Descargar lo liberado para cortar (${lib})`) : null);
    }
    const uso = (p, a) => el('select', { 'aria-label': `Uso de ${nombre(a.ruta)}`, onchange: (ev) => hacer(() => api('PATCH', `/api/paquetes/${p.id}/archivos/${a.id}`, { uso: ev.target.value })) }, Object.entries(est.d.usos).map(([k, t]) => el('option', { value: k, selected: a.uso === k }, t)));
    function todos(p) {
      const g = new Map(); for (const a of p.archivos) if (a.uso !== 'corte') g.set(a.uso, [...(g.get(a.uso) || []), a]);
      const det = (k, tit, ...h) => { const d = el('details', { open: est.abiertos.has(`${p.id}${k}`) }, el('summary', {}, tit), ...h); d.addEventListener('toggle', () => est.abiertos[d.open ? 'add' : 'delete'](`${p.id}${k}`)); return d; };
      return el('div', { class: 'paq-sec paq-resto' }, p.leeme ? det('leeme', 'Léeme', el('pre', {}, p.leeme)) : null,
        Object.entries(est.d.usos).filter(([k]) => g.has(k) && !(k === 'leeme' && p.leeme && g.get(k).length === 1)).map(([k, t]) => det(k, `${t} · ${g.get(k).length}`, el('ul', {}, g.get(k).slice(0, 400).map((a) => el('li', {}, el('span', {}, enlace(p, a, a.ruta), el('small', {}, [` ${peso(a.bytes)}`, a.detalle.paginas > 1 && `${a.detalle.paginas} láminas`, a.detalle.nota, a.cambio && (a.cambio === 'nuevo' ? 'nuevo' : 'cambia')].filter(Boolean).join(' · '))), p.estado === 'borrador' && o.editar ? uso(p, a) : null))))),
        p.ignorados.length ? el('p', { class: 'ayuda' }, `No se han guardado, por el tipo de archivo: ${p.ignorados.join(', ')}`) : null);
    }
    function tarjeta(p) {
      const puede = est.d.puede; const ES = { borrador: ['Sin aprobar', 'am'], valido: ['Válido para fabricar', 've'] }[p.estado]; const cam = p.archivos.filter((a) => a.cambio && !['datos', 'leeme'].includes(a.uso));
      return el('article', { class: `paq-card ${p.estado}` },
        el('header', {}, el('div', {}, el('h3', {}, `Paquete de taller, rev. ${p.rev_txt}`), el('small', {}, `${p.ot} ${p.ot_titulo} · ${peso(p.bytes)} · lo subió ${p.por || '—'} el ${fecha(p.creado)}`)), el('b', { class: `paq-est ${ES[1]}` }, ES[0])),
        p.nota ? el('p', { class: 'paq-nota' }, el('b', {}, 'Qué cambia: '), p.nota) : null,
        p.anterior && p.estado === 'borrador' ? el('p', { class: 'ayuda' }, cam.length ? `Respecto a la rev. ${p.anterior}: ${pl(cam.filter((a) => a.cambio === 'cambia').length, 'archivo cambia', 'archivos cambian')} y ${pl(cam.filter((a) => a.cambio === 'nuevo').length, 'es nuevo', 'son nuevos')}. La anterior sigue valiendo hasta que apruebes esta.` : `Sin cambios en planos ni piezas respecto a la rev. ${p.anterior}.`) : null,
        pendientes(p, puede), corte(p, puede), p.tecnico ? el('p', { class: 'paq-tec' }, `Trae datos técnicos: ${pl(p.tecnico.materiales, 'material', 'materiales')}, ${pl(p.tecnico.tareas, 'tarea', 'tareas')} y ${String(p.tecnico.horas_persona).replace('.', ',')} h de trabajo.`, p.datos_en ? el('small', {}, ` Se pasaron a este proyecto el ${fecha(p.datos_en)}${p.datos_nombre ? ` (${p.datos_nombre})` : ''}.`) : null,
          o.editar && window.s360pasarDatos ? el('button', { type: 'button', class: 'mini', onclick: () => window.s360pasarDatos(p.id) }, p.datos_en ? 'Volver a pasarlos…' : 'Pasarlos a este proyecto…') : null) : null, todos(p),
        p.estado === 'valido' ? el('p', { class: 'ayuda' }, `Lo aprobó ${p.validado_nombre || '—'} el ${fecha(p.validado_en)}${p.direccion_en ? `, con el visto bueno de ${p.direccion_nombre || 'Dirección'}${p.direccion_nota ? ` (${p.direccion_nota})` : ''}` : ''}. Los planos salen ya en las OT de fabricación y montaje.`) : null,
        p.estado === 'borrador' ? el('footer', {},
          p.falta.length ? el('p', {}, el('b', {}, 'Para aprobarlo falta: '), p.falta.join(' · ')) : null,
          p.direccion_en ? el('p', { class: 'ayuda' }, `Dirección lo aprobó el ${fecha(p.direccion_en)}${p.direccion_nota ? `: ${p.direccion_nota}` : ''}`) : null,
          puede.validar ? el('label', { class: 'paq-dir' }, el('input', { type: 'checkbox', checked: p.exige_direccion, onchange: (ev) => hacer(() => api('PUT', `/api/proyectos/${p.proyecto_id}/paquete-direccion`, { exige: ev.target.checked })) }), ' En este proyecto tiene que aprobarlo también Dirección, con el cliente') : null,
          el('div', { class: 'paq-bts' }, puede.validar ? el('button', { type: 'button', class: 'primario', disabled: !!p.falta.length, onclick: () => hacer(() => api('POST', `/api/paquetes/${p.id}/validar`), (r) => `Válido para fabricar: avisado el taller${r.ot_cerrada ? `. La OT ${r.ot} queda cerrada` : ''}`) }, 'Válido para fabricar') : null,
            p.exige_direccion && !p.direccion_en && puede.direccion ? el('button', { type: 'button', onclick: async () => { const nota = await pedir({ titulo: 'Aprobar por Dirección', etiqueta: 'Cómo lo ha aprobado el cliente (por ejemplo: «correo del 24/12»)', boton: 'Aprobar' }); if (nota !== null) hacer(() => api('POST', `/api/paquetes/${p.id}/direccion`, { nota }), 'Aprobado por Dirección'); } }, 'Aprobar por Dirección') : null,
            o.editar ? el('button', { type: 'button', class: 'ghost', onclick: () => { if (window.confirm(`¿Quitar la rev. ${p.rev_txt}? Se borra lo que has subido.`)) hacer(() => api('DELETE', `/api/paquetes/${p.id}`), 'Quitado'); } }, 'Quitar') : null)) : null);
    }
    function pintar() {
      const s = est.subiendo; const d = est.d || { paquetes: [], viejas: [] };
      caja.replaceChildren(...[s ? el('div', { class: 'paq-sube', role: 'status' }, el('b', {}, `${s.txt}…`), el('progress', { max: 1, ...(s.p < 1 ? { value: s.p } : {}) })) : null,
        est.avisos.length ? el('ul', { class: 'paq-avisos' }, est.avisos.map((a) => el('li', {}, a))) : null, ...d.paquetes.map(tarjeta),
        d.viejas?.length ? el('p', { class: 'ayuda' }, `Revisiones anteriores: ${d.viejas.map((v) => `${v.rev_txt} (${fecha(v.creado)})`).join(', ')}`) : null].filter(Boolean));
    }
    cargar();
    return { subir, cargar };
  }
  // ✅ ¿se puede empezar? (detalle del cuadrante)
  const listo = (l) => (l ? el('ul', { class: 'lst-q' }, l.items.map((x) => el('li', { class: x.ok ? 'si' : 'no' }, x.texto, x.aviso ? el('small', {}, x.aviso) : null))) : null);
  window.s360paquetes = { montar, listo };
})();
