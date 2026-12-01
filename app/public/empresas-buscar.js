/* «🔎 Buscar datos»: rellena la ficha de un proveedor o un cliente con lo que hay en internet.
   El servidor valida el NIF, pregunta a VIES y hace que la IA busque; aquí se enseña lo encontrado y la persona
   marca qué campos quiere aplicar. Nada se guarda sin marcarlo. */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v ?? '';
      else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = !!v;
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (m) => (window.s360.aviso ? window.s360.aviso(m) : alert(m));
  const ETIQ = {
    razon_social: 'Razón social', nombre_comercial: 'Nombre comercial', cif: 'CIF / NIF', forma_juridica: 'Forma jurídica',
    direccion_fiscal: 'Dirección fiscal', cp: 'Código postal', localidad: 'Localidad', provincia: 'Provincia',
    telefono: 'Teléfono', email: 'Correo', email_facturas: 'Correo de facturas', web: 'Web', cnae: 'CNAE',
    actividad: 'Actividad', fecha_constitucion: 'Constituida el', situacion: 'Situación',
  };
  // lo que sabe guardar cada ficha (el resto se enseña solo como información)
  const COMUNES = ['razon_social', 'nombre_comercial', 'cif', 'direccion_fiscal', 'cp', 'localidad', 'provincia',
    'telefono', 'email', 'email_facturas', 'web', 'cnae', 'actividad', 'fecha_constitucion', 'situacion'];
  const GUARDA = { cliente: COMUNES, proveedor: COMUNES };

  async function buscarEmpresa({ tipo, id, cif, nombre, alAplicar }) {
    const d = el('dialog', { class: 'dlg eb-dlg' }, el('h3', {}, '🔎 Buscar los datos de la empresa'));
    const cuerpo = el('div', {}, el('p', { class: 'ayuda' }, 'Buscando en internet… puede tardar medio minuto.'));
    const cerrar = el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, 'Cerrar');
    d.append(cuerpo, el('div', { class: 'ctb-barra eb-pie' }, cerrar));
    d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal();

    let r;
    try { r = await api('POST', '/api/empresas/buscar', { tipo, id, cif, nombre }); }
    catch (e) { cuerpo.replaceChildren(el('p', { class: 'mal' }, e.message)); return; }

    const guardables = GUARDA[tipo] || [];
    const marcas = new Map();
    const fila = (k, p) => {
      const puede = guardables.includes(k);
      const cb = el('input', { type: 'checkbox', checked: puede && !p.pisa && !p.dudoso, disabled: !puede });
      if (puede) marcas.set(k, cb);
      return el('tr', { class: p.pisa ? 'eb-pisa' : '' },
        el('td', {}, cb),
        el('th', {}, ETIQ[k] || k),
        el('td', {}, el('b', {}, p.valor), (() => {
          const c = r.vies?.confirma?.[k === 'razon_social' ? 'nombre' : k];
          return c ? el('small', { class: `eb-vies eb-${c.replace(/ /g, '-')}` }, ` · VIES: ${c}`) : null;
        })()),
        el('td', { class: 'ayuda' }, p.ahora ? `ahora: ${p.ahora}` : (puede ? 'vacío' : 'no se guarda en la ficha')));
    };
    const campos = Object.entries(r.propuesta || {});
    const pisa = campos.filter(([, p]) => p.pisa).length;

    const pon = (...x) => cuerpo.replaceChildren(...x.flat(Infinity).filter((h) => h != null && h !== false));
    pon(
      el('p', { class: 'ayuda' }, `Buscado con ${r.modelo}.`,
        (r.busquedas || []).length ? ` Ha buscado en Google: ${r.busquedas.map((q) => `«${q}»`).join(', ')}.` : ''),
      r.nif ? el('p', {}, el('b', {}, `NIF ${r.nif}: `),
        r.nif_valido ? '✔ la letra cuadra' : '⚠ la letra NO cuadra',
        ` · ${r.es_sociedad ? 'sociedad' : 'persona física'} · AEAT/VIES: ${r.vies?.estado || '—'}`) : null,
      (r.avisos || []).map((a) => el('p', { class: r.dudoso ? 'eb-grave' : 'eb-aviso' }, '⚠ ', a)),
      r.dudoso ? el('p', { class: 'eb-grave' }, el('b', {}, 'Todo va desmarcado a propósito.'), ' Marca solo lo que hayas comprobado tú.') : null,
      campos.length ? [
        el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla eb-tabla' },
          el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Dato'), el('th', {}, 'Encontrado'), el('th', {}, 'En la ficha'))),
          el('tbody', {}, campos.map(([k, p]) => fila(k, p))))),
        pisa ? el('p', { class: 'ayuda' }, `${pisa} dato${pisa > 1 ? 's' : ''} cambiaría${pisa > 1 ? 'n' : ''} lo que ya hay: van desmarcados, márcalos tú si quieres pisarlos.`) : null,
      ] : el('p', {}, 'No he encontrado datos fiables de esta empresa.'),
      (r.candidatas || []).length ? el('div', {}, el('h4', {}, 'Puede ser una de estas'), el('ul', { class: 'eb-cand' },
        r.candidatas.map((c) => el('li', {}, el('b', {}, c.razon_social || '—'), ` · ${[c.cif, c.localidad].filter(Boolean).join(' · ')}`,
          c.por_que ? el('small', { class: 'ayuda' }, ` ${c.por_que}`) : null,
          c.cif ? el('button', { type: 'button', class: 'ghost mini', onclick: () => { d.close(); buscarEmpresa({ tipo, id, cif: c.cif, alAplicar }); } }, 'Buscar con este CIF') : null)))) : null,
      (r.dudas || []).length ? el('div', {}, el('h4', {}, 'Dudas'), el('ul', {}, r.dudas.map((x) => el('li', {}, x)))) : null,
      (r.fuentes || []).length ? el('div', {}, el('h4', {}, 'De dónde sale'), el('ul', { class: 'eb-fuentes' },
        r.fuentes.map((f) => el('li', {}, el('a', { href: f.url, target: '_blank', rel: 'noopener' }, f.url.replace(/^https?:\/\//, '').slice(0, 70)), f.que ? ` · ${f.que}` : '')))) : null,
      (r.webs || []).length ? el('div', {}, el('h4', {}, 'Páginas que ha consultado'), el('ul', { class: 'eb-fuentes' },
        r.webs.map((w) => el('li', {}, el('a', { href: w.url || w, target: '_blank', rel: 'noopener' }, w.de || String(w.url || w).replace(/^https?:\/\//, '').slice(0, 80)))))) : null,
      r.confianza != null ? el('p', { class: 'ayuda' }, `Confianza que se da a sí misma: ${Math.round(r.confianza * 100)} %`,
        r.busco ? '. Compruébalo antes de facturar.' : ', pero no ha buscado nada: esa confianza no vale de nada.') : null);

    if (campos.length && id) {
      d.querySelector('.eb-pie').prepend(el('button', { type: 'button', class: 'primario', onclick: async (ev) => {
        const sel = {};
        for (const [k, cb] of marcas) if (cb.checked) sel[k] = r.propuesta[k].valor;
        if (!Object.keys(sel).length) { aviso('No has marcado ningún dato'); return; }
        ev.target.disabled = true;
        try {
          const res = await api('PUT', '/api/empresas/aplicar', { tipo, id, campos: sel, fuentes: r.fuentes });
          aviso(`${res.campos} dato${res.campos > 1 ? 's' : ''} guardado${res.campos > 1 ? 's' : ''}`);
          d.close(); alAplicar?.(res.ficha);
        } catch (e) { aviso(e.message); ev.target.disabled = false; }
      } }, '✔ Aplicar lo marcado'));
    } else if (campos.length && !id) {
      d.querySelector('.eb-pie').prepend(el('span', { class: 'ayuda' }, 'Guarda primero la ficha para poder aplicar los datos.'));
    }
  }

  // botón listo para poner en cualquier ficha
  window.s360.botonBuscarEmpresa = ({ tipo, id, cif, nombre, alAplicar }) => el('button', {
    type: 'button', class: 'ghost', title: 'Busca en internet la razón social, el CIF, el domicilio, el teléfono y la web, y valida el NIF',
    onclick: () => buscarEmpresa({ tipo, id, cif: cif?.(), nombre: nombre?.(), alAplicar }),
  }, '🔎 Buscar datos');
  // Datos registrales: los rellena «Buscar datos» y no hacen falta a diario, así que se enseñan en una línea
  // y solo si hay algo. origen_datos dice de dónde salió cada uno.
  window.s360.datosRegistrales = (x) => {
    const hay = ['cnae', 'actividad', 'fecha_constitucion', 'situacion'].filter((k) => x && x[k]);
    if (!hay.length) return null;
    return el('p', { class: 'ayuda eb-reg' }, el('b', {}, 'Datos registrales: '),
      hay.map((k, i) => el('span', {}, i ? ' · ' : '', `${ETIQ[k]}: `, el('b', {}, String(x[k])))));
  };
  window.s360.buscarEmpresa = buscarEmpresa;
})();
