/* 🛡 Control de seguridad del correo entrante (virus, troyanos, suplantación y fraude).
   Antes de que Planéalo haga NADA con un correo (leerlo con la IA, crear un cliente o un presupuesto, contestar con el
   acuse, pasar sus adjuntos a una factura o a una oferta), se revisa:
   · ADJUNTOS: programas y scripts (.exe, .js, .vbs, .bat, .ps1, .lnk, .iso…), dobles extensiones («factura.pdf.exe»),
     documentos con MACROS (.docm, .xlsm…, o un .doc/.xls/.docx con proyecto VBA dentro), archivos que dicen ser una
     cosa y son otra (un «.pdf» que no es un PDF, un programa de Windows con otro nombre), comprimidos con programas
     dentro o con CONTRASEÑA (el truco para que no los revise nadie), comprimidos que no se pueden mirar (.rar, .7z…),
     páginas web adjuntas (.html: formularios falsos para robar contraseñas) y PDF que lanzan programas o llevan scripts.
   · ANTIVIRUS: si el servidor tiene ClamAV (contenedor «clamav»), se pasa el correo entero por él.
   · REMITENTE: lo que dice el servidor de correo (SPF, DKIM, DMARC); alguien que se hace pasar por nuestro dominio sin
     superar esas pruebas; un nombre visible con otra dirección dentro; «responder a» de otro dominio.
   · FRAUDE: correos que piden cambiar la cuenta bancaria (el timo de la factura) y enlaces cuyo texto dice una web y
     llevan a otra, a una IP o a un programa.
   Resultado: «ok», «sospechoso» (se procesa, pero sin respuestas automáticas y con aviso) o «peligroso» (CUARENTENA:
   no se procesa, no se mueve, los adjuntos no se pueden descargar y se avisa a quien administra; una persona con
   permiso de usuarios lo libera o lo descarta). Lo que detecta el antivirus no se puede descargar nunca. */
const net = require('net');

const EJECUTABLES = new Set(`exe com scr pif bat cmd btm js jse vbs vbe wsf wsh wsc ws hta ps1 ps1xml ps2 psm1 psd1 msc msi msp mst
  jar lnk inf reg cpl dll ocx sys drv scf url iqy slk application appref-ms gadget vb vxd chm hlp shs shb
  iso img vhd vhdx dmg app pkg deb rpm sh bash ksh csh run bin elf apk xbap one onepkg settingcontent-ms library-ms search-ms
  xll xlam ppam sldm potm dotm docm xlsm xltm xlsb pptm ppsm accde mde ade adp mam maq mar mat mau mav maw mda mdb mdz`.split(/\s+/).filter(Boolean));
const MACROS = new Set(['docm', 'dotm', 'xlsm', 'xltm', 'xlsb', 'xlam', 'pptm', 'potm', 'ppsm', 'ppam', 'sldm']);
const COMPRIMIDOS_CIEGOS = new Set(['rar', '7z', 'ace', 'arj', 'cab', 'lzh', 'lha', 'tar', 'gz', 'tgz', 'bz2', 'tbz', 'xz', 'txz', 'z', 'zst', 'uue', 'xxe']);
const ZIPS = new Set(['zip', 'zipx']);
const OOXML = new Set(['docx', 'xlsx', 'pptx', 'dotx', 'xltx', 'potx', 'ppsx']);
const OLE = new Set(['doc', 'xls', 'ppt', 'dot', 'xlt', 'pot', 'pps', 'msg']);
const WEB = new Set(['html', 'htm', 'shtml', 'xhtml', 'mht', 'mhtml', 'svg', 'xht']);
const DOCUMENTOS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'tif', 'tiff', 'bmp', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'odt', 'ods', 'dwg', 'dxf', 'ppt', 'pptx']);
const CUENTA_BANCARIA = /(cambi\w*|nuev[oa]s?|actualiz\w*|modific\w*)\s+(de\s+(la\s+|nuestr[oa]s?\s+)?)?(n[úu]mero\s+de\s+)?(cuenta(\s+bancaria)?|iban|datos\s+bancarios|entidad\s+bancaria)|(bank\s+details|account\s+details)\s+(have\s+)?chang/i;
const ACORTADORES = /^(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|cutt\.ly|rebrand\.ly|shorturl\.at|rb\.gy|t\.ly|s\.id)$/i;

