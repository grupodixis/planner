// Mostrador de la herrería: ventas rápidas (un corte, una barra…) que se cobran en el momento.
//  · Las apuntan quienes tienen el permiso «mostrador» (encargado, jefe de operaciones), en el PC o en el móvil.
//  · Precio sugerido: coste de la lista de precios + margen de mostrador (Ajustes); mano de obra a la tarifa del taller.
//    Se enseña también lo que se cobró la última vez por lo mismo.
//  · Cliente: uno de Clientes o uno nuevo con lo mínimo (origen «mostrador»); antes de crearlo se busca por teléfono y NIF.
//  · Cobro: efectivo, tarjeta (datáfono o Tap to Pay: Planéalo solo apunta el cobro) o Bizum. Justificante, no factura.
//  · Caja del día con cierre del efectivo, y un Excel para pasar las ventas a Factusol por lotes.
const ExcelJS = require('exceljs');
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => (v == null || v === '' ? null : Number(String(v).replace(',', '.')));
const FORMAS = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', bizum: 'Bizum' };
const AJ_DEF = { margen_pct: 30, tarifa_hora: null, iva_pct: 21, texto_privacidad: '' };
const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const soloDigitos = (t) => String(t || '').replace(/\D/g, '').replace(/^34(?=\d{9}$)/, '');
const nif = (t) => String(t || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

const puede = auth.permiso('mostrador');

async function ajustes() {
  const { rows: [r] } = await query(`SELECT valor FROM ajustes WHERE clave = 'mostrador'`);
  let v = {};
  try { v = typeof r?.valor === 'string' ? JSON.parse(r.valor) : (r?.valor || {}); } catch { v = {}; }
  return { ...AJ_DEF, ...v };
}
// €/h del taller: la de Ajustes o, si no hay, el coste de un oficial de la tarifa con el margen
async function tarifaHora(aj) {
  if (aj.tarifa_hora) return { precio: Number(aj.tarifa_hora), origen: 'ajustes' };
  try {
    const t = await require('./tarifa').datos();
    const of = (t.mano_obra || []).filter((x) => x.activo !== false && /oficial/i.test(x.nombre)).sort((a, b) => (b.coste_efectivo || 0) - (a.coste_efectivo || 0))[0];
    if (of?.coste_efectivo) return { precio: r2(of.coste_efectivo * (1 + aj.margen_pct / 100)), coste: r2(of.coste_efectivo), origen: `coste de «${of.nombre}» + ${aj.margen_pct} %` };
  } catch { /* sin tarifa */ }
  return { precio: null, origen: 'sin tarifa: ponla en Ajustes' };
}

async function siguienteCodigo(c) {
  const anio = hoy().slice(0, 4);
  const { rows: [r] } = await c.query(`SELECT COALESCE(max(substring(codigo FROM '^MOS-${anio}-(\\d+)$')::int), 0) + 1 AS n FROM mostrador_ventas`);
  return `MOS-${anio}-${String(r.n).padStart(4, '0')}`;
}

// coste unitario (sin IVA) de un artículo de la lista en la unidad pedida
async function costeDe(catalogoId, unidad) {
  try {
    const h = await require('./precios').habitual({ catalogo_id: catalogoId });
    if (!h || h.precio == null) return null;
    const p = await require('./unidades').precioEn(catalogoId, h.precio, h.unidad, unidad);
    return p == null ? null : { coste: +p.toFixed(4), fecha: h.fecha, dias: h.dias, proveedor: h.proveedor, estimado: h.origen === 'estimado' };
  } catch { return null; }
}

// líneas que llegan del formulario → líneas guardables con importe y coste
async function leerLineas(lineas, aj, th) {
  if (!Array.isArray(lineas) || !lineas.length) throw fallo(400, 'Añade al menos una línea');
  if (lineas.length > 60) throw fallo(400, 'Demasiadas líneas');
  const out = [];
  for (const [i, l] of lineas.entries()) {
    const tipo = ['material', 'taller', 'otro'].includes(l.tipo) ? l.tipo : 'otro';
    const descripcion = String(l.descripcion || '').trim().slice(0, 200);
    if (!descripcion) throw fallo(400, `La línea ${i + 1} no dice qué es`);
    const cantidad = num(l.cantidad);
    if (!(cantidad > 0) || cantidad > 100000) throw fallo(400, `Cantidad no válida en «${descripcion}»`);
    const precio = num(l.precio);
    if (!(precio >= 0) || precio > 1e6) throw fallo(400, `Pon el precio de «${descripcion}»`);
    const unidad = String(l.unidad || (tipo === 'taller' ? 'h' : 'ud')).slice(0, 20);
    let coste = null;
    const catalogoId = tipo === 'material' ? Number(l.catalogo_id) || null : null;
    if (catalogoId) coste = (await costeDe(catalogoId, unidad))?.coste ?? null;
    if (tipo === 'taller' && th.coste) coste = th.coste;
    out.push({ orden: i + 1, tipo, catalogo_id: catalogoId, descripcion, cantidad, unidad, precio, coste_unit: coste,
      recurso_id: Number(l.recurso_id) || null, importe: r2(cantidad * precio),
      minutos: tipo === 'taller' && Number(l.minutos) > 0 ? Math.min(24 * 60, Math.round(Number(l.minutos))) : null });
  }
  return out;
}

async function venta(id) {
  const { rows: [v] } = await query(
    `SELECT v.*, v.fecha::text AS fecha, v.recoger_el::text AS recoger_el, c.nombre AS cliente, c.cif AS cliente_cif, c.telefono AS cliente_telefono, c.movil AS cliente_movil,
            u.nombre AS creado_por_nombre, uc.nombre AS cobrado_por_nombre
       FROM mostrador_ventas v LEFT JOIN clientes c ON c.id = v.cliente_id
       LEFT JOIN usuarios u ON u.id = v.creado_por LEFT JOIN usuarios uc ON uc.id = v.cobrado_por WHERE v.id = $1`, [id]);
  if (!v) throw fallo(404, 'Venta no encontrada');
  const { rows: lineas } = await query(
    `SELECT l.*, l.cantidad::float AS cantidad, l.precio::float AS precio, l.importe::float AS importe, l.coste_unit::float AS coste_unit, r.nombre AS recurso,
            g.desde::float AS real_desde, g.hasta::float AS real_hasta, l.desde::float AS desde
       FROM mostrador_lineas l LEFT JOIN recursos r ON r.id = l.recurso_id LEFT JOIN registros g ON g.id = l.registro_id WHERE l.venta_id = $1 ORDER BY l.orden`, [id]);
  for (const k of ['base', 'iva', 'total', 'coste', 'iva_pct']) v[k] = v[k] == null ? null : Number(v[k]);
  return { ...v, lineas };
}

async function guardarLineas(c, ventaId, lineas, ivaPct) {
  const { rows: con } = await c.query('SELECT DISTINCT g.fecha::text AS fecha FROM mostrador_lineas l JOIN registros g ON g.id = l.registro_id WHERE l.venta_id = $1', [ventaId]);
  for (const x of con) await require('./partes').exigirAbierto(c, x.fecha);
  await c.query('DELETE FROM registros WHERE id IN (SELECT registro_id FROM mostrador_lineas WHERE venta_id = $1 AND registro_id IS NOT NULL)', [ventaId]);
  await c.query('DELETE FROM mostrador_lineas WHERE venta_id = $1', [ventaId]);
  for (const l of lineas) {
    await c.query(`INSERT INTO mostrador_lineas (venta_id, orden, tipo, catalogo_id, descripcion, cantidad, unidad, precio, coste_unit, recurso_id, importe, minutos)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [ventaId, l.orden, l.tipo, l.catalogo_id, l.descripcion, l.cantidad, l.unidad, l.precio, l.coste_unit, l.recurso_id, l.importe, l.minutos]);
  }
  const base = r2(lineas.reduce((s, l) => s + l.importe, 0));
  const iva = r2(base * ivaPct / 100);
  const coste = lineas.every((l) => l.coste_unit == null) ? null : r2(lineas.reduce((s, l) => s + (l.coste_unit || 0) * l.cantidad, 0));
  await c.query('UPDATE mostrador_ventas SET base = $2, iva_pct = $3, iva = $4, total = $5, coste = $6 WHERE id = $1', [ventaId, base, ivaPct, iva, r2(base + iva), coste]);
}

function leerCobro(b) {
  const forma = FORMAS[b.forma_pago] ? b.forma_pago : null;
  if (!forma) throw fallo(400, 'Di cómo paga: efectivo, tarjeta o Bizum');
  return { forma, operacion: String(b.operacion || '').trim().slice(0, 60) || null, completa: !!b.factura_completa };
}
async function comprobarFacturaCompleta(c, clienteId) {
  if (!clienteId) throw fallo(400, 'Para factura completa elige o crea el cliente con su NIF y dirección');
  const { rows: [cl] } = await c.query('SELECT cif, direccion_fiscal FROM clientes WHERE id = $1', [clienteId]);
  if (!cl?.cif || !cl?.direccion_fiscal) throw fallo(400, 'Para factura completa el cliente necesita NIF y dirección: complétalos');
}

// Centro de coste «Mostrador» (Estructura): se crea la primera vez
async function centroMostrador(c) {
  const { rows: [y] } = await c.query(`SELECT id FROM centros_coste WHERE codigo = 'EST-MOSTRADOR'`);
  if (y) return y.id;
  const { rows: [k] } = await c.query(`SELECT id FROM cc_categorias WHERE base = 'estructura' ORDER BY id LIMIT 1`);
  if (!k) return null;
  const { rows: [n] } = await c.query(`INSERT INTO centros_coste (categoria_id, codigo, nombre) VALUES ($1, 'EST-MOSTRADOR', 'Mostrador') ON CONFLICT DO NOTHING RETURNING id`, [k.id]);
  return n?.id || (await c.query(`SELECT id FROM centros_coste WHERE codigo = 'EST-MOSTRADOR'`)).rows[0]?.id || null;
}
const cerradoTxt = (f) => `El parte del ${f.split('-').reverse().join('/')} está cerrado`;
const estaCerrado = (c, f) => require('./partes').exigirAbierto(c, f).then(() => false, () => true);
// El trabajo de taller de una línea va al parte de quien lo hizo: un registro «Mostrador» que acaba a la hora de la venta
// o a la hora que se le haya puesto a mano (l.desde). Con el parte de ese día cerrado no se toca nada (devuelve el aviso).
async function imputar(c, ventaId, usuarioId, usuario = { id: usuarioId }) {
  const { rows: [v] } = await c.query(`SELECT codigo, fecha::text AS fecha, estado, creado FROM mostrador_ventas WHERE id = $1`, [ventaId]);
  const { rows: lineas } = await c.query(`SELECT l.id, l.descripcion, l.cantidad::float AS cantidad, l.recurso_id, l.registro_id, l.minutos, l.desde::float AS fija,
      COALESCE(g.fecha, l.dia)::text AS dia FROM mostrador_lineas l LEFT JOIN registros g ON g.id = l.registro_id
     WHERE l.venta_id = $1 AND l.tipo = 'taller' ORDER BY l.orden`, [ventaId]);
  if (!v) return null;
  // el día en que se hizo, no el del cobro
  const fecha = lineas.find((l) => l.dia)?.dia || v.fecha;
  if (lineas.some((l) => l.registro_id || l.recurso_id) && await estaCerrado(c, fecha)) return `${cerradoTxt(fecha)}: las horas de taller no se han cambiado`;
  await deshacerPartidos(c, ventaId, usuarioId, usuario);
  for (const l of lineas) if (l.registro_id) await c.query('DELETE FROM registros WHERE id = $1', [l.registro_id]);
  await c.query(`UPDATE mostrador_lineas SET registro_id = NULL WHERE venta_id = $1`, [ventaId]);
  if (v.estado === 'anulada') return null;
  const conQuien = lineas.filter((l) => l.recurso_id);
  if (!conQuien.length) return null;
  const centro = await centroMostrador(c);
  const hora = new Date(v.creado).toLocaleTimeString('en-GB', { timeZone: 'Europe/Madrid', hour12: false }).split(':').map(Number);
  const finVenta = Math.min(24, Math.round((hora[0] + hora[1] / 60) * 4) / 4);
  const finDe = new Map();   // varios trabajos de la misma persona: uno detrás de otro, no a la vez
  for (const l of conQuien) {
    const h = Math.max(0.5, Math.round((l.minutos ? l.minutos / 60 : l.cantidad) * 4) / 4);   // mínimo 30 min
    const fin = finDe.get(l.recurso_id) ?? finVenta;
    const desde = l.fija != null ? Math.min(l.fija, 24 - h) : Math.max(0, fin - h);
    if (l.fija == null) finDe.set(l.recurso_id, desde);
    const { rows: [r] } = await c.query('SELECT coste_hora FROM recursos WHERE id = $1', [l.recurso_id]);
    const { rows: [g] } = await c.query(`INSERT INTO registros (fecha, recurso_id, desde, hasta, horas, tipo, motivo, notas, coste_hora, creado_por, centro_id)
       VALUES ($1,$2,$3,$4,$5,'no_productivo','mostrador',$6,$7,$8,$9) RETURNING id`,
    [fecha, l.recurso_id, desde, desde + h, h, `${v.codigo} · ${l.descripcion}`, r?.coste_hora ?? null, usuarioId, centro]);
    await c.query('UPDATE mostrador_lineas SET registro_id = $2, dia = $3 WHERE id = $1', [l.id, g.id, fecha]);
    l.desde = desde; l.hasta = desde + h;
  }
  const partidos = await partirTramos(c, ventaId, { ...v, fecha }, conQuien, usuarioId, usuario);
  return partidos ? `✂️ ${partidos}` : null;
}

// Mover o estirar un MOS desde el cuadrante o el parte. Devuelve { aviso } o null si ese apunte no es de una venta.
async function moverRegistro(c, registroId, desde, hasta, usuario) {
  const { rows: [l] } = await c.query('SELECT id, venta_id FROM mostrador_lineas WHERE registro_id = $1', [registroId]);
  if (!l) return null;
  if (hasta - desde < 0.5) throw fallo(400, 'El trabajo de mostrador dura al menos 30 minutos');
  await c.query('SELECT 1 FROM mostrador_ventas WHERE id = $1 FOR UPDATE', [l.venta_id]);
  await c.query('UPDATE mostrador_lineas SET desde = $2, minutos = $3 WHERE id = $1', [l.id, desde, Math.round((hasta - desde) * 60)]);
  return { aviso: await imputar(c, l.venta_id, usuario.id, usuario) };
}
// «Quitar» en el parte (o pasarlo a una OT): la línea se queda sin persona y la tarea que se partió vuelve a estar entera
async function soltarRegistro(c, registroId, usuario) {
  const { rows: [l] } = await c.query('SELECT id, venta_id FROM mostrador_lineas WHERE registro_id = $1', [registroId]);
  if (!l) return false;
  await c.query('UPDATE mostrador_lineas SET recurso_id = NULL, desde = NULL WHERE id = $1', [l.id]);
  await imputar(c, l.venta_id, usuario.id, usuario);
  return true;
}

/* ✂️ Si quien hizo el trabajo de mostrador estaba planificado en un tramo a esa hora, el tramo se parte:
   el trozo de antes se queda y el de después empieza al acabar el corte y CONSERVA la hora de fin original: el MOS le
   quita su tiempo a la tarea (si la tarea tenía bolsa, esas horas vuelven a «Por planificar»). Van las personas del
   mostrador y las máquinas propias. Subcontratas, alquileres y quien no participó siguen en el tramo. */
async function partirTramos(c, ventaId, v, lineas, usuarioId, usuario) {
  const quien = new Map();
  for (const l of lineas) {
    const x = quien.get(l.recurso_id);
    quien.set(l.recurso_id, x ? { a: Math.min(x.a, l.desde), b: Math.max(x.b, l.hasta) } : { a: l.desde, b: l.hasta });
  }
  const { rows: trs } = await c.query(
    `SELECT tr.id, tr.tarea_id, tr.hora_inicio::float AS ini, tr.duracion_h::float AS dur, tr.linea_id, tr.cierre, o.codigo AS ot, t.nombre AS tarea
       FROM tramos tr JOIN tareas t ON t.id = tr.tarea_id JOIN ordenes o ON o.id = t.orden_id
      WHERE tr.fecha = $1 AND tr.cierre IS NULL
        AND EXISTS (SELECT 1 FROM tramo_asignaciones a WHERE a.tramo_id = tr.id AND a.recurso_id = ANY($2))
      ORDER BY tr.hora_inicio`, [v.fecha, [...quien.keys()]]);
  const hechos = [];
  for (const T of trs) {
    const { rows: asig } = await c.query(
      `SELECT a.recurso_id, a.desde::float AS desde, a.hasta::float AS hasta, a.asignado_por, r.tipo, r.nombre
         FROM tramo_asignaciones a JOIN recursos r ON r.id = a.recurso_id WHERE a.tramo_id = $1`, [T.id]);
    const fin = T.ini + T.dur;
    const franja = (x) => ({ d: x.desde ?? T.ini, h: x.hasta ?? fin });
    // el corte en este tramo: lo que hicieron en el mostrador quienes estaban en él (y se solapa con su franja)
    let a = Infinity, b = -Infinity;
    for (const x of asig) {
      const q = quien.get(x.recurso_id);
      if (!q) continue;
      const f = franja(x);
      if (q.a < f.h && q.b > f.d) { a = Math.min(a, q.a); b = Math.max(b, q.b); }
    }
    if (!(b > a)) continue;
    const mueven = asig.filter((x) => (quien.has(x.recurso_id) && x.tipo === 'operario') || x.tipo === 'maquina');
    const quedan = asig.filter((x) => !mueven.includes(x));
    // a cada uno: lo que hizo antes del corte (d → d+antes) y lo que le queda después (d2 → h2)
    const trozos = mueven.map((x) => { const f = franja(x); const d2 = Math.max(b, f.d);
      return { x, d: f.d, antes: Math.max(0, Math.min(a, f.h) - f.d), d2, h2: f.h, resto: Math.max(0, f.h - d2) }; });
    const siguen = trozos.filter((z) => z.resto > 0);
    const sinAntes = trozos.every((z) => z.antes <= 0);
    if (sinAntes && !siguen.length && !quedan.length) {
      hechos.push(`${T.ot} ${T.tarea}: el mostrador ocupa todo su tramo; no se ha tocado, muévelo o quítalo en el cuadrante`);
      continue;
    }
    const ini2 = siguen.length ? Math.min(...siguen.map((z) => z.d2)) : null;
    const fin2 = siguen.length ? Math.max(...siguen.map((z) => z.h2)) : null;
    const franja2 = (z) => (z.d2 <= ini2 && z.h2 >= fin2 ? [null, null] : [z.d2, z.h2]);
    await c.query('INSERT INTO mostrador_partidos (venta_id, tramo_id, antes) VALUES ($1,$2,$3)',
      [ventaId, T.id, JSON.stringify({ ini: T.ini, dur: T.dur, asig: asig.map(({ recurso_id, desde, hasta, asignado_por }) => ({ recurso_id, desde, hasta, asignado_por })) })]);
    const pid = (await c.query('SELECT max(id) AS id FROM mostrador_partidos WHERE venta_id = $1', [ventaId])).rows[0].id;
    let nuevo = null;
    if (sinAntes && !quedan.length) {
      // el corte fue al principio: el tramo empieza más tarde
      await c.query('UPDATE tramos SET hora_inicio = $2, duracion_h = $3, actualizado_por = $4 WHERE id = $1', [T.id, ini2, fin2 - ini2, usuarioId]);
      for (const z of trozos) {
        if (z.resto > 0) await c.query('UPDATE tramo_asignaciones SET desde = $3, hasta = $4 WHERE tramo_id = $1 AND recurso_id = $2', [T.id, z.x.recurso_id, ...franja2(z)]);
        else await c.query('DELETE FROM tramo_asignaciones WHERE tramo_id = $1 AND recurso_id = $2', [T.id, z.x.recurso_id]);
      }
    } else {
      if (siguen.length) {
        const { rows: [n] } = await c.query(
          `INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h, linea_id, actualizado_por) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [T.tarea_id, v.fecha, ini2, fin2 - ini2, T.linea_id, usuarioId]);
        nuevo = n.id;
        for (const z of siguen) await c.query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por, desde, hasta) VALUES ($1,$2,$3,$4,$5)',
          [nuevo, z.x.recurso_id, usuarioId, ...franja2(z)]);
      }
      if (quedan.length) {
        // el tramo sigue para los demás; a los que se van se les acorta la franja (o salen si no hicieron nada antes)
        for (const z of trozos) {
          if (z.antes > 0) await c.query('UPDATE tramo_asignaciones SET desde = $3, hasta = $4 WHERE tramo_id = $1 AND recurso_id = $2', [T.id, z.x.recurso_id, z.d, z.d + z.antes]);
          else await c.query('DELETE FROM tramo_asignaciones WHERE tramo_id = $1 AND recurso_id = $2', [T.id, z.x.recurso_id]);
        }
      } else {
        const durAntes = Math.max(...trozos.filter((z) => z.antes > 0).map((z) => z.d + z.antes)) - T.ini;
        await c.query('UPDATE tramos SET duracion_h = $2, actualizado_por = $3 WHERE id = $1', [T.id, durAntes, usuarioId]);
        for (const z of trozos) {
          if (z.antes <= 0) { await c.query('DELETE FROM tramo_asignaciones WHERE tramo_id = $1 AND recurso_id = $2', [T.id, z.x.recurso_id]); continue; }
          const entero = z.d <= T.ini && z.d + z.antes >= T.ini + durAntes;
          await c.query('UPDATE tramo_asignaciones SET desde = $3, hasta = $4 WHERE tramo_id = $1 AND recurso_id = $2',
            [T.id, z.x.recurso_id, entero ? null : z.d, entero ? null : z.d + z.antes]);
        }
      }
      if (nuevo) {
        await c.query('UPDATE mostrador_partidos SET nuevo_tramo_id = $2 WHERE id = $1', [pid, nuevo]);
        await require('./horas-extra').sincronizar(c, nuevo, usuario);
      }
    }
    await require('./horas-extra').sincronizar(c, T.id, usuario);
    await c.query('INSERT INTO historial (usuario_id, tarea_id, accion, detalle) VALUES ($1,$2,$3,$4)',
      [usuarioId, T.tarea_id, 'partir_mostrador', { venta: v.codigo, fecha: v.fecha, corte: [a, b], tramo: T.id, nuevo }]);
    const hh = (x) => `${String(Math.floor(x)).padStart(2, '0')}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`;
    hechos.push(`${T.ot} ${T.tarea}: ${siguen.length ? `sigue de ${hh(ini2)} a ${hh(fin2)}` : `acaba a las ${hh(a)}`}`);
  }
  return hechos.length ? `Mostrador · ${hechos.join(' · ')}` : null;
}

