// node --experimental-strip-types --test supabase/functions/event-follow/bot.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TelegramError } from '../_shared/telegram.ts';
import { answer, askMessage, sendEvent, unreachable, updateMessage } from './bot.ts';

const activity = {
  id: 5, path: 'canarias/tenerife/2027-01-20/taller', title: 'Taller <b>', item_name: 'Huerta', mode: 'in_person',
  address: 'Plaza 1', locality: 'Arico', area: 'Tenerife', starts_on: '2027-01-20', ends_on: '2027-01-20', starts_at: '10:00:00', ends_at: null
};
const site = { agendaUrl: 'https://e.org/agenda.html', supabaseUrl: 'https://s.org' };
const other = (id, more) => ({ ...activity, id, title: `Otro ${id}`, ...more });
function bench(following = []) {
  const calls = [], all = new Map(following.map((a) => [a.id, a])), last = [], rated = [];
  const follows = {
    activity: async (id) => (id === 5 ? activity : null), add: async (id) => { all.set(id, activity); return true; },
    sent: async (...a) => { last.push(a); },
    drop: async (_chat, id) => { if (id === undefined) all.clear(); else all.delete(id); },
    list: async () => [...all.values()],
    rate: async (id, _chat, attended, stars) => { rated.push([id, attended, stars]); return all.has(id); },
    awaitComment: async (...a) => { last.push(a); }, comment: async (_chat, message, text) => { if (message !== 77) return false; rated.push(text); return true; }
  };
  const go = (u) => answer(u, { call: async (m, p) => { calls.push([m, p]); return { message_id: 77 }; }, follows, site, today: '2027-01-10' });
  const chat = { id: 9, type: 'private' };
  return { calls, all, last, rated, go, write: (text, type = 'private') => go({ message: { text, chat: { id: 9, type } } }), press: (data) => go({ callback_query: { id: 'q', data, message: { message_id: 1, chat } } }) };
}
const news = (more) => ({ id: 1, activity_id: 5, kind: 'news', body: 'Traigan <guantes>', extra: null, ...more });

test('«Iniciar» sigue el evento y guarda el mensaje para enlazar las novedades', async () => {
  const b = bench();
  await b.write('/start a5');
  assert.deepEqual([...b.all.keys()], [5]);
  assert.match(b.calls[0][1].text, /^<b>Taller &lt;b&gt;<\/b>\n🗓 Miércoles.*\n📍 Plaza 1, Arico, Tenerife\n\n🔔/);
  assert.deepEqual(b.last, [[5, 9, 77]]);
});

test('el que ya no se puede seguir no se apunta', async () => {
  const b = bench();
  await b.write('/start a6');
  assert.equal(b.all.size, 0);
  assert.match(b.calls[0][1].text, /ya no se puede/);
});

test('en los grupos no contesta', async () => {
  const b = bench([activity]);
  await b.write('/parar', 'supergroup');
  await b.write('/start a5', 'group');
  assert.equal(b.calls.length, 0);
  assert.equal(b.all.size, 1);
});

test('dejar de seguir quita solo ese evento; /parar y bloquear, todos', async () => {
  let b = bench([activity, other(7)]);
  await b.press('leave:5');
  assert.deepEqual([...b.all.keys()], [7]);
  await b.write('/parar');
  assert.equal(b.all.size, 0);
  b = bench([activity]);
  await b.press('leave:x');
  assert.equal(b.all.size, 1);
  await b.go({ my_chat_member: { chat: { id: 9, type: 'private' }, new_chat_member: { status: 'kicked' } } });
  assert.equal(b.all.size, 0);
});

test('Mis eventos: próximos por fecha con los aplazados, y aparte los pasados', async () => {
  const b = bench([activity, other(7, { starts_on: '2027-01-12', ends_on: '2027-01-12' }),
    other(8, { starts_on: '2027-01-02', ends_on: '2027-01-02', notice: 'postponed' }), other(9, { starts_on: '2027-01-03', ends_on: '2027-01-03' })]);
  await b.write('/mis_eventos');
  const [, m] = b.calls[0];
  assert.match(m.text, /^<b>Próximos[\s\S]*Otro 8<\/a>\nAplazado, sin fecha nueva[\s\S]*Otro 7[\s\S]*Taller/);
  assert.doesNotMatch(m.text, /Otro 9/);
  assert.equal(m.reply_markup.inline_keyboard[1][0].text, 'Pasados (1)');
  await b.press('mine:past');
  assert.match(b.calls.at(-1)[1].text, /pasados[\s\S]*Otro 9/);
  await b.press('pick:7');
  assert.ok(!b.all.has(7));
  assert.equal(b.calls.at(-1)[1].reply_markup.inline_keyboard.length, 3);
});

