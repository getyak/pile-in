import test from 'node:test';
import assert from 'node:assert/strict';
import { CredentialVault } from './vault.mjs';

test('redaction keeps nested keys and own properties safe across token changes', () => {
  const vault = Object.create(CredentialVault.prototype);
  vault.secrets = new Set(['fixture-secret', 'fixture-secret-extended']);
  const data = JSON.parse('{"__proto__":{"nested":["fixture-secret-extended",{"fixture-secret":"fixture-secret-suffix"}]},"other":[0,false,null]}');
  const result = vault.redact(data, 'fixture-secret-suffix');
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
  assert.equal(Object.hasOwn(result, '__proto__'), true);
  assert.deepEqual(result.__proto__.nested, ['[REDACTED]', { '[REDACTED]': '[REDACTED]' }]);
  assert.deepEqual(result.other, data.other);
  assert.notEqual(result.other, data.other);
  assert.equal(data.__proto__.nested[0], 'fixture-secret-extended');
  assert.equal(vault.redactString('fixture-secret-suffix'), '[REDACTED]-suffix');
  vault.secrets.add('fixture-secret-suffix');
  assert.deepEqual(vault.redact(data), result);
  vault.close();
  assert.deepEqual(vault.redact(data), data);
  assert.notEqual(vault.redact(data).__proto__, data.__proto__);
});