// Deshace lo partido por una venta (si los tramos no se han cerrado en el parte)
async function deshacerPartidos(c, ventaId, usuarioId, usuario) {
  const { rows } = await c.query('SELECT * FROM mostrador_partidos WHERE venta_id = $1 ORDER BY id DESC', [ventaId]);
  for (const p of rows) {
    const ids = [p.tramo_id, p.nuevo_tramo_id].filter(Boolean);
    const { rows: cer } = await c.query('SELECT 1 FROM tramos WHERE id = ANY($1) AND cierre IS NOT NULL', [ids]);
    if (!cer.length && p.tramo_id) {
      if (p.nuevo_tramo_id) await c.query('DELETE FROM tramos WHERE id = $1', [p.nuevo_tramo_id]);
      await c.query('UPDATE tramos SET hora_inicio = $2, duracion_h = $3, actualizado_por = $4 WHERE id = $1', [p.tramo_id, p.antes.ini, p.antes.dur, usuarioId]);
      await c.query('DELETE FROM tramo_asignaciones WHERE tramo_id = $1', [p.tramo_id]);
      for (const x of p.antes.asig) await c.query('INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado_por, desde, hasta) VALUES ($1,$2,$3,$4,$5)',
        [p.tramo_id, x.recurso_id, x.asignado_por, x.desde, x.hasta]);
      await require('./horas-extra').sincronizar(c, p.tramo_id, usuario);
    }
    await c.query('DELETE FROM mostrador_partidos WHERE id = $1', [p.id]);
  }
}

