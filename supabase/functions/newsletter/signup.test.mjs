// node --experimental-strip-types --test supabase/functions/newsletter/signup.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanEmail, cleanPurposes, communityLinks, confirmationMail } from './signup.ts';

test('solo acepta los permisos que existen', () => {
  assert.deepEqual(cleanPurposes(undefined), ['newsletter']);
  assert.deepEqual(cleanPurposes(['community', 'otro', 'community']), ['community']);
  assert.deepEqual(cleanPurposes(['community', 'newsletter']), ['newsletter', 'community']);
  assert.deepEqual(cleanPurposes('newsletter'), []);
  assert.deepEqual(cleanPurposes([]), []);
});

test('limpia el correo', () => {
  assert.equal(cleanEmail('  Ana@Ejemplo.ORG '), 'ana@ejemplo.org');
  assert.equal(cleanEmail('ana@ejemplo'), null);
});

test('da solo enlaces https puestos en Ajustes', () => {
  assert.deepEqual(communityLinks(null), []);
  assert.deepEqual(communityLinks({ telegram_group_url: 'javascript:alert(1)', telegram_channel_url: 'https://t.me/c' }),
    [{ kind: 'channel', url: 'https://t.me/c' }]);
});

test('el correo dice lo que se ha pedido y no lleva la invitación', () => {
  const link = 'https://e.org/boletin/#t=x';
  const solo = confirmationMail('S', link, ['newsletter'], 7);
  assert.doesNotMatch(solo.text + solo.html, /Telegram|comunidad/);
  const ambos = confirmationMail('S', link, ['newsletter', 'community'], 7);
  assert.match(ambos.text, /novedades de S y entrar en su comunidad de Telegram/);
  assert.doesNotMatch(ambos.text + ambos.html, /t\.me/);
});
