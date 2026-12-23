/* ☀️ tema-claro.css se genera de los estilos: si se cambia un color y no se vuelve a generar, el tema claro se queda atrás */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
test('el tema claro está al día (npm run tema)', () => {
  const { generar, SALIDA } = require('../tools/tema-claro');
  assert.equal(fs.readFileSync(SALIDA, 'utf8') === generar(), true, 'ejecuta «npm run tema» y súbelo');
});
