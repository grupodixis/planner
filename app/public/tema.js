/* ☀️ Tema de cada persona: oscuro (el normal), claro, suave o el del aparato. Va en la cabecera, antes de los estilos, para que
   la pantalla no parpadee. Se guarda en su cuenta (/api/me) y aquí una copia, para que salga a la primera y sin conexión. */
(() => {
  'use strict';
  const TEMAS = ['oscuro', 'claro', 'suave', 'sistema'];
  const noche = window.matchMedia('(prefers-color-scheme: dark)');
  const leer = () => { try { const t = localStorage.getItem('planealo_tema'); return TEMAS.includes(t) ? t : 'oscuro'; } catch { return 'oscuro'; } };
  let actual = leer();
  function aplicar() {
    const t = actual === 'sistema' ? (noche.matches ? 'oscuro' : 'claro') : actual;
    if (t === 'oscuro') document.documentElement.removeAttribute('data-tema'); else document.documentElement.setAttribute('data-tema', t);
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = { claro: '#f3f4f6', suave: '#e6e3dc' }[t] || '#141414';
  }
  function poner(t) {
    if (!TEMAS.includes(t) || t === actual) return;
    actual = t; try { localStorage.setItem('planealo_tema', t); } catch { /* sin guardar: vale para esta pantalla */ }
    aplicar();
  }
  aplicar();
  document.addEventListener('DOMContentLoaded', aplicar);
  noche.addEventListener?.('change', aplicar);
  window.addEventListener('storage', (e) => { if (e.key === 'planealo_tema') { actual = leer(); aplicar(); } });   // otra pestaña o el marco de la app
  window.s360Tema = { poner, actual: () => actual, deCuenta: (u) => { if (u && 'tema' in u) poner(u.tema || 'oscuro'); },
    OPCIONES: [['oscuro', '🌙 Oscuro'], ['claro', '☀️ Claro'], ['suave', '🌤 Claro suave'], ['sistema', '💻 El de mi aparato']] };
})();
