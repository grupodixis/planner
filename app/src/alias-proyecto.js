/* 🏷 Alias de los proyectos: cómo lo llamáis en el taller («Garcia Cala Blanca», «Juzgados»).
   Sale de la obra y del cliente, simplificados: de cada uno, su palabra (o dos) que distingue, sin formas jurídicas ni
   palabras de relleno (Comercial, Reformas, S.L., Calle, Can, Finca…). Si cliente y obra dicen lo mismo, una sola vez.
   Se pone solo a los proyectos que no tienen (y se rehace si cambian cliente u obra mientras sea automático); quien lo
   escribe a mano lo fija. Se usa en el cuadrante, el Gantt y las vistas simplificadas; el nombre largo sigue en los
   documentos del cliente. */
const { query } = require('./db');

const RELLENO = new Set(`comercial comerciales construcciones construccion constructora reformas reforma rehabilitaciones servicios grupo
  hermanos hnos hijos ayuntamiento ajuntament consell insular comunidad comunitat propietarios cp hotel hostal restaurante bar empresa empresas industrial industriales instalaciones inversiones promociones promotora gestion obras obra
  sl s.l sl. s.l. slu s.l.u sa s.a s.a. sau cb c.b scp coop sociedad limitada anonima
  calle c c/ carrer avenida avinguda av avda plaza placa plaça paseo passeig camino cami camí carretera ctra urbanizacion urbanització urb poligono polígon pol
  finca nave naves local edificio casa vivienda viviendas chalet piso parcela solar
  can ca cas sa ses es el la los las lo de del dels des d en y i a al para per por con sin
  menorca mallorca ibiza eivissa baleares illes balears pendiente direccion dirección nueva nuevo sn s/n nº n`.split(/\s+/).filter(Boolean));

const quitarTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
function claves(t, max = 2) {
  const palabras = String(t || '').replace(/\(.*?\)/g, ' ').split(/[\s,;·\-–/]+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
  const out = [];
  for (const w of palabras) {
    const k = quitarTildes(w.toLowerCase());
    if (RELLENO.has(k) || RELLENO.has(k.replace(/\.$/, '')) || /^\d+[a-z]?$/.test(k) || k.length < 2) {
      if (out.length) break;   // tras la primera palabra buena, el relleno corta («Cala Blanca de Sant Lluís» → «Cala Blanca»)
      continue;
    }
    out.push(w[0].toUpperCase() + w.slice(1));
    if (out.length >= max) break;
  }
  return out;
}
function aliasDe(cliente, obra) {
  const c = claves(cliente, 1); const o = claves(obra, 2);
  const cs = c.map((x) => quitarTildes(x.toLowerCase())); const os = o.map((x) => quitarTildes(x.toLowerCase()));
  const partes = [...c, ...o.filter((x, i) => !cs.includes(os[i]))];   // (lo que ya dice el cliente no se repite)
  const a = partes.join(' ').slice(0, 30).trim();
  return a || null;
}

// Pone alias a los que no tienen (o lo rehace en los automáticos). Evita repetir el de otro proyecto activo.
async function rellenar({ ids = null, rehacer = false } = {}) {
  const { rows } = await query(`SELECT p.id, p.codigo, COALESCE(cl.nombre_comercial, cl.nombre, p.cliente) AS cliente, COALESCE(ob.nombre, p.obra) AS obra
      FROM proyectos p LEFT JOIN clientes cl ON cl.id = p.cliente_id LEFT JOIN obras ob ON ob.id = p.obra_id
     WHERE NOT COALESCE(p.interno, false) AND (${rehacer ? 'COALESCE(p.alias_auto, true)' : 'p.alias IS NULL'}) ${ids ? 'AND p.id = ANY($1)' : ''} ORDER BY p.id`, ids ? [ids] : []);
  if (!rows.length) return 0;
  const { rows: usados } = await query(`SELECT id, lower(alias) AS a FROM proyectos WHERE alias IS NOT NULL AND estado = 'activo'`);
  const ya = new Map(usados.map((u) => [u.a, u.id]));
  let n = 0;
  for (const p of rows) {
    let a = aliasDe(p.cliente, p.obra);
    if (!a) continue;
    if (ya.has(a.toLowerCase()) && ya.get(a.toLowerCase()) !== p.id) a = `${a} ${String(p.codigo).replace(/^\D+-?/, '').replace(/^\d{4}-0*/, '')}`.slice(0, 40);
    ya.set(a.toLowerCase(), p.id);
    await query('UPDATE proyectos SET alias = $2, alias_auto = true WHERE id = $1', [p.id, a]);
    n++;
  }
  return n;
}

function montar() {
  query('ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS alias TEXT, ADD COLUMN IF NOT EXISTS alias_auto BOOLEAN NOT NULL DEFAULT true')
    .then(() => rellenar()).catch((e) => console.warn('alias de proyectos:', e.message));
  setInterval(() => rellenar().catch(() => {}), 10 * 60 * 1000).unref?.();
}

module.exports = { montar, rellenar, aliasDe };
