// Códigos de la verificación en dos pasos: los vectores oficiales del RFC 6238 (SHA-1)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dp = require('../src/dos-pasos');

test('TOTP coincide con el RFC 6238', () => {
  const secreto = dp.base32(Buffer.from('12345678901234567890'));
  for (const [t, esperado] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']]) {
    assert.equal(dp.totp(secreto, Math.floor(t / 30)), esperado);
  }
});
test('un código no vale dos veces y se admite ±30 s', () => {
  const s = dp.base32(Buffer.from('clave-de-pruebas-123'));
  const paso = Math.floor(Date.now() / 30000);
  assert.equal(dp.comprobar(s, dp.totp(s, paso), null), paso);
  assert.equal(dp.comprobar(s, dp.totp(s, paso), paso), null);
  assert.equal(dp.comprobar(s, dp.totp(s, paso - 1), null), paso - 1);
  assert.equal(dp.comprobar(s, '000000x', null), null);
});
