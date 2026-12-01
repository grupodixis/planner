// Tarifas de proveedor (Compras › 📒 Tarifas de proveedor).
//  · Una tarifa = todos los artículos de un proveedor con su referencia, medidas, formato (unidad, paquete de N) y precio.
//    Va APARTE del catálogo: se consulta y, lo que se usa, se vincula a un artículo del catálogo (o se crea). El precio del
//    vinculado pasa a la lista de precios (origen «tarifa», detrás de los precios reales de ofertas, pedidos y facturas),
//    con el descuento que tengamos con ese proveedor.
//  · Lector de la web (de momento Rationalstock): recorre las páginas de producto del sitemap a ritmo de persona (una página
//    cada 6–15 s, pausas largas cada ~40, solo en el horario elegido —de noche por defecto—), respeta el robots.txt, se
//    presenta con un User-Agent propio con el contacto de la empresa, para si el sitio responde 429/503 y vuelve a pasar cada
//    7 días. De cada página: JSON-LD (marca, nombre, medidas de cada referencia) + tabla de referencias (precio sin IVA
//    del formato, unidades del formato, stock). Guarda el precio anterior cuando cambia.
const express = require('express');
const { query } = require('./db');
const auth = require('./auth');
const texto = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const DEF = { pausa_min: 6, pausa_max: 15, pausa_larga_cada: 40, desde: '21:30', hasta: '07:00', cada_dias: 7, dto_pct: 0, siempre: false };
const TIPOS = {
  rationalstock: { nombre: 'Web de Rationalstock', base: 'https://www.rationalstock.es', sitemap: 'https://www.rationalstock.es/sitemap.xml', patron: '/catalogo/producto/' },
  // cualquier tienda que publique sus productos con datos estructurados (schema.org Product / ProductGroup en JSON-LD)
  web: { nombre: 'Otra web (datos estructurados)', generico: true },
  archivo: { nombre: 'Lista en un archivo (CSV o Excel)', archivo: true },
};
// de dónde lee una tarifa: lo fijo del tipo o, en la genérica, lo que se configuró (web, sitemap, trozo de dirección de producto)
const fuente = (t) => {
  const T = TIPOS[t.tipo]; if (!T?.generico) return T;
  const c = t.config || {};
  return { ...T, base: c.base, sitemap: c.sitemap || (c.base ? `${c.base.replace(/\/$/, '')}/sitemap.xml` : null), patron: c.patron || '' };
};
const leerDe = (t, html, url) => (t.tipo === 'rationalstock' ? leerPagina(html, url) : leerGenerica(html, url, cfgDe(t)));

/* ---------- esquema ---------- */
let esquema = null;
function preparar() {
  return (esquema ||= (async () => {
    await query(`CREATE TABLE IF NOT EXISTS tarifas (
      id SERIAL PRIMARY KEY, proveedor_id INT NOT NULL REFERENCES proveedores(id) ON DELETE CASCADE, tipo TEXT NOT NULL, nombre TEXT,
      config JSONB NOT NULL DEFAULT '{}', activa BOOLEAN NOT NULL DEFAULT TRUE, ronda INT NOT NULL DEFAULT 0,
      ronda_inicio TIMESTAMPTZ, ronda_fin TIMESTAMPTZ, robots JSONB, estado TEXT, error TEXT, espera_hasta TIMESTAMPTZ,
      creado TIMESTAMPTZ NOT NULL DEFAULT now(), creado_por TEXT)`);
    await query(`CREATE TABLE IF NOT EXISTS tarifa_paginas (
      id SERIAL PRIMARY KEY, tarifa_id INT NOT NULL REFERENCES tarifas(id) ON DELETE CASCADE, url TEXT NOT NULL, lastmod TEXT,
      estado TEXT NOT NULL DEFAULT 'pendiente', ronda INT NOT NULL DEFAULT 0, intentos INT NOT NULL DEFAULT 0, leida_en TIMESTAMPTZ,
      referencias INT, error TEXT, UNIQUE (tarifa_id, url))`);
    await query('CREATE INDEX IF NOT EXISTS tarifa_paginas_pend ON tarifa_paginas (tarifa_id, estado, id)');
    await query(`CREATE TABLE IF NOT EXISTS tarifa_articulos (
      id SERIAL PRIMARY KEY, tarifa_id INT NOT NULL REFERENCES tarifas(id) ON DELETE CASCADE, pagina_id INT REFERENCES tarifa_paginas(id) ON DELETE SET NULL,
      ref TEXT NOT NULL, nombre TEXT, producto TEXT, marca TEXT, familia TEXT, grupo TEXT, subgrupo TEXT, medidas JSONB, formato TEXT,
      por_paquete NUMERIC NOT NULL DEFAULT 1, precio NUMERIC, precio_iva NUMERIC, disponible TEXT, url TEXT, imagen TEXT,
      catalogo_id INT REFERENCES catalogo(id) ON DELETE SET NULL, vinculado_por TEXT, vinculado_en TIMESTAMPTZ,
      activo BOOLEAN NOT NULL DEFAULT TRUE, visto_en TIMESTAMPTZ, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
      precio_anterior NUMERIC, cambiado_en TIMESTAMPTZ, UNIQUE (tarifa_id, ref))`);
    await query('CREATE INDEX IF NOT EXISTS tarifa_articulos_cat ON tarifa_articulos (catalogo_id) WHERE catalogo_id IS NOT NULL');
    await query('ALTER TABLE tarifa_articulos ADD COLUMN IF NOT EXISTS unidad TEXT');
    await query(`CREATE TABLE IF NOT EXISTS tarifa_precios (articulo_id INT NOT NULL REFERENCES tarifa_articulos(id) ON DELETE CASCADE,
      fecha TIMESTAMPTZ NOT NULL DEFAULT now(), precio NUMERIC, por_paquete NUMERIC)`);
    await query('ALTER TABLE precios ADD COLUMN IF NOT EXISTS tarifa_articulo_id INT');
    await query('CREATE UNIQUE INDEX IF NOT EXISTS precios_tarifa_art ON precios (tarifa_articulo_id) WHERE tarifa_articulo_id IS NOT NULL');
  })().catch((e) => { esquema = null; throw e; }));
}
const cfgDe = (t) => ({ ...DEF, ...(t.config || {}) });

