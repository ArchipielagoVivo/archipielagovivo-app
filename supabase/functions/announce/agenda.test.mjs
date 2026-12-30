// node --experimental-strip-types --test supabase/functions/announce/agenda.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RETIRED, canaryNow, isOver, message, outdated, syncAgenda } from './agenda.ts';
import { TelegramError, chatId, telegram } from '../_shared/telegram.ts';

const NOW = new Date('2027-01-05T12:00:00Z');
const AGENDA = 'https://e.org/agenda.html';
const activity = (o = {}) => ({
  id: 1, item_id: 'AAAAAAAA', path: 'canarias/tenerife/2027-01-09/taller-te', item_name: 'Huerta <A>', title: 'Taller & té', description: 'Traigan guantes', topic: 'Otros',
  starts_on: '2027-01-09', ends_on: '2027-01-09', starts_at: '10:00:00', ends_at: '12:00:00', mode: 'in_person',
  address: 'Plaza', locality: 'La Laguna', area: 'Tenerife', join_url: null, call_link: 'none', cost: 'free', price: null,
  img: null, cancelled: false, updated_at: '2027-01-05T11:00:00Z', ...o
});

// Telegram y la base de datos de mentira; `fail` decide qué llamadas rechaza.
function setup(rows, fail = () => null) {
  const posts = new Map();
  const calls = [];
  let last = 100;
  const s = {
    rows, posts, calls, now: NOW,
    async run() {
      calls.length = 0;
      return await syncAgenda({
        chat: '-1001', agendaUrl: AGENDA, supabaseUrl: 'https://x.supabase.co', blankImage: 'https://e.org/logo.png', now: s.now,
        call: async (method, payload) => {
          calls.push([method, payload]);
          const why = fail(method, payload);
          if (why) throw new TelegramError(why, 400);
          return { message_id: ++last };
        },
        store: {
          posts: async () => [...posts.values()].map((p) => ({ ...p })),
          upcoming: async () => s.rows, byId: async (ids) => s.rows.filter((a) => ids.includes(a.id)),
          claim: async (p) => !posts.has(p.activity_id) && !!posts.set(p.activity_id, p),
          update: async (id, patch) => { posts.set(id, { ...posts.get(id), ...patch }); },
          remove: async (id) => { posts.delete(id); },
          tips: async () => (s.tips ?? []).filter((t) => posts.get(t.activity_id)?.message_id), cleaned: async (id) => { s.tips = s.tips.filter((t) => t.id !== id); }
        }
      });
    },
    methods: () => calls.map(([m]) => m)
  };
  return s;
}

test('el grupo se puede dar por id, nombre o enlace de un mensaje', () => {
  assert.equal(chatId(' -1001234 '), '-1001234');
  assert.equal(chatId('https://t.me/c/1234567/89'), '-1001234567');
  assert.equal(chatId('https://t.me/un_grupo/5'), '@un_grupo');
  assert.equal(chatId('@un_grupo'), '@un_grupo');
  assert.equal(chatId(''), '');
});

test('un fallo de red no enseña la clave del bot', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => { throw new Error(`error sending request for url (${url})`); };
  try {
    await assert.rejects(telegram('123:CLAVE')('getMe', {}), (e) => !/CLAVE/.test(e.message) && !/CLAVE/.test(e.stack));
  } finally { globalThis.fetch = real; }
});

