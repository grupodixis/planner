/* Acotar una foto: poner cotas indicativas encima para no tener que dibujar el croquis.
   NO es una herramienta de medición: no hay escala ni calibración. La medida la escribe la persona
   (la del flexómetro o la del láser) y esto solo la coloca donde toca. Una foto tiene perspectiva,
   así que deducir medidas de ella sería mentir; esto no lo intenta.

   window.Acotar.abrir({ src, nombre?, datos?, toast? }) → Promise<{ blob, datos, nombre } | null>
     src    URL o blob URL de la foto
     datos  anotaciones de una vez anterior (para seguir editando), en coordenadas 0..1
     null   si la persona cancela

   Las anotaciones se guardan en coordenadas relativas a la foto (0..1), así que valen para
   cualquier tamaño. Al terminar se aplana sobre la imagen a su tamaño natural (máx. 1600 px de
   lado) y se devuelve un JPEG, que es lo que se sube: así entra en todos los circuitos que ya hay
   (capturas, presupuestos, PDF del cliente) sin tocar nada, y funciona sin cobertura. */
(() => {
  'use strict';
  const MAX_LADO = 1600;
  const COLORES = [
    { id: 'amarillo', css: '#facc15', texto: '#1c1917' },
    { id: 'rojo', css: '#ef4444', texto: '#ffffff' },
    { id: 'blanco', css: '#ffffff', texto: '#1c1917' },
    { id: 'negro', css: '#111827', texto: '#ffffff' },
  ];
  const colorDe = (id) => COLORES.find((c) => c.id === id) || COLORES[0];

  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'selected'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v;
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };

  /* ---------- dibujo de las anotaciones ---------- */
  // Se dibuja igual en la pantalla y al aplanar: solo cambia la caja donde va la foto.
  function pintarAnotacion(cx, an, caja, base, seleccionada) {
    const { ox, oy, iw, ih } = caja;
    const px = (p) => [ox + p.x * iw, oy + p.y * ih];
    const col = colorDe(an.color);
    const grosor = Math.max(2, base * 0.16);
    cx.lineCap = 'round'; cx.lineJoin = 'round';

    const linea = (a, b, conFlecha) => {
      // borde oscuro debajo, para que se vea sobre una pared blanca y sobre una sombra
      for (const [w, color] of [[grosor + Math.max(2, base * 0.12), 'rgba(0,0,0,.55)'], [grosor, col.css]]) {
        cx.strokeStyle = color; cx.lineWidth = w;
        cx.beginPath(); cx.moveTo(a[0], a[1]); cx.lineTo(b[0], b[1]); cx.stroke();
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (conFlecha) {
          const L = base * 0.75;
          cx.beginPath();
          cx.moveTo(b[0] - L * Math.cos(ang - 0.42), b[1] - L * Math.sin(ang - 0.42));
          cx.lineTo(b[0], b[1]);
          cx.lineTo(b[0] - L * Math.cos(ang + 0.42), b[1] - L * Math.sin(ang + 0.42));
          cx.stroke();
        } else {
          // patillas en los extremos, como una cota de plano
          const L = base * 0.55;
          for (const p of [a, b]) {
            cx.beginPath();
            cx.moveTo(p[0] - L * Math.cos(ang + Math.PI / 2), p[1] - L * Math.sin(ang + Math.PI / 2));
            cx.lineTo(p[0] + L * Math.cos(ang + Math.PI / 2), p[1] + L * Math.sin(ang + Math.PI / 2));
            cx.stroke();
          }
        }
      }
    };

    const etiqueta = (txt, cxy) => {
      if (!txt) return null;
      cx.font = `600 ${base}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      cx.textBaseline = 'middle'; cx.textAlign = 'center';
      const w = cx.measureText(txt).width + base * 0.8;
      const h = base * 1.5;
      const x = cxy[0] - w / 2; const y = cxy[1] - h / 2;
      const r = Math.min(h / 2, base * 0.45);
      cx.beginPath();
      if (cx.roundRect) cx.roundRect(x, y, w, h, r); else cx.rect(x, y, w, h);
      cx.fillStyle = col.css; cx.fill();
      cx.strokeStyle = 'rgba(0,0,0,.55)'; cx.lineWidth = Math.max(1.5, base * 0.08); cx.stroke();
      cx.fillStyle = col.texto; cx.fillText(txt, cxy[0], cxy[1] + base * 0.04);
      return { x, y, w, h };
    };

    if (an.t === 'texto') {
      an._caja = etiqueta(an.txt || '…', px(an.a));
    } else {
      const a = px(an.a); const b = px(an.b);
      linea(a, b, an.t === 'flecha');
      an._caja = etiqueta(an.txt, an.t === 'flecha' ? [a[0], a[1]] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    }

    if (seleccionada) {
      cx.strokeStyle = '#38bdf8'; cx.lineWidth = Math.max(2, base * 0.1);
      cx.setLineDash([base * 0.4, base * 0.3]);
      for (const p of [an.a, an.b].filter(Boolean)) {
        const q = px(p);
        cx.beginPath(); cx.arc(q[0], q[1], base * 0.6, 0, Math.PI * 2); cx.stroke();
      }
      cx.setLineDash([]);
    }
  }

  /* ---------- aplanar: la foto con las cotas quemadas, lista para subir ---------- */
  async function aplanar(img, anotaciones, nombre) {
    const k = Math.min(1, MAX_LADO / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const w = Math.round((img.naturalWidth || img.width) * k);
    const h = Math.round((img.naturalHeight || img.height) * k);
    const cv = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const cx = cv.getContext('2d');
    cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, w, h);   // un PNG con transparencia saldría negro en JPEG
    cx.drawImage(img, 0, 0, w, h);
    const base = Math.max(13, Math.min(w, h) / 32);
    for (const an of anotaciones) pintarAnotacion(cx, an, { ox: 0, oy: 0, iw: w, ih: h }, base, false);
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.9));
    return new File([blob], String(nombre || 'foto').replace(/\.\w+$/, '') + '-acotada.jpg', { type: 'image/jpeg' });
  }

  /* ---------- el editor ---------- */
  function abrir({ src, nombre = 'foto.jpg', datos = null, toast = null } = {}) {
    return new Promise((resolver) => {
      const anotaciones = Array.isArray(datos) ? JSON.parse(JSON.stringify(datos)) : [];
      let herramienta = 'cota';
      let color = 'amarillo';
      let sel = null;        // anotación seleccionada
      let arrastre = null;   // { an, que: 'a'|'b'|'todo', dx, dy }
      let caja = { ox: 0, oy: 0, iw: 1, ih: 1 };   // dónde se dibuja la foto, ya con el zoom
      let fit = { ox: 0, oy: 0, iw: 1, ih: 1, w: 1, h: 1 };   // dónde cabría entera
      const vista = { k: 1, tx: 0, ty: 0 };        // zoom y desplazamiento
      const dedos = new Map(); let pellizco = null;
      let base = 16;

      const cv = el('canvas', { class: 'ac-lienzo', 'aria-label': 'Foto para acotar' });
      const cx = cv.getContext('2d');
      const img = new Image();
      img.crossOrigin = 'anonymous';

      const bTool = (id, icono, txt, titulo) => el('button', {
        type: 'button', class: `ac-tool${herramienta === id ? ' on' : ''}`, 'data-tool': id, title: titulo || txt,
        onclick: () => { herramienta = id; sel = null; pintarBotones(); pintar(); },
      }, el('span', { 'aria-hidden': 'true' }, icono), el('small', {}, txt));

      const tools = el('div', { class: 'ac-tools' },
        bTool('cota', '📏', 'Cota', 'Una línea con su medida escrita encima'),
        bTool('flecha', '↗', 'Flecha', 'Señalar algo, con o sin texto'),
        bTool('texto', '🔤', 'Nota', 'Un texto suelto sobre la foto'),
        bTool('mover', '✋', 'Mover', 'Mover lo que ya hay'));

      const colores = el('div', { class: 'ac-colores', role: 'radiogroup', 'aria-label': 'Color' },
        COLORES.map((c) => el('button', {
          type: 'button', class: `ac-color${color === c.id ? ' on' : ''}`, 'data-color': c.id,
          style: `background:${c.css}`, 'aria-label': c.id, title: c.id,
          onclick: () => { color = c.id; if (sel) { sel.color = c.id; pintar(); } pintarBotones(); },
        })));

      const lblZoom = el('span', { class: 'ac-zoom-lbl' }, '100 %');
      const zonaZoom = el('div', { class: 'ac-zoom' },
        el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Alejar', title: 'Alejar', onclick: () => zoom(vista.k / 1.5) }, '−'),
        lblZoom,
        el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Acercar', title: 'Acercar', onclick: () => zoom(vista.k * 1.5) }, '＋'),
        el('button', { type: 'button', class: 'ghost mini', title: 'Ver la foto entera', onclick: () => { vista.k = 1; vista.tx = 0; vista.ty = 0; pintar(); } }, 'Entera'));
      const bDeshacer = el('button', { type: 'button', class: 'ghost', onclick: () => { anotaciones.pop(); sel = null; pintar(); } }, '↶ Deshacer');
      const bBorrar = el('button', { type: 'button', class: 'ghost peligro', hidden: true, onclick: () => { quitar(sel); } }, '🗑 Borrar');
      const ayuda = el('p', { class: 'ac-ayuda' });

      // cuadro para escribir la medida o la nota (no uso prompt: en el móvil va fatal)
      const entrada = el('input', { type: 'text', maxlength: 40, 'aria-label': 'Medida o nota', placeholder: 'p. ej. 2.390 mm' });
      const cuadro = el('div', { class: 'ac-escribir', hidden: true },
        el('label', {}, 'Qué pone', entrada),
        el('div', { class: 'ac-escribir-acc' },
          el('button', { type: 'button', class: 'ghost', onclick: () => cerrarCuadro(null) }, 'Cancelar'),
          el('button', { type: 'button', class: 'primario', onclick: () => cerrarCuadro(entrada.value.trim()) }, 'Poner')));
      let alEscribir = null;
      entrada.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); cerrarCuadro(entrada.value.trim()); } });

      function pedirTexto(valor, cb) {
        alEscribir = cb; entrada.value = valor || ''; cuadro.hidden = false;
        setTimeout(() => { entrada.focus(); entrada.select(); }, 30);
      }
      function cerrarCuadro(v) {
        cuadro.hidden = true;
        const cb = alEscribir; alEscribir = null;
        if (cb) cb(v);
      }

      const dlg = el('dialog', { class: 'ac-dlg' },
        el('div', { class: 'ac-cab' },
          el('b', {}, '📏 Acotar la foto'),
          el('span', { class: 'ac-cab-acc' },
            el('button', { type: 'button', class: 'ghost', onclick: () => fin(null) }, 'Cancelar'),
            el('button', { type: 'button', class: 'primario', onclick: () => guardar() }, 'Listo'))),
        el('div', { class: 'ac-zona' }, cv, cuadro),
        el('div', { class: 'ac-barra' }, tools, colores, zonaZoom, el('div', { class: 'ac-barra-acc' }, bDeshacer, bBorrar)),
        ayuda);

      function pintarBotones() {
        for (const b of tools.querySelectorAll('.ac-tool')) b.classList.toggle('on', b.dataset.tool === herramienta);
        for (const b of colores.querySelectorAll('.ac-color')) b.classList.toggle('on', b.dataset.color === color);
        bBorrar.hidden = !sel;
        lblZoom.textContent = `${Math.round(vista.k * 100)} %`;
        const zoomTxt = ' Con dos dedos haces zoom y mueves la foto, para colocar la cota con precisión.';
        ayuda.textContent = (herramienta === 'cota' ? 'Arrastra el dedo de un lado a otro de lo que quieras acotar y escribe la medida. Es orientativa: no se calcula sola.'
          : herramienta === 'flecha' ? 'Arrastra para señalar algo. Puedes ponerle texto o dejarla sola.'
            : herramienta === 'texto' ? 'Toca donde quieras la nota.'
              : 'Arrastra lo que ya hay para colocarlo; los extremos también se mueven. En hueco, arrastra para mover la foto.') + zoomTxt;
      }

      function medir() {
        const r = cv.getBoundingClientRect();
        const dpr = Math.min(3, window.devicePixelRatio || 1);
        cv.width = Math.max(1, Math.round(r.width * dpr));
        cv.height = Math.max(1, Math.round(r.height * dpr));
        cx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const iw0 = img.naturalWidth || 1; const ih0 = img.naturalHeight || 1;
        const esc = Math.min(r.width / iw0, r.height / ih0);
        const iw = iw0 * esc; const ih = ih0 * esc;
        fit = { ox: (r.width - iw) / 2, oy: (r.height - ih) / 2, iw, ih, w: r.width, h: r.height };
        limitar();
        caja = { ox: fit.ox + vista.tx, oy: fit.oy + vista.ty, iw: fit.iw * vista.k, ih: fit.ih * vista.k };
        // Las cotas se dibujan del tamaño que tendrían SIN zoom: así el zoom es una lupa para colocarlas
        // con precisión y no se come la pantalla. Al aplanar manda el tamaño real de la foto.
        base = Math.max(12, Math.min(fit.iw, fit.ih) / 32);
      }

      /* La foto no se escapa del visor: si está ampliada, lo cubre; si cabe de sobra, se centra */
      function limitar() {
        vista.k = Math.max(1, Math.min(8, vista.k));
        if (vista.k === 1) { vista.tx = 0; vista.ty = 0; return; }
        const iw = fit.iw * vista.k; const ih = fit.ih * vista.k;
        vista.tx = iw >= fit.w ? Math.min(-fit.ox, Math.max(fit.w - fit.ox - iw, vista.tx)) : (fit.w - iw) / 2 - fit.ox;
        vista.ty = ih >= fit.h ? Math.min(-fit.oy, Math.max(fit.h - fit.oy - ih, vista.ty)) : (fit.h - ih) / 2 - fit.oy;
      }

      // Zoom dejando quieto el punto de la foto que hay bajo (sx, sy), que es lo que espera el dedo
      function zoom(k2, sx, sy) {
        if (!img.naturalWidth) return;
        const r = cv.getBoundingClientRect();
        const px = sx == null ? r.width / 2 : sx; const py = sy == null ? r.height / 2 : sy;
        const u = (px - fit.ox - vista.tx) / (fit.iw * vista.k);
        const v = (py - fit.oy - vista.ty) / (fit.ih * vista.k);
        vista.k = Math.max(1, Math.min(8, k2));
        vista.tx = px - fit.ox - u * fit.iw * vista.k;
        vista.ty = py - fit.oy - v * fit.ih * vista.k;
        pintar();
      }

      function pintar() {
        if (!img.naturalWidth) return;
        medir();
        cx.clearRect(0, 0, cv.width, cv.height);
        cx.drawImage(img, caja.ox, caja.oy, caja.iw, caja.ih);
        for (const an of anotaciones) pintarAnotacion(cx, an, caja, base, an === sel);
        pintarBotones();
      }

      /* --- del dedo a la foto (0..1) --- */
      function aFoto(ev) {
        const r = cv.getBoundingClientRect();
        return {
          x: Math.max(0, Math.min(1, (ev.clientX - r.left - caja.ox) / caja.iw)),
          y: Math.max(0, Math.min(1, (ev.clientY - r.top - caja.oy) / caja.ih)),
        };
      }
      const dist = (p, q) => Math.hypot((p.x - q.x) * caja.iw, (p.y - q.y) * caja.ih);

      // qué hay debajo del dedo: primero los extremos, luego la etiqueta, luego la línea
      function queHayEn(p, ev) {
        const radio = Math.max(18, base * 1.1);
        for (let i = anotaciones.length - 1; i >= 0; i--) {
          const an = anotaciones[i];
          for (const que of ['a', 'b']) if (an[que] && dist(p, an[que]) < radio) return { an, que };
        }
        const r = cv.getBoundingClientRect();
        const sx = ev.clientX - r.left; const sy = ev.clientY - r.top;
        for (let i = anotaciones.length - 1; i >= 0; i--) {
          const c = anotaciones[i]._caja;
          if (c && sx >= c.x && sx <= c.x + c.w && sy >= c.y && sy <= c.y + c.h) return { an: anotaciones[i], que: 'todo' };
        }
        for (let i = anotaciones.length - 1; i >= 0; i--) {
          const an = anotaciones[i];
          if (an.b && distAlSegmento(p, an.a, an.b) < Math.max(14, base * 0.8)) return { an, que: 'todo' };
        }
        return null;
      }
      function distAlSegmento(p, a, b) {
        const ax = a.x * caja.iw; const ay = a.y * caja.ih;
        const bx = b.x * caja.iw; const by = b.y * caja.ih;
        const px = p.x * caja.iw; const py = p.y * caja.ih;
        const dx = bx - ax; const dy = by - ay;
        const L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
        return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      }
      function quitar(an) {
        const i = anotaciones.indexOf(an); if (i >= 0) anotaciones.splice(i, 1);
        sel = null; pintar();
      }

      /* Pellizco con dos dedos: hace zoom y arrastra a la vez, como en cualquier app de fotos.
         Se ancla el punto de la foto que había en el medio de los dos dedos. */
      function iniciarPellizco() {
        const [a, b] = [...dedos.values()];
        const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
        pellizco = {
          d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
          k0: vista.k,
          u: (mx - fit.ox - vista.tx) / (fit.iw * vista.k),
          v: (my - fit.oy - vista.ty) / (fit.ih * vista.k),
        };
      }
      function aplicarPellizco() {
        const [a, b] = [...dedos.values()];
        if (!a || !b) return;
        const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
        const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        vista.k = Math.max(1, Math.min(8, pellizco.k0 * (d / pellizco.d0)));
        vista.tx = mx - fit.ox - pellizco.u * fit.iw * vista.k;
        vista.ty = my - fit.oy - pellizco.v * fit.ih * vista.k;
        pintar();
      }

      // rueda del ratón en el ordenador
      cv.addEventListener('wheel', (ev) => {
        if (!cuadro.hidden) return;
        ev.preventDefault();
        const r0 = cv.getBoundingClientRect();
        zoom(vista.k * (ev.deltaY < 0 ? 1.18 : 1 / 1.18), ev.clientX - r0.left, ev.clientY - r0.top);
      }, { passive: false });

      cv.addEventListener('pointerdown', (ev) => {
        if (!cuadro.hidden) return;
        ev.preventDefault();
        cv.setPointerCapture(ev.pointerId);
        const r0 = cv.getBoundingClientRect();
        dedos.set(ev.pointerId, { x: ev.clientX - r0.left, y: ev.clientY - r0.top });
        if (dedos.size >= 2) {
          // dos dedos: se deja de dibujar y se pellizca (zoom y arrastrar la foto)
          if (arrastre?.nueva) quitar(arrastre.an);
          arrastre = null;
          iniciarPellizco();
          return;
        }
        const p = aFoto(ev);
        const hay = queHayEn(p, ev);
        if (hay) {
          sel = hay.an; arrastre = { ...hay, desde: p, orig: JSON.parse(JSON.stringify({ a: hay.an.a, b: hay.an.b })) };
          pintar(); return;
        }
        if (herramienta === 'mover') {
          sel = null;
          const r1 = cv.getBoundingClientRect();
          arrastre = { pan: true, sx: ev.clientX - r1.left, sy: ev.clientY - r1.top, tx0: vista.tx, ty0: vista.ty };
          pintar(); return;
        }
        if (herramienta === 'texto') {
          sel = null;
          pedirTexto('', (v) => { if (v) { anotaciones.push({ t: 'texto', a: p, txt: v, color }); } pintar(); });
          return;
        }
        const an = { t: herramienta, a: p, b: { ...p }, txt: '', color };
        anotaciones.push(an); sel = an;
        arrastre = { an, que: 'b', desde: p, nueva: true };
        pintar();
      });

      cv.addEventListener('pointermove', (ev) => {
        if (dedos.has(ev.pointerId)) {
          const r0 = cv.getBoundingClientRect();
          dedos.set(ev.pointerId, { x: ev.clientX - r0.left, y: ev.clientY - r0.top });
        }
        if (pellizco && dedos.size >= 2) { ev.preventDefault(); aplicarPellizco(); return; }
        if (!arrastre) return;
        ev.preventDefault();
        if (arrastre.pan) {
          const r1 = cv.getBoundingClientRect();
          vista.tx = arrastre.tx0 + (ev.clientX - r1.left - arrastre.sx);
          vista.ty = arrastre.ty0 + (ev.clientY - r1.top - arrastre.sy);
          pintar(); return;
        }
        const p = aFoto(ev);
        if (arrastre.que === 'todo') {
          const dx = p.x - arrastre.desde.x; const dy = p.y - arrastre.desde.y;
          arrastre.an.a = { x: Math.max(0, Math.min(1, arrastre.orig.a.x + dx)), y: Math.max(0, Math.min(1, arrastre.orig.a.y + dy)) };
          if (arrastre.orig.b) arrastre.an.b = { x: Math.max(0, Math.min(1, arrastre.orig.b.x + dx)), y: Math.max(0, Math.min(1, arrastre.orig.b.y + dy)) };
        } else {
          arrastre.an[arrastre.que] = p;
        }
        pintar();
      });

      const soltar = (ev) => {
        if (ev && ev.pointerId != null) dedos.delete(ev.pointerId);
        if (dedos.size < 2) pellizco = null;
        if (!arrastre) return;
        const { an, nueva, pan } = arrastre;
        arrastre = null;
        if (pan) { pintar(); return; }
        if (nueva) {
          // un toque sin arrastrar no es una cota: fuera
          if (dist(an.a, an.b) < Math.max(14, base)) { quitar(an); return; }
          if (an.t === 'cota') { pedirTexto('', (v) => { an.txt = v || ''; pintar(); }); return; }
        }
        pintar();
      };
      cv.addEventListener('pointerup', soltar);
      cv.addEventListener('pointercancel', soltar);
      // doble toque sobre algo: cambiar lo que pone
      cv.addEventListener('dblclick', (ev) => {
        const hay = queHayEn(aFoto(ev), ev);
        if (hay) { sel = hay.an; pedirTexto(hay.an.txt, (v) => { if (v !== null) hay.an.txt = v; pintar(); }); }
      });

      async function guardar() {
        if (!anotaciones.length) { fin(null); return; }
        try {
          const limpias = anotaciones.map(({ t, a, b, txt, color: c }) => ({ t, a, b, txt, color: c }));
          const blob = await aplanar(img, limpias, nombre);
          fin({ blob, datos: limpias, nombre: blob.name });
        } catch (e) {
          if (toast) toast(`No se ha podido guardar la foto acotada: ${e.message}`, true);
        }
      }

      let acabado = false;
      function fin(r) {
        if (acabado) return; acabado = true;
        window.removeEventListener('resize', pintar);
        dlg.close(); dlg.remove(); resolver(r);
      }
      dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); fin(null); });

      img.onload = () => { pintar(); };
      img.onerror = () => { if (toast) toast('No se ha podido abrir la foto', true); fin(null); };
      img.src = src;
      document.body.append(dlg);
      dlg.showModal();
      window.addEventListener('resize', pintar);
      pintarBotones();
    });
  }

  window.Acotar = { abrir };
})();