/* ---------- leer una página (Rationalstock) ---------- */
const sinTags = (s) => String(s || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const numEs = (s) => { const m = String(s || '').replace(/\s/g, '').match(/-?\d+(?:[.,]\d+)?/); return m ? Number(m[0].replace(',', '.')) : null; };
function leerPagina(html, url) {
  const out = { url, articulos: [], producto: null, marca: null, familia: null, grupo: null, subgrupo: null, imagen: null };
  const lds = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } }).filter(Boolean);
  const grupo = lds.find((d) => d['@type'] === 'ProductGroup' || d['@type'] === 'Product');
  const migas = lds.find((d) => d['@type'] === 'BreadcrumbList');
  const variantes = new Map();
  if (grupo) {
    out.producto = grupo.name || null; out.marca = grupo.brand?.name || null; out.imagen = grupo.image || null;
    for (const v of grupo.hasVariant || (grupo['@type'] === 'Product' ? [grupo] : [])) {
      if (v.sku) variantes.set(String(v.sku).trim(), { nombre: v.name, size: v.size, precio_iva: Number(v.offers?.price) || null, disponible: /InStock/i.test(v.offers?.availability || '') ? 'en stock' : /OutOfStock/i.test(v.offers?.availability || '') ? 'sin stock' : null, url: v.offers?.url || null, imagen: v.image || null });
    }
  }
  if (migas) {
    const n = (migas.itemListElement || []).map((x) => x.name);
    [out.familia, out.grupo, out.subgrupo] = [n[1] || null, n[2] || null, n[3] || null];
    if (!out.producto) out.producto = n[n.length - 1] || null;
  }
  if (!out.producto) out.producto = sinTags((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1]) || null;
  // tabla de referencias (la de escritorio)
  const i = html.indexOf('id="tabla_referencias_desktop"');
  const tabla = i >= 0 ? html.slice(i, html.indexOf('</table>', i)) : '';
  const cab = [...((tabla.match(/<thead>([\s\S]*?)<\/thead>/) || [])[1] || '').matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => sinTags(m[1]));
  const col = (re) => cab.findIndex((c) => re.test(c));
  const iRef = col(/^referencia/i); const iFmt = col(/^formato/i); const iStock = col(/^stock/i); const iPrecio = col(/^precio/i);
  const cotas = cab.map((c, j) => [c, j]).filter(([c, j]) => j !== iRef && j > iRef && (iFmt < 0 || j < iFmt) && c);
  for (const m of tabla.matchAll(/<tr class="producto_linea_filtro[^"]*"([^>]*)>([\s\S]*?)<\/tr>/g)) {
    const at = m[1]; const tds = [...m[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => x[1]);
    const ref = ((m[2].match(/<td[^>]*\bid="([^"]+)"/) || [])[1] || sinTags(tds[iRef >= 0 ? iRef : 0]).split(' ')[0] || '').trim();
    if (!ref) continue;
    const factor = Number((at.match(/data-factor="([\d.]+)"/) || [])[1]) || 1;
    const precioAttr = (at.match(/data-precio="([\d.]+)"/) || [])[1];
    const v = variantes.get(ref) || {};
    const precio = precioAttr != null ? Number(precioAttr) : (v.precio_iva ? Math.round((v.precio_iva / 1.21) * 10000) / 10000 : null);
    const precioTxt = iPrecio >= 0 ? sinTags(tds[iPrecio]) : '';
    const conIva = (precioTxt.match(/([\d.,\s]+)€\s*Iva incl/i) || [])[1];
    const medidas = cotas.map(([n, j]) => ({ n, v: sinTags(tds[j]) })).filter((x) => x.v);
    const formato = iFmt >= 0 ? sinTags(tds[iFmt]).replace(/\s+/g, ' ') : null;
    out.articulos.push({
      ref, nombre: [out.producto, ...medidas.map((x) => `${x.n}: ${x.v}`)].filter(Boolean).join(', '),
      medidas, formato: formato || (factor > 1 ? `${factor} uds` : 'Unidad'), por_paquete: factor, precio,
      precio_iva: conIva ? numEs(conIva.replace(/\s/g, '')) : v.precio_iva ?? null,
      disponible: iStock >= 0 ? sinTags(tds[iStock]) || v.disponible || null : v.disponible || null,
      url: v.url || `${url}#${ref}`, imagen: v.imagen || out.imagen,
    });
  }
  // las que no salen en la tabla (la página carga el resto después): del JSON-LD, con el precio con IVA (2 decimales) ÷ 1,21
  const yaEn = new Set(out.articulos.map((a) => a.ref));
  for (const [ref, v] of variantes) {
    if (yaEn.has(ref)) continue;
    const [tam, fmtTam] = String(v.size || '').split(/\s+·\s+/);
    const fmt = fmtTam || String(v.nombre || '').split(/\s+·\s+/)[1] || null;
    const pq = Number((String(fmt || '').match(/(\d+(?:[.,]\d+)?)\s*(?:unidades|uds?|piezas)/i) || [])[1]?.replace(',', '.')) || 1;
    const medidas = String(tam || '').split(/,\s*(?=[^,:]+:)/).map((x) => { const [n, ...r] = x.split(':'); return { n: n.trim(), v: r.join(':').trim() }; }).filter((x) => x.n && x.v);
    out.articulos.push({ ref, nombre: [out.producto, ...medidas.map((x) => `${x.n}: ${x.v}`)].filter(Boolean).join(', '),
      medidas, formato: fmt || 'Unidad', por_paquete: pq, precio: v.precio_iva ? Math.round((v.precio_iva / 1.21) * 10000) / 10000 : null, precio_iva: v.precio_iva,
      disponible: v.disponible, url: v.url, imagen: v.imagen, aprox: true });
  }
  return out;
}

// Genérica: JSON-LD Product (una referencia) o ProductGroup (variantes). Precio de la oferta; si la web lo da con IVA
// (config.iva_incluido, lo normal en tiendas para particulares), se quita el 21 %. Referencia: sku, mpn o gtin.
function leerGenerica(html, url, cfg = {}) {
  const out = { url, articulos: [], producto: null, marca: null, familia: null, grupo: null, subgrupo: null, imagen: null };
  const lds = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const d = JSON.parse(m[1].trim()); for (const x of [].concat(d['@graph'] || d)) lds.push(x); } catch { /* json mal formado */ }
  }
  const es = (x, t) => [].concat(x?.['@type'] || []).includes(t);
  const migas = lds.find((d) => es(d, 'BreadcrumbList'));
  if (migas) { const n = (migas.itemListElement || []).map((x) => x.name || x.item?.name).filter(Boolean); [out.familia, out.grupo, out.subgrupo] = [n[1] || null, n[2] || null, n[3] || null]; }
  const prods = [];
  for (const d of lds) {
    if (es(d, 'ProductGroup')) { out.producto ||= d.name; out.marca ||= d.brand?.name || d.brand || null; for (const v of d.hasVariant || []) prods.push({ ...v, _grupo: d }); }
    else if (es(d, 'Product')) prods.push(d);
  }
  const iva = cfg.iva_incluido !== false;
  for (const p of prods) {
    const ofs = [].concat(p.offers || []).flatMap((o) => (es(o, 'AggregateOffer') ? [].concat(o.offers || [{ price: o.lowPrice }]) : [o]));
    const o = ofs.find((x) => x?.price != null || x?.priceSpecification?.price != null);
    const precio = o ? Number(String(o.price ?? o.priceSpecification?.price).replace(',', '.')) : null;
    const ref = String(p.sku || p.mpn || p.gtin13 || p.gtin || p.productID || '').trim();
    if (!ref || !Number.isFinite(precio)) continue;
    const img = [].concat(p.image || p._grupo?.image || [])[0];
    out.producto ||= p.name; out.marca ||= p.brand?.name || (typeof p.brand === 'string' ? p.brand : null);
    out.articulos.push({ ref: ref.slice(0, 60), nombre: String(p.name || out.producto || ref).slice(0, 400), medidas: p.size ? [{ n: 'Medida', v: String(p.size) }] : [],
      formato: 'Unidad', por_paquete: 1, precio: iva ? Math.round((precio / 1.21) * 10000) / 10000 : precio, precio_iva: iva ? precio : Math.round(precio * 1.21 * 10000) / 10000,
      disponible: /InStock/i.test(o?.availability || '') ? 'en stock' : /OutOfStock/i.test(o?.availability || '') ? 'sin stock' : null,
      url: o?.url || p.url || url, imagen: typeof img === 'string' ? img : img?.url || null, mpn: p.mpn || null, ean: p.gtin13 || p.gtin || null });
  }
  out.imagen = out.articulos.find((a) => a.imagen)?.imagen || null;
  return out;
}

/* ---------- robots.txt (lo que aplica a «*») ---------- */
function leerRobots(txt) {
  const reglas = []; let nuestro = false;
  for (const l of String(txt || '').split(/\r?\n/)) {
    const [k, ...r] = l.split(':'); const v = r.join(':').trim(); const kk = k.trim().toLowerCase();
    if (kk === 'user-agent') nuestro = v === '*' || /planealo/i.test(v);
    else if (nuestro && (kk === 'disallow' || kk === 'allow') && v) reglas.push({ permitir: kk === 'allow', ruta: v });
  }
  return reglas;
}
function permitido(reglas, url) {
  const p = new URL(url).pathname;
  let mejor = null;
  for (const r of reglas || []) if (p.startsWith(r.ruta) && (!mejor || r.ruta.length > mejor.ruta.length || (r.ruta.length === mejor.ruta.length && r.permitir))) mejor = r;
  return !mejor || mejor.permitir;
}

/* ---------- pedir a la web (identificados, con paciencia) ---------- */
async function agente() {
  let contacto = process.env.APP_URL || '';
  try { const a = await require('./compras').ajustes(); contacto = a.empresa?.email || a.empresa?.email_comercial || contacto; } catch { /* */ }
  return `PlanealoTarifas/1.0 (HAM Menorca; lectura de la tarifa de proveedor; contacto: ${contacto})`;
}
async function pedir(url, ua) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': ua, Accept: 'text/html,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'es-ES,es;q=0.9' }, signal: ctl.signal, redirect: 'follow' });
    return { estado: r.status, texto: r.ok ? await r.text() : '', reintentar: r.headers.get('retry-after') };
  } finally { clearTimeout(t); }
}

/* ---------- guardar lo leído ---------- */
async function guardarPagina(tarifa, pagina, leido) {
  const vistos = []; const nuevosSeguidos = [];
  const cfgT = cfgDe(tarifa);
  for (const a of leido.articulos) {
    if (!a.ref || a.precio == null) continue;
    const { rows: [ant] } = await query('SELECT id, precio, por_paquete, catalogo_id FROM tarifa_articulos WHERE tarifa_id = $1 AND ref = $2', [tarifa.id, a.ref]);
    const cambia = ant && (Number(ant.precio) !== Number(a.precio) || Number(ant.por_paquete) !== Number(a.por_paquete));
    const { rows: [n] } = await query(`INSERT INTO tarifa_articulos (tarifa_id, pagina_id, ref, nombre, producto, marca, familia, grupo, subgrupo, medidas, formato, por_paquete,
          precio, precio_iva, disponible, url, imagen, activo, visto_en)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,TRUE,now())
        ON CONFLICT (tarifa_id, ref) DO UPDATE SET pagina_id = EXCLUDED.pagina_id, nombre = EXCLUDED.nombre, producto = EXCLUDED.producto, marca = EXCLUDED.marca,
          familia = EXCLUDED.familia, grupo = EXCLUDED.grupo, subgrupo = EXCLUDED.subgrupo, medidas = EXCLUDED.medidas, formato = EXCLUDED.formato,
          por_paquete = EXCLUDED.por_paquete, precio = EXCLUDED.precio, precio_iva = EXCLUDED.precio_iva, disponible = EXCLUDED.disponible, url = EXCLUDED.url,
          imagen = EXCLUDED.imagen, activo = TRUE, visto_en = now(),
          precio_anterior = CASE WHEN tarifa_articulos.precio IS DISTINCT FROM EXCLUDED.precio OR tarifa_articulos.por_paquete IS DISTINCT FROM EXCLUDED.por_paquete
                                 THEN tarifa_articulos.precio ELSE tarifa_articulos.precio_anterior END,
          cambiado_en = CASE WHEN tarifa_articulos.precio IS DISTINCT FROM EXCLUDED.precio OR tarifa_articulos.por_paquete IS DISTINCT FROM EXCLUDED.por_paquete
                             THEN now() ELSE tarifa_articulos.cambiado_en END
        RETURNING id, catalogo_id`,
      [tarifa.id, pagina?.id || null, a.ref.slice(0, 60), (a.nombre || '').slice(0, 400), (leido.producto || '').slice(0, 300), leido.marca, leido.familia, leido.grupo, leido.subgrupo,
        JSON.stringify(a.medidas || []), a.formato, a.por_paquete || 1, a.precio, a.precio_iva, a.disponible, a.url, a.imagen]);
    if (!ant || cambia) await query('INSERT INTO tarifa_precios (articulo_id, precio, por_paquete) VALUES ($1,$2,$3)', [n.id, a.precio, a.por_paquete || 1]);
    if (!ant && !n.catalogo_id && casaSeguido(cfgT, leido)) nuevosSeguidos.push(n.id);   // solo lo nuevo: lo que alguien desvinculó a mano se respeta
    if (n.catalogo_id && (cambia || !ant)) await aLista(n.id).catch((e) => console.warn('[tarifas] lista:', e.message));
    vistos.push(a.ref);
  }
  if (pagina) await query('UPDATE tarifa_articulos SET activo = FALSE WHERE tarifa_id = $1 AND pagina_id = $2 AND NOT (ref = ANY($3))', [tarifa.id, pagina.id, vistos]);
  if (nuevosSeguidos.length) await anadirIds(tarifa, nuevosSeguidos, 'grupo seguido').catch((e) => console.warn('[tarifas] seguido:', e.message));
  return vistos.length;
}

