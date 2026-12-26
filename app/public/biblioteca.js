/* 📚 Biblioteca en el ordenador (Recursos › Biblioteca): la pantalla está en biblioteca-ui.js */
(async () => {
  'use strict';
  let yo; try { yo = await window.s360.api('GET', '/api/me'); } catch { location.href = '/login.html'; return; }
  window.s360.iniciar(yo); window.Biblioteca.montar(document.getElementById('biblioteca'));
})();