test('cada novedad empieza por su evento y lleva junto lo que es solo para quienes lo siguen', () => {
  const m = updateMessage(activity, news({ extra: 'Tel. 600' }), site);
  assert.match(m.text, /^<b>Taller &lt;b&gt;<\/b>\n🗓[^\n]*\n📍[^\n]*\n\n📣 <b>Novedad<\/b>\n\nTraigan &lt;guantes&gt;\n\n🔒 <b>Solo para quienes lo siguen<\/b>\nTel\. 600$/);
  assert.deepEqual(m.reply_markup.inline_keyboard[0].map((x) => x.text), ['Ver evento', 'Dejar de seguir']);
  assert.doesNotMatch(updateMessage(activity, news({ kind: 'cancelled', body: null }), site).text, /Solo para|Motivo/);
});

test('lleva el cartel, con banda si la hay, y responde al mensaje anterior', async () => {
  const sent = [];
  const call = async (m, p) => { sent.push([m, p]); return { message_id: 3 }; };
  const a = { ...activity, img: 'actividades/A/1.jpg', notice_img: 'actividades/A/2.jpg', notice: 'cancelled' };
  assert.equal(await sendEvent(call, 9, updateMessage(a, news({ kind: 'cancelled' }), site), 77), 3);
  assert.equal(sent[0][0], 'sendPhoto');
  assert.match(sent[0][1].photo, /2\.jpg$/);
  assert.equal(sent[0][1].reply_parameters.message_id, 77);
  // Demasiado largo para un pie de foto: sigue siendo un solo mensaje, con el cartel encima.
  await sendEvent(call, 9, updateMessage(a, news({ body: 'x'.repeat(1000), extra: 'y'.repeat(1000) }), site));
  assert.equal(sent.length, 2);
  assert.equal(sent[1][0], 'sendMessage');
  assert.match(sent[1][1].link_preview_options.url, /2\.jpg$/);
});

test('si Telegram no admite el cartel, sale sin él; si bloqueó el bot, no insiste', async () => {
  const m = updateMessage({ ...activity, img: 'actividades/A/1.webp' }, news(), site);
  const run = (error) => { const made = []; return [made, sendEvent(async (x) => { made.push(x); if (x === 'sendPhoto') throw error; return { message_id: 1 }; }, 9, m)]; };
  const [made, ok] = run(new TelegramError('Bad Request: wrong file', 400));
  await ok;
  assert.deepEqual(made, ['sendPhoto', 'sendMessage']);
  const [once, no] = run(new TelegramError('Forbidden: bot was blocked by the user', 403));
  await assert.rejects(no, unreachable);
  assert.equal(once.length, 1);
  assert.ok(!unreachable(new TelegramError('Too Many Requests', 429)));
});

test('al terminar pregunta si fue; si fue, estrellas y comentario opcional', async () => {
  const m = askMessage(activity, site);
  assert.match(m.text, /^<b>Taller[\s\S]*¿Qué tal fue\?/);
  assert.deepEqual(m.reply_markup.inline_keyboard[0].map((x) => x.callback_data), ['went:5', 'missed:5']);
  const b = bench([activity]);
  await b.press('went:5');
  assert.equal(b.calls.at(-1)[1].reply_markup.inline_keyboard[0].length, 5);
  await b.press('star:5:4');
  assert.ok(b.calls.at(-1)[1].reply_markup.force_reply);
  assert.deepEqual(b.last, [[5, 9, 77]]);
  const reply = (id, text) => b.go({ message: { text, chat: { id: 9, type: 'private' }, reply_to_message: { message_id: id } } });
  await reply(77, 'Muy bien');
  assert.match(b.calls.at(-1)[1].text, /^Guardado/);
  await reply(3, 'otra cosa');
  assert.match(b.calls.at(-1)[1].text, /Próximos/);
  await b.press('star:5:9');
  assert.deepEqual(b.rated, [[5, true, undefined], [5, true, 4], 'Muy bien']);
});

test('no guarda la respuesta de quien ya no lo sigue', async () => {
  const b = bench();
  await b.press('missed:5');
  assert.match(b.calls.at(-1)[1].text, /Ya no puedo guardar/);
});