// el precio de un artículo vinculado a la lista de precios (por unidad, con nuestro descuento)
async function aLista(articuloId) {
  const { rows: [a] } = await query(`SELECT ta.*, t.proveedor_id, t.config, t.nombre AS tarifa, p.nombre AS proveedor FROM tarifa_articulos ta
      JOIN tarifas t ON t.id = ta.tarifa_id JOIN proveedores p ON p.id = t.proveedor_id WHERE ta.id = $1`, [articuloId]);
  if (!a) return;
  if (!a.catalogo_id || a.precio == null || !a.activo) { await query('DELETE FROM precios WHERE tarifa_articulo_id = $1', [articuloId]); return; }
  const cfg = cfgDe(a);
  const pvpUd = Number(a.precio) / (Number(a.por_paquete) || 1);
  const neto = Math.round(pvpUd * (1 - (Number(cfg.dto_pct) || 0) / 100) * 1e6) / 1e6;
  const P = require('./precios');
  const U = require('./unidades');
  const u = U.unidad(a.unidad) || 'ud';   // la tarifa puede dar el precio por metro, por m² o por kg
  const b = await P.enBase(a.catalogo_id, neto, u);
  const nota = `Tarifa ${a.proveedor} · ${a.ref} · ${a.formato || 'unidad'} a ${Number(a.precio).toLocaleString('es-ES', { maximumFractionDigits: 4 })} €${Number(cfg.dto_pct) ? ` · −${cfg.dto_pct} %` : ''}`;
  await query(`INSERT INTO precios (catalogo_id, descripcion, desc_norm, proveedor_id, precio, unidad, cantidad, fecha, origen, via, nota, unidad_base, precio_base, precio_orig, unidad_orig, tarifa_articulo_id)
      VALUES ($1,$2,$3,$4,$5,$12,$6,CURRENT_DATE,'tarifa','web',$7,$8,$9,$10,$12,$11)
      ON CONFLICT (tarifa_articulo_id) WHERE tarifa_articulo_id IS NOT NULL DO UPDATE SET catalogo_id = EXCLUDED.catalogo_id, descripcion = EXCLUDED.descripcion,
        desc_norm = EXCLUDED.desc_norm, precio = EXCLUDED.precio, cantidad = EXCLUDED.cantidad, fecha = EXCLUDED.fecha, nota = EXCLUDED.nota,
        unidad_base = EXCLUDED.unidad_base, precio_base = EXCLUDED.precio_base, precio_orig = EXCLUDED.precio_orig`,
    [a.catalogo_id, a.nombre, P.norm(a.nombre), a.proveedor_id, neto, a.por_paquete, nota, b.base, b.precio_base, pvpUd, articuloId, u]);
}


/* ---------- consultas al momento (al añadir un material a un escandallo o presupuesto) y fotos ----------
   Una fila: de una en una, con 4–8 s entre peticiones a la misma web, sin repetir la misma página. Si el precio se leyó hace
   menos de 12 h, no se pregunta. Si la web nos ha pedido esperar (429/503), tampoco. */