module.exports = function montar(app, asyncH) {
  /* ---------- ajustes y opciones ---------- */
  app.get('/api/mostrador/opciones', puede, asyncH(async (req, res) => {
    const aj = await ajustes();
    const { rows: personas } = await query(`SELECT id, nombre FROM recursos WHERE tipo = 'operario' AND activo ORDER BY nombre`);
    res.json({ ajustes: aj, tarifa_hora: await tarifaHora(aj), formas: FORMAS, personas, hoy: hoy(),
      editar_ajustes: auth.tiene(req.usuario, 'costes') || auth.tiene(req.usuario, 'usuarios') });
  }));
  app.put('/api/mostrador/ajustes', auth.permiso('costes', 'usuarios'), asyncH(async (req, res) => {
    const b = req.body || {};
    const v = { ...(await ajustes()) };
    if ('margen_pct' in b) { const m = num(b.margen_pct); if (!(m >= 0 && m <= 500)) throw fallo(400, 'Margen no válido'); v.margen_pct = m; }
    if ('tarifa_hora' in b) { const t = num(b.tarifa_hora); if (t != null && !(t > 0 && t < 1000)) throw fallo(400, 'Tarifa no válida'); v.tarifa_hora = t; }
    if ('iva_pct' in b) { const t = num(b.iva_pct); if (!(t >= 0 && t <= 30)) throw fallo(400, 'IVA no válido'); v.iva_pct = t; }
    if ('texto_privacidad' in b) v.texto_privacidad = String(b.texto_privacidad || '').slice(0, 600);
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('mostrador', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(v)]);
    res.json(v);
  }));

  /* ---------- material: buscar con su coste, el sugerido, el stock y lo último cobrado ---------- */
  app.get('/api/mostrador/material', puede, asyncH(async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json([]);
    const palabras = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    const conds = palabras.map((_, i) => `translate(lower(c.nombre), 'áéíóúñ×', 'aeiounx') LIKE '%' || translate($${i + 1}, 'áéíóúñ×', 'aeiounx') || '%'`).join(' AND ');
    const { rows } = await query(
      `SELECT c.id, c.nombre, COALESCE(c.unidad, 'ud') AS unidad FROM catalogo c
        WHERE c.tipo = 'material' AND c.activo AND ${conds} ORDER BY length(c.nombre), c.nombre LIMIT 15`, palabras);
    const aj = await ajustes();
    const ids = rows.map((r) => r.id);
    const SQL_STOCK = require('./inventario').SQL_STOCK;
    const { rows: st } = ids.length ? await query(`SELECT s.catalogo_id, s.unidad, sum(s.cantidad)::float AS cantidad FROM (${SQL_STOCK}) s
        JOIN ubicaciones u ON u.id = s.ubicacion_id WHERE s.catalogo_id = ANY($1) AND s.cantidad > 0 AND NOT u.cerrada GROUP BY 1, 2`, [ids]) : { rows: [] };
    const { rows: ult } = ids.length ? await query(`SELECT DISTINCT ON (l.catalogo_id, l.unidad) l.catalogo_id, l.unidad, l.precio::float AS precio, v.fecha::text AS fecha, c.nombre AS cliente
        FROM mostrador_lineas l JOIN mostrador_ventas v ON v.id = l.venta_id LEFT JOIN clientes c ON c.id = v.cliente_id
       WHERE l.catalogo_id = ANY($1) AND v.estado <> 'anulada' ORDER BY l.catalogo_id, l.unidad, v.creado DESC`, [ids]) : { rows: [] };
    const out = [];
    for (const r of rows) {
      const coste = await costeDe(r.id, r.unidad);
      out.push({ ...r, coste, sugerido: coste ? r2(coste.coste * (1 + aj.margen_pct / 100)) : null,
        stock: st.filter((s) => s.catalogo_id === r.id).map((s) => ({ unidad: s.unidad, cantidad: +s.cantidad.toFixed(3) })),
        ultimo: ult.filter((u) => u.catalogo_id === r.id) });
    }
    res.json(out);
  }));
  // coste y sugerido de un artículo en otra unidad (barra → m)
  app.get('/api/mostrador/precio', puede, asyncH(async (req, res) => {
    const aj = await ajustes();
    const coste = await costeDe(Number(req.query.catalogo_id), String(req.query.unidad || 'ud'));
    res.json({ coste, sugerido: coste ? r2(coste.coste * (1 + aj.margen_pct / 100)) : null });
  }));

  /* ---------- clientes ---------- */
  app.get('/api/mostrador/clientes', puede, asyncH(async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json([]);
    const d = soloDigitos(q);
    const { rows } = await query(
      `SELECT c.id, c.nombre, c.nombre_comercial, c.tipo, c.cif, c.telefono, c.movil, c.direccion_fiscal, c.origen,
              (SELECT count(*)::int FROM mostrador_ventas v WHERE v.cliente_id = c.id AND v.estado <> 'anulada') AS compras
         FROM clientes c
        WHERE c.activo AND (translate(lower(c.nombre || ' ' || COALESCE(c.nombre_comercial, '')), 'áéíóúñ', 'aeioun') LIKE '%' || translate(lower($1), 'áéíóúñ', 'aeioun') || '%'
              OR ($2 <> '' AND length($2) >= 6 AND (regexp_replace(COALESCE(c.telefono, ''), '\\D', '', 'g') LIKE '%' || $2 || '%'
                                                 OR regexp_replace(COALESCE(c.movil, ''), '\\D', '', 'g') LIKE '%' || $2 || '%'))
              OR upper(regexp_replace(COALESCE(c.cif, ''), '[^0-9A-Za-z]', '', 'g')) = $3)
        ORDER BY (c.origen = 'mostrador') DESC, c.nombre LIMIT 12`, [q, d, nif(q)]);
    res.json(rows);
  }));
  // Nuevo cliente con lo mínimo. Antes se busca uno con el mismo teléfono o NIF (409 con el posible) salvo «forzar».
  app.post('/api/mostrador/clientes', puede, asyncH(async (req, res) => {
    const b = req.body || {};
    const nombre = String(b.nombre || '').trim().slice(0, 160);
    if (!nombre) throw fallo(400, 'Escribe el nombre');
    const tel = String(b.telefono || '').trim().slice(0, 40) || null;
    const cif = nif(b.cif) || null;
    const tipo = b.tipo === 'empresa' ? 'empresa' : 'particular';
    if (!b.forzar) {
      const d = soloDigitos(tel);
      const { rows: igual } = await query(
        `SELECT id, nombre, cif, telefono, movil, creado::date::text AS desde FROM clientes
          WHERE activo AND (($1 <> '' AND length($1) >= 9 AND (right(regexp_replace(COALESCE(telefono, ''), '\\D', '', 'g'), 9) = right($1, 9)
                                                            OR right(regexp_replace(COALESCE(movil, ''), '\\D', '', 'g'), 9) = right($1, 9)))
                 OR ($2::text IS NOT NULL AND upper(regexp_replace(COALESCE(cif, ''), '[^0-9A-Za-z]', '', 'g')) = $2))
          LIMIT 3`, [d, cif]);
      if (igual.length) return res.status(409).json({ error: 'Ya hay un cliente con ese teléfono o NIF', posibles: igual });
    }
    const { rows: [c] } = await query(
      `INSERT INTO clientes (nombre, tipo, cif, movil, direccion_fiscal, origen) VALUES ($1,$2,$3,$4,$5,'mostrador')
       RETURNING id, nombre, tipo, cif, movil, direccion_fiscal, origen`,
      [nombre, tipo, cif, tel, String(b.direccion || '').trim().slice(0, 300) || null]);
    res.status(201).json({ ...c, compras: 0 });
  }));
  // completar NIF y dirección (para factura completa)
  app.put('/api/mostrador/clientes/:id', puede, asyncH(async (req, res) => {
    const b = req.body || {};
    const { rows: [c] } = await query(
      `UPDATE clientes SET cif = COALESCE($2, cif), direccion_fiscal = COALESCE($3, direccion_fiscal), movil = COALESCE($4, movil)
        WHERE id = $1 RETURNING id, nombre, tipo, cif, movil, direccion_fiscal`,
      [Number(req.params.id), nif(b.cif) || null, String(b.direccion || '').trim().slice(0, 300) || null, String(b.telefono || '').trim().slice(0, 40) || null]);
    if (!c) throw fallo(404, 'Cliente no encontrado');
    res.json(c);
  }));

  /* ---------- ventas ---------- */
  // { cliente_id?, lineas: [{tipo, catalogo_id?, descripcion, cantidad, unidad, precio, recurso_id?}], para: ahora|recoger, recoger_el?, nota?,
  //   archivos?: [ids], cobro?: {forma_pago, operacion?, factura_completa?} }
  app.post('/api/mostrador/ventas', puede, asyncH(async (req, res) => {
    const b = req.body || {};
    const aj = await ajustes();
    const lineas = await leerLineas(b.lineas, aj, await tarifaHora(aj));
    let aviso = null;
    const id = await tx(async (c) => {
      const clienteId = Number(b.cliente_id) || null;
      const cobro = b.cobro ? leerCobro(b.cobro) : null;
      if (cobro?.completa) await comprobarFacturaCompleta(c, clienteId);
      const para = b.para === 'recoger' ? 'recoger' : 'ahora';
      const { rows: [v] } = await c.query(
        `INSERT INTO mostrador_ventas (codigo, fecha, cliente_id, para, recoger_el, nota, archivos, creado_por, estado, forma_pago, operacion, factura_completa, cobrado_en, cobrado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CASE WHEN $9 = 'cobrada' THEN now() END, CASE WHEN $9 = 'cobrada' THEN $8::int END) RETURNING id`,
        [await siguienteCodigo(c), hoy(), clienteId, para, para === 'recoger' && /^\d{4}-\d{2}-\d{2}$/.test(b.recoger_el || '') ? b.recoger_el : null,
          String(b.nota || '').trim().slice(0, 500) || null, JSON.stringify(Array.isArray(b.archivos) ? b.archivos.map(Number).filter(Boolean).slice(0, 10) : []),
          req.usuario.id, cobro ? 'cobrada' : 'pendiente', cobro?.forma || null, cobro?.operacion || null, !!cobro?.completa]);
      await guardarLineas(c, v.id, lineas, aj.iva_pct);
      aviso = await imputar(c, v.id, req.usuario.id, req.usuario);
      return v.id;
    });
    res.status(201).json({ ...(await venta(id)), aviso });
  }));
  app.get('/api/mostrador/ventas/:id', puede, asyncH(async (req, res) => res.json(await venta(Number(req.params.id)))));
  app.put('/api/mostrador/ventas/:id', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const v0 = await venta(id);
    if (v0.estado !== 'pendiente') throw fallo(409, 'Solo se cambia una venta sin cobrar');
    const aj = await ajustes();
    const lineas = b.lineas ? await leerLineas(b.lineas, aj, await tarifaHora(aj)) : null;
    await tx(async (c) => {
      await c.query(`UPDATE mostrador_ventas SET cliente_id = $2, nota = $3, para = $4, recoger_el = $5 WHERE id = $1`,
        [id, 'cliente_id' in b ? Number(b.cliente_id) || null : v0.cliente_id, 'nota' in b ? String(b.nota || '').slice(0, 500) || null : v0.nota,
          b.para === 'recoger' ? 'recoger' : b.para === 'ahora' ? 'ahora' : v0.para, 'recoger_el' in b ? b.recoger_el || null : v0.recoger_el]);
      if (lineas) { await guardarLineas(c, id, lineas, v0.iva_pct ?? aj.iva_pct); await imputar(c, id, req.usuario.id, req.usuario); }
    });
    res.json(await venta(id));
  }));
  app.post('/api/mostrador/ventas/:id/cobrar', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const cobro = leerCobro(req.body || {});
    await tx(async (c) => {
      const { rows: [v] } = await c.query('SELECT estado, cliente_id FROM mostrador_ventas WHERE id = $1 FOR UPDATE', [id]);
      if (!v) throw fallo(404, 'Venta no encontrada');
      if (v.estado !== 'pendiente') throw fallo(409, v.estado === 'cobrada' ? 'Ya está cobrada' : 'Está anulada');
      if (cobro.completa) await comprobarFacturaCompleta(c, v.cliente_id);
      await c.query(`UPDATE mostrador_ventas SET estado = 'cobrada', forma_pago = $2, operacion = $3, factura_completa = $4, cobrado_en = now(), cobrado_por = $5,
                       fecha = $6 WHERE id = $1`, [id, cobro.forma, cobro.operacion, cobro.completa, req.usuario.id, hoy()]);
    });
    res.json(await venta(id));
  }));
  // 👷 Quién hizo el trabajo de taller y cuánto tardó (también después de cobrar): se rehace su apunte en el parte
  // { lineas: [{ id, recurso_id, minutos }] , nueva?: { recurso_id, minutos, descripcion } } — «nueva» añade el trabajo sin cobrarlo
  app.put('/api/mostrador/ventas/:id/taller', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const b = req.body || {};
    const aviso = await tx(async (c) => {
      const { rows: [v] } = await c.query('SELECT estado FROM mostrador_ventas WHERE id = $1 FOR UPDATE', [id]);
      if (!v) throw fallo(404, 'Venta no encontrada');
      if (v.estado === 'anulada') throw fallo(409, 'La venta está anulada');
      const { rows: dias } = await c.query('SELECT DISTINCT g.fecha::text AS fecha FROM mostrador_lineas l JOIN registros g ON g.id = l.registro_id WHERE l.venta_id = $1', [id]);
      for (const x of dias) await require('./partes').exigirAbierto(c, x.fecha);
      for (const l of Array.isArray(b.lineas) ? b.lineas : []) {
        const min = Number(l.minutos) > 0 ? Math.min(24 * 60, Math.round(Number(l.minutos))) : null;
        const desde = l.desde == null || l.desde === '' ? null : Math.round(Number(l.desde) * 4) / 4;
        if (desde != null && !(desde >= 0 && desde < 24)) throw fallo(400, 'Hora de inicio no válida');
        await c.query(`UPDATE mostrador_lineas SET recurso_id = $3, minutos = COALESCE($4, minutos)${'desde' in l ? ', desde = $5' : ''} WHERE id = $1 AND venta_id = $2 AND tipo = 'taller'`,
          [Number(l.id), id, Number(l.recurso_id) || null, min, ...('desde' in l ? [desde] : [])]);
      }
      if (b.nueva && Number(b.nueva.recurso_id)) {
        const min = Math.max(5, Math.min(24 * 60, Math.round(Number(b.nueva.minutos) || 15)));
        await c.query(`INSERT INTO mostrador_lineas (venta_id, orden, tipo, descripcion, cantidad, unidad, precio, recurso_id, importe, minutos)
           VALUES ($1, (SELECT COALESCE(max(orden), 0) + 1 FROM mostrador_lineas WHERE venta_id = $1), 'taller', $2, $3, 'h', 0, $4, 0, $5)`,
        [id, String(b.nueva.descripcion || 'Trabajo de taller (incluido)').slice(0, 200), Math.round(min / 60 * 1000) / 1000, Number(b.nueva.recurso_id), min]);
      }
      return imputar(c, id, req.usuario.id, req.usuario);
    });
    res.json({ ...(await venta(id)), aviso });
  }));
  app.post('/api/mostrador/ventas/:id/anular', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const motivo = String(req.body?.motivo || '').trim().slice(0, 300);
    if (!motivo) throw fallo(400, 'Di por qué se anula');
    const { rows: [v] } = await query('SELECT estado, factusol_lote FROM mostrador_ventas WHERE id = $1', [id]);
    if (!v) throw fallo(404, 'Venta no encontrada');
    if (v.factusol_lote) throw fallo(409, 'Ya está pasada a Factusol: anúlala allí con una rectificativa');
    await tx(async (c) => {
      await c.query(`UPDATE mostrador_ventas SET estado = 'anulada', anulada_motivo = $2, anulada_por = $3 WHERE id = $1`, [id, motivo, req.usuario.id]);
      await imputar(c, id, req.usuario.id, req.usuario);
    });
    res.json(await venta(id));
  }));

  /* ---------- caja del día ---------- */
  app.get('/api/mostrador/caja', puede, asyncH(async (req, res) => {
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(req.query.fecha || '') ? req.query.fecha : hoy();
    const { rows: ventas } = await query(
      `SELECT v.id, v.codigo, v.fecha::text AS fecha, v.estado, v.forma_pago, v.total::float AS total, v.base::float AS base, v.coste::float AS coste,
              v.factura_completa, v.factusol_lote, v.para, v.recoger_el::text AS recoger_el, v.creado, v.cobrado_en,
              COALESCE(c.nombre, 'Sin datos') AS cliente, c.id AS cliente_id,
              (SELECT string_agg(l.descripcion, ', ' ORDER BY l.orden) FROM mostrador_lineas l WHERE l.venta_id = v.id) AS que,
              (SELECT string_agg(DISTINCT r.nombre, ', ') FROM mostrador_lineas l JOIN recursos r ON r.id = l.recurso_id WHERE l.venta_id = v.id AND l.tipo = 'taller') AS quien
         FROM mostrador_ventas v LEFT JOIN clientes c ON c.id = v.cliente_id
        WHERE (v.estado = 'cobrada' AND v.fecha = $1) OR (v.estado = 'pendiente' AND v.fecha <= $1) OR (v.estado = 'anulada' AND v.fecha = $1)
        ORDER BY (v.estado = 'pendiente') DESC, v.creado DESC`, [fecha]);
    const cobradas = ventas.filter((v) => v.estado === 'cobrada');
    const por = Object.fromEntries(Object.keys(FORMAS).map((k) => [k, { total: r2(cobradas.filter((v) => v.forma_pago === k).reduce((s, v) => s + v.total, 0)), n: cobradas.filter((v) => v.forma_pago === k).length }]));
    const pend = ventas.filter((v) => v.estado === 'pendiente');
    const { rows: [cierre] } = await query(`SELECT c.*, c.fecha::text AS fecha, u.nombre AS cerrado_por_nombre FROM mostrador_cajas c LEFT JOIN usuarios u ON u.id = c.cerrado_por WHERE c.fecha = $1`, [fecha]);
    const { rows: [sinPasar] } = await query(`SELECT count(*)::int AS n, COALESCE(sum(total), 0)::float AS total FROM mostrador_ventas WHERE estado = 'cobrada' AND factusol_lote IS NULL`);
    res.json({ fecha, ventas, por_forma: por, pendiente: { total: r2(pend.reduce((s, v) => s + v.total, 0)), n: pend.length },
      margen: r2(cobradas.reduce((s, v) => s + (v.coste == null ? 0 : v.base - v.coste), 0)), cierre: cierre || null, sin_pasar: sinPasar, formas: FORMAS });
  }));
  app.post('/api/mostrador/caja/cerrar', puede, asyncH(async (req, res) => {
    const b = req.body || {};
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha || '') ? b.fecha : hoy();
    const contado = num(b.efectivo_contado);
    if (!(contado >= 0)) throw fallo(400, 'Pon el efectivo que has contado');
    const { rows: [a] } = await query(`SELECT COALESCE(sum(total), 0)::float AS t FROM mostrador_ventas WHERE estado = 'cobrada' AND forma_pago = 'efectivo' AND fecha = $1`, [fecha]);
    const motivo = String(b.motivo || '').trim().slice(0, 300) || null;
    if (Math.abs(r2(contado) - r2(a.t)) >= 0.01 && !motivo) throw fallo(400, `Lo apuntado en efectivo son ${r2(a.t).toFixed(2)} €: explica la diferencia`);
    await query(`INSERT INTO mostrador_cajas (fecha, efectivo_apuntado, efectivo_contado, motivo, cerrado_por) VALUES ($1,$2,$3,$4,$5)
                 ON CONFLICT (fecha) DO UPDATE SET efectivo_apuntado = EXCLUDED.efectivo_apuntado, efectivo_contado = EXCLUDED.efectivo_contado,
                   motivo = EXCLUDED.motivo, cerrado_por = EXCLUDED.cerrado_por, cerrado_en = now()`, [fecha, r2(a.t), r2(contado), motivo, req.usuario.id]);
    res.json({ ok: true, apuntado: r2(a.t), contado: r2(contado) });
  }));

  /* ---------- paso a Factusol ---------- */
  app.get('/api/mostrador/factusol/lotes', puede, asyncH(async (req, res) => {
    const { rows } = await query(`SELECT l.id, l.creado, u.nombre AS por, (SELECT count(*)::int FROM mostrador_ventas v WHERE v.factusol_lote = l.id) AS ventas,
        (SELECT COALESCE(sum(total), 0)::float FROM mostrador_ventas v WHERE v.factusol_lote = l.id) AS total
       FROM mostrador_lotes l LEFT JOIN usuarios u ON u.id = l.creado_por ORDER BY l.id DESC LIMIT 50`);
    res.json(rows);
  }));
  // crea un lote con todas las cobradas sin pasar y devuelve su id
  app.post('/api/mostrador/factusol/lote', puede, asyncH(async (req, res) => {
    const out = await tx(async (c) => {
      const { rows: n } = await c.query(`SELECT id FROM mostrador_ventas WHERE estado = 'cobrada' AND factusol_lote IS NULL FOR UPDATE`);
      if (!n.length) throw fallo(409, 'No hay ventas cobradas por pasar');
      const { rows: [l] } = await c.query('INSERT INTO mostrador_lotes (creado_por) VALUES ($1) RETURNING id', [req.usuario.id]);
      await c.query('UPDATE mostrador_ventas SET factusol_lote = $1 WHERE id = ANY($2)', [l.id, n.map((x) => x.id)]);
      return { lote: l.id, ventas: n.length };
    });
    res.status(201).json(out);
  }));
  app.post('/api/mostrador/factusol/lote/:id/deshacer', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    await tx(async (c) => {
      await c.query('UPDATE mostrador_ventas SET factusol_lote = NULL WHERE factusol_lote = $1', [id]);
      await c.query('DELETE FROM mostrador_lotes WHERE id = $1', [id]);
    });
    res.json({ ok: true });
  }));
  // Excel del lote: una hoja de ventas (cabecera) y otra de líneas. El formato exacto de Factusol se ajusta cuando lo tengamos.
  app.get('/api/mostrador/factusol/lote/:id.xlsx', puede, asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const { rows: ventas } = await query(
      `SELECT v.id, v.codigo, v.fecha, v.forma_pago, v.factura_completa, v.operacion, v.base::float AS base, v.iva_pct::float AS iva_pct, v.iva::float AS iva, v.total::float AS total,
              c.nombre AS cliente, c.cif, c.direccion_fiscal, c.cp, c.localidad, c.codigo_ext
         FROM mostrador_ventas v LEFT JOIN clientes c ON c.id = v.cliente_id WHERE v.factusol_lote = $1 ORDER BY v.fecha, v.codigo`, [id]);
    if (!ventas.length) throw fallo(404, 'Lote vacío o inexistente');
    const { rows: lineas } = await query(
      `SELECT v.codigo, l.orden, l.descripcion, l.cantidad::float AS cantidad, l.unidad, l.precio::float AS precio, l.importe::float AS importe
         FROM mostrador_lineas l JOIN mostrador_ventas v ON v.id = l.venta_id WHERE v.factusol_lote = $1 ORDER BY v.codigo, l.orden`, [id]);
    const wb = new ExcelJS.Workbook();
    const h1 = wb.addWorksheet('Ventas');
    h1.columns = [
      { header: 'Nº mostrador', key: 'codigo', width: 16 }, { header: 'Fecha', key: 'fecha', width: 12, style: { numFmt: 'dd/mm/yyyy' } },
      { header: 'Tipo', key: 'tipo', width: 12 }, { header: 'Cód. cliente Factusol', key: 'codigo_ext', width: 14 }, { header: 'Cliente', key: 'cliente', width: 30 },
      { header: 'NIF', key: 'cif', width: 14 }, { header: 'Dirección', key: 'direccion_fiscal', width: 30 }, { header: 'CP', key: 'cp', width: 8 }, { header: 'Localidad', key: 'localidad', width: 16 },
      { header: 'Base', key: 'base', width: 11, style: { numFmt: '0.00' } }, { header: '% IVA', key: 'iva_pct', width: 7 }, { header: 'IVA', key: 'iva', width: 10, style: { numFmt: '0.00' } },
      { header: 'Total', key: 'total', width: 11, style: { numFmt: '0.00' } }, { header: 'Forma de pago', key: 'forma', width: 12 }, { header: 'Nº operación', key: 'operacion', width: 14 },
    ];
    for (const v of ventas) h1.addRow({ ...v, fecha: new Date(v.fecha), tipo: v.factura_completa ? 'Completa' : 'Simplificada', cliente: v.cliente || 'Cliente de mostrador', forma: FORMAS[v.forma_pago] || v.forma_pago });
    const h2 = wb.addWorksheet('Líneas');
    h2.columns = [{ header: 'Nº mostrador', key: 'codigo', width: 16 }, { header: 'Línea', key: 'orden', width: 6 }, { header: 'Concepto', key: 'descripcion', width: 40 },
      { header: 'Cantidad', key: 'cantidad', width: 10 }, { header: 'Unidad', key: 'unidad', width: 8 }, { header: 'Precio', key: 'precio', width: 10, style: { numFmt: '0.00' } },
      { header: 'Importe', key: 'importe', width: 10, style: { numFmt: '0.00' } }];
    for (const l of lineas) h2.addRow(l);
    for (const h of [h1, h2]) { h.getRow(1).font = { bold: true }; h.views = [{ state: 'frozen', ySplit: 1 }]; }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="mostrador-lote-${id}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  }));
};
module.exports.FORMAS = FORMAS;
module.exports.moverRegistro = moverRegistro;
module.exports.soltarRegistro = soltarRegistro;
