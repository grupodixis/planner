/* La conversación del Compositor: crear, dividir, unir y quitar partidas sin perder material, tramos, importe ni orden (M-0012) */
const test = require('node:test');
const assert = require('node:assert');
const { aplicarChat } = require('../src/compositor');

const tarea = (ref, x = {}) => ({ ref_externa: ref, nombre: 'Hacer', horas: 4, operarios: 1, area_tipo: 'taller', ...x });
const base = () => ({ formato: 's360-import/2', proyecto: { ref_externa: 'X', nombre: 'Pilares', partidas: [
  { ref_externa: 'X/01', codigo: '01', nombre: 'Pilares', pvp: 1000, presupuesto: { material: 400, mano_obra: 300 }, extra: { presupuesto_partida_id: 9 },
    materiales: [{ ref_externa: 'X/01/M01', descripcion: 'HEB 140', cantidad: 12, unidad: 'ml' }, { ref_externa: 'X/01/M02', descripcion: 'Placa', cantidad: 4, unidad: 'ud' }],
    piezas: [{ pieza: 'T1' }, { pieza: 'T2' }],
    ots: [{ ref_externa: 'X/01/OT1', titulo: 'Taller', tareas: [tarea('X/01/OT1/T1'), tarea('X/01/OT1/T2', { despues_de: ['X/01/OT1/T1'] })] }] },
  { ref_externa: 'X/02', codigo: '02', nombre: 'Remates', ots: [{ ref_externa: 'X/02/OT1', titulo: 'Obra', tareas: [tarea('X/02/OT1/T1', { despues_de: [{ ref: 'X/01/OT1/T2', espera_h: 24 }] })] }] },
] } });
const refs = (d) => d.proyecto.partidas.flatMap((p) => p.ots.flatMap((o) => o.tareas.map((t) => t.ref_externa)));
const deps = (d) => d.proyecto.partidas.flatMap((p) => p.ots.flatMap((o) => o.tareas.flatMap((t) => (t.despues_de || []).map((x) => x.ref || x))));