const ext = (n) => { const m = String(n || '').toLowerCase().trim().replace(/[\s.]+$/, '').match(/\.([a-z0-9-]{1,20})$/); return m ? m[1] : ''; };
const dominio = (correo) => String(correo || '').toLowerCase().split('@')[1]?.replace(/[>\s]/g, '') || '';
const raiz = (d) => String(d || '').toLowerCase().split('.').slice(-2).join('.');

/* ---------- mirar dentro de los archivos ---------- */
const empieza = (b, sig) => b.length >= sig.length && sig.every((x, i) => b[i] === x);
function magia(b) {
  if (!Buffer.isBuffer(b) || b.length < 4) return 'vacio';
  if (empieza(b, [0x4d, 0x5a])) return 'exe';                       // MZ: programa de Windows
  if (empieza(b, [0x7f, 0x45, 0x4c, 0x46])) return 'elf';           // programa de Linux
  if (empieza(b, [0xcf, 0xfa, 0xed, 0xfe]) || empieza(b, [0xfe, 0xed, 0xfa, 0xce])) return 'macho';
  if (empieza(b, [0x25, 0x50, 0x44, 0x46])) return 'pdf';
  if (b.slice(0, 1024).includes('%PDF-')) return 'pdf';             // (algunos llevan basura delante)
  if (empieza(b, [0x50, 0x4b, 0x03, 0x04]) || empieza(b, [0x50, 0x4b, 0x05, 0x06])) return 'zip';
  if (empieza(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'ole';
  if (empieza(b, [0x52, 0x61, 0x72, 0x21])) return 'rar';
  if (empieza(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7z';
  if (empieza(b, [0x1f, 0x8b])) return 'gz';
  if (empieza(b, [0xff, 0xd8, 0xff])) return 'jpg';
  if (empieza(b, [0x89, 0x50, 0x4e, 0x47])) return 'png';
  if (empieza(b, [0x47, 0x49, 0x46, 0x38])) return 'gif';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.length > 0x8006 && b.toString('latin1', 0x8001, 0x8006) === 'CD001') return 'iso';
  return 'otro';
}
// Índice de un ZIP (sin descomprimir): nombres y si van cifrados
function indiceZip(b) {
  const out = [];
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  const n = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  for (let k = 0; k < n && k < 5000 && p + 46 <= b.length; k++) {
    if (b.readUInt32LE(p) !== 0x02014b50) break;
    const flags = b.readUInt16LE(p + 8);
    const ln = b.readUInt16LE(p + 28); const le = b.readUInt16LE(p + 30); const lc = b.readUInt16LE(p + 32);
    out.push({ nombre: b.toString('utf8', p + 46, Math.min(b.length, p + 46 + ln)), cifrado: !!(flags & 1) });
    p += 46 + ln + le + lc;
  }
  return out;
}
// Un nombre de archivo (suelto o dentro de un comprimido): qué tiene de malo
function nombreMalo(nombre) {
  const n = String(nombre || '').toLowerCase();
  const e = ext(n);
  const partes = n.replace(/[\s.]+$/, '').split('.');
  if (/[‮‭‎‏]/.test(nombre)) return 'nombre con caracteres que dan la vuelta al texto (truco para esconder la extensión)';
  if (partes.length >= 3 && DOCUMENTOS.has(partes[partes.length - 2]) && EJECUTABLES.has(e)) return `doble extensión «.${partes[partes.length - 2]}.${e}»: parece un documento y es un programa`;
  if (MACROS.has(e)) return `documento con macros (.${e})`;
  if (EJECUTABLES.has(e)) return `programa o script (.${e})`;
  if (/\s{6,}\S+$/.test(String(nombre || ''))) return 'nombre con muchos espacios para esconder la extensión';
  return null;
}

/* ---------- un adjunto ---------- */
function revisarAdjunto(nombre, tipo, datos) {
  const e = ext(nombre);
  const motivos = []; let nivel = 'ok';
  const peligro = (m) => { motivos.push(m); nivel = 'peligroso'; };
  const ojo = (m) => { motivos.push(m); if (nivel === 'ok') nivel = 'sospechoso'; };
  const malo = nombreMalo(nombre);
  if (malo) peligro(malo);
  const mg = magia(datos);
  if (['exe', 'elf', 'macho'].includes(mg) && !malo) peligro('es un programa ejecutable aunque el nombre diga otra cosa');
  if (mg === 'iso' && e !== 'iso') peligro('es una imagen de disco (.iso) con otro nombre');
  if (e === 'pdf' && mg !== 'pdf' && mg !== 'vacio') peligro(`dice ser un PDF pero es ${mg === 'zip' ? 'un comprimido' : mg === 'otro' ? 'otra cosa' : `un ${mg}`}`);
  if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(e) && ['exe', 'zip', 'ole', 'pdf', 'rar', '7z'].includes(mg)) peligro(`dice ser una imagen pero es un ${mg}`);
  if (WEB.has(e) || /^text\/html|image\/svg/.test(String(tipo || ''))) ojo('página web adjunta (las usan para pedir contraseñas con formularios falsos)');
  if (COMPRIMIDOS_CIEGOS.has(e) || ['rar', '7z'].includes(mg)) ojo(`comprimido .${e || mg} que no se puede revisar por dentro`);
  if ((ZIPS.has(e) || OOXML.has(e) || mg === 'zip') && Buffer.isBuffer(datos)) {
    const idx = indiceZip(datos);
    if (idx) {
      if (OOXML.has(e) || idx.some((x) => /^\[Content_Types\]\.xml$/i.test(x.nombre))) {
        if (idx.some((x) => /vbaProject\.bin$/i.test(x.nombre))) peligro('documento de Office con macros dentro');
        if (idx.some((x) => /\/embeddings\/.*\.(bin|exe)$/i.test(x.nombre))) ojo('documento de Office con objetos incrustados');
      } else {
        if (idx.some((x) => x.cifrado)) peligro('comprimido con contraseña (así no lo revisa ningún antivirus)');
        const dentro = idx.map((x) => [x.nombre, nombreMalo(x.nombre.split('/').pop())]).find(([, m]) => m);
        if (dentro) peligro(`dentro del comprimido: «${dentro[0].slice(0, 80)}» — ${dentro[1]}`);
        else if (idx.some((x) => /\.(zip|rar|7z|iso|img)$/i.test(x.nombre))) ojo('comprimido dentro de otro comprimido');
        if (idx.some((x) => WEB.has(ext(x.nombre)))) ojo('página web dentro del comprimido');
      }
    } else if (ZIPS.has(e)) ojo('comprimido dañado o que no se puede leer');
  }
  if ((OLE.has(e) || mg === 'ole') && Buffer.isBuffer(datos)) {
    const s = datos.toString('latin1');
    if (/_VBA_PROJECT|VBA\x00P\x00R\x00O|Macros|\x00VBA\x00/.test(s) && /Attribute VB_|ThisDocument|ThisWorkbook|Auto_?Open|Document_Open|Workbook_Open/i.test(s)) peligro('documento de Office con macros');
  }
  if (mg === 'pdf' && Buffer.isBuffer(datos)) {
    const s = datos.toString('latin1');
    if (/\/Launch\b/.test(s)) peligro('PDF que intenta abrir un programa (/Launch)');
    else if (/\/EmbeddedFile\b/.test(s) && /\.(exe|scr|js|vbs|bat|cmd|ps1|hta|lnk|jar|docm|xlsm)\b/i.test(s)) peligro('PDF con un programa incrustado');
    else if (/\/(JavaScript|JS)\b/.test(s)) ojo('PDF con scripts (JavaScript)');
  }
  return { nivel, motivos };
}

/* ---------- remitente y texto ---------- */
function autenticacion(cab) {
  const ar = [].concat(cab.get?.('authentication-results') || []).map(String).join(' ').toLowerCase();
  if (!ar) return null;
  const r = (k) => (ar.match(new RegExp(`\\b${k}=(\\w+)`)) || [])[1] || null;
  return { spf: r('spf'), dkim: r('dkim'), dmarc: r('dmarc') };
}
function enlaces(html) {
  const out = [];
  const re = /<a\b[^>]*href\s*=\s*["']?([^"'\s>]+)[^>]*>([\s\S]*?)<\/a>/gi;
  let m; let k = 0;
  while ((m = re.exec(String(html || ''))) && k++ < 400) {
    const href = m[1].replace(/&amp;/g, '&');
    const visible = m[2].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').trim();
    let host = null; try { host = new URL(href).hostname.toLowerCase(); } catch { continue; }
    const vm = visible.match(/\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,})(?:\/\S*)?/i);
    let hostVisible = null;
    if (vm) { try { hostVisible = new URL(/^https?:/i.test(vm[1]) ? vm[1] : `http://${vm[1]}`).hostname.toLowerCase(); } catch { /* texto normal */ } }
    out.push({ href, host, visible, hostVisible });
  }
  return out;
}

/* ---------- antivirus (ClamAV por red: protocolo INSTREAM) ---------- */
const CLAMD_HOST = process.env.CLAMD_HOST || '';
const CLAMD_PORT = Number(process.env.CLAMD_PORT) || 3310;
let clamEstado = { disponible: null, version: null, comprobado: null };
function hablarClam(orden, cuerpo = null, ms = 60000) {
  return new Promise((resolve) => {
    if (!CLAMD_HOST) return resolve(null);
    const s = net.createConnection({ host: CLAMD_HOST, port: CLAMD_PORT });
    let resp = ''; let fin = false;
    const acabar = (v) => { if (fin) return; fin = true; s.destroy(); resolve(v); };
    s.setTimeout(ms, () => acabar(null));
    s.on('error', () => acabar(null));
    s.on('data', (d) => { resp += d.toString(); });
    s.on('end', () => acabar(resp.replace(/\0/g, '').trim()));
    s.on('connect', () => {
      s.write(`z${orden}\0`);
      if (cuerpo) {
        for (let i = 0; i < cuerpo.length; i += 64 * 1024) {
          const trozo = cuerpo.subarray(i, i + 64 * 1024);
          const len = Buffer.alloc(4); len.writeUInt32BE(trozo.length);
          s.write(len); s.write(trozo);
        }
        s.write(Buffer.alloc(4));
      }
    });
  });
}
async function estadoAntivirus() {
  if (!CLAMD_HOST) return { disponible: false, motivo: 'No hay antivirus configurado en el servidor (CLAMD_HOST)' };
  if (clamEstado.comprobado && Date.now() - clamEstado.comprobado < 5 * 60 * 1000) return clamEstado;
  const v = await hablarClam('VERSION', null, 5000);
  clamEstado = { disponible: !!v, version: v || null, comprobado: Date.now(), motivo: v ? null : 'El antivirus (ClamAV) no responde: puede estar arrancando o no estar instalado' };
  return clamEstado;
}
// → null (sin antivirus) | { limpio: true } | { virus: 'Nombre' }
async function escanear(buf) {
  if (!CLAMD_HOST || !Buffer.isBuffer(buf)) return null;
  const st = await estadoAntivirus();
  if (!st.disponible) return null;
  const r = await hablarClam('INSTREAM', buf);
  if (!r) return null;
  const m = r.match(/stream:\s*(.+)\s+FOUND/i);
  if (m) return { virus: m[1].trim() };
  if (/stream:\s*OK/i.test(r)) return { limpio: true };
  return null;   // (error del antivirus, p. ej. tamaño máximo: no decide)
}

/* ---------- el correo entero ---------- */
// m: lo de mailparser · source: el .eml · propios: dominios de nuestras cuentas
async function revisarCorreo(m, source, propios = [], { antivirus: conAV = true } = {}) {
  const motivos = []; let nivel = 'ok';
  const peligro = (x) => { motivos.push(x); nivel = 'peligroso'; };
  const ojo = (x) => { motivos.push(x); if (nivel === 'ok') nivel = 'sospechoso'; };
  const adjuntos = [];
  for (const a of (m.attachments || [])) {
    if (a.related && /^image\//.test(a.contentType) && (a.size || 0) < 40000) continue;
    const r = revisarAdjunto(a.filename || '', a.contentType, a.content);
    adjuntos.push({ nombre: a.filename || '', ...r });
    for (const x of r.motivos) (r.nivel === 'peligroso' ? peligro : ojo)(`«${(a.filename || 'adjunto').slice(0, 80)}»: ${x}`);
  }
  // remitente
  const de = m.from?.value?.[0] || {};
  const dDe = dominio(de.address);
  const aut = autenticacion(m.headers || new Map());
  const propio = dDe && propios.map((x) => String(x).toLowerCase()).some((p) => dDe === p || raiz(dDe) === raiz(p));
  if (aut) {
    const falla = ['spf', 'dkim', 'dmarc'].filter((k) => ['fail', 'softfail', 'permerror'].includes(aut[k]));
    const pasa = aut.spf === 'pass' || aut.dkim === 'pass';
    if (propio && !pasa) peligro(`se hace pasar por nuestro dominio (${dDe}) sin superar las pruebas del servidor (SPF/DKIM)`);
    else if (aut.dmarc === 'fail') peligro(`el dominio del remitente (${dDe}) dice que este correo no es suyo (DMARC no superado)`);
    else if (falla.length) ojo(`el remitente no supera ${falla.map((k) => k.toUpperCase()).join(' ni ')}`);
  }
  if (de.name && /@/.test(de.name)) {
    const enNombre = (de.name.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/) || [])[0];
    if (enNombre && enNombre.toLowerCase() !== String(de.address || '').toLowerCase()) ojo(`el nombre visible lleva otra dirección («${enNombre}») que no es la real (${de.address})`);
  }
  const rt = m.replyTo?.value?.[0]?.address;
  if (rt && dDe && raiz(dominio(rt)) !== raiz(dDe)) ojo(`las respuestas irían a otra dirección (${rt}), no a quien lo envía`);
  // texto: cambio de cuenta bancaria
  const txt = `${m.subject || ''}\n${m.text || ''}`;
  if (CUENTA_BANCARIA.test(txt)) ojo('habla de cambiar la cuenta bancaria: confirma por teléfono con el proveedor antes de pagar a una cuenta nueva');
  // enlaces engañosos
  const ens = enlaces(m.html);
  const engano = ens.find((l) => l.hostVisible && l.host && raiz(l.hostVisible) !== raiz(l.host) && !/^(www\.)?(safelinks\.protection\.outlook\.com|urldefense\.com|mandrillapp\.com|sendgrid\.net|list-manage\.com)$/i.test(l.host));
  if (engano) ojo(`un enlace dice «${engano.hostVisible}» pero lleva a «${engano.host}»`);
  if (ens.some((l) => /^\d{1,3}(\.\d{1,3}){3}$/.test(l.host))) ojo('enlace a una dirección IP en lugar de a una web');
  // solo enlaces a webs y mirando el archivo, no el dominio: «mailto:correos@proveedor.com» o «https://proveedor.com» no son un programa .com
  const archivoDe = (h) => { try { const u = new URL(h); return /^(https?|ftp):$/.test(u.protocol) ? u.pathname : ''; } catch { return ''; } };
  const descarga = ens.find((l) => EJECUTABLES.has(ext(archivoDe(l.href))));
  if (descarga) peligro(`enlace que descarga un programa (${descarga.href.slice(0, 100)})`);
  if (ens.some((l) => ACORTADORES.test(l.host)) && nivel !== 'ok') ojo('enlaces acortados que esconden adónde llevan');
  // antivirus
  let antivirus = null;
  const av = conAV ? await escanear(source) : null;
  if (av?.virus) { peligro(`el antivirus ha encontrado «${av.virus}»`); antivirus = av.virus; }
  return { nivel, motivos: [...new Set(motivos)].slice(0, 20), adjuntos, autenticacion: aut, antivirus, escaneado: av ? true : false, revisado: new Date().toISOString() };
}

module.exports = { revisarCorreo, revisarAdjunto, escanear, estadoAntivirus, indiceZip, nombreMalo, _magia: magia };
