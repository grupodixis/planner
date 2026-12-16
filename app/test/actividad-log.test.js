// 📜 Log de actividad: cómo se lee cada línea y el reparto de una jornada de oficina
const test = require('node:test');
const assert = require('node:assert');
const log = require('../src/actividad-log');
const { repartir } = require('../src/reparto-actividad');

test('el texto de una línea dice qué se hizo y en qué módulo', () => {
  assert.strictEqual(log.texto({ metodo: 'PUT', ruta: '/api/p2/presupuestos/:id', modulo: 'p2', n: 1 }), 'Cambió presupuesto');
  assert.match(log.texto({ metodo: 'POST', ruta: '/api/compras/pedidos/:id/enviar', modulo: 'compras', n: 3 }), /^Acción en pedido .* \(3 veces\)$/);
  assert.match(log.texto({ metodo: 'EXT', ruta: 'onshape', modulo: 'onshape', n: 1 }), /^Trabajó en Onshape/);
});

test('cada módulo con área conocida', () => {
  for (const [, [area]] of Object.entries(log.MODULOS)) assert.ok(['comercial', 'administracion', 'rrhh', 'operaciones', 'tecnico', 'compras', 'logistica'].includes(area));
});

test('lo fijo se respeta: solo se reparten los cuartos libres y por peso', () => {
  const libres = []; for (let q = 7; q < 15; q += 0.25) if (q < 9 || q >= 11) libres.push(q);   // 9–11 planificado
  const t = repartir(libres, [{ k: 'a', peso: 3 }, { k: 'b', peso: 1 }]);
  const horas = (k) => t.filter((x) => x.g.k === k).reduce((s, x) => s + (x.hasta - x.desde), 0);
  assert.strictEqual(horas('a') + horas('b'), 6);
  assert.strictEqual(horas('a'), 4.5);
  assert.ok(!t.some((x) => x.desde < 11 && x.hasta > 9), 'nada pisa lo planificado');
});
