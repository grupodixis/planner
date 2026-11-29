/* Artículos repetidos de la lista de materiales: los detecta el sistema (mismo artículo escrito de otra forma) y Compras
   o Logística confirman. «Fusionar» pasa todo (escandallos, precios, presupuestos, peticiones, alias, documentos) al que
   se queda; «No son el mismo» no vuelve a proponerlos. Lo usan Lista de precios y Logística.
   window.s360Repetidos.boton() → botón «🧩 Artículos repetidos (N)» que se oculta si no hay ninguno. */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'disabled' || k === 'hidden') n[k] = !!v;
      else if (k === 'value') n.value = v;
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const toast = (m, e) => { const t = document.getElementById('toast'); if (!t) return alert(m); t.textContent = m; t.className = `toast ver${e ? ' error' : ''}`; clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = 'toast'), 3500); };

  async function abrir(alCambiar) {
    let grupos;
    try { grupos = await api('GET', '/api/catalogo-repetidos'); } catch (e) { toast(e.message, true); return; }
    const cuerpo = el('div', { class: 'rep-grupos' });
    const dlg = el('dialog', { class: 'dlg rep-dlg' },
      el('h3', {}, '🧩 Artículos repetidos en la lista de materiales'),
      el('p', { class: 'ayuda' }, 'El sistema ha encontrado artículos que parecen el mismo escrito de otra forma. Elige con cuál te quedas: todo lo de los demás (escandallos, precios, presupuestos, peticiones de precio, documentos) pasa a ese y los demás dejan de ofrecerse.'),
      cuerpo,
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cerrar')));
    const pintar = () => {
      if (!grupos.length) { cuerpo.replaceChildren(el('p', { class: 'vacio-grande' }, '✓ No hay artículos repetidos.')); return; }
      cuerpo.replaceChildren(...grupos.slice(0, 60).map((g, gi) => {
        let queda = g.propuesto; const quitar = new Set(g.articulos.map((a) => a.id).filter((id) => id !== queda));
        const filas = g.articulos.map((a) => {
          const radio = el('input', { type: 'radio', name: `rep-${gi}`, checked: a.id === queda, onchange: () => { queda = a.id; quitar.clear(); g.articulos.forEach((x) => x.id !== queda && quitar.add(x.id)); chk.forEach((c) => { c.checked = quitar.has(Number(c.dataset.id)); c.disabled = Number(c.dataset.id) === queda; }); } });
          return el('tr', {}, el('td', {}, radio), el('td', {}, el('b', {}, a.nombre), el('div', { class: 'sub' }, [a.familia, a.unidad, a.origen === 'base' ? 'de la lista base' : 'añadido'].filter(Boolean).join(' · '))),
            el('td', { class: 'num sub' }, `${a.n_esc} escandallos · ${a.n_precios} precios · ${a.n_pres} presupuestos`),
            el('td', {}, el('label', { class: 'sub' }, el('input', { type: 'checkbox', 'data-id': a.id, checked: a.id !== queda, disabled: a.id === queda, onchange: (ev) => { if (ev.target.checked) quitar.add(a.id); else quitar.delete(a.id); } }), ' fusionar')));
        });
        const chk = [];
        const caja = el('section', { class: 'rep-grupo' },
          el('table', { class: 'tabla-inf' }, el('thead', {}, el('tr', {}, el('th', {}, 'Se queda'), el('th', {}, 'Artículo'), el('th', { class: 'num' }, 'Uso'), el('th', {}, ''))), el('tbody', {}, filas)),
          el('div', { class: 'acciones-fila' },
            el('button', { type: 'button', class: 'primario', onclick: async () => {
              if (!quitar.size) { toast('Marca los que se fusionan'); return; }
              try { const r = await api('POST', '/api/catalogo-repetidos/fusionar', { queda, quitar: [...quitar] }); toast(`${r.fusionados} fusionado(s)`); grupos.splice(gi, 1); pintar(); alCambiar?.(); } catch (e) { toast(e.message, true); }
            } }, '🧩 Fusionar'),
            el('button', { type: 'button', class: 'ghost', onclick: async () => {
              try { await api('POST', '/api/catalogo-repetidos/distintos', { ids: g.articulos.map((a) => a.id) }); toast('Anotado: no se volverán a proponer'); grupos.splice(gi, 1); pintar(); alCambiar?.(); } catch (e) { toast(e.message, true); }
            } }, 'No son el mismo')));
        caja.querySelectorAll('input[type=checkbox]').forEach((c) => chk.push(c));
        return caja;
      }));
    };
    pintar();
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }

  function boton() {
    const b = el('button', { type: 'button', class: 'ghost', hidden: true, title: 'El sistema ha encontrado artículos que parecen el mismo: revísalos y fusiónalos' }, '🧩 Artículos repetidos');
    const contar = async () => { try { const g = await api('GET', '/api/catalogo-repetidos'); b.hidden = !g.length; b.textContent = `🧩 Artículos repetidos (${g.length})`; } catch { b.hidden = true; } };
    b.onclick = () => abrir(contar);
    contar();
    return b;
  }
  window.s360Repetidos = { abrir, boton };
})();
