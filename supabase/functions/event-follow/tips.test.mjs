// node --experimental-strip-types --test supabase/functions/event-follow/tips.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestPhoto, senderName, takeTip } from './tips.ts';

const photo = [{ file_id: 's', file_unique_id: 'us', width: 90, height: 120 }, { file_id: 'm', file_unique_id: 'um', width: 960, height: 1280 }, { file_id: 'l', file_unique_id: 'ul', width: 1920, height: 2560 }];
const message = (o = {}) => ({ message_id: 5, chat: { id: -1001, type: 'supergroup' }, from: { username: 'ana' }, photo, caption: 'Vengan', ...o });
const good = { title: 'Taller', starts_on: '2027-01-20' };
async function run(m, draft = good, claimed = 1) {
  const log = [];
  const got = await takeTip(m, {
    group: '-1001', today: '2027-01-10', call: async (method, p) => { log.push([method, p]); return { message_id: 6 }; },
    read: async (...a) => { log.push(['read', ...a]); if (draft instanceof Error) throw draft; return draft; },
    tips: { claim: async (c) => { log.push(['claim', c]); return claimed; }, save: async (...a) => { log.push(['save', ...a]); }, drop: async (id) => { log.push(['drop', id]); } }
  }).catch((e) => e);
  return { got, log, names: log.map((x) => x[0]) };
}

test('un cartel de un evento queda pendiente y se contesta', async () => {
  const { got, log, names } = await run(message());
  assert.equal(got, 'pending');
  assert.deepEqual(names, ['claim', 'read', 'save', 'sendMessage', 'save']);
  assert.equal(log[0][1].file, 'm');
  assert.equal(log[0][1].via, '@ana');
  assert.equal(log[4][3], 6);
});

test('otra foto, o algo que ya pasó, no se guarda ni se contesta', async () => {
  for (const d of [null, {}, { title: 'Playa' }, { title: 'Fiesta', starts_on: '2027-01-02' }]) {
    const { got, names } = await run(message(), d);
    assert.equal(got, 'ignored');
    assert.deepEqual(names, ['claim', 'read', 'drop']);
  }
  assert.deepEqual((await run(message(), new Error('x'))).names, ['claim', 'read', 'drop']);
});

test('otro grupo, otro bot, un canal o texto sin foto no se miran; repetido, tampoco', async () => {
  for (const o of [{ chat: { id: -2, type: 'group' } }, { from: { is_bot: true } }, { is_automatic_forward: true }, { photo: undefined }]) {
    assert.deepEqual((await run(message(o))).names, []);
  }
  assert.deepEqual((await run(message(), good, null)).names, ['claim']);
});

test('quién lo manda: usuario, nombre o nadie si es en anónimo', () => {
  assert.equal(senderName(message({ from: { first_name: 'Ana', last_name: 'Pérez' } })), 'Ana Pérez');
  assert.equal(senderName(message({ sender_chat: { id: -1001 }, from: { is_bot: true, username: 'GroupAnonymousBot' } })), null);
  assert.equal(bestPhoto([photo[2]]).file_id, 'l');
});