test('dividir una partida: nacen las nuevas en su sitio y se reparte todo', () => {
  const r = aplicarChat(base(), { quitar_partidas: ['X/01'], partidas: [
    { ref_externa: 'nueva-1', viene_de: 'X/01', codigo: '01', nombre: 'Pilar A', ots: [{ titulo: 'Taller', tareas: [
      { ref_externa: 'X/01/OT1/T1', nombre: 'Cortar', horas: 6, operarios: 1, materiales: [{ ref: 'X/01/M01', cantidad: 5 }], piezas: ['T1'] },
      { ref_externa: 'X/01/OT1/T2', nombre: 'Soldar', horas: 3, operarios: 1, despues_de: ['X/01/OT1/T1'] }] }] },
    { ref_externa: 'nueva-2', viene_de: 'X/01', codigo: '03', nombre: 'Pilar B', ots: [{ titulo: 'Taller', tareas: [{ ref_externa: 'a', nombre: 'Cortar', horas: 3, operarios: 1, materiales: [{ ref: 'X/01/M01', cantidad: 7 }], piezas: ['T2'] }] }] }] });
  const P = r.datos.proyecto.partidas;
  assert.deepEqual(P.map((p) => p.codigo), ['01', '03', '02']);
  assert.deepEqual(r.creadas, ['01', '03']); assert.deepEqual(r.quitadas, ['01']);
  assert.equal(new Set(P.map((p) => p.ref_externa)).size, 3); assert.equal(new Set(refs(r.datos)).size, refs(r.datos).length);
  const suma = (d) => P.flatMap((p) => p.materiales || []).filter((m) => m.descripcion === d).reduce((s, m) => s + m.cantidad, 0);
  assert.equal(suma('HEB 140'), 12); assert.equal(suma('Placa'), 4);
  for (const p of P) for (const t of p.ots.flatMap((o) => o.tareas)) for (const m of t.materiales || []) assert.ok(p.materiales.some((x) => x.ref_externa === m.ref), 'el material es de su partida');
  assert.equal(P[0].pvp + P[1].pvp, 1000); assert.equal(P[0].pvp, 750); assert.equal(P[0].presupuesto.material + P[1].presupuesto.material, 400);
  assert.deepEqual(P[0].piezas, [{ pieza: 'T1' }]); assert.deepEqual(P[1].piezas, [{ pieza: 'T2' }]);
  assert.equal(deps(r.datos).length, 2); for (const x of deps(r.datos)) assert.ok(refs(r.datos).includes(x));   // también la de la 02, que no se tocó
});
test('si una nueva viene vacía, no se borra la antigua', () => {
  const r = aplicarChat(base(), { quitar_partidas: ['X/01'], partidas: [{ ref_externa: 'nueva-1', viene_de: 'X/01', codigo: '05', nombre: 'Vacía', ots: [] }] });
  assert.deepEqual(r.datos.proyecto.partidas.map((p) => p.codigo), ['01', '02']); assert.equal(r.cambiado, false); assert.ok(r.avisos.length);
});
test('nueva suelta con código repetido: no pisa la que hay', () => {
  const r = aplicarChat(base(), { partidas: [{ ref_externa: 'nueva-1', codigo: '02', nombre: 'Transporte', materiales_nuevos: [{ clave: 'N1', descripcion: 'Cinchas', cantidad: 2, unidad: 'ud' }], ots: [{ titulo: 'T', tareas: [{ nombre: 'Llevar', horas: 2, materiales: [{ ref: 'N1', cantidad: 2 }] }] }] }] });
  const P = r.datos.proyecto.partidas; assert.deepEqual(P.map((p) => p.codigo), ['01', '02', '03']); assert.equal(P[1].nombre, 'Remates');
  assert.equal(P[2].ots[0].tareas[0].materiales[0].ref, P[2].materiales[0].ref_externa);
});
test('sacar parte de una partida que sigue: el material se descuenta', () => {
  const r = aplicarChat(base(), { partidas: [{ ref_externa: 'nueva-1', viene_de: 'X/01', codigo: '09', nombre: 'Aparte', ots: [{ titulo: 'T', tareas: [{ nombre: 'Cortar', horas: 2, materiales: [{ ref: 'X/01/M01', cantidad: 5 }] }] }] }] });
  const P = r.datos.proyecto.partidas; assert.deepEqual(P.map((p) => p.codigo), ['01', '09', '02']); assert.equal(P[0].materiales[0].cantidad, 7); assert.equal(P[0].pvp, 1000);
});
test('unir: la que queda recibe material e importe', () => {
  const b = base(); b.proyecto.partidas[1].pvp = 200; b.proyecto.partidas[1].materiales = [{ ref_externa: 'X/02/M01', descripcion: 'Chapa', cantidad: 3, unidad: 'm2' }];
  const r = aplicarChat(b, { quitar_partidas: ['X/02'], partidas: [{ ref_externa: 'X/01', absorbe: ['X/02'], ots: [...b.proyecto.partidas[0].ots, { titulo: 'Obra', tareas: [{ ref_externa: 'X/02/OT1/T1', nombre: 'Rematar', horas: 4, materiales: [{ ref: 'X/02/M01', cantidad: 3 }], despues_de: ['X/01/OT1/T2'] }] }] }] });
  const [p, ...mas] = r.datos.proyecto.partidas; assert.equal(mas.length, 0); assert.equal(p.pvp, 1200); assert.equal(p.materiales.length, 3);
  assert.equal(p.ots[1].tareas[0].materiales[0].ref, p.materiales[2].ref_externa); assert.equal(deps(r.datos).length, 2);
});
test('nunca se queda sin partidas, y quitar avisa de lo que se va', () => {
  assert.equal(aplicarChat(base(), { quitar_partidas: ['X/01', 'X/02'] }).datos.proyecto.partidas.length, 2);
  const r = aplicarChat(base(), { quitar_partidas: ['01'] }); assert.deepEqual(r.quitadas, ['01']); assert.match(r.avisos[0], /importe vendido/); assert.deepEqual(deps(r.datos), []);
});
test('una pregunta no cambia nada', () => { const r = aplicarChat(base(), { respuesta: '¿Cuántos?', partidas: [] }); assert.equal(r.cambiado, false); assert.deepEqual(r.datos, base()); });