test('el mensaje lleva lo que hace falta, sin HTML ajeno', () => {
  const text = message(activity(), AGENDA);
  assert.match(text, /<b>Taller &amp; té<\/b>/);
  assert.match(text, /Sábado, 9 de enero de 2027, de 10:00 a 12:00/);
  assert.match(text, /Plaza, La Laguna, Tenerife/);
  assert.match(text, /Huerta &lt;A&gt;/);
  assert.match(text, /agenda\/canarias\/tenerife\/2027-01-09\/taller-te\/"/);
  assert.doesNotMatch(text, /Añadido por/);
  assert.match(message(activity({ item_id: null }), AGENDA), /Organiza: Huerta &lt;A&gt;\n<i>Añadido por el equipo/);
  assert.match(message(activity({ mode: 'online', call_link: 'later' }), AGENDA), /el enlace se da al apuntarse/);
  assert.match(message(activity({ mode: 'online', call_link: 'public', join_url: 'https://v.org/1' }), AGENDA), /href="https:\/\/v\.org\/1"/);
  assert.match(message(activity({ mode: 'online' }), AGENDA), /💻 Online\n/);
  const long = message(activity({ title: 'a'.repeat(120), address: 'b'.repeat(200), price: 'c'.repeat(80), cost: 'paid', description: 'd '.repeat(900) }), AGENDA);
  assert.ok(long.replace(/<[^>]+>/g, '').length <= 1024);
});

test('publica una vez, tras unos minutos sin cambios, y no las pasadas ni las canceladas', async () => {
  const s = setup([
    activity(), activity({ id: 2, updated_at: '2027-01-05T11:55:00Z' }), activity({ id: 3, cancelled: true }),
    activity({ id: 4, starts_on: '2027-01-05', ends_on: '2027-01-05', starts_at: '09:00', ends_at: '10:00' })
  ]);
  assert.equal((await s.run()).posted, 1);
  assert.deepEqual([...s.posts.keys()], [1]);
  await s.run();
  assert.equal(s.calls.length, 0);
  assert.equal(isOver(activity({ starts_on: '2027-01-05', ends_on: '2027-01-05', ends_at: null }), canaryNow(NOW)), false);
});

test('una errata se corrige sin aviso; el lugar, con aviso', async () => {
  const s = setup([activity()]);
  await s.run();
  s.rows = [activity({ title: 'Taller y té' })];
  await s.run();
  assert.deepEqual(s.methods(), ['editMessageText']);
  s.rows = [activity({ title: 'Taller y té', address: 'Casa' })];
  await s.run();
  assert.deepEqual(s.methods(), ['editMessageText', 'sendMessage']);
  assert.match(s.calls[1][1].text, /Nuevo lugar: Casa, La Laguna, Tenerife \(antes: Plaza/);
  assert.deepEqual(s.calls[1][1].reply_parameters, { message_id: 101 });
  await s.run();
  assert.equal(s.calls.length, 0);
});

test('una cancelación no espera, y si falla el aviso se reintenta', async () => {
  let broken = true;
  const s = setup([activity()], (m, p) => (m === 'sendMessage' && p.reply_parameters && broken ? 'Bad Request: x' : null));
  await s.run();
  s.rows = [activity({ cancelled: true, updated_at: NOW.toISOString() })];
  assert.equal((await s.run()).errors.length, 1);
  broken = false;
  await s.run();
  assert.deepEqual(s.methods(), ['sendMessage']);
  assert.match(s.calls[0][1].text, /Se ha cancelado/);
  assert.match(s.posts.get(1).body, /CANCELADA/);
});

test('en una pasada se corrige sin avisar', async () => {
  const s = setup([activity()]);
  await s.run();
  s.now = new Date('2027-01-11T12:00:00Z');
  s.rows = [activity({ address: 'Casa' })];
  await s.run();
  assert.deepEqual(s.methods(), ['editMessageText']);
});

test('retirada: se borra; si Telegram ya no deja, se vacía, y al volver se recupera', async () => {
  const a = activity({ img: 'actividades/A/1.webp' });
  const s = setup([a]);
  await s.run();
  s.rows = [];
  await s.run();
  assert.deepEqual(s.methods(), ['deleteMessage']);
  assert.equal(s.posts.size, 0);

  const old = setup([a], (m) => (m === 'deleteMessage' ? "Bad Request: message can't be deleted for everyone" : null));
  await old.run();
  old.rows = [];
  await old.run();
  assert.deepEqual(old.methods(), ['deleteMessage', 'editMessageMedia']);
  assert.deepEqual([old.calls[1][1].media.media, old.calls[1][1].media.caption], ['https://e.org/logo.png', RETIRED]);
  await old.run();
  assert.equal(old.calls.length, 0);
  old.rows = [a];
  await old.run();
  assert.deepEqual(old.methods(), ['editMessageMedia']);
  assert.match(old.calls[0][1].media.media, /actividades\/A\/1\.webp$/);
});

test('si Telegram no admite la imagen, sale sin ella; si alguien borró el mensaje, no se insiste', async () => {
  let gone = false;
  const s = setup([activity({ img: 'actividades/A/1.webp' })], (m) =>
    m === 'sendPhoto' ? 'Bad Request: wrong type' : gone && m.startsWith('edit') ? 'Bad Request: message to edit not found' : null);
  assert.equal((await s.run()).posted, 1);
  assert.deepEqual(s.methods(), ['sendPhoto', 'sendMessage']);
  gone = true;
  s.rows = [activity({ img: 'actividades/A/1.webp', title: 'Otro' })];
  assert.deepEqual((await s.run()).errors, []);
  await s.run();
  assert.equal(s.calls.length, 0);
});

test('si falla el envío, no queda apartada y se reintenta', async () => {
  let down = true;
  const s = setup([activity()], () => (down ? 'Bad Request: chat not found' : null));
  assert.match((await s.run()).errors[0], /chat not found/);
  assert.equal(s.posts.size, 0);
  down = false;
  assert.equal((await s.run()).posted, 1);
});

test('se pide publicar la web cuando una actividad es nueva, cambia o se retira', () => {
  const now = NOW.getTime();
  const at = '2027-01-05T11:00:00Z';
  const row = { id: 1, updated_at: at };
  assert.equal(outdated([row], { 1: at }, now), false);
  assert.equal(outdated([row], {}, now), true);
  assert.equal(outdated([row], { 1: 'antes' }, now), true);
  assert.equal(outdated([], { 1: at }, now), true);
  assert.equal(outdated([{ id: 1, updated_at: '2027-01-05T11:59:00Z' }], {}, now), false);
});

test('sin fecha de fin sale como «Desde el» y al ponerle fin se avisa', async () => {
  const open = { starts_on: '2027-01-01', ends_on: '9999-12-31', open_ended: true, starts_at: null, ends_at: null, kind: 'Herramienta o recurso' };
  const s = setup([activity(open)]);
  assert.equal((await s.run()).posted, 1);
  assert.match(s.calls[0][1].text, /Herramienta o recurso\n🗓 Desde el 1 de enero de 2027\n/);
  s.rows = [activity({ ...open, open_ended: false, ends_on: '2027-01-20' })];
  await s.run();
  assert.match(s.calls[1][1].text, /Nueva fecha u hora: Del 1 de enero al 20 de enero de 2027/);
});

test('al cambiar la fecha y el cartel, se cambian los dos en el mismo mensaje y se responde', async () => {
  const s = setup([activity({ img: 'actividades/A/1.webp' })]);
  await s.run();
  s.methods();
  s.rows = [activity({ img: 'actividades/A/2.webp', starts_on: '2027-01-20', ends_on: '9999-12-31', open_ended: true })];
  assert.equal((await s.run()).edited, 1);
  assert.match(s.calls[0][1].media.media, /2\.webp$/);
  assert.match(s.calls[0][1].media.caption, /Desde el 20 de enero/);
  assert.match(s.calls[1][1].text, /Nueva fecha u hora/);
  assert.deepEqual(s.methods(), ['editMessageMedia', 'sendMessage']);
});

test('si Telegram no admite el cartel nuevo, no se queda el viejo', async () => {
  const s = setup([activity({ img: 'actividades/A/1.webp' })], (m, b) =>
    JSON.stringify(b ?? '').includes('2.webp') ? 'Bad Request: wrong type' : null);
  await s.run();
  s.methods();
  s.rows = [activity({ img: 'actividades/A/2.webp' })];
  assert.deepEqual((await s.run()).errors, []);
  assert.deepEqual(s.methods(), ['editMessageMedia', 'deleteMessage', 'sendPhoto', 'sendMessage']);
});

test('aplazada: cartel con la banda, motivo y aviso; con fecha nueva vuelve el cartel', async () => {
  const s = setup([activity({ img: 'actividades/A/1.webp' })]);
  await s.run();
  const now = NOW.toISOString();
  s.rows = [activity({ img: 'actividades/A/1.webp', cancelled: true, notice: 'postponed', notice_text: 'Por el <viento>', notice_img: 'actividades/A/2.jpg', updated_at: now })];
  await s.run();
  assert.deepEqual(s.methods(), ['editMessageMedia', 'sendMessage']);
  assert.match(s.calls[0][1].media.media, /2\.jpg$/);
  assert.match(s.calls[0][1].media.caption, /APLAZADA<\/b> Por el &lt;viento&gt;\. Fecha nueva por confirmar\./);
  assert.match(s.calls[1][1].text, /Se aplaza .*Por el &lt;viento&gt;\./);
  s.rows = [activity({ img: 'actividades/A/1.webp', starts_on: '2027-02-20', ends_on: '2027-02-20' })];
  await s.run();
  assert.deepEqual(s.methods(), ['editMessageMedia', 'sendMessage']);
  assert.match(s.calls[0][1].media.media, /1\.webp$/);
  assert.match(s.calls[1][1].text, /Ya tiene fecha nueva\.\n🗓 Nueva fecha/);
});

test('una cancelada antes de que hubiera avisos no se vuelve a anunciar', async () => {
  const s = setup([activity()]);
  await s.run();
  s.posts.get(1).facts = { ...s.posts.get(1).facts, cancelled: true };
  delete s.posts.get(1).facts.notice;
  s.rows = [activity({ cancelled: true, notice: 'cancelled' })];
  await s.run();
  assert.ok(!s.methods().includes('sendMessage'));
});

test('el cartel de un tercero se quita solo cuando el nuevo ya ha salido', async () => {
  const tip = { id: 9, activity_id: 1, chat_id: '-1001', messages: [50, 51] };
  const s = setup([activity({ via: '@ana<b>', updated_at: '2027-01-05T11:58:00Z' })]);
  s.tips = [tip];
  await s.run();
  assert.deepEqual(s.methods(), []);                      // aún no lleva 10 minutos
  s.now = new Date('2027-01-05T12:10:00Z');
  await s.run();
  assert.deepEqual(s.methods(), ['sendMessage', 'deleteMessage', 'deleteMessage']);
  assert.match(s.calls[0][1].text, /Vía @ana&lt;b&gt;/);
  assert.deepEqual(s.tips, []);
  const failed = setup([activity({})], (m) => m === 'sendMessage' && 'chat not found');
  failed.tips = [tip];
  await failed.run();
  assert.ok(!failed.methods().includes('deleteMessage'));
  const old = setup([activity({})], (m) => m === 'deleteMessage' && "message can't be deleted");
  old.tips = [tip];
  assert.equal((await old.run()).errors.length, 1);
  assert.deepEqual(old.tips, []);                         // no se insiste cada 5 minutos
});
