/* Herramientas de presupuestos v2 para los agentes (Aparejador, Despiece, Interventor), por la pasarela de IA
   (asistente de la app y MCP). Las de lectura ven lo mismo que la pantalla; las de «borrador» escriben SOLO en
   presupuestos v2 en preparación, sin tarjeta de confirmación, y cada cambio queda en el historial del presupuesto
   con el nombre del agente. Reglas para los agentes (van en las descripciones, que es lo que leen):
   · El sistema calcula, el modelo elige: precios, kg, m² y horas los pone Planéalo. Nunca se escribe un precio.
   · Solo lo que existe: plantillas del banco, artículos de la lista y categorías de la tarifa. Lo que falte, en la nota.
   · Todo lleva confianza y nota; una persona revisa antes de enviar. */
module.exports = function registrar({ herramienta, get, escribirBorrador, fallo, norm, cortar }) {
  const GRUPO = 'Presupuestos v2';
  // la acción siguiente: lo que hay que hacer con lo que encuentra un agente (Pablo la ve como un botón)
  const ACCION = { type: 'string', description: 'Acción siguiente (opcional pero recomendada): pedir_precio (oferta a proveedor/fabricante), poner_precio, despiece (recomponer: pon la orden en accion_dato), pasar_a (otro material: el destino en accion_dato), corregir_texto, proyectista (diseñar plantilla: el producto en accion_dato), preguntar_cliente (la pregunta en accion_dato)' };
  const ACCION_DATO = { type: 'string', description: 'El dato de la acción: la orden para Despiece, la pregunta al cliente, el material destino o qué pedir' };
  const AGENTE = { type: 'string', description: 'Quién trabaja: despiece, aparejador, interventor o proyectista (queda en el historial)' };
  const lee = (h) => herramienta({ grupo: GRUPO, permiso: 'presupuestos', ...h });
  const borrador = (h) => herramienta({ grupo: GRUPO, permiso: 'presupuestos', riesgo: 'borrador', canales: ['app', 'mcp'], ...h,
    entrada: { ...h.entrada, agente: AGENTE } });
  const r2 = (x) => (x == null ? null : Math.round(Number(x) * 100) / 100);
  const r3 = (x) => (x == null ? null : Math.round(Number(x) * 1000) / 1000);
  const DESTINOS = ['s235', 'galvanizado', 'inox304', 'inox316', 'inox316p'];

  // «altura=0,95; sep_barrotes=0.12» → { altura: 0.95, sep_barrotes: 0.12 }
  function medidasDe(t) {
    if (!t) return {};
    let o = null;
    try { o = JSON.parse(t); } catch { o = null; }
    if (o && typeof o === 'object') return o;
    const out = {};
    for (const par of String(t).split(/[;\n]|,(?=\s*[A-Za-z_])/)) {
      const m = par.match(/^\s*([A-Za-z_][\w]*)\s*[=:]\s*(-?[\d.,]+)\s*$/);
      if (!m) { if (par.trim()) throw fallo(400, `Medida «${par.trim()}» no se entiende: usa clave=valor (altura=0,95)`); continue; }
      out[m[1].toLowerCase()] = Number(m[2].replace(',', '.'));
    }
    return out;
  }
  // líneas en corto, para que el modelo vea lo justo
  const lineaCorta = (l) => ({
    id: l.id, tipo: l.tipo, pieza: l.pieza || undefined, concepto: l.resumen, cantidad: r3(l.rendimiento), unidad: l.unidad,
    formula: l.formula || undefined, error_formula: l.formula_error || undefined, precio: r2(l.precio_ef), importe: r2(l.importe),
    sin_precio: l.sin_precio || undefined, de_donde: l.fuente || undefined,
    medidas: l.params ? Object.fromEntries(l.params.map((p) => [p.clave, p.valor])) : undefined,
    abierto: l.tipo === 'compuesto' ? !!l.abierto : undefined,
    dentro: l.hijos?.length ? l.hijos.map(lineaCorta) : undefined,
  });
  const partidaCorta = (pa, conLineas) => ({
    id: pa.id, codigo: pa.codigo, resumen: pa.resumen, unidad: pa.unidad, medicion: pa.medicion, precio_ud: r2(pa.precio_ud),
    coste: r2(pa.coste), venta: r2(pa.venta), margen_pct_coste: pa.margen_pct_coste ?? undefined, kg_ud: pa.kg_ud || undefined,
    sin_precio: pa.sin_precio || undefined, origen: pa.origen || 'a mano', confianza: pa.confianza || undefined,
    nota_agente: pa.agente_nota || undefined, fuente: pa.fuente || undefined, revisada: pa.revisada,
    cambios_de_persona: pa.cambios_persona || undefined, plantilla: pa.plantilla || undefined,
    controles: pa.control?.length ? pa.control.map((c) => `[${c.gravedad}] ${c.texto}${c.propuesta ? ` → ${c.propuesta}` : ''}`) : undefined,
    observaciones: pa.observaciones?.filter((o) => o.estado === 'abierta').map((o) => ({ id: o.id, de: o.agente || o.usuario, para: o.para, gravedad: o.gravedad, texto: o.texto, propuesta: o.propuesta || undefined, vuelta: o.vuelta })) || undefined,
    aviso_texto: pa.texto_material ? `el texto dice ${pa.texto_material.dice.join(', ')} y las piezas son de ${pa.texto_material.es}` : undefined,
    texto: conLineas ? pa.texto || undefined : undefined,
    lineas: conLineas ? pa.lineas.map(lineaCorta) : undefined,
  });
  async function leerPresupuesto(ctx, id, partidaId = null, todas = false) {
    const p = await get(ctx, `/api/p2/presupuestos/${id}`);
    return {
      id: p.id, codigo: p.codigo, titulo: p.titulo, estado: p.estado, cliente: p.cliente_nombre || p.cliente || null, obra: p.obra || null,
      margenes_objetivo_pct: p.margenes, coste: r2(p.coste), venta: r2(p.venta), margen_pct_coste: p.margen_pct_coste ?? null,
      capitulos: p.capitulos.map((c) => ({ id: c.id, codigo: c.codigo, nombre: c.nombre,
        partidas: c.partidas.filter((pa) => !partidaId || pa.id === partidaId).map((pa) => partidaCorta(pa, todas || pa.id === partidaId)) }))
        .filter((c) => !partidaId || c.partidas.length),
    };
  }
  async function banco(ctx) { return get(ctx, '/api/p2/banco'); }
  async function plantillaPorCodigo(ctx, codigo, { borradores = false } = {}) {
    const cod = String(codigo || '').trim().toUpperCase();
    const c = (await banco(ctx)).find((x) => String(x.codigo || '').toUpperCase() === cod);
    if (!c) throw fallo(404, `No hay ninguna plantilla «${codigo}» en el banco: búscala con banco_buscar`);
    if (c.estado === 'borrador' && !borradores && ctx.agente !== 'proyectista') throw fallo(409, `La plantilla ${c.codigo} está en BORRADOR (la hizo el Proyectista) y Pablo aún no la ha aprobado: no se usa en presupuestos. Déjalo en la nota.`);
    return c;
  }
  async function presupuestoDePartida(ctx, partidaId) {
    const r = await get(ctx, '/api/p2/presupuestos');
    for (const p of r) {
      const d = await get(ctx, `/api/p2/presupuestos/${p.id}`);
      if (d.capitulos.some((c) => c.partidas.some((pa) => pa.id === partidaId))) return d;
    }
    throw fallo(404, `No encuentro la partida ${partidaId}`);
  }

  /* ---------------- lectura ---------------- */
  lee({
    nombre: 'presupuestos_v2_buscar',
    descripcion: 'Presupuestos v2 (los que componen los agentes): código, título, cliente, obra, estado. Para trabajar en uno, usa su id con presupuesto_v2_leer.',
    entrada: { texto: { type: 'string', description: 'Filtra por código, título, cliente u obra' } },
    async run(ctx, a) {
      const r = await get(ctx, '/api/p2/presupuestos');
      return cortar(r.filter((p) => [p.codigo, p.titulo, p.cliente, p.obra].some((x) => norm(x).includes(norm(a.texto || ''))))
        .map((p) => ({ id: p.id, codigo: p.codigo, titulo: p.titulo, cliente: p.cliente, obra: p.obra, estado: p.estado, capitulos: p.capitulos })));
    },
  });
  lee({
    nombre: 'presupuesto_v2_leer',
    descripcion: 'Un presupuesto v2: capítulos y partidas con medición, precio unitario, coste, venta, margen, origen (a mano o qué agente), confianza y si está revisada. Con partida_id (o lineas=true) trae la descomposición: líneas con cantidad, fórmula, medidas de los compuestos, precio y de dónde sale.',
    entrada: { presupuesto_id: { type: 'number' }, partida_id: { type: 'number', description: 'Solo esta partida, con sus líneas' }, lineas: { type: 'boolean', description: 'Todas las partidas con sus líneas (largo)' } },
    requeridos: ['presupuesto_id'],
    async run(ctx, a) { return leerPresupuesto(ctx, a.presupuesto_id, a.partida_id || null, !!a.lineas); },
  });
  lee({
    nombre: 'banco_buscar',
    descripcion: 'Plantillas del banco (tipologías: barandillas, puertas, acabados ACB-*, motorizaciones MOT-*, suplementos): código, nombre, unidad, precio con sus medidas de serie y las MEDIDAS que se pueden cambiar (altura, separación…). Elige siempre una plantilla de aquí antes de componer a mano.',
    entrada: { texto: { type: 'string', description: 'Palabras del nombre o el código (barandilla, puerta corredera, ACB-PINT…)' }, familia: { type: 'string', description: 'Barandillas, Puertas, Acabados y tratamientos, Automatismos…' },
      borradores: { type: 'boolean', description: 'Incluir también las plantillas en borrador del Proyectista (sin aprobar)' } },
    async run(ctx, a) {
      const palabras = norm(a.texto || '').split(/\s+/).filter(Boolean);
      const r = (await banco(ctx)).filter((c) => c.activo !== false && (c.estado !== 'borrador' || a.borradores))
        .filter((c) => !a.familia || norm(c.familia).includes(norm(a.familia)))
        .filter((c) => palabras.every((w) => norm(`${c.codigo} ${c.resumen} ${c.familia}`).includes(w)));
      return cortar(r.map((c) => ({ codigo: c.codigo, nombre: c.resumen, familia: c.familia, unidad: c.unidad, precio: r2(c.precio), kg: c.kg || undefined,
        ...(c.estado === 'borrador' ? { borrador: true } : {}),
        medidas: (c.parametros || []).map((p) => `${p.clave} (${p.nombre}) = ${p.valor} ${p.unidad || ''}`.trim()),
        sin_precio: c.sin_precio || undefined, notas: c.notas ? String(c.notas).slice(0, 300) : undefined })));
    },
  });
  lee({
    nombre: 'banco_ver',
    descripcion: 'La descomposición de una plantilla del banco: sus piezas (pasamanos, montante…), cantidades, fórmulas, medidas de serie y precios. Úsala para saber qué pieza cambiar o si encaja con lo pedido.',
    entrada: { codigo: { type: 'string', description: 'Código de la plantilla (BAR-BARROTILLO, PUE-CORREDERA…)' } },
    requeridos: ['codigo'],
    async run(ctx, a) {
      const c = await plantillaPorCodigo(ctx, a.codigo, { borradores: true });
      const d = await get(ctx, `/api/p2/banco/${c.id}`);
      return { codigo: d.codigo, nombre: d.resumen, unidad: d.unidad, precio: r2(d.precio), kg: d.kg, texto: d.texto, notas: d.notas,
        medidas: d.parametros || [], lineas: d.lineas.map(lineaCorta) };
    },
  });
  lee({
    nombre: 'conceptos_buscar',
    descripcion: 'Busca artículos de la lista de materiales, categorías de la tarifa (mano de obra, maquinaria) y plantillas, con su precio y su unidad de medir (perfiles y tubos en ml, chapas en m2, tornillería en ud): la línea va en ESA unidad. Para cambiar una pieza (tubo 50×50 inox) o añadir algo que la plantilla no lleva.',
    entrada: { texto: { type: 'string', description: 'Lo que buscas: «tubo 50x50x2 inox 316», «oficial», «anclaje químico»' } },
    requeridos: ['texto'],
    async run(ctx, a) {
      const r = await get(ctx, `/api/p2/conceptos?q=${encodeURIComponent(a.texto)}`);
      return cortar(r.map((c) => ({ tipo: c.tipo, catalogo_id: c.catalogo_id, tarifa_id: c.tarifa_id, codigo: c.codigo, concepto: c.resumen, unidad: c.unidad,
        precio: r2(c.precio), kg_unidad: c.kg_unidad || undefined, equivale_a: c.equivale_a || undefined })), 20);
    },
  });
  lee({
    nombre: 'presupuesto_v2_historial',
    descripcion: 'Quién ha hecho qué en un presupuesto v2 (persona o agente) y cuándo. Con partida_id, solo esa partida. Sirve para ver qué corrigió Pablo encima de lo que hizo un agente.',
    entrada: { presupuesto_id: { type: 'number' }, partida_id: { type: 'number' } },
    requeridos: ['presupuesto_id'],
    async run(ctx, a) {
      const r = await get(ctx, `/api/p2/presupuestos/${a.presupuesto_id}/historial${a.partida_id ? `?partida=${a.partida_id}` : ''}`);
      return cortar(r.map((h) => ({ cuando: h.creado, quien: h.agente ? `agente ${h.agente}` : h.usuario, partida_id: h.partida_id, accion: h.accion, detalle: h.detalle })), 60);
    },
  });

  /* ---------------- borradores ---------------- */
  borrador({
    nombre: 'presupuesto_v2_crear',
    descripcion: 'Crea un presupuesto v2 vacío en preparación (borrador). Cliente y obra por id (clientes_buscar, obras_buscar); si no existen, déjalo sin ellos y dilo.',
    entrada: { titulo: { type: 'string' }, cliente_id: { type: 'number' }, obra_id: { type: 'number' }, capitulo: { type: 'string', description: 'Nombre del primer capítulo (opcional)' } },
    requeridos: ['titulo'],
    async run(ctx, a) {
      const p = await escribirBorrador(ctx, 'POST', '/api/p2/presupuestos', { titulo: a.titulo, cliente_id: a.cliente_id, obra_id: a.obra_id });
      if (a.capitulo) await escribirBorrador(ctx, 'POST', `/api/p2/presupuestos/${p.id}/capitulos`, { nombre: a.capitulo });
      return leerPresupuesto(ctx, p.id);
    },
  });
  borrador({
    nombre: 'capitulo_v2_crear',
    descripcion: 'Añade un capítulo a un presupuesto v2 en preparación.',
    entrada: { presupuesto_id: { type: 'number' }, nombre: { type: 'string' } },
    requeridos: ['presupuesto_id', 'nombre'],
    async run(ctx, a) {
      await escribirBorrador(ctx, 'POST', `/api/p2/presupuestos/${a.presupuesto_id}/capitulos`, { nombre: a.nombre });
      return leerPresupuesto(ctx, a.presupuesto_id);
    },
  });
  borrador({
    nombre: 'partida_v2_componer',
    descripcion: 'DESPIECE: crea y compone una partida de una vez desde una plantilla del banco. Pasos: 1) banco_buscar para elegir la tipología; 2) esta herramienta con la plantilla, sus medidas (las que difieran de las de serie), el material de destino si no es el de la plantilla y los extras (acabado distinto, motorización, suplemento de escalera). El precio lo calcula Planéalo: nunca lo inventes. Deja siempre confianza y una nota con lo que has supuesto y lo que falta. Devuelve la partida compuesta con su precio y avisos.',
    entrada: {
      capitulo_id: { type: 'number', description: 'Capítulo donde se crea la partida nueva' },
      partida_id: { type: 'number', description: 'En vez de crear una partida: componer dentro de esta partida que ya existe (vacía). Si ya tiene líneas, o rehacer=true para empezar de cero, o mejor corrígela con linea_v2_cambiar / partida_v2_pasar_a' },
      rehacer: { type: 'boolean', description: 'Con partida_id: quitar antes todas sus líneas y componerla de nuevo' },
      resumen: { type: 'string', description: 'Nombre de la partida con el material (p. ej. «Barandilla de barrotillo vertical de acero inoxidable AISI 316L en terraza»)' },
      unidad: { type: 'string', description: 'ml, ud, m2, kg… (la de la plantilla)' },
      medicion: { type: 'number', description: 'Cantidad total de la partida (23 ml, 2 ud…)' },
      texto: { type: 'string', description: 'Texto para el cliente (opcional; si no, el de la plantilla)' },
      plantilla: { type: 'string', description: 'Código de la plantilla del banco (BAR-BARROTILLO, PUE-CORREDERA…). Sin plantilla, la partida queda vacía para añadir líneas.' },
      medidas: { type: 'string', description: 'Solo las que cambian: «altura=0,95; sep_barrotes=0,12»' },
      pasar_a: { type: 'string', description: 'Material de destino si no es el de la plantilla: s235, galvanizado, inox304 (pintado), inox316 (pulido) o inox316p (316 pintado, lacado marino)' },
      extras: { type: 'string', description: 'Otras plantillas en la misma partida, separadas por ; con su cantidad por unidad: «BAR-SUP-ESC=1; MOT-CORREDERA=1»' },
      confianza: { type: 'string', description: 'alta, media o baja' },
      nota: { type: 'string', description: 'Qué has supuesto, qué falta o qué hay que confirmar con Pablo' },
      fuente: { type: 'string', description: 'De dónde sale: documento y página, o «encargo escrito»' },
    },
    requeridos: ['resumen'],
    async run(ctx, a) {
      if (!a.capitulo_id && !a.partida_id) throw fallo(400, 'Di dónde: capitulo_id (partida nueva) o partida_id (una que ya existe)');
      if (!a.partida_id && !(a.medicion > 0)) throw fallo(400, 'Falta la medición de la partida nueva');
      if (a.pasar_a && !DESTINOS.includes(a.pasar_a)) throw fallo(400, `pasar_a debe ser ${DESTINOS.join(', ')}`);
      const med = medidasDe(a.medidas);
      const pl = a.plantilla ? await plantillaPorCodigo(ctx, a.plantilla) : null;
      const desconocidas = pl ? Object.keys(med).filter((k) => !(pl.parametros || []).some((p) => p.clave === k)) : Object.keys(med);
      if (desconocidas.length) throw fallo(400, `La plantilla ${pl?.codigo || '(ninguna)'} no tiene las medidas ${desconocidas.join(', ')}. Tiene: ${(pl?.parametros || []).map((p) => p.clave).join(', ') || 'ninguna'}`);
      const extras = [];
      for (const e of String(a.extras || '').split(';').map((x) => x.trim()).filter(Boolean)) {
        const [cod, cant] = e.split('=').map((x) => x.trim());
        extras.push({ c: await plantillaPorCodigo(ctx, cod), cant: cant ? Number(cant.replace(',', '.')) : 1 });
      }
      let pid; let presId;
      if (a.partida_id) {
        // una partida que ya existe: se compone dentro; nombre, texto y medición solo si faltan o se dan
        const d = await presupuestoDePartida(ctx, a.partida_id);
        presId = d.id;
        const pa = d.capitulos.flatMap((c) => c.partidas).find((x) => x.id === a.partida_id);
        pid = a.partida_id;
        // componer encima de lo que ya hay duplicaría la barandilla: o se rehace, o se corrige línea a línea
        const { capitulos: [cap] } = await leerPresupuesto(ctx, presId, pid);
        const lineas = cap?.partidas?.[0]?.lineas || [];
        if (lineas.length && pl) {
          if (!a.rehacer) throw fallo(409, `La partida ${pa.codigo} ya tiene ${lineas.length} línea(s). Para corregirla usa linea_v2_cambiar (medidas, material, acabado) o partida_v2_pasar_a; para empezar de cero, repite con rehacer=true.`);
          for (const l of lineas) await escribirBorrador(ctx, 'DELETE', `/api/p2/lineas/${l.id}`);
        }
        await escribirBorrador(ctx, 'PUT', `/api/p2/partidas/${pid}`, { resumen: a.resumen, unidad: a.unidad || pa.unidad || pl?.unidad || 'ud',
          ...(a.texto || (!pa.texto && pl?.texto) ? { texto: a.texto || pl.texto } : {}) });
        if (a.medicion > 0 && !(pa.medicion > 0)) await escribirBorrador(ctx, 'POST', `/api/p2/partidas/${pid}/mediciones`, { uds: a.medicion, comentario: a.fuente ? `según ${a.fuente}`.slice(0, 300) : null });
      } else {
        const r = await escribirBorrador(ctx, 'POST', `/api/p2/capitulos/${a.capitulo_id}/partidas`,
          { resumen: a.resumen, unidad: a.unidad || pl?.unidad || 'ud', texto: a.texto || pl?.texto || null, plantilla_id: pl?.id || null });
        pid = r.partida_nueva; presId = r.id;
        await escribirBorrador(ctx, 'POST', `/api/p2/partidas/${pid}/mediciones`, { uds: a.medicion, comentario: a.fuente ? `según ${a.fuente}`.slice(0, 300) : null });
      }
      const avisos = [];
      if (pl) {
        const l = await escribirBorrador(ctx, 'POST', `/api/p2/partidas/${pid}/lineas`, { tipo: 'compuesto', compuesto_ref_id: pl.id, rendimiento: 1 });
        if (Object.keys(med).length) await escribirBorrador(ctx, 'PUT', `/api/p2/lineas/${l.linea_nueva}`, { param_valores: med });
      }
      for (const x of extras) await escribirBorrador(ctx, 'POST', `/api/p2/partidas/${pid}/lineas`, { tipo: 'compuesto', compuesto_ref_id: x.c.id, rendimiento: x.cant });
      if (a.pasar_a) {
        const pr = await escribirBorrador(ctx, 'POST', `/api/p2/partidas/${pid}/pasar-a`, { destino: a.pasar_a });
        for (const s of pr.hecho?.sin_equivalente || []) avisos.push(`Sin equivalente en ${a.pasar_a}: ${s.resumen}`);
        for (const c of pr.hecho?.cambios || []) if (c.aviso) avisos.push(`${c.a}: ${c.aviso}`);
      }
      await escribirBorrador(ctx, 'PUT', `/api/p2/partidas/${pid}`, { origen: true, confianza: a.confianza || 'media', agente_nota: a.nota || null, fuente: a.fuente || null });
      const p = await leerPresupuesto(ctx, presId, pid);
      const pa = p.capitulos[0]?.partidas[0];
      if (pa?.sin_precio) avisos.push(`${pa.sin_precio} línea(s) sin precio: el total no las incluye`);
      return { partida: pa, avisos };
    },
  });
  async function presupuestoIdDeCapitulo(ctx, capituloId) {
    const r = await get(ctx, '/api/p2/presupuestos');
    for (const p of r) {
      const d = await get(ctx, `/api/p2/presupuestos/${p.id}`);
      if (d.capitulos.some((c) => c.id === capituloId)) return d.id;
    }
    throw fallo(404, `No encuentro el capítulo ${capituloId}`);
  }
  borrador({
    nombre: 'partida_v2_pasar_a',
    descripcion: 'Pasa toda una partida a otro material (s235, galvanizado, inox304, inox316 pulido o inox316p pintado): cambia cada pieza por la misma forma y medida, la soldadura, la capacidad y el acabado, y el material en el nombre y el texto. Devuelve qué cambió y qué no tiene equivalente.',
    entrada: { partida_id: { type: 'number' }, destino: { type: 'string', description: 's235, galvanizado, inox304 (pintado), inox316 (pulido) o inox316p (316 pintado, lacado marino)' } },
    requeridos: ['partida_id', 'destino'],
    async run(ctx, a) {
      if (!DESTINOS.includes(a.destino)) throw fallo(400, `destino debe ser ${DESTINOS.join(', ')}`);
      const r = await escribirBorrador(ctx, 'POST', `/api/p2/partidas/${a.partida_id}/pasar-a`, { destino: a.destino });
      return { cambios: r.hecho.cambios.map((c) => `${c.de} → ${c.a}${c.aviso ? ` (${c.aviso})` : ''}`), quitadas: r.hecho.quitar.map((q) => q.resumen),
        anadidas: r.hecho.anadir.map((x) => x.resumen), sin_equivalente: r.hecho.sin_equivalente.map((s) => s.resumen), textos: r.textos };
    },
  });
  borrador({
    nombre: 'linea_v2_cambiar',
    descripcion: 'Cambia una línea de una partida: su material (por catalogo_id de conceptos_buscar; conserva la cantidad), un compuesto por otro del banco (codigo: ACB-PINT-C3 → ACB-PINT-C5, conserva la cantidad automática), su cantidad (número, fórmula que empiece por =, o «superficie»/«peso» para un acabado que se calcula de las piezas de al lado) o las medidas de un compuesto («altura=0,95»). Para cambiar piezas de un compuesto cerrado, ábrelo antes con abrir=true. Nunca pone precios.',
    entrada: { linea_id: { type: 'number' }, catalogo_id: { type: 'number', description: 'Material nuevo (de conceptos_buscar)' },
      codigo: { type: 'string', description: 'Plantilla del banco que sustituye a este compuesto (otro acabado, otro motor…)' },
      cantidad: { type: 'string', description: 'Número o fórmula «=altura / sep_montantes»' }, medidas: { type: 'string', description: 'Medidas de un compuesto: «altura=0,95; sep_barrotes=0,12»' },
      abrir: { type: 'boolean', description: 'Abrir un compuesto cerrado para poder cambiar sus piezas' }, pieza: { type: 'string', description: 'Nombre de la pieza: Montante, Pasamanos…' } },
    requeridos: ['linea_id'],
    async run(ctx, a) {
      const b = {};
      if (a.catalogo_id) b.catalogo_id = a.catalogo_id;
      if (a.codigo) b.compuesto_ref_id = (await plantillaPorCodigo(ctx, a.codigo)).id;
      if (a.cantidad != null) {
        if (['superficie', 'peso'].includes(String(a.cantidad).trim())) b.rend_auto = String(a.cantidad).trim();
        else b.rendimiento = /^\s*=/.test(a.cantidad) ? a.cantidad.trim() : Number(String(a.cantidad).replace(',', '.'));
      }
      if (a.medidas) b.param_valores = medidasDe(a.medidas);
      if (a.abrir) b.abierto = true;
      if (a.pieza) b.pieza = a.pieza;
      if (!Object.keys(b).length) throw fallo(400, 'No cambia nada');
      const p = await escribirBorrador(ctx, 'PUT', `/api/p2/lineas/${a.linea_id}`, b);
      for (const c of p.capitulos || []) for (const pa of c.partidas) {
        const busca = (ls) => ls.some((l) => l.id === a.linea_id || busca(l.hijos || []));
        if (busca(pa.lineas)) return { partida: partidaCorta(pa, true) };
      }
      return { ok: true };
    },
  });
  borrador({
    nombre: 'linea_v2_anadir',
    descripcion: 'Añade una línea a una partida: una plantilla del banco (codigo), un material (catalogo_id) o una categoría de la tarifa (tarifa_id), con su cantidad por unidad de partida. Para lo que la plantilla no trae (un anclaje distinto, horas extra justificadas). Un acabado (ACB-*) con cantidad «superficie» o «peso» se calcula solo de las piezas de su lista: ponlo dentro del compuesto abierto (padre_id). Nunca pone precios.',
    entrada: { partida_id: { type: 'number' }, codigo: { type: 'string', description: 'Código de plantilla del banco' }, catalogo_id: { type: 'number' }, tarifa_id: { type: 'number' },
      padre_id: { type: 'number', description: 'Id del compuesto abierto dentro del que va (para acabados por superficie)' },
      cantidad: { type: 'string', description: 'Número, fórmula «=…», o superficie/peso para un acabado' }, unidad: { type: 'string' }, pieza: { type: 'string' }, nota: { type: 'string', description: 'Por qué se añade (va detrás del concepto)' } },
    requeridos: ['partida_id', 'cantidad'],
    async run(ctx, a) {
      let b;
      if (a.codigo) b = { tipo: 'compuesto', compuesto_ref_id: (await plantillaPorCodigo(ctx, a.codigo)).id };
      else if (a.catalogo_id) b = { tipo: 'material', catalogo_id: a.catalogo_id, unidad: a.unidad };
      else if (a.tarifa_id) b = { tipo: 'mano_obra', tarifa_id: a.tarifa_id, unidad: 'h' };
      else throw fallo(400, 'Di qué añadir: codigo, catalogo_id o tarifa_id');
      const formula = /^\s*=/.test(a.cantidad);
      const auto = ['superficie', 'peso'].includes(String(a.cantidad).trim()) ? String(a.cantidad).trim() : null;
      b.rendimiento = formula || auto ? 1 : Number(String(a.cantidad).replace(',', '.'));
      if (a.padre_id) b.padre_id = a.padre_id;
      const r = await escribirBorrador(ctx, 'POST', `/api/p2/partidas/${a.partida_id}/lineas`, b);
      const extra = {};
      if (formula) extra.rendimiento = a.cantidad.trim();
      if (auto) extra.rend_auto = auto;
      if (a.pieza) extra.pieza = a.pieza;
      if (Object.keys(extra).length) await escribirBorrador(ctx, 'PUT', `/api/p2/lineas/${r.linea_nueva}`, extra);
      if (a.nota) {
        const d = await get(ctx, `/api/p2/presupuestos/${r.id}`);
        for (const c of d.capitulos) for (const pa of c.partidas) for (const l of pa.lineas) if (l.id === r.linea_nueva) await escribirBorrador(ctx, 'PUT', `/api/p2/lineas/${l.id}`, { resumen: `${l.resumen} · ${a.nota}`.slice(0, 300) });
      }
      return leerPresupuesto(ctx, r.id, a.partida_id);
    },
  });
  borrador({
    nombre: 'linea_v2_quitar',
    descripcion: 'Quita una línea de una partida (de un presupuesto en preparación). Di en la nota de la partida por qué.',
    entrada: { linea_id: { type: 'number' } },
    requeridos: ['linea_id'],
    async run(ctx, a) { await escribirBorrador(ctx, 'DELETE', `/api/p2/lineas/${a.linea_id}`); return { ok: true }; },
  });
  borrador({
    nombre: 'partida_v2_marcar',
    descripcion: 'Deja en una partida la confianza (alta, media, baja), la nota del agente (qué supuso, qué falta, qué observa) y de dónde sale. El Interventor la usa para dejar sus observaciones. No la marca como revisada: eso solo lo hace una persona.',
    entrada: { partida_id: { type: 'number' }, confianza: { type: 'string' }, nota: { type: 'string' }, fuente: { type: 'string' }, resumen: { type: 'string', description: 'Nombre nuevo de la partida (opcional)' }, texto: { type: 'string', description: 'Texto para el cliente nuevo (opcional)' },
      accion: ACCION, accion_dato: ACCION_DATO },
    requeridos: ['partida_id'],
    async run(ctx, a) {
      const b = { origen: true };
      if (a.accion) { b.siguiente = a.accion; b.siguiente_dato = a.accion_dato; }
      if (a.confianza) b.confianza = a.confianza;
      if (a.nota != null) b.agente_nota = a.nota;
      if (a.fuente != null) b.fuente = a.fuente;
      if (a.resumen) b.resumen = a.resumen;
      if (a.texto) b.texto = a.texto;
      const p = await escribirBorrador(ctx, 'PUT', `/api/p2/partidas/${a.partida_id}`, b);
      for (const c of p.capitulos) for (const pa of c.partidas) if (pa.id === a.partida_id) return { partida: partidaCorta(pa, false) };
      return { ok: true };
    },
  });
  /* ---------------- Interventor ---------------- */
  lee({
    nombre: 'presupuesto_v2_controlar',
    descripcion: 'INTERVENTOR: los controles del sistema de cada partida (margen por debajo del 10 %, desviación de más del 10 % frente a lo habitual de la misma plantilla, horas por debajo de la regla de barandillas, líneas sin precio, fórmulas con error, texto que no cuadra con el material, sin acabado o sin anclajes, CTE) y las observaciones abiertas. Úsalo antes de juzgar: estos números los calcula Planéalo. Después añade tu criterio con observacion_v2_crear.',
    entrada: { presupuesto_id: { type: 'number' } },
    requeridos: ['presupuesto_id'],
    async run(ctx, a) {
      const p = await get(ctx, `/api/p2/presupuestos/${a.presupuesto_id}`);
      return { presupuesto: p.codigo, coste: r2(p.coste), venta: r2(p.venta), margen_pct_coste: p.margen_pct_coste, umbrales: { margen_min_pct: 10, desviacion_pct: 10, horas_barandilla_ml: 5 },
        partidas: p.capitulos.flatMap((c) => c.partidas.map((pa) => ({ id: pa.id, codigo: pa.codigo, resumen: pa.resumen, plantilla: pa.plantilla, unidad: pa.unidad, medicion: pa.medicion,
          coste_ud: r2(pa.precio_ud), venta_ud: r2(pa.venta_ud), margen_pct_coste: pa.margen_pct_coste, origen: pa.origen || 'a mano', revisada: pa.revisada,
          controles: pa.control.map((x) => ({ gravedad: x.gravedad, texto: x.texto, propuesta: x.propuesta })),
          observaciones_abiertas: pa.observaciones.filter((o) => o.estado === 'abierta').map((o) => ({ id: o.id, de: o.agente || o.usuario, para: o.para, texto: o.texto, propuesta: o.propuesta, vuelta: o.vuelta })) }))) };
    },
  });
  borrador({
    nombre: 'observacion_v2_crear',
    descripcion: 'INTERVENTOR: deja una observación en una partida (o en el presupuesto entero, sin partida_id): qué falla, gravedad (error, aviso, info), qué propones y para quién (aparejador: que reordene a Despiece; despiece: un arreglo directo; pablo: una decisión de negocio o falta información). Una observación por problema. No cambia nada de la partida. Máximo 2 vueltas por partida: en la tercera, para=pablo.',
    entrada: { presupuesto_id: { type: 'number' }, partida_id: { type: 'number' }, gravedad: { type: 'string', description: 'error, aviso o info' },
      texto: { type: 'string', description: 'Qué falla, con su número (p. ej. «Pintura C3 en primera línea de mar: debería ser C5»)' },
      propuesta: { type: 'string', description: 'Qué harías' }, para: { type: 'string', description: 'aparejador, despiece o pablo' }, vuelta: { type: 'number', description: '1 o 2' },
      accion: ACCION, accion_dato: ACCION_DATO },
    requeridos: ['presupuesto_id', 'texto'],
    async run(ctx, a) {
      const p = await escribirBorrador(ctx, 'POST', `/api/p2/presupuestos/${a.presupuesto_id}/observaciones`,
        { partida_id: a.partida_id, gravedad: a.gravedad, texto: a.texto, propuesta: a.propuesta, para: a.para, vuelta: a.vuelta, accion: a.accion, accion_dato: a.accion_dato });
      return { ok: true, avisos_abiertos: p.avisos_control };
    },
  });
  borrador({
    nombre: 'observacion_v2_resolver',
    descripcion: 'APAREJADOR o DESPIECE: cierra una observación del Interventor después de arreglar la partida (estado=resuelta, con respuesta de qué se hizo), la descarta razonando por qué (descartada), o la pasa a Pablo (para=pablo, estado=abierta) si es una decisión suya.',
    entrada: { observacion_id: { type: 'number' }, estado: { type: 'string', description: 'resuelta, descartada o abierta' }, respuesta: { type: 'string' }, para: { type: 'string', description: 'pablo, para pasársela' } },
    requeridos: ['observacion_id', 'estado'],
    async run(ctx, a) {
      const p = await escribirBorrador(ctx, 'PUT', `/api/p2/observaciones/${a.observacion_id}`, { estado: a.estado, respuesta: a.respuesta, para: a.para });
      return { ok: true, avisos_abiertos: p.avisos_control };
    },
  });
  // el Aparejador manda recomponer una partida a Despiece (otro modelo, en Planéalo); solo en la app, no por MCP
  herramienta({
    nombre: 'despiece_ordenar', grupo: GRUPO, permiso: 'presupuestos', riesgo: 'borrador', canales: ['app'],
    descripcion: 'APAREJADOR: ordena a Despiece recomponer una partida con una orden concreta (qué cambiar: material, acabado, medidas, suplemento, anclaje…). Despiece la recompone ahí mismo y devuelve su resumen. Con rehacer=true vacía antes la partida. Una recomposición por partida y vuelta.',
    entrada: { partida_id: { type: 'number' }, orden: { type: 'string', description: 'Qué tiene que hacer Despiece, concreto' }, rehacer: { type: 'boolean' }, agente: AGENTE },
    requeridos: ['partida_id', 'orden'],
    async run(ctx, a) {
      const r = await require('./agentes-p2').despiecePartida(ctx.usuario, a.partida_id, a.orden, { rehacer: !!a.rehacer });
      if (r.error) throw fallo(502, `Despiece no ha podido: ${r.error}`);
      return { resumen_de_despiece: r.resumen };
    },
  });

  /* ---------- Chat del presupuesto: mediciones y copia de trabajo de una plantilla ---------- */
  borrador({
    nombre: 'medicion_v2_poner',
    descripcion: 'APAREJADOR: pone la medición de una partida, sustituyendo las líneas de medición que tenga. Una línea por tramo, zona o planta (comentario = dónde), con uds y, si hace falta, largo, ancho y alto (se multiplican). Para un número suelto: una línea con uds. No toca la descomposición.',
    entrada: { presupuesto_id: { type: 'number' }, partida_id: { type: 'number' },
      lineas: { type: 'string', maxLength: 6000, description: 'JSON: [{"comentario":"Planta baja","uds":45},{"comentario":"Tramo 1","uds":1,"largo":12.5}]' }, agente: AGENTE },
    requeridos: ['presupuesto_id', 'partida_id', 'lineas'],
    async run(ctx, a) {
      let ls = a.lineas;
      if (typeof ls === 'string') { try { ls = JSON.parse(ls); } catch (e) { throw fallo(400, `lineas no es JSON válido: ${e.message}`); } }
      if (!Array.isArray(ls) || !ls.length || ls.length > 60) throw fallo(400, 'lineas: entre 1 y 60 líneas');
      const d = await get(ctx, `/api/p2/presupuestos/${a.presupuesto_id}`);
      let pa = null; for (const c of d.capitulos) for (const x of c.partidas) if (x.id === a.partida_id) pa = x;
      if (!pa) throw fallo(404, 'Esa partida no está en ese presupuesto');
      const n = (v) => (v == null || v === '' ? null : Number(String(v).replace(',', '.')));
      for (const m of pa.mediciones || []) await escribirBorrador(ctx, 'DELETE', `/api/p2/mediciones/${m.id}`);
      for (const l of ls) {
        await escribirBorrador(ctx, 'POST', `/api/p2/partidas/${a.partida_id}/mediciones`,
          { comentario: l.comentario ? String(l.comentario).slice(0, 200) : null, uds: n(l.uds) ?? 1, largo: n(l.largo), ancho: n(l.ancho), alto: n(l.alto), kg: n(l.kg) });
      }
      return leerPresupuesto(ctx, a.presupuesto_id, a.partida_id);
    },
  });
  herramienta({
    nombre: 'plantilla_copia_trabajo', grupo: GRUPO, permiso: 'presupuestos', riesgo: 'borrador', canales: ['app'],
    descripcion: 'PROYECTISTA EN EL CHAT DEL PRESUPUESTO: para cambiar una plantilla del banco (también una aprobada) haz antes una COPIA DE TRABAJO con esta herramienta y cambia SOLO la copia (plantilla_linea_cambiar / _anadir / _quitar / plantilla_datos con el plantilla_id que devuelve). Pablo verá la diferencia con la original y decidirá si la aplica. Una plantilla por mensaje.',
    entrada: { codigo: { type: 'string', description: 'Código de la plantilla que quieres cambiar' }, agente: AGENTE },
    requeridos: ['codigo'],
    async run(ctx, a) {
      sesion(ctx);
      const c = await plantillaPorCodigo(ctx, a.codigo, { borradores: true });
      const r = await escribirBorrador(ctx, 'POST', `/api/p2/banco/${c.id}/copia-chat`, {});
      return { ...(await verPlantilla(ctx, r.id)), aviso: `Copia de trabajo de ${c.codigo}: cambia esta (plantilla_id ${r.id}), no la original.` };
    },
  });

  /* ---------- PROYECTISTA: diseña plantillas nuevas para el banco ----------
     Investiga (web_investigar), mira lo que hay (banco, lista de materiales, tarifa), crea la plantilla en BORRADOR,
     la prueba con varias medidas y propone los artículos que faltan. Pablo la aprueba; hasta entonces nadie la usa. */
  const FORMATO = [
    'Formato de la plantilla (objeto JSON):',
    '{ "codigo": "ESC-ZANCAS" (MAYÚSCULAS, prefijo de familia: BAR- PUE- ESC- EST- PER- CUB- REJ-…), "familia": "Escaleras", "unidad": "ud|ml|m2|kg",',
    '  "resumen": "nombre corto con el material", "texto": "texto para el cliente: qué es, perfiles y medidas, acabado, anclaje, norma",',
    '  "notas": "para quien presupuesta: cuándo usarla, qué medidas cambiar, límites, «requiere cálculo de técnico» si es estructural",',
    '  "nota_agente": "qué has supuesto y qué tiene que decidir Pablo", "fuentes": ["https://… (lo que has consultado)"],',
    '  "parametros": [ {"clave":"desnivel","nombre":"Altura a salvar","valor":2.8,"unidad":"m"},',
    '                  {"clave":"peldanos","nombre":"Nº de peldaños","valor":0,"unidad":"ud","formula":"arriba(desnivel / 0,175) - 1"} ],  // las calculadas, después de las que usan',
    '  "lineas": [',
    '    {"tipo":"material","buscar":"<nombre EXACTO de conceptos_buscar>","rendimiento":"=2 * (zanca + 0,2)","unidad":"ml","merma":0.06,"pieza":"Zanca","nota":"…"},',
    '    {"tipo":"mano_obra","buscar":"Oficial|Ayudante|Oficina técnica (de tarifa_oficios)","rendimiento":"=3 + 0,8 * peldanos","unidad":"h","capacidad":"Soldadura MIG/MAG (acero)","nota":"taller: …"},',
    '    {"tipo":"auxiliar","resumen":"Anclaje químico M12","rendimiento":8,"unidad":"ud","precio":2.8,"nota":"precio de referencia: fuente"},',
    '    {"tipo":"subcontrata","resumen":"Forro de madera","rendimiento":"=peldanos","unidad":"ud","precio":null},',
    '    {"tipo":"compuesto","buscar":"ACB-GALV","rendimiento":"peso"}, {"tipo":"compuesto","buscar":"ACB-PINT-C3","rendimiento":"superficie"},',
    '    {"tipo":"compuesto","buscar":"BAR-BARROTILLO","rendimiento":"=zanca * lados"} ] }',
    'Reglas: «rendimiento» es por UNIDAD de la plantilla: número, "=fórmula" con las medidas (+ − * / paréntesis, arriba(), abajo(), redondear(), raiz(); decimales con coma o punto) o "peso"/"superficie" para los acabados. La fórmula da la medida NETA y la merma se suma aparte.',
    'Materiales y oficios: SOLO con el nombre exacto de la lista (conceptos_buscar) o la tarifa (tarifa_oficios). Lo que no exista: articulo_proponer y, mientras, una línea auxiliar con precio de referencia citando la fuente en la nota. Nunca inventes el precio de un material de la lista: lo pone Planéalo.',
  ].join('\n');
  lee({
    nombre: 'tarifa_oficios',
    descripcion: 'PROYECTISTA: las categorías de mano de obra y maquinaria de la tarifa (con su €/h) y las capacidades (qué hay que saber hacer). Usa estos nombres exactos en las líneas mano_obra de una plantilla.',
    entrada: {},
    async run(ctx) {
      const d = await get(ctx, '/api/p2/mano-obra');
      return { categorias: d.categorias.map((c) => ({ nombre: c.nombre, unidad: c.unidad, coste: r2(c.coste) })), capacidades: d.capacidades.map((c) => c.nombre) };
    },
  });
  herramienta({
    nombre: 'web_investigar', grupo: GRUPO, permiso: 'presupuestos', canales: ['app'],
    descripcion: 'PROYECTISTA: busca en internet y devuelve un resumen con las páginas consultadas: normativa (CTE, UNE-EN, RD), fichas técnicas, catálogos de fabricantes, precios de referencia (generadordeprecios.info), formas de fabricar. Pregunta concreto y en español; una pregunta por llamada.',
    entrada: { pregunta: { type: 'string', maxLength: 1500, description: 'Qué quieres saber, concreto (p. ej. «CTE DB-SUA 1: huella y contrahuella mínimas en escaleras de uso general y restringido»)' } },
    requeridos: ['pregunta'],
    async run(ctx, a) {
      const cfg = await require('./agentes-p2').modeloDe('proyectista');
      const op = { buscar: true, pensarAlto: true, textoLibre: true, maxTokens: 6000, ms: 120000 };
      const sis = 'Eres el ayudante de investigación de un taller de cerrajería y carpintería metálica en Menorca (España). Busca en internet y responde con datos concretos (medidas, valores de la norma, perfiles, precios con su fecha), en español y en menos de 400 palabras. Cita al final las páginas de donde sale cada dato. Si no lo encuentras, dilo: no inventes.';
      const r = await require('./correo-ia').llamarIA(cfg, sis, a.pregunta, [], op);
      return { respuesta: String(r.texto || '').slice(0, 6000), paginas: op.webs || [], busquedas: op.busquedas || undefined,
        ...(op.busco === false ? { aviso: 'El modelo NO ha buscado en internet: lo que dice sale de su memoria; no lo cites como fuente.' } : {}),
        ...(op.sinBuscar ? { aviso: op.sinBuscar } : {}) };
    },
  });
  borrador({
    nombre: 'plantilla_v2_crear',
    descripcion: 'PROYECTISTA: crea (o rehace, con el mismo código) una plantilla del banco en BORRADOR. No se usa en presupuestos hasta que Pablo la aprueba. Nunca toca una plantilla aprobada: para variarla, otro código. Devuelve lo que no encontró (huecos) y el precio con las medidas de serie: corrige y vuelve a llamar hasta que no queden huecos.\n' + FORMATO,
    entrada: { plantilla: { type: 'string', maxLength: 60000, description: 'La plantilla entera en JSON (ver formato)' } },
    requeridos: ['plantilla'],
    async run(ctx, a) {
      let pl = a.plantilla;
      if (typeof pl === 'string') { try { pl = JSON.parse(pl); } catch (e) { throw fallo(400, `La plantilla no es JSON válido: ${e.message}`); } }
      if (!pl || typeof pl !== 'object' || Array.isArray(pl)) throw fallo(400, 'La plantilla debe ser un objeto JSON');
      if (!pl.codigo || !pl.resumen || !Array.isArray(pl.lineas) || !pl.lineas.length) throw fallo(400, 'La plantilla necesita codigo, resumen y lineas');
      pl.codigo = String(pl.codigo).trim().toUpperCase();
      const r = await escribirBorrador(ctx, 'POST', '/api/p2/banco/plantillas', { plantillas: [pl] });
      if (r.saltados?.includes(pl.codigo)) return { ok: false, huecos: r.huecos };
      const c = (await banco(ctx)).find((x) => x.codigo === pl.codigo);
      const p = c ? await escribirBorrador(ctx, 'POST', `/api/p2/banco/${c.id}/probar`, { casos: [{}] }) : null;
      const k = p?.casos?.[0];
      return { ok: true, codigo: pl.codigo, estado: 'borrador', creada: r.creados?.includes(pl.codigo), huecos: r.huecos?.length ? r.huecos : undefined,
        de_serie: k ? { medidas: k.medidas, precio: k.precio, kg: k.kg, horas_propias: k.horas, reparto: k.reparto, sin_precio: k.sin_precio,
          lineas: k.lineas.filter((l) => l.sin_precio || l.error_formula || !(l.cantidad > 0)).slice(0, 20) } : undefined };
    },
  });
  borrador({
    nombre: 'plantilla_v2_probar',
    descripcion: 'PROYECTISTA: calcula una plantilla con varias medidas (precio de coste, kg, horas propias, reparto material / mano de obra / subcontrata y líneas) para comprobar que escala bien y compararla con referencias.',
    entrada: { codigo: { type: 'string' }, casos: { type: 'string', maxLength: 1500, description: 'Juegos de medidas separados por |: «desnivel=1,5; ancho_paso=0,8 | desnivel=3,5». Vacío: las de serie.' } },
    requeridos: ['codigo'],
    async run(ctx, a) {
      const c = await plantillaPorCodigo(ctx, a.codigo, { borradores: true });
      const casos = String(a.casos || '').split('|').map((x) => x.trim()).filter(Boolean).slice(0, 6).map((x) => ({ medidas: medidasDe(x) }));
      const r = await escribirBorrador(ctx, 'POST', `/api/p2/banco/${c.id}/probar`, { casos: casos.length ? casos : [{}] });
      return { codigo: r.codigo, unidad: r.unidad, casos: r.casos.map((k) => ({ ...k, lineas: k.lineas.map((l) => `${l.concepto}: ${l.cantidad} ${l.unidad} = ${l.importe} €${l.sin_precio ? ' (SIN PRECIO)' : ''}${l.error_formula ? ` (ERROR: ${l.error_formula})` : ''}`) })) };
    },
  });
  borrador({
    nombre: 'articulo_proponer',
    descripcion: 'PROYECTISTA: propone dar de alta un artículo que falta en la lista de materiales (chapa, perfil, herraje…). ANTES busca con conceptos_buscar con varias formas de decirlo (también sale lo que «equivale a»): si ya existe, úsalo y no lo propongas. Si al proponerlo te dice que ya existe, usa el que te devuelve. Pablo lo revisa y lo da de alta, lo sustituye por uno de la lista o lo descarta. Pon el nombre como los de la lista («Chapa lagrimada 3/5 mm 1250×2500 galvanizada»), la unidad, un precio y peso de referencia si los tienes, y la fuente.',
    entrada: { nombre: { type: 'string' }, unidad: { type: 'string', description: 'ml, m2, ud, kg, barra…' }, precio_ref: { type: 'number', description: '€ por unidad, de referencia' },
      kg_unidad: { type: 'number' }, fuente: { type: 'string', description: 'URL o proveedor' }, motivo: { type: 'string', description: 'Para qué plantilla y por qué' }, plantilla: { type: 'string', description: 'Código de la plantilla que lo necesita' } },
    requeridos: ['nombre'],
    async run(ctx, a) {
      const r = await escribirBorrador(ctx, 'POST', '/api/p2/articulos-propuestos', a);
      if (r.ya_existe) return { ok: false, ya_existe: true, usa: { catalogo_id: r.catalogo_id, nombre: r.nombre, unidad: r.unidad }, aviso: r.aviso };
      return { ok: true, id: r.id, ya_estaba: r.ya_estaba || undefined, descartado: r.descartado || undefined, aviso: r.aviso || undefined,
        parecidos_en_lista: r.parecidos?.length ? r.parecidos.map((p) => p.nombre) : undefined };
    },
  });
  /* --- El Proyectista con Pablo dentro de una plantilla del banco (sesión abierta desde la plantilla) --- */
  const sesion = (ctx) => { if (!ctx.trabajo) throw fallo(403, 'Solo dentro de una sesión del Proyectista abierta desde la plantilla'); };
  const verPlantilla = async (ctx, id) => {
    const d = await get(ctx, `/api/p2/banco/${id}`);
    return { id: d.id, codigo: d.codigo, nombre: d.resumen, unidad: d.unidad, precio: r2(d.precio), kg: d.kg, medidas: d.parametros || [], lineas: d.lineas.map(lineaCorta) };
  };
  const cantidadDe = (c) => {
    const t = String(c ?? '').trim();
    if (['superficie', 'peso'].includes(t)) return { rend_auto: t };
    if (/^=/.test(t)) return { rendimiento: t };
    const n = Number(t.replace(',', '.')); if (!Number.isFinite(n)) throw fallo(400, `Cantidad «${c}» no válida: número, fórmula «=…», superficie o peso`);
    return { rendimiento: n };
  };
  herramienta({
    nombre: 'plantilla_linea_cambiar', grupo: GRUPO, permiso: 'presupuestos', riesgo: 'borrador', canales: ['app'],
    descripcion: 'PROYECTISTA CON PABLO: cambia una línea de la plantilla que estáis editando: material (catalogo_id), categoría de mano de obra (tarifa_id), compuesto por otro (codigo), cantidad por unidad (número, fórmula «=…» con las medidas, o superficie/peso), medidas de un compuesto, pieza o el concepto. Nunca precios. Devuelve la plantilla.',
    entrada: { plantilla_id: { type: 'number' }, linea_id: { type: 'number' }, catalogo_id: { type: 'number' }, tarifa_id: { type: 'number' }, codigo: { type: 'string' },
      cantidad: { type: 'string', description: 'Número, «=2 * largo», superficie o peso' }, medidas: { type: 'string', description: '«altura=1,1; sep_barrotes=0,1» (de un compuesto)' },
      pieza: { type: 'string' }, concepto: { type: 'string', description: 'Texto de la línea (solo si hay que aclararlo)' }, agente: AGENTE },
    requeridos: ['plantilla_id', 'linea_id'],
    async run(ctx, a) {
      sesion(ctx);
      const b = {};
      if (a.catalogo_id) b.catalogo_id = a.catalogo_id;
      if (a.tarifa_id) b.tarifa_id = a.tarifa_id;
      if (a.codigo) b.compuesto_ref_id = (await plantillaPorCodigo(ctx, a.codigo)).id;
      if (a.cantidad != null) Object.assign(b, cantidadDe(a.cantidad));
      if (a.medidas) b.param_valores = medidasDe(a.medidas);
      if (a.pieza) b.pieza = a.pieza;
      if (a.concepto) b.resumen = a.concepto;
      if (!Object.keys(b).length) throw fallo(400, 'No cambia nada');
      await escribirBorrador(ctx, 'PUT', `/api/p2/lineas/${a.linea_id}`, b);
      return verPlantilla(ctx, a.plantilla_id);
    },
  });
  herramienta({
    nombre: 'plantilla_linea_anadir', grupo: GRUPO, permiso: 'presupuestos', riesgo: 'borrador', canales: ['app'],
    descripcion: 'PROYECTISTA CON PABLO: añade una línea a la plantilla que estáis editando: material (catalogo_id de conceptos_buscar), mano de obra (tarifa_id de tarifa_oficios) o compuesto del banco (codigo), con su cantidad por unidad de plantilla y la pieza. Nunca precios. Devuelve la plantilla.',
    entrada: { plantilla_id: { type: 'number' }, catalogo_id: { type: 'number' }, tarifa_id: { type: 'number' }, codigo: { type: 'string' },
      cantidad: { type: 'string', description: 'Número, «=n_pilares * altura», superficie o peso' }, unidad: { type: 'string' }, pieza: { type: 'string', description: 'Pilares, Correas, Montaje…' },
      padre_id: { type: 'number', description: 'Dentro de un compuesto abierto' }, agente: AGENTE },
    requeridos: ['plantilla_id', 'cantidad'],
    async run(ctx, a) {
      sesion(ctx);
      let b;
      if (a.codigo) b = { tipo: 'compuesto', compuesto_ref_id: (await plantillaPorCodigo(ctx, a.codigo)).id };
      else if (a.catalogo_id) b = { tipo: 'material', catalogo_id: a.catalogo_id, unidad: a.unidad };
      else if (a.tarifa_id) b = { tipo: 'mano_obra', tarifa_id: a.tarifa_id, unidad: 'h' };
      else throw fallo(400, 'Di qué añadir: codigo, catalogo_id o tarifa_id');
      if (a.padre_id) b.padre_id = a.padre_id;
      const c = cantidadDe(a.cantidad);
      b.rendimiento = typeof c.rendimiento === 'number' ? c.rendimiento : 1;
      const ids = (d) => { const o = new Set(); const v = (ls) => ls.forEach((l) => { o.add(l.id); v(l.hijos || []); }); v(d.lineas); return o; };
      const antes = ids(await get(ctx, `/api/p2/banco/${a.plantilla_id}`));
      const d = await escribirBorrador(ctx, 'POST', `/api/p2/banco/${a.plantilla_id}/lineas`, b);
      const nueva = [...ids(d)].find((x) => !antes.has(x));
      const extra = { ...(typeof c.rendimiento === 'string' ? { rendimiento: c.rendimiento } : {}), ...(c.rend_auto ? { rend_auto: c.rend_auto } : {}), ...(a.pieza ? { pieza: a.pieza } : {}) };
      if (nueva && Object.keys(extra).length) await escribirBorrador(ctx, 'PUT', `/api/p2/lineas/${nueva}`, extra);
      return { linea_nueva: nueva, plantilla: await verPlantilla(ctx, a.plantilla_id) };
    },
  });
  herramienta({
    nombre: 'plantilla_linea_quitar', grupo: GRUPO, permiso: 'presupuestos', riesgo: 'borrador', canales: ['app'],
    descripcion: 'PROYECTISTA CON PABLO: quita una línea de la plantilla que estáis editando.',
    entrada: { plantilla_id: { type: 'number' }, linea_id: { type: 'number' }, agente: AGENTE },
    requeridos: ['plantilla_id', 'linea_id'],
    async run(ctx, a) { sesion(ctx); await escribirBorrador(ctx, 'DELETE', `/api/p2/lineas/${a.linea_id}`); return verPlantilla(ctx, a.plantilla_id); },
  });
  herramienta({
    nombre: 'plantilla_datos', grupo: GRUPO, permiso: 'presupuestos', riesgo: 'borrador', canales: ['app'],
    descripcion: 'PROYECTISTA CON PABLO: cambia el nombre, el texto para el cliente, las notas, la familia o las MEDIDAS de entrada de la plantilla. «medidas» es la lista ENTERA (la de banco_ver), cada una { clave, nombre, valor, unidad } o calculada con { clave, nombre, formula: "=…", unidad }: las que no pongas se quitan.',
    entrada: { plantilla_id: { type: 'number' }, resumen: { type: 'string' }, texto: { type: 'string', maxLength: 8000 }, notas: { type: 'string', maxLength: 2000 }, familia: { type: 'string' },
      medidas: { type: 'string', maxLength: 6000, description: 'Lista ENTERA de medidas de entrada en JSON: [{"clave":"largo","nombre":"Longitud","valor":6,"unidad":"m"}, {"clave":"n_correas","nombre":"Nº de correas","formula":"=arriba(largo / sep_correas) + 1","unidad":"ud"}]' }, agente: AGENTE },
    requeridos: ['plantilla_id'],
    async run(ctx, a) {
      sesion(ctx);
      const b = {};
      for (const k of ['resumen', 'texto', 'notas', 'familia']) if (a[k] != null) b[k] = a[k];
      if (a.medidas) {
        let m; try { m = JSON.parse(a.medidas); } catch (e) { throw fallo(400, `«medidas» no es JSON válido: ${e.message}`); }
        if (!Array.isArray(m)) throw fallo(400, '«medidas» debe ser una lista');
        b.parametros = m;
      }
      if (!Object.keys(b).length) throw fallo(400, 'No cambia nada');
      await escribirBorrador(ctx, 'PUT', `/api/p2/banco/${a.plantilla_id}`, b);
      return verPlantilla(ctx, a.plantilla_id);
    },
  });
  herramienta({
    nombre: 'aprender', grupo: GRUPO, permiso: 'presupuestos', riesgo: 'borrador', canales: ['app'],
    descripcion: 'PROYECTISTA: guarda un criterio de la casa que Pablo te ha enseñado, para todas las plantillas a partir de ahora. Una frase general y concreta («Pilares de marquesina: mínimo tubo 100×100×4»), no lo que es solo de esta plantilla.',
    entrada: { texto: { type: 'string', maxLength: 400 }, familia: { type: 'string', description: 'Familia a la que aplica (vacío si es general)' }, plantilla: { type: 'string', description: 'Código de la plantilla donde lo aprendiste' }, agente: AGENTE },
    requeridos: ['texto'],
    async run(ctx, a) { const r = await escribirBorrador(ctx, 'POST', '/api/p2/aprendizajes', a); return { ok: true, ya_lo_sabias: r.ya_estaba || undefined }; },
  });
  void presupuestoDePartida;
};
