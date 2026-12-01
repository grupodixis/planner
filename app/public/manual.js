/* Planéalo · Documentación (manual.html?doc=api|recuperacion).
   Lee el manual en Markdown de /manuales/<doc>.md y lo pinta con índice. Enlazado desde ⚙ Ajustes. */
(() => {
  'use strict';
  const DOCS = {
    api: { archivo: 'api.md', volver: ['/integraciones.html', '🔌 Integraciones'] },
    recuperacion: { archivo: 'recuperacion.md', volver: ['/copias.html', '🛟 Copias de seguridad'] },
  };
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const idDe = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');

  // en línea: `código`, **negrita**, [texto](url), escapes \_ \*
  function enLinea(s) {
    const codigos = [];
    let h = s.replace(/`([^`]*)`/g, (m, c) => { codigos.push(`<code>${esc(c)}</code>`); return `\u0001${codigos.length - 1}\u0001`; });
    h = esc(h.replace(/\\([_*\\[\]#|])/g, (m, c) => `\u0000${c.charCodeAt(0)}\u0000`));
    h = h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, (m, txt, url) => `<a href="${url}"${url.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${txt}</a>`);
    return h.replace(/\u0000(\d+)\u0000/g, (m, c) => String.fromCharCode(Number(c))).replace(/\u0001(\d+)\u0001/g, (m, n) => codigos[Number(n)]);
  }

  function aHtml(md) {
    const L = md.replace(/\r/g, '').split('\n');
    const out = []; const indice = [];
    let i = 0;
    const sangria = (l) => l.match(/^ */)[0].length;
    function lista(base) {
      const ord = /^\s*\d+\.\s/.test(L[i]);
      const items = [];
      while (i < L.length) {
        const l = L[i];
        const m = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/.exec(l);
        if (m && m[1].length === base) { items.push([enLinea(m[2])]); i++; continue; }
        if (!l.trim()) {   // línea vacía: sigue la lista si lo siguiente está sangrado o es otro elemento
          let j = i + 1; while (j < L.length && !L[j].trim()) j++;
          if (j < L.length && (sangria(L[j]) > base || /^(\s*)(?:[-*]|\d+\.)\s/.test(L[j]) && sangria(L[j]) === base)) { i = j; continue; }
          break;
        }
        if (sangria(l) > base && items.length) {
          const s = sangria(l);
          if (/^\s*(?:[-*]|\d+\.)\s/.test(l)) { items[items.length - 1].push(lista(s)); continue; }
          if (/^\s*```/.test(l)) { items[items.length - 1].push(codigo(s)); continue; }
          items[items.length - 1].push(`<p>${enLinea(l.trim())}</p>`); i++; continue;
        }
        break;
      }
      const tag = ord ? 'ol' : 'ul';
      return `<${tag}>${items.map((x) => `<li>${x.join('')}</li>`).join('')}</${tag}>`;
    }
    function codigo(s) {
      i++; const lin = [];
      while (i < L.length && !/^\s*```/.test(L[i])) { lin.push(L[i].slice(Math.min(s, sangria(L[i])))); i++; }
      i++;
      return `<pre><code>${esc(lin.join('\n'))}</code></pre>`;
    }
    while (i < L.length) {
      const l = L[i];
      if (!l.trim()) { i++; continue; }
      let m;
      if ((m = /^(#{1,3})\s+(.*)$/.exec(l))) {
        const n = m[1].length; const id = idDe(m[2]);
        if (n === 2) indice.push([id, m[2]]);
        out.push(`<h${n} id="${id}">${enLinea(m[2])}</h${n}>`); i++; continue;
      }
      if (/^\s*```/.test(l)) { out.push(codigo(sangria(l))); continue; }
      if (/^\s*(?:[-*]|\d+\.)\s/.test(l)) { out.push(lista(sangria(l))); continue; }
      if (/^\|/.test(l)) {
        const filas = [];
        while (i < L.length && /^\|/.test(L[i])) { filas.push(L[i]); i++; }
        const celdas = (f) => f.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => enLinea(c.trim()));
        const cab = celdas(filas[0]); const cuerpo = filas.slice(2).map(celdas);
        const conCab = cab.some((c) => c);
        out.push(`<div class="tabla-scroll"><table class="tabla man-tabla">${conCab ? `<thead><tr>${cab.map((c) => `<th>${c}</th>`).join('')}</tr></thead>` : ''}<tbody>${cuerpo.map((r) => `<tr>${r.map((c, k) => (k === 0 && !conCab ? `<th>${c}</th>` : `<td>${c}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`);
        continue;
      }
      const p = [];
      while (i < L.length && L[i].trim() && !/^(#{1,3}\s|\s*```|\||\s*(?:[-*]|\d+\.)\s)/.test(L[i])) { p.push(L[i].trim()); i++; }
      out.push(`<p>${enLinea(p.join(' '))}</p>`);
    }
    return { html: out.join('\n'), indice };
  }

  (async () => {
    let yo; try { yo = await window.s360.api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    const clave = new URLSearchParams(location.search).get('doc');
    const d = DOCS[clave] || DOCS.api;
    const panel = document.querySelector('#panel-man');
    try {
      const r = await fetch(`/manuales/${d.archivo}`, { cache: 'no-cache' });
      if (!r.ok) throw new Error('No se encuentra el manual');
      const { html, indice } = aHtml(await r.text());
      panel.innerHTML = `
        <div class="aj-cab man-cab"><a href="/ajustes.html" class="ud-volver">⚙ Ajustes</a> › <a href="${d.volver[0]}" class="ud-volver">${d.volver[1]}</a>
          <span class="man-acc"><button type="button" class="ghost" id="man-imprimir">🖨 Imprimir / PDF</button></span></div>
        <div class="man-cuerpo">
          <nav class="man-indice" aria-label="Índice"><b>Índice</b>${indice.map(([id, t]) => `<a href="#${id}">${enLinea(t)}</a>`).join('')}</nav>
          <article class="man-texto">${html}</article>
        </div>`;
      document.title = `Planéalo · ${panel.querySelector('h1')?.textContent || 'Documentación'}`;
      panel.querySelector('#man-imprimir').addEventListener('click', () => window.print());
      if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    } catch (e) { panel.textContent = e.message; }
  })();
})();