const FRESCO_H = 12;
const fila = []; const enFila = new Map(); let filaOcupada = false; let ultimaPeticion = 0;
function encolar(clave, trabajo) {
  if (enFila.has(clave)) return enFila.get(clave);
  const pr = new Promise((ok) => { fila.push({ clave, trabajo, ok }); });
  enFila.set(clave, pr);
  setTimeout(vaciarFila, 0);
  return pr;
}
async function vaciarFila() {
  if (filaOcupada) return; filaOcupada = true;
  try {
    while (fila.length) {
      const x = fila.shift();
      const hueco = ultimaPeticion + azar(4000, 8000) - Date.now();
      if (hueco > 0) await new Promise((r) => setTimeout(r, hueco));
      let r = null;
      try { r = await x.trabajo(); } catch (e) { r = { error: e.message }; }
      ultimaPeticion = Date.now();
      enFila.delete(x.clave); x.ok(r);
    }
  } finally { filaOcupada = false; }
}
// el artículo del catálogo vinculado a una tarifa: leer ya su página (si hace falta) y dejar su precio al día
async function alDia(catalogoId, { esperar = 0 } = {}) {
  if (!catalogoId) return null;
  await preparar();
  const { rows: [a] } = await query(`SELECT ta.id, ta.url, ta.visto_en, ta.pagina_id, ta.tarifa_id, tp.url AS pagina_url, t.espera_hasta, t.robots, t.tipo
      FROM tarifa_articulos ta JOIN tarifas t ON t.id = ta.tarifa_id LEFT JOIN tarifa_paginas tp ON tp.id = ta.pagina_id
     WHERE ta.catalogo_id = $1 AND ta.activo ORDER BY ta.visto_en DESC NULLS LAST LIMIT 1`, [catalogoId]);
  if (!a) return null;
  if (a.visto_en && Date.now() - new Date(a.visto_en) < FRESCO_H * 3600000) return { fresco: true };
  if (a.espera_hasta && new Date(a.espera_hasta) > new Date()) return { espera: true };
  const url = a.pagina_url || String(a.url || '').replace(/#.*$/, '').replace(/\/[A-Z]{1,4}\d+$/, '');
  if (!url || !TIPOS[a.tipo] || !permitido(a.robots, url)) return null;
  const trabajo = encolar(`p:${url}`, async () => {
    const r = await pedir(url, await agente());
    if (r.estado === 429 || r.estado === 503) {
      await query(`UPDATE tarifas SET espera_hasta = now() + make_interval(secs => $2), error = $3 WHERE id = $1`, [a.tarifa_id, Number(r.reintentar) || 3600, `La web ha respondido ${r.estado}`]);
      return { estado: r.estado };
    }
    if (r.estado !== 200) return { estado: r.estado };
    const { rows: [t] } = await query('SELECT * FROM tarifas WHERE id = $1', [a.tarifa_id]);
    const pg = a.pagina_id ? { id: a.pagina_id } : null;
    const n = await guardarPagina(t, pg, leerDe(t, r.texto, url));
    if (pg) await query(`UPDATE tarifa_paginas SET leida_en = now(), referencias = $2, estado = 'ok' WHERE id = $1`, [pg.id, n]);
    await refrescarPresupuestos(catalogoId);
    return { leido: n };
  });
  if (!esperar) return { en_fila: true };
  return Promise.race([trabajo, new Promise((ok) => setTimeout(() => ok({ tarde: true }), esperar))]);
}
// las líneas de presupuestos en preparación con el precio de la lista de ese material: al día
async function refrescarPresupuestos(catalogoId) {
  const P = require('./presupuestos');
  const { rows } = await query(`SELECT l.id, l.unidad, l.concepto FROM presupuesto_lineas l JOIN presupuesto_partidas pp ON pp.id = l.partida_id
      JOIN presupuestos p ON p.id = pp.presupuesto_id WHERE l.catalogo_id = $1 AND l.tipo = 'material' AND p.estado IN ('preparacion', 'lead')
        AND (l.fuente IN ('lista', 'tarifa') OR (l.fuente IS NULL AND l.precio IS NULL))`, [catalogoId]);
  for (const l of rows) {
    const pm = await P.precioMaterial(catalogoId, l.unidad, l.concepto);
    if (pm.precio == null) continue;
    await query('UPDATE presupuesto_lineas SET precio = $2, estado_precio = $3, fuente = $4, precio_info = $5 WHERE id = $1',
      [l.id, pm.precio, pm.estado_precio, pm.fuente, JSON.stringify(pm.precio_info || null)]);
  }
  if (rows.length) require('./eventos').emitir({ ruta: 'presupuestos', quien: 'tarifa del proveedor' });
}
// la foto del artículo del catálogo, de la tarifa (si aún no tiene)
async function fotoDe(catalogoId) {
  const { rows: [c] } = await query('SELECT foto_id, foto_quitada FROM catalogo WHERE id = $1', [catalogoId]);
  if (!c || c.foto_id || c.foto_quitada) return null;
  const { rows: [a] } = await query(`SELECT ta.imagen FROM tarifa_articulos ta WHERE ta.catalogo_id = $1 AND ta.imagen IS NOT NULL ORDER BY ta.activo DESC, ta.visto_en DESC NULLS LAST LIMIT 1`, [catalogoId]);
  if (!a?.imagen || !/^https:\/\//.test(a.imagen)) return null;
  return encolar(`f:${catalogoId}`, async () => {
    const ctl = new AbortController(); const tt = setTimeout(() => ctl.abort(), 30000);
    try {
      const r = await fetch(a.imagen, { headers: { 'User-Agent': await agente(), Accept: 'image/*' }, signal: ctl.signal });
      const tipo = (r.headers.get('content-type') || '').split(';')[0].trim();
      if (!r.ok || !['image/jpeg', 'image/png', 'image/webp'].includes(tipo)) return { estado: r.status };
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 3 * 1024 * 1024) return { grande: true };
      const { rows: [f] } = await query(`INSERT INTO archivos (tipo, bytes, nombre, datos, ref_tipo, ref_id) VALUES ($1,$2,$3,$4,'articulo',$5) RETURNING id`,
        [tipo, buf.length, a.imagen.split('/').pop().slice(0, 120), buf, catalogoId]);
      await query('UPDATE catalogo SET foto_id = $2 WHERE id = $1 AND foto_id IS NULL', [catalogoId, f.id]);
      return { foto: f.id };
    } finally { clearTimeout(tt); }
  });
}
// los vinculados sin foto: poco a poco (una cada vuelta del reloj)
async function fotosPendientes() {
  const { rows } = await query(`SELECT DISTINCT ta.catalogo_id FROM tarifa_articulos ta JOIN catalogo c ON c.id = ta.catalogo_id
      WHERE c.foto_id IS NULL AND NOT c.foto_quitada AND ta.imagen IS NOT NULL LIMIT 20`);
  for (const r of rows) fotoDe(r.catalogo_id).catch(() => {});
}


/* ---------- a nuestra lista de materiales: por grupos (y los grupos «seguidos», solos) ----------
   Cada referencia sin vincular de los grupos elegidos: si ya tenemos ese artículo (mismo nombre, misma clave o misma firma
   técnica, y uno solo) se vincula; si no, se crea. Su precio va a la lista y su foto se trae poco a poco. */
const altas = new Map();   // tarifa_id → progreso
const nombreCatalogo = (a) => {
  if (a.tipo === 'archivo') return String(a.nombre || a.ref).slice(0, 200);
  const med = (a.medidas || []).map((m) => (/^dimensi[oó]n\s+[a-z]$/i.test(m.n) || /^medida$/i.test(m.n) ? m.v : `${m.n} ${m.v}`)).filter(Boolean);
  const base = String(a.producto || a.nombre || a.ref).replace(/[.\s]+$/, '').replace(/…/g, '');
  return [base, ...med].join(' · ').slice(0, 200);
};
async function mapasCatalogo() {
  const { clave, firma } = require('./articulos');
  const { rows } = await query(`SELECT id, nombre FROM catalogo WHERE tipo = 'material' AND activo AND fusionado_en IS NULL`);
  const nom = new Map(); const cla = new Map(); const fir = new Map();
  const poner = (m, k, id) => { if (!k) return; m.set(k, m.has(k) && m.get(k) !== id ? -1 : id); };
  for (const r of rows) { nom.set(r.nombre.toLowerCase(), r.id); const k = clave(r.nombre); if (k.length >= 4) poner(cla, k, r.id); poner(fir, firma(r.nombre), r.id); }
  return { nom, cla, fir, poner, clave, firma };
}
async function anadirIds(t, ids, por, prog = null) {
  if (!ids.length) return { enlazadas: 0, creadas: 0 };
  const M = await mapasCatalogo();
  const { rows } = await query(`SELECT ta.*, tf.proveedor_id, tf.tipo FROM tarifa_articulos ta JOIN tarifas tf ON tf.id = ta.tarifa_id WHERE ta.id = ANY($1) AND ta.catalogo_id IS NULL`, [ids]);
  // la misma medida en otro formato (paquete de 20 / de 500, otra referencia) del mismo producto de la misma tarifa = el mismo artículo
  const medida = (x) => `${x.tarifa_id}|${String(x.producto || x.nombre || '').toLowerCase().trim()}|${(x.medidas || []).map((m) => `${String(m.n).toLowerCase()}=${String(m.v).toLowerCase()}`).sort().join(';')}`;
  const herm = new Map();
  const { rows: ya } = await query(`SELECT tarifa_id, producto, nombre, medidas, catalogo_id FROM tarifa_articulos
      WHERE catalogo_id IS NOT NULL AND tarifa_id = ANY($1)`, [[...new Set(rows.map((a) => a.tarifa_id))]]);
  for (const x of ya) { const k = medida(x); herm.set(k, herm.has(k) && herm.get(k) !== x.catalogo_id ? -1 : x.catalogo_id); }
  const ar = require('./articulos'); const cat = require('./catalogo');
  let enlazadas = 0; let creadas = 0;
  for (const a of rows) {
    const nombre = nombreCatalogo(a);
    const unico = (m, k) => { const v = k ? m.get(k) : null; return v && v > 0 ? v : null; };
    let cid = unico(herm, medida(a)) || M.nom.get(nombre.toLowerCase()) || unico(M.cla, M.clave(nombre)) || unico(M.fir, M.firma(nombre)) || unico(M.fir, M.firma(a.nombre));
    if (cid) enlazadas++;
    else {
      const c = await cat.crearMaterial({ nombre, unidad: a.unidad || 'ud', origen: 'tarifa', comprobado: true, sinEstimado: true });
      cid = c.id; creadas++;
      M.nom.set(nombre.toLowerCase(), cid); M.poner(M.cla, M.clave(nombre), cid); M.poner(M.fir, M.firma(nombre), cid);
    }
    if (!herm.has(medida(a))) herm.set(medida(a), cid);
    await query('UPDATE tarifa_articulos SET catalogo_id = $2, vinculado_por = $3, vinculado_en = now() WHERE id = $1 AND catalogo_id IS NULL', [a.id, cid, por]);
    await ar.aprenderAlias(a.proveedor_id, a.ref, cid).catch(() => {});
    await aLista(a.id).catch(() => {});
    if (prog) prog.hechas++;
  }
  if (prog) { prog.enlazadas += enlazadas; prog.creadas += creadas; }
  await categorizar([...new Set((await query('SELECT catalogo_id FROM tarifa_articulos WHERE id = ANY($1) AND catalogo_id IS NOT NULL', [rows.map((a) => a.id)])).rows.map((x) => x.catalogo_id))]).catch((e) => console.warn('[tarifas] categoría:', e.message));
  require('./catalogo').olvidarCache?.();
  claves = null;
  return { enlazadas, creadas };
}
const condGrupos = (grupos, v) => {
  const ors = [];
  for (const g of grupos) {
    const w = [];
    for (const k of ['familia', 'grupo', 'subgrupo']) if (g[k]) { v.push(String(g[k])); w.push(`ta.${k} = $${v.length}`); }
    if (w.length) ors.push(`(${w.join(' AND ')})`);
  }
  return ors.length ? `(${ors.join(' OR ')})` : 'FALSE';
};
async function anadirGrupos(t, grupos, usuario) {
  const v = [t.id];
  const { rows } = await query(`SELECT ta.id FROM tarifa_articulos ta WHERE ta.tarifa_id = $1 AND ta.activo AND ta.catalogo_id IS NULL AND ${condGrupos(grupos, v)} ORDER BY ta.familia, ta.grupo, ta.subgrupo, ta.producto, ta.ref`, v);
  const prog = { en_marcha: true, total: rows.length, hechas: 0, enlazadas: 0, creadas: 0, por: usuario, inicio: new Date().toISOString() };
  altas.set(t.id, prog);
  try {
    for (let i = 0; i < rows.length; i += 100) await anadirIds(t, rows.slice(i, i + 100).map((r) => r.id), `${usuario} (por grupos)`, prog);
  } catch (e) { prog.error = e.message; console.warn('[tarifas] alta:', e.message); }
  prog.en_marcha = false; prog.fin = new Date().toISOString();
  setTimeout(() => fotosPendientes().catch(() => {}), 5000);
}
/* Categoría de lo que viene de una tarifa: una subcategoría con el nombre de su grupo en la tarifa (Aire comprimido y engrase,
   Tornillos…), dentro de la categoría que ya le haya puesto el sistema o, si no, la que diga su familia (herramientas, EPI,
   consumibles) o Ferretería. Lo puesto a mano no se toca; tampoco lo que ya está en una subcategoría. Familia «Añadidos» → su grupo. */
const PADRE_TARIFA = [[/herramient/i, 'herramienta'], [/\bepis?\b|protecci[oó]n (laboral|personal)|vestuario|ropa de trabajo/i, 'epi'], [/abrasiv|soldadura|lubricant|qu[ií]mic|consumible/i, 'consumible']];
async function categorizar(ids = null) {
  const ac = require('./articulo-categorias');
  const { rows } = await query(`SELECT DISTINCT ON (c.id) c.id, c.familia, c.categoria_id, ta.familia AS tf, ta.grupo AS tg, t.config
      FROM catalogo c JOIN tarifa_articulos ta ON ta.catalogo_id = c.id JOIN tarifas t ON t.id = ta.tarifa_id
     WHERE NOT c.categoria_manual AND COALESCE(ta.grupo, ta.familia) IS NOT NULL ${ids ? 'AND c.id = ANY($1)' : ''}
       AND (c.categoria_id IS NULL OR c.categoria_id IN (SELECT id FROM articulo_categorias WHERE padre_id IS NULL))
     ORDER BY c.id, ta.activo DESC, ta.id`, ids ? [ids] : []);
  if (!rows.length) return 0;
  const cs = await ac.categorias();
  const top = (k) => cs.find((c) => c.clave === k && c.activo && !c.padre_id)?.id || null;
  for (const r of rows) {
    const g = r.tg || r.tf;
    const fija = Number(cfgDe(r).categoria_id) || null;   // la categoría que se le haya puesto a la tarifa manda
    const padre = (fija && cs.some((c) => c.id === fija && !c.padre_id) ? fija : null) || r.categoria_id
      || top((PADRE_TARIFA.find(([re]) => re.test(`${r.tf || ''} ${r.tg || ''}`)) || [])[1]) || top('ferreteria');
    if (!padre) continue;
    const sub = await ac.subcategoria(g, padre);
    await query(`UPDATE catalogo SET categoria_id = $2, familia = CASE WHEN familia IS NULL OR familia = 'Añadidos' THEN $3 ELSE familia END WHERE id = $1 AND NOT categoria_manual`, [r.id, sub, g]);
  }
  require('./catalogo').olvidarCache?.();
  return rows.length;
}
const casaSeguido = (cfg, a) => (cfg.seguir || []).some((g) => ['familia', 'grupo', 'subgrupo'].every((k) => !g[k] || g[k] === a[k]));


/* ---------- cargar la lista desde un CSV o un Excel (proveedores cuya tarifa no se puede leer de la web) ----------
   Columnas reconocidas por su nombre (en cualquier orden); las que no se reconocen se guardan como medidas. */
const COLS = {
  ref: ['ref', 'referencia', 'referencias', 'codigo', 'cod', 'sku', 'articulo'],
  nombre: ['nombre', 'descripcion', 'denominacion', 'producto', 'concepto', 'texto'],
  familia: ['familia', 'sistema', 'categoria'],
  grupo: ['grupo', 'serie', 'linea', 'gama'],
  subgrupo: ['subgrupo', 'subserie', 'subfamilia'],
  unidad: ['unidad', 'ud', 'unidad de medida', 'um'],
  precio: ['precio', 'precio sin iva', 'importe', 'eur', 'euros', 'eur m', 'eur ml', 'eur ud', 'pvp', 'coste', 'tarifa'],
  precio_iva: ['precio iva', 'precio con iva', 'pvp iva'],
  por_paquete: ['por paquete', 'paquete', 'unidades por paquete', 'uds paquete'],
  marca: ['marca', 'fabricante'],
  imagen: ['imagen', 'foto', 'plano', 'dibujo'],
  url: ['url', 'enlace'],
  formato: ['formato', 'presentacion'],
};
const normCol = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const UNID = { m: 'ml', ml: 'ml', metro: 'ml', metros: 'ml', 'm lineal': 'ml', 'metro lineal': 'ml', barra: 'barra', m2: 'm2', 'm 2': 'm2', 'metro cuadrado': 'm2', kg: 'kg', kilo: 'kg', kilos: 'kg', l: 'l', litro: 'l', ud: 'ud', uds: 'ud', unidad: 'ud', pieza: 'ud', juego: 'juego', par: 'par', caja: 'caja', paquete: 'paquete', rollo: 'rollo' };
const unidadDe = (v) => UNID[normCol(v)] || (normCol(v) ? null : 'ud');
function numero(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let t = String(v).replace(/[^0-9.,-]/g, '').trim();
  if (!t) return null;
  const c = t.lastIndexOf(','); const d = t.lastIndexOf('.');
  if (c > -1 && d > -1) t = c > d ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (c > -1) t = t.length - c === 4 && !/,\d{1,2}$/.test(t) ? t.replace(',', '') : t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
function filasCSV(txo) {
  const txt = txo.replace(/^\uFEFF/, '');
  const sep = [';', ',', '\t', '|'].map((c) => ({ c, n: (txt.slice(0, 5000).match(new RegExp(`\\${c}`, 'g')) || []).length })).sort((a, b) => b.n - a.n)[0].c;
  const out = []; let f = []; let v = ''; let q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) { if (ch === '"') { if (txt[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += ch; continue; }
    if (ch === '"') { q = true; continue; }
    if (ch === sep) { f.push(v); v = ''; continue; }
    if (ch === '\n') { f.push(v); out.push(f); f = []; v = ''; continue; }
    if (ch === '\r') continue;
    v += ch;
  }
  if (v !== '' || f.length) { f.push(v); out.push(f); }
  return out.filter((r) => r.some((x) => String(x).trim() !== ''));
}
async function filasExcel(buf) {
  const Excel = require('exceljs');
  const wb = new Excel.Workbook();
  await wb.xlsx.load(buf);
  const h = wb.worksheets[0];
  if (!h) throw fallo(400, 'El Excel no tiene ninguna hoja');
  const out = [];
  h.eachRow((row) => out.push((row.values || []).slice(1).map((c) => (c && typeof c === 'object' ? (c.text ?? c.result ?? c.hyperlink ?? '') : c ?? ''))));
  return out.filter((r) => r.some((x) => String(x).trim() !== ''));
}
async function importarArchivo(t, buf, nombreArchivo, usuario, opc = {}) {
  const filas = /\.xlsx?$/i.test(nombreArchivo) || buf.slice(0, 2).toString() === 'PK' ? await filasExcel(buf) : filasCSV(buf.toString('utf8'));
  if (filas.length < 2) throw fallo(400, 'El archivo no tiene filas');
  const cab = filas[0].map(normCol);
  const col = {};
  for (const [k, alias] of Object.entries(COLS)) { const i = cab.findIndex((c) => alias.includes(c)); if (i >= 0) col[k] = i; }
  if (col.ref === undefined) throw fallo(400, `No encuentro la columna de la referencia. La cabecera dice: ${filas[0].join(' | ').slice(0, 200)}`);
  if (col.precio === undefined) throw fallo(400, 'No encuentro la columna del precio');
  const usadas = new Set(Object.values(col));
  const extras = cab.map((c, i) => (usadas.has(i) || !c ? null : { i, n: filas[0][i] })).filter(Boolean);
  const dato = (f, k) => (col[k] === undefined ? null : String(f[col[k]] ?? '').trim() || null);
  const res = { filas: filas.length - 1, nuevas: 0, cambiadas: 0, iguales: 0, sin_precio: 0, repetidas: 0, columnas: Object.keys(col), extras: extras.map((x) => x.n) };
  const vistos = new Set();
  for (const f of filas.slice(1)) {
    const ref = dato(f, 'ref'); if (!ref || ref.length > 60) continue;
    if (vistos.has(ref)) { res.repetidas++; continue; }
    vistos.add(ref);
    const precio = numero(col.precio === undefined ? null : f[col.precio]);
    if (precio == null) res.sin_precio++;
    const med = extras.map((x) => ({ n: String(x.n).slice(0, 40), v: String(f[x.i] ?? '').trim() })).filter((x) => x.v);
    const nombre = (dato(f, 'nombre') || ref).slice(0, 400);
    const u = unidadDe(dato(f, 'unidad')) || 'ud';
    const { rows: [ant] } = await query('SELECT id, precio, catalogo_id FROM tarifa_articulos WHERE tarifa_id = $1 AND ref = $2', [t.id, ref]);
    const cambia = ant && precio != null && Number(ant.precio) !== precio;
    const { rows: [n] } = await query(`INSERT INTO tarifa_articulos (tarifa_id, ref, nombre, producto, marca, familia, grupo, subgrupo, medidas, formato, unidad, por_paquete, precio, precio_iva, url, imagen, activo, visto_en)
        VALUES ($1,$2,$3,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,TRUE,now())
        ON CONFLICT (tarifa_id, ref) DO UPDATE SET nombre = EXCLUDED.nombre, producto = EXCLUDED.producto, marca = EXCLUDED.marca, familia = EXCLUDED.familia,
          grupo = EXCLUDED.grupo, subgrupo = EXCLUDED.subgrupo, medidas = EXCLUDED.medidas, formato = EXCLUDED.formato, unidad = EXCLUDED.unidad,
          por_paquete = EXCLUDED.por_paquete, precio = COALESCE(EXCLUDED.precio, tarifa_articulos.precio), precio_iva = EXCLUDED.precio_iva,
          url = EXCLUDED.url, imagen = EXCLUDED.imagen, activo = TRUE, visto_en = now(),
          precio_anterior = CASE WHEN EXCLUDED.precio IS NOT NULL AND tarifa_articulos.precio IS DISTINCT FROM EXCLUDED.precio THEN tarifa_articulos.precio ELSE tarifa_articulos.precio_anterior END,
          cambiado_en = CASE WHEN EXCLUDED.precio IS NOT NULL AND tarifa_articulos.precio IS DISTINCT FROM EXCLUDED.precio THEN now() ELSE tarifa_articulos.cambiado_en END
        RETURNING id, catalogo_id`,
    [t.id, ref, nombre, dato(f, 'marca'), dato(f, 'familia'), dato(f, 'grupo'), dato(f, 'subgrupo'), JSON.stringify(med), dato(f, 'formato') || u,
      u, numero(col.por_paquete === undefined ? null : f[col.por_paquete]) || 1, precio, numero(col.precio_iva === undefined ? null : f[col.precio_iva]), dato(f, 'url'), dato(f, 'imagen')]);
    if (!ant) res.nuevas++; else if (cambia) res.cambiadas++; else res.iguales++;
    if (precio != null && (!ant || cambia)) await query('INSERT INTO tarifa_precios (articulo_id, precio, por_paquete) VALUES ($1,$2,$3)', [n.id, precio, 1]);
    if (n.catalogo_id) await aLista(n.id).catch(() => {});
  }
  if (opc.quitar_lo_que_falta) {
    const { rowCount } = await query(`UPDATE tarifa_articulos SET activo = FALSE WHERE tarifa_id = $1 AND activo AND NOT (ref = ANY($2))`, [t.id, [...vistos]]);
    res.quitadas = rowCount;
  }
  await query(`UPDATE tarifas SET ronda_inicio = COALESCE(ronda_inicio, now()), ronda_fin = now(), estado = 'lista cargada desde un archivo', error = NULL WHERE id = $1`, [t.id]);
  claves = null;
  return res;
}

/* ---------- el lector (a ritmo de persona) ---------- */
const madrid = () => { const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Madrid' })); return d.getHours() * 60 + d.getMinutes(); };
const min = (hhmm) => { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
function enHorario(cfg) {
  if (cfg.siempre) return true;
  const a = min(cfg.desde); const b = min(cfg.hasta); const x = madrid();
  return a <= b ? x >= a && x < b : x >= a || x < b;
}
const azar = (a, b) => a + Math.random() * (b - a);
let ocupado = false; const siguiente = new Map(); const contador = new Map(); const fallos = new Map();
async function paso() {
  await preparar();
  const { rows: ts } = await query(`SELECT * FROM tarifas WHERE activa AND tipo = ANY($1) ORDER BY id`, [Object.keys(TIPOS)]);
  for (const t of ts) {
    if ((siguiente.get(t.id) || 0) > Date.now()) continue;
    if (t.espera_hasta && new Date(t.espera_hasta) > new Date()) continue;
    const cfg = cfgDe(t);
    if (!enHorario(cfg)) { await estado(t, 'fuera de horario'); siguiente.set(t.id, Date.now() + 5 * 60000); continue; }
    if (TIPOS[t.tipo]?.archivo) { await estado(t, 'lista cargada desde un archivo'); siguiente.set(t.id, Date.now() + 6 * 3600000); continue; }
    const T = fuente(t);
    if (!T?.sitemap) { await estado(t, 'falta la dirección de la web'); siguiente.set(t.id, Date.now() + 30 * 60000); continue; }
    const ua = await agente();
    // ¿toca vuelta nueva?
    const { rows: [pend] } = await query(`SELECT id, url FROM tarifa_paginas WHERE tarifa_id = $1 AND estado = 'pendiente' ORDER BY id LIMIT 1`, [t.id]);
    if (!pend) {
      const toca = !t.ronda_inicio || (t.ronda_fin && Date.now() - new Date(t.ronda_fin) > cfg.cada_dias * 86400000);
      if (!toca) { if (!t.ronda_fin) await query('UPDATE tarifas SET ronda_fin = now() WHERE id = $1', [t.id]); await estado(t, 'al día'); siguiente.set(t.id, Date.now() + 30 * 60000); continue; }
      await nuevaRonda(t, T, ua);
      siguiente.set(t.id, Date.now() + azar(cfg.pausa_min, cfg.pausa_max) * 1000);
      continue;
    }
    // una página
    if (!permitido(t.robots, pend.url)) { await query(`UPDATE tarifa_paginas SET estado = 'robots' WHERE id = $1`, [pend.id]); continue; }
    if (Date.now() - ultimaPeticion < 3000) continue;   // una consulta al momento acaba de pedir a la web
    await estado(t, 'leyendo');
    let r;
    try { r = await pedir(pend.url, ua); } catch (e) { r = { estado: 0, error: e.message }; }
    ultimaPeticion = Date.now();
    if (r.estado === 200) {
      fallos.set(t.id, 0);
      let n = 0; let err = null;
      try { const leido = leerDe(t, r.texto, pend.url); n = await guardarPagina(t, pend, leido); } catch (e) { err = e.message; }
      await query(`UPDATE tarifa_paginas SET estado = $2, leida_en = now(), referencias = $3, error = $4, intentos = 0 WHERE id = $1`, [pend.id, err ? 'error' : n ? 'ok' : 'vacia', n, err]);
    } else if (r.estado === 404 || r.estado === 410) {
      await query(`UPDATE tarifa_paginas SET estado = 'no_existe', leida_en = now() WHERE id = $1`, [pend.id]);
      await query('UPDATE tarifa_articulos SET activo = FALSE WHERE pagina_id = $1', [pend.id]);
    } else if (r.estado === 429 || r.estado === 503 || r.estado === 403) {
      // nos piden parar: esperamos (lo que digan, o 1 h; 403 = 6 h y aviso)
      const seg = Number(r.reintentar) || (r.estado === 403 ? 6 * 3600 : 3600);
      await query(`UPDATE tarifas SET espera_hasta = now() + make_interval(secs => $2), error = $3 WHERE id = $1`, [t.id, seg, `La web ha respondido ${r.estado}: se espera ${Math.round(seg / 60)} min`]);
      continue;
    } else {
      const f = (fallos.get(t.id) || 0) + 1; fallos.set(t.id, f);
      await query(`UPDATE tarifa_paginas SET intentos = intentos + 1, estado = CASE WHEN intentos + 1 >= 3 THEN 'error' ELSE estado END, error = $2 WHERE id = $1`, [pend.id, r.error || `HTTP ${r.estado}`]);
      if (f >= 5) { await query(`UPDATE tarifas SET espera_hasta = now() + interval '1 hour', error = $2 WHERE id = $1`, [t.id, `Varios fallos seguidos (${r.error || r.estado}): se espera 1 h`]); fallos.set(t.id, 0); continue; }
    }
    // pausa de persona: unos segundos, y de vez en cuando un rato
    const c = (contador.get(t.id) || 0) + 1; contador.set(t.id, c);
    const larga = c % Math.max(5, Math.round(cfg.pausa_larga_cada * azar(0.7, 1.3))) === 0;
    siguiente.set(t.id, Date.now() + (larga ? azar(60, 180) : azar(cfg.pausa_min, cfg.pausa_max)) * 1000);
    // ¿fin de la vuelta?
    const { rows: [q] } = await query(`SELECT count(*)::int AS n FROM tarifa_paginas WHERE tarifa_id = $1 AND estado = 'pendiente'`, [t.id]);
    if (!q.n) { await query('UPDATE tarifas SET ronda_fin = now(), estado = $2, error = NULL WHERE id = $1', [t.id, 'al día']); }
  }
}
async function estado(t, e) { if (t.estado !== e) { await query('UPDATE tarifas SET estado = $2 WHERE id = $1', [t.id, e]); t.estado = e; } }
async function nuevaRonda(t, T, ua) {
  await estado(t, 'leyendo el sitemap');
  const rb = await pedir(new URL('/robots.txt', T.base || T.sitemap).toString(), ua).catch(() => ({ estado: 0 }));
  const robots = rb.estado === 200 ? leerRobots(rb.texto) : [];
  // sitemap(s): el del robots.txt o el de siempre; si es un índice, sus hijos (los de productos, si se distinguen)
  const deRobots = rb.estado === 200 ? [...rb.texto.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]) : [];
  const raiz = T.sitemap || deRobots[0];
  const sm = await pedir(raiz, ua);
  if (sm.estado !== 200) throw fallo(502, `El sitemap ha respondido ${sm.estado}`);
  let textos = [sm.texto];
  if (/<sitemapindex/i.test(sm.texto)) {
    let hijos = [...sm.texto.matchAll(/<sitemap>\s*<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
    if (hijos.some((h) => /product/i.test(h))) hijos = hijos.filter((h) => /product/i.test(h));
    textos = [];
    for (const h of hijos.slice(0, 200)) { await new Promise((r) => setTimeout(r, azar(2000, 4000))); const x = await pedir(h, ua).catch(() => null); if (x?.estado === 200) textos.push(x.texto); }
  }
  const urls = textos.flatMap((tx) => [...tx.matchAll(/<url>\s*<loc>([^<]+)<\/loc>(?:\s*<lastmod>([^<]+)<\/lastmod>)?/g)].map((m) => ({ url: m[1].trim(), lastmod: m[2] || null })))
    .filter((u) => (!T.patron || u.url.includes(T.patron)) && permitido(robots, u.url));
  const ronda = (t.ronda || 0) + 1;
  for (let i = 0; i < urls.length; i += 500) {
    const parte = urls.slice(i, i + 500);
    await query(`INSERT INTO tarifa_paginas (tarifa_id, url, lastmod, estado, ronda) SELECT $1, u, l, 'pendiente', $4 FROM unnest($2::text[], $3::text[]) AS x(u, l)
        ON CONFLICT (tarifa_id, url) DO UPDATE SET lastmod = EXCLUDED.lastmod, estado = 'pendiente', ronda = EXCLUDED.ronda, intentos = 0`,
    [t.id, parte.map((u) => u.url), parte.map((u) => u.lastmod), ronda]);
  }
  // las páginas que ya no están en el sitemap: fuera, y sus artículos inactivos
  await query(`UPDATE tarifa_paginas SET estado = 'quitada' WHERE tarifa_id = $1 AND ronda < $2 AND estado <> 'quitada'`, [t.id, ronda]);
  await query(`UPDATE tarifa_articulos SET activo = FALSE WHERE tarifa_id = $1 AND pagina_id IN (SELECT id FROM tarifa_paginas WHERE tarifa_id = $1 AND estado = 'quitada')`, [t.id]);
  await query(`UPDATE tarifas SET ronda = $2, ronda_inicio = now(), ronda_fin = NULL, robots = $3, estado = 'leyendo', error = NULL WHERE id = $1`, [t.id, ronda, JSON.stringify(robots)]);
}
function programar() {
  setInterval(() => { if (fila.length < 5) preparar().then(fotosPendientes).catch(() => {}); }, 3 * 60000).unref();
  // lo que ya se añadió sin subcategoría (y lo que alguien devuelva a «la que diga el sistema»)
  setTimeout(() => preparar().then(() => categorizar()).then((n) => n && console.log(`[tarifas] ${n} artículos con subcategoría`)).catch((e) => console.warn('[tarifas] categoría:', e.message)), 20000).unref();
  setInterval(() => categorizar().catch(() => {}), 10 * 60000).unref();
  setInterval(async () => {
    if (ocupado) return; ocupado = true;
    try { await paso(); } catch (e) { console.warn('[tarifas]', e.message); } finally { ocupado = false; }
  }, 2000).unref();
}

/* ---------- propuestas de vínculo (mismo artículo por su clave) ---------- */
let claves = null; let clavesEn = 0;
async function catalogoPorClave() {
  if (claves && Date.now() - clavesEn < 600000) return claves;
  const { clave } = require('./articulos');
  const { rows } = await query(`SELECT id, nombre FROM catalogo WHERE activo AND fusionado_en IS NULL`);
  claves = new Map();
  for (const r of rows) { const k = clave(r.nombre); if (k.length >= 4) (claves.get(k) || claves.set(k, []).get(k)).push(r); }
  clavesEn = Date.now();
  return claves;
}
const nombreCorto = (a) => String(a.nombre || '').replace(/\s*·\s*(Paquete|Caja|Bolsa|Blíster|Blister|Rollo|Juego).*$/i, '').replace(/…/g, '').slice(0, 200);

/* ---------- rutas ---------- */
function montar(app, asyncH) {
  const ver = auth.permiso('compras', 'logistica', 'escandallo', 'presupuestos', 'costes', 'usuarios');
  const editar = auth.permiso('compras', 'usuarios');
  app.get('/api/tarifas', ver, asyncH(async (req, res) => {
    await preparar();
    const { rows } = await query(`SELECT t.*, p.nombre AS proveedor,
        (SELECT count(*) FROM tarifa_articulos a WHERE a.tarifa_id = t.id AND a.activo)::int AS articulos,
        (SELECT count(*) FROM tarifa_articulos a WHERE a.tarifa_id = t.id AND a.catalogo_id IS NOT NULL)::int AS vinculados,
        (SELECT count(*) FROM tarifa_articulos a WHERE a.tarifa_id = t.id AND a.cambiado_en > now() - interval '30 days' AND a.precio_anterior IS NOT NULL)::int AS cambios_30,
        (SELECT json_object_agg(estado, n) FROM (SELECT estado, count(*)::int AS n FROM tarifa_paginas WHERE tarifa_id = t.id GROUP BY estado) x) AS paginas
      FROM tarifas t JOIN proveedores p ON p.id = t.proveedor_id ORDER BY t.id`);
    res.json({ tarifas: rows.map((t) => ({ ...t, config: cfgDe(t), alta: altas.get(t.id) || null, siguiente_en: siguiente.get(t.id) ? new Date(siguiente.get(t.id)).toISOString() : null })),
      tipos: Object.entries(TIPOS).map(([k, v]) => ({ tipo: k, nombre: v.nombre })), defecto: DEF, categorias: await require('./articulo-categorias').categorias(),
      puede: auth.tiene(req.usuario, 'compras') || auth.tiene(req.usuario, 'usuarios') });
  }));
  app.post('/api/tarifas', editar, asyncH(async (req, res) => {
    await preparar();
    const b = req.body || {};
    if (!TIPOS[b.tipo]) throw fallo(400, 'Tipo de tarifa no válido');
    const { rows: [p] } = await query('SELECT id, nombre FROM proveedores WHERE id = $1', [Number(b.proveedor_id)]);
    if (!p) throw fallo(400, 'Elige el proveedor');
    const cfg = { ...DEF, dto_pct: Number(b.dto_pct) || 0 };
    let nombre = TIPOS[b.tipo].nombre;
    if (TIPOS[b.tipo].archivo) nombre = texto(b.nombre, 120) || `Lista de ${p.nombre}`;
    if (TIPOS[b.tipo].generico) {
      let u; try { u = new URL(String(b.base || '').trim()); } catch { throw fallo(400, 'Escribe la dirección de su web (https://…)'); }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw fallo(400, 'La dirección tiene que empezar por https://');
      cfg.base = `${u.protocol}//${u.host}`; cfg.sitemap = b.sitemap ? String(b.sitemap).trim() : null; cfg.patron = String(b.patron || '').trim();
      cfg.iva_incluido = b.iva_incluido !== false;
      nombre = `Web ${u.host}`;
    }
    const { rows: [t] } = await query(`INSERT INTO tarifas (proveedor_id, tipo, nombre, config, creado_por) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [p.id, b.tipo, nombre, JSON.stringify(cfg), req.usuario.nombre]);
    res.status(201).json({ id: t.id });
  }));
  app.put('/api/tarifas/:id', editar, asyncH(async (req, res) => {
    const b = req.body || {};
    const { rows: [t] } = await query('SELECT * FROM tarifas WHERE id = $1', [Number(req.params.id)]);
    if (!t) throw fallo(404, 'No existe');
    const c = cfgDe(t);
    const n = (x, lo, hi) => { const v = Number(x); if (!Number.isFinite(v) || v < lo || v > hi) throw fallo(400, `Valor fuera de rango (${lo}–${hi})`); return v; };
    if (b.pausa_min !== undefined) c.pausa_min = n(b.pausa_min, 3, 120);
    if (b.pausa_max !== undefined) c.pausa_max = Math.max(c.pausa_min + 1, n(b.pausa_max, 4, 300));
    if (b.cada_dias !== undefined) c.cada_dias = n(b.cada_dias, 1, 90);
    if (b.dto_pct !== undefined) c.dto_pct = n(b.dto_pct, 0, 90);
    for (const k of ['desde', 'hasta']) if (b[k] !== undefined) { if (!/^\d{2}:\d{2}$/.test(b[k])) throw fallo(400, 'Hora no válida'); c[k] = b[k]; }
    if (b.siempre !== undefined) c.siempre = !!b.siempre;
    if (b.iva_incluido !== undefined) c.iva_incluido = !!b.iva_incluido;
    if (b.patron !== undefined) c.patron = String(b.patron || '').trim();
    if (b.sitemap !== undefined) c.sitemap = String(b.sitemap || '').trim() || null;
    if (b.categoria_id !== undefined) c.categoria_id = Number(b.categoria_id) || null;
    const sets = ['config = $2']; const vals = [t.id, JSON.stringify(c)];
    if (b.activa !== undefined) { vals.push(!!b.activa); sets.push(`activa = $${vals.length}`); }
    if (b.vuelta_ya) sets.push('ronda_fin = now() - interval \'365 days\'', 'espera_hasta = NULL');
    await query(`UPDATE tarifas SET ${sets.join(', ')} WHERE id = $1`, vals);
    siguiente.delete(t.id);
    // si cambia el descuento, se rehacen los precios de lo vinculado
    if (b.dto_pct !== undefined && Number(b.dto_pct) !== Number(cfgDe(t).dto_pct)) {
      const { rows } = await query('SELECT id FROM tarifa_articulos WHERE tarifa_id = $1 AND catalogo_id IS NOT NULL', [t.id]);
      for (const r of rows) await aLista(r.id);
    }
    res.json({ ok: true });
  }));
  // probar una página sin guardar (para ver qué se lee)
  app.post('/api/tarifas/:id/probar', editar, asyncH(async (req, res) => {
    const { rows: [t] } = await query('SELECT * FROM tarifas WHERE id = $1', [Number(req.params.id)]);
    if (!t) throw fallo(404, 'No existe');
    const url = String(req.body?.url || '');
    const T = fuente(t);
    if (!T.base || new URL(url).host !== new URL(T.base).host) throw fallo(400, `La dirección tiene que ser de ${T.base}`);
    const r = await pedir(url, await agente());
    if (r.estado !== 200) throw fallo(502, `La web ha respondido ${r.estado}`);
    const leido = leerDe(t, r.texto, url);
    if (!leido.articulos.length && t.tipo === 'web') leido.aviso = 'Esta página no trae datos de producto (schema.org) que se puedan leer';
    if (req.body?.guardar) leido.guardados = await guardarPagina(t, null, leido);
    res.json(leido);
  }));
  app.get('/api/tarifas/:id/articulos', ver, asyncH(async (req, res) => {
    await preparar();
    const tid = Number(req.params.id);
    const q = String(req.query.q || '').trim();
    const por = [25, 50, 100, 200].includes(Number(req.query.por)) ? Number(req.query.por) : 50;
    const pagina = Math.max(1, Math.min(100000, Math.floor(Number(req.query.pagina) || 1)));
    const w = ['a.tarifa_id = $1']; const v = [tid];
    for (const pal of q.split(/\s+/).filter(Boolean).slice(0, 8)) { v.push(`%${pal}%`); w.push(`(a.nombre ILIKE $${v.length} OR a.ref ILIKE $${v.length} OR a.marca ILIKE $${v.length} OR a.producto ILIKE $${v.length})`); }
    if (req.query.vista === 'vinculados') w.push('a.catalogo_id IS NOT NULL', 'a.activo');
    else if (req.query.vista === 'sin_vincular') w.push('a.catalogo_id IS NULL', 'a.activo');
    else if (req.query.vista === 'cambios') w.push(`a.precio_anterior IS NOT NULL AND a.cambiado_en > now() - interval '30 days'`);
    else if (req.query.vista === 'inactivos') w.push('NOT a.activo'); else w.push('a.activo');
    const { rows } = await query(`SELECT a.id, a.ref, a.nombre, a.producto, a.marca, a.familia, a.grupo, a.subgrupo, a.medidas, a.formato, a.por_paquete::float, a.precio::float,
        a.precio_iva::float, a.disponible, a.url, a.imagen, a.catalogo_id, c.nombre AS catalogo, c.unidad AS catalogo_unidad, c.foto_id, a.visto_en, a.precio_anterior::float, a.cambiado_en, a.activo
      FROM tarifa_articulos a LEFT JOIN catalogo c ON c.id = a.catalogo_id WHERE ${w.join(' AND ')}
      ORDER BY ${req.query.vista === 'cambios' ? 'a.cambiado_en DESC, a.id' : 'a.familia, a.grupo, a.subgrupo, a.producto, a.ref, a.id'} LIMIT ${por} OFFSET ${(pagina - 1) * por}`, v);
    const { clave } = require('./articulos');
    const mapa = await catalogoPorClave();
    for (const r of rows) {
      r.precio_ud = r.precio != null ? +(r.precio / (r.por_paquete || 1)).toFixed(6) : null;
      if (!r.catalogo_id) { const m = mapa.get(clave(nombreCorto(r))); if (m && m.length === 1) r.propuesta = m[0]; }
    }
    const { rows: [n] } = await query(`SELECT count(*)::int AS n FROM tarifa_articulos a WHERE ${w.join(' AND ')}`, v);
    res.json({ articulos: rows, total: n.n, pagina, por, paginas: Math.max(1, Math.ceil(n.n / por)) });
  }));
  // vincular con un artículo del catálogo (o quitar el vínculo)
  app.put('/api/tarifas/articulos/:id', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const cid = req.body?.catalogo_id ? Number(req.body.catalogo_id) : null;
    const { rows: [a] } = await query(`SELECT ta.*, t.proveedor_id FROM tarifa_articulos ta JOIN tarifas t ON t.id = ta.tarifa_id WHERE ta.id = $1`, [id]);
    if (!a) throw fallo(404, 'No existe');
    if (cid && !(await query('SELECT 1 FROM catalogo WHERE id = $1', [cid])).rows.length) throw fallo(400, 'Ese artículo no existe');
    await query('UPDATE tarifa_articulos SET catalogo_id = $2, vinculado_por = $3, vinculado_en = now() WHERE id = $1', [id, cid, cid ? req.usuario.nombre : null]);
    if (cid) { const ar = require('./articulos'); await ar.aprenderAlias(a.proveedor_id, a.ref, cid); await ar.aprenderAlias(a.proveedor_id, nombreCorto(a), cid); fotoDe(cid).catch(() => {}); await categorizar([cid]).catch(() => {}); }
    await aLista(id);
    res.json({ ok: true });
  }));
  // crear el artículo en el catálogo con lo de la tarifa y vincularlo
  app.post('/api/tarifas/articulos/:id/crear', editar, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: [a] } = await query(`SELECT ta.*, t.proveedor_id FROM tarifa_articulos ta JOIN tarifas t ON t.id = ta.tarifa_id WHERE ta.id = $1`, [id]);
    if (!a) throw fallo(404, 'No existe');
    const m = await require('./catalogo').crearMaterial({ nombre: String(req.body?.nombre || nombreCorto(a)).slice(0, 200), unidad: 'ud', usuarioId: req.usuario.id, origen: 'tarifa' });
    await query('UPDATE tarifa_articulos SET catalogo_id = $2, vinculado_por = $3, vinculado_en = now() WHERE id = $1', [id, m.id, req.usuario.nombre]);
    const ar = require('./articulos'); await ar.aprenderAlias(a.proveedor_id, a.ref, m.id); await ar.aprenderAlias(a.proveedor_id, nombreCorto(a), m.id);
    await aLista(id);
    fotoDe(m.id).catch(() => {});
    await categorizar([m.id]).catch(() => {});
    claves = null;
    res.json({ ok: true, catalogo: m });
  }));
  // cargar la lista de la tarifa desde un CSV o un Excel
  app.post('/api/tarifas/:id/importar', editar, express.raw({ type: () => true, limit: '40mb' }), asyncH(async (req, res) => {
    const { rows: [t] } = await query('SELECT * FROM tarifas WHERE id = $1', [Number(req.params.id)]);
    if (!t) throw fallo(404, 'No existe');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw fallo(400, 'Archivo vacío');
    const r = await importarArchivo(t, req.body, String(req.query.nombre || ''), req.usuario.nombre, { quitar_lo_que_falta: req.query.quitar === '1' });
    setTimeout(() => fotosPendientes().catch(() => {}), 3000);
    res.json(r);
  }));
  // familias › grupos › subgrupos de la tarifa: cuántas referencias y cuántas ya están en nuestra lista
  app.get('/api/tarifas/:id/grupos', ver, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT familia, grupo, subgrupo, count(*)::int AS total, count(catalogo_id)::int AS en_lista
        FROM tarifa_articulos WHERE tarifa_id = $1 AND activo GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, [Number(req.params.id)]);
    const { rows: [t] } = await query('SELECT config FROM tarifas WHERE id = $1', [Number(req.params.id)]);
    res.json({ grupos: rows, seguir: cfgDe(t || {}).seguir || [] });
  }));
  // añadir a nuestra lista lo de unos grupos (y, si se pide, seguirlos: lo nuevo que salga se añade solo)
  app.post('/api/tarifas/:id/anadir', editar, asyncH(async (req, res) => {
    const { rows: [t] } = await query('SELECT * FROM tarifas WHERE id = $1', [Number(req.params.id)]);
    if (!t) throw fallo(404, 'No existe');
    if (altas.get(t.id)?.en_marcha) throw fallo(409, 'Ya se están añadiendo artículos de esta tarifa');
    const grupos = (Array.isArray(req.body?.grupos) ? req.body.grupos : []).map((g) => ({ familia: g.familia || null, grupo: g.grupo || null, subgrupo: g.subgrupo || null })).filter((g) => g.familia);
    if (!grupos.length) throw fallo(400, 'Marca al menos un grupo');
    if (req.body?.seguir) {
      const c = cfgDe(t); const k = (g) => [g.familia, g.grupo, g.subgrupo].join('|');
      const ya = new Set((c.seguir || []).map(k));
      c.seguir = [...(c.seguir || []), ...grupos.filter((g) => !ya.has(k(g)))];
      await query('UPDATE tarifas SET config = $2 WHERE id = $1', [t.id, JSON.stringify(c)]);
      t.config = c;
    }
    anadirGrupos(t, grupos, req.usuario.nombre).catch(() => {});
    res.status(202).json({ ok: true });
  }));
  app.put('/api/tarifas/:id/seguir', editar, asyncH(async (req, res) => {
    const { rows: [t] } = await query('SELECT * FROM tarifas WHERE id = $1', [Number(req.params.id)]);
    if (!t) throw fallo(404, 'No existe');
    const c = cfgDe(t); c.seguir = (Array.isArray(req.body?.seguir) ? req.body.seguir : []).filter((g) => g?.familia);
    await query('UPDATE tarifas SET config = $2 WHERE id = $1', [t.id, JSON.stringify(c)]);
    res.json({ ok: true });
  }));
  // quién vende un artículo nuestro: sus referencias en las tarifas, cómo lo llama cada proveedor y su último precio
  app.get('/api/catalogo/:id/proveedores', ver, asyncH(async (req, res) => {
    await preparar();
    const cid = Number(req.params.id);
    const { rows: [c] } = await query('SELECT id, nombre, unidad, foto_id FROM catalogo WHERE id = $1', [cid]);
    if (!c) throw fallo(404, 'No existe');
    const { rows: precios } = await query(`SELECT DISTINCT ON (p.proveedor_id) p.proveedor_id, pr.nombre AS proveedor, COALESCE(p.precio_base, p.precio)::float AS precio,
        COALESCE(p.unidad_base, p.unidad) AS unidad, p.fecha, p.origen, p.nota
        FROM precios p JOIN proveedores pr ON pr.id = p.proveedor_id WHERE p.catalogo_id = $1 AND p.origen <> 'estimado'
        ORDER BY p.proveedor_id, p.fecha DESC, (p.origen = 'tarifa'), p.id DESC`, [cid]);
    const { rows: refs } = await query(`SELECT ta.id, ta.ref, ta.nombre, ta.formato, ta.por_paquete::float, ta.precio::float, ta.url, ta.visto_en, ta.activo, t.proveedor_id
        FROM tarifa_articulos ta JOIN tarifas t ON t.id = ta.tarifa_id WHERE ta.catalogo_id = $1 ORDER BY ta.activo DESC, ta.precio`, [cid]);
    const { rows: alias } = await query(`SELECT proveedor_id, su_texto, veces FROM proveedor_alias WHERE catalogo_id = $1 ORDER BY veces DESC`, [cid]);
    const por = new Map();
    const de = (id, nombre) => { if (!por.has(id)) por.set(id, { proveedor_id: id, proveedor: nombre, precio: null, refs: [], alias: [] }); return por.get(id); };
    for (const p of precios) Object.assign(de(p.proveedor_id, p.proveedor), { precio: p.precio, unidad: p.unidad, fecha: p.fecha, origen: p.origen, nota: p.nota });
    const nombres = new Map(precios.map((p) => [p.proveedor_id, p.proveedor]));
    const { rows: provs } = await query('SELECT id, nombre FROM proveedores WHERE id = ANY($1)', [[...new Set([...refs, ...alias].map((x) => x.proveedor_id))]]);
    provs.forEach((p) => nombres.set(p.id, p.nombre));
    for (const r of refs) de(r.proveedor_id, nombres.get(r.proveedor_id)).refs.push({ ...r, precio_ud: r.precio != null ? +(r.precio / (r.por_paquete || 1)).toFixed(6) : null });
    for (const a of alias) if (!/^[A-Z]{1,5}\d{3,}/.test(a.su_texto) && a.su_texto.toLowerCase() !== c.nombre.toLowerCase()) de(a.proveedor_id, nombres.get(a.proveedor_id)).alias.push(a.su_texto);
    const lista = [...por.values()];
    const conPrecio = lista.filter((x) => x.precio != null);
    const mejor = conPrecio.length > 1 ? conPrecio.reduce((m, x) => (x.precio < m.precio ? x : m)) : null;
    res.json({ articulo: c, proveedores: lista.map((x) => ({ ...x, mejor: mejor ? x === mejor : false })).sort((a, b) => (a.precio ?? 1e9) - (b.precio ?? 1e9)) });
  }));
  // foto de un artículo del catálogo (cualquier usuario con sesión, también operarios: la ven en Mi día)
  app.get('/api/catalogo/:id/foto', asyncH(async (req, res) => {
    const { rows: [f] } = await query(`SELECT a.tipo, a.datos FROM catalogo c JOIN archivos a ON a.id = c.foto_id WHERE c.id = $1`, [Number(req.params.id)]);
    if (!f) return res.status(404).end();
    res.set('Content-Type', f.tipo); res.set('Cache-Control', 'private, max-age=86400');
    res.end(f.datos);
  }));
  // poner una foto subida a mano (POST /api/archivos → id) o quitarla
  app.put('/api/catalogo/:id/foto', auth.permiso('compras', 'logistica', 'escandallo', 'usuarios'), asyncH(async (req, res) => {
    const cid = Number(req.params.id); const aid = req.body?.archivo_id ? Number(req.body.archivo_id) : null;
    if (aid) {
      const { rowCount } = await query(`UPDATE archivos SET ref_tipo = 'articulo', ref_id = $2 WHERE id = $1 AND (ref_tipo IS NULL OR (ref_tipo = 'articulo' AND ref_id = $2)) AND tipo LIKE 'image/%'`, [aid, cid]);
      if (!rowCount) throw fallo(400, 'Esa foto no vale (tiene que ser una imagen recién subida)');
    }
    const { rows: [ant] } = await query('SELECT foto_id FROM catalogo WHERE id = $1', [cid]);
    await query('UPDATE catalogo SET foto_id = $2, foto_quitada = $3 WHERE id = $1', [cid, aid, !aid]);
    if (ant?.foto_id && ant.foto_id !== aid) await query(`DELETE FROM archivos WHERE id = $1 AND ref_tipo = 'articulo'`, [ant.foto_id]);
    res.json({ ok: true, foto_id: aid });
  }));
  // historial de precios de un artículo de la tarifa
  app.get('/api/tarifas/articulos/:id/historial', ver, asyncH(async (req, res) => {
    const { rows } = await query('SELECT fecha, precio::float, por_paquete::float FROM tarifa_precios WHERE articulo_id = $1 ORDER BY fecha DESC LIMIT 50', [Number(req.params.id)]);
    res.json(rows);
  }));
  // buscar en todas las tarifas (para escandallo, presupuestos…): lo vinculado primero
  app.get('/api/tarifas-buscar', ver, asyncH(async (req, res) => {
    await preparar();
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json([]);
    const w = ['a.activo']; const v = [];
    for (const pal of q.split(/\s+/).filter(Boolean).slice(0, 8)) { v.push(`%${pal}%`); w.push(`(a.nombre ILIKE $${v.length} OR a.ref ILIKE $${v.length})`); }
    const { rows } = await query(`SELECT a.id, a.ref, a.nombre, a.formato, a.por_paquete::float, a.precio::float, a.catalogo_id, p.nombre AS proveedor, a.url
      FROM tarifa_articulos a JOIN tarifas t ON t.id = a.tarifa_id JOIN proveedores p ON p.id = t.proveedor_id WHERE ${w.join(' AND ')}
      ORDER BY a.catalogo_id IS NULL, length(a.nombre) LIMIT 30`, v);
    res.json(rows.map((r) => ({ ...r, precio_ud: r.precio != null ? +(r.precio / (r.por_paquete || 1)).toFixed(6) : null })));
  }));
}

module.exports = { alDia, fotoDe, montar, programar, preparar, leerPagina, leerGenerica, leerRobots, permitido, guardarPagina, aLista, TIPOS };
