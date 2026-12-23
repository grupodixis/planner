// Utilidades de las pruebas: arrancar Planéalo contra una base de datos de pruebas y hacer peticiones como cada usuario.
// Solo datos inventados: el repositorio es público.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const PUERTO = Number(process.env.PRUEBAS_PUERTO || 3998);
const BASE = `http://127.0.0.1:${PUERTO}`;
const ADMIN = { email: 'admin@pruebas.local', password: 'Pruebas-Admin-123' };
let proceso = null;

async function arrancar(entorno = {}) {
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL (base de datos de pruebas)');
  proceso = spawn(process.execPath, ['src/server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PUERTO), ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, ARCHIVOS_DIR: fs.mkdtempSync('/tmp/s360-pruebas-'), GEMINI_API_KEY: '', NODE_ENV: 'test', ...entorno },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = ''; proceso.stdout.on('data', (d) => { log += d; }); proceso.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* aún arrancando */ }
    if (proceso.exitCode != null) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Planéalo no arranca:\n${log.slice(-3000)}`);
}
function parar() { if (proceso) proceso.kill(); }

async function pedir(metodo, ruta, { cookie, cuerpo, cabeceras } = {}) {
  if (cookie && /\/eventos$/.test(ruta)) return { status: 0, json: null, texto: '', headers: new Headers() };   // flujo de eventos en vivo: no termina
  let r;
  try { r = await fetch(BASE + ruta, { signal: AbortSignal.timeout(15000), method: metodo, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...(cabeceras || {}) }, body: cuerpo === undefined ? (metodo === 'GET' || metodo === 'HEAD' ? undefined : '{}') : JSON.stringify(cuerpo) }); }
  catch { return { status: 'tiempo', json: null, texto: '', headers: new Headers() }; }
  let json = null; const texto = await r.text(); try { json = JSON.parse(texto); } catch { /* no es JSON */ }
  return { status: r.status, json, texto, headers: r.headers };
}
async function entrar(email, password) {
  const r = await fetch(`${BASE}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const c = (r.headers.get('set-cookie') || '').split(';')[0];
  if (!r.ok || !c) throw new Error(`No entra ${email}: ${r.status} ${await r.text()}`);
  return c;
}
// usuarios de prueba creados directamente en la base de datos
async function crearUsuario(email, rol, password = 'Pruebas-Usuario-123', recursoId = null) {
  const { query } = require('../src/db');
  const hash = require('../src/auth').hashPassword(password);
  await query(`INSERT INTO usuarios (email, nombre, rol, recurso_id, password_hash, activo) VALUES ($1,$2,$3,$4,$5,TRUE)
    ON CONFLICT (email) DO UPDATE SET rol = $3, recurso_id = $4, password_hash = $5, activo = TRUE`, [email, `Prueba ${rol}`, rol, recursoId, hash]);
  return entrar(email, password);
}

// prefijos de las rutas montadas con `${base}` (si se añade otro archivo así, hay que ponerlo aquí o falla la prueba)
const PREFIJOS = { 'planos.js': ['/api/planos', '/api/mi-dia/planos'] };

// todas las rutas que monta la aplicación (leídas del código), con los parámetros puestos a 1
function rutas() {
  const out = new Map();
  const dir = path.join(__dirname, '..', 'src');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of s.matchAll(/app\.(get|post|put|patch|delete)\(\s*['`]([^'`]+)['`]/g)) {
      // rutas montadas con un prefijo variable: se prueban con cada prefijo conocido (auditoría 19/12/2026, H-15)
      const variantes = !m[2].includes('${') ? [m[2]] : m[2].includes('${base}') ? PREFIJOS[f] || [] : [];
      if (m[2].includes('${') && !variantes.length) throw new Error(`Ruta con prefijo variable sin prefijos conocidos en ${f}: ${m[2]}`);
      for (const original of variantes.map((pre) => m[2].replace('${base}', pre))) {
      const u = original.replace(/:(\w+)\([^)]*\)/g, '1').replace(/:(\w+)\??/g, '1').replace(/\*/g, 'x');
      out.set(`${m[1].toUpperCase()} ${u}`, { metodo: m[1].toUpperCase(), ruta: u, original, archivo: f });
      }
    }
  }
  return [...out.values()];
}

module.exports = { arrancar, parar, pedir, entrar, crearUsuario, rutas, ADMIN, BASE };
