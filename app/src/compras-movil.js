/* Compras en el móvil: qué falta por pedir (lo que frena obras, por prioridad) y qué está pedido sin llegar.
   Solo consultar; los pedidos se preparan y se envían en el ordenador. */
const auth = require('./auth');

const PUEDE = ['compras', 'aprobar_compras', 'autorizar_compras_locales'];
const puede = (u) => PUEDE.some((k) => auth.tiene(u, k));

async function datos(u) {
  const est = await require('./estado-proyectos').calcular(u);
  const hoy = est.hoy;
  const pronto = new Date(Date.parse(hoy) + 14 * 864e5).toISOString().slice(0, 10);
  const base = (p) => ({ id: p.id, codigo: p.codigo, alias: p.alias || null, cliente: p.cliente || null, prio: p.prio || null, url: p.url });
  const pedir = []; const llegar = [];
  for (const p of est.proyectos) {
    const m = p.material || { sin_pedir: [], por_llegar: [] };
    if (m.sin_pedir.length) {
      const urgentes = m.sin_pedir.filter((l) => l.necesita && l.necesita <= pronto).length;
      pedir.push({ ...base(p), n: m.sin_pedir.length, urgentes, necesita: m.sin_pedir.find((l) => l.necesita)?.necesita || null, items: m.sin_pedir.slice(0, 8) });
    }
    if (m.por_llegar.length) {
      llegar.push({ ...base(p), n: m.por_llegar.length, tarde: m.por_llegar.filter((l) => l.tarde).length, items: m.por_llegar.slice(0, 8) });
    }
  }
  // primero lo que se necesita pronto; dentro, por prioridad del proyecto (ya vienen así)
  pedir.sort((a, b) => (!!b.urgentes - !!a.urgentes) || 0);
  llegar.sort((a, b) => (!!b.tarde - !!a.tarde) || 0);
  return {
    hoy, pedir, llegar,
    resumen: { pedir: pedir.reduce((s, x) => s + x.n, 0), urgentes: pedir.reduce((s, x) => s + x.urgentes, 0), llegar: llegar.reduce((s, x) => s + x.n, 0), tarde: llegar.reduce((s, x) => s + x.tarde, 0) },
  };
}

function montar(app, asyncH) {
  const solo = (req, res, next) => (puede(req.usuario) ? next() : res.status(403).json({ error: 'No tienes permiso de compras' }));
  app.get('/api/movil/compras', solo, asyncH(async (req, res) => res.json(await datos(req.usuario))));
  app.get('/api/movil/compras/resumen', solo, asyncH(async (req, res) => res.json((await datos(req.usuario)).resumen)));
}

module.exports = { montar, puede };
