// Llamadas a la API de Brevo que comparten las funciones del boletín.

export async function brevo(key: string, method: string, path: string, body?: unknown): Promise<Response> {
  return await fetch(`https://api.brevo.com/v3${path}`, {
    method,
    headers: { 'api-key': key, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
}

// Pasa a la lista de Brevo las altas confirmadas que aún no están. Se llama al
// confirmar y antes de cada borrador, por si entonces falló o no había lista.
// Quien se dio de baja y vuelve a confirmar queda otra vez activo.
// deno-lint-ignore no-explicit-any
export async function syncSignups(db: any, key: string, listIds: number[]): Promise<number> {
  if (!key || !listIds.length) return 0;
  const { data, error } = await db.from('newsletter_signups').select('email')
    .not('confirmed_at', 'is', null).is('synced_at', null).limit(200);
  if (error) throw error;
  let done = 0;
  for (const { email } of data ?? []) {
    const res = await brevo(key, 'POST', '/contacts', {
      email, listIds, updateEnabled: true, emailBlacklisted: false
    });
    if (!res.ok) {
      console.error('brevo contacts', res.status, await res.text());
      continue;
    }
    const { error: ue } = await db.from('newsletter_signups')
      .update({ synced_at: new Date().toISOString() }).eq('email', email);
    if (ue) throw ue;
    done++;
  }
  return done;
}

// Por qué no entraron: 'permission' si la clave no puede con los contactos, o
// el primer código de error de Brevo. Nunca el texto, que puede llevar correos.
export type ItemContactsResult = {
  added: number; unsubscribed: number; failed: number; reason: 'permission' | number | null;
};
const failReason = (status: number, before: ItemContactsResult['reason']) =>
  status === 401 || status === 403 ? 'permission' : before ?? status;

// Añade a la lista a quien dio el permiso al inscribir su ficha. Antes mira
// en Brevo si se dio de baja: a esas direcciones no se las toca.
// deno-lint-ignore no-explicit-any
export async function syncItemContacts(db: any, key: string, listIds: number[]) {
  const out: ItemContactsResult = { added: 0, unsubscribed: 0, failed: 0, reason: null };
  if (!key || !listIds.length) return out;
  const { data, error } = await db.rpc('newsletter_item_pending').limit(200);
  if (error) throw error;
  const pending = data ?? [];
  for (const [i, { email }] of pending.entries()) {
    const found = await brevo(key, 'GET', `/contacts/${encodeURIComponent(email)}?identifierType=email_id`);
    let result = 'added';
    if (found.ok) {
      const c = await found.json() as { emailBlacklisted?: boolean; listUnsubscribed?: number[] | null };
      if (c.emailBlacklisted || (c.listUnsubscribed ?? []).some((id) => listIds.includes(id))) result = 'unsubscribed';
    } else if (found.status !== 404) {
      console.error('brevo contact', found.status, await found.text());
      out.reason = failReason(found.status, out.reason);
      // Sin permiso fallarían todos igual: no se sigue preguntando.
      if (out.reason === 'permission') { out.failed += pending.length - i; break; }
      out.failed++;
      continue;
    }
    if (result === 'added') {
      const res = await brevo(key, 'POST', '/contacts', { email, listIds, updateEnabled: true });
      if (!res.ok) {
        console.error('brevo contacts', res.status, await res.text());
        out.reason = failReason(res.status, out.reason);
        if (out.reason === 'permission') { out.failed += pending.length - i; break; }
        out.failed++;
        continue;
      }
    }
    const { error: ue } = await db.from('newsletter_item_contacts').upsert({ email, result });
    if (ue) throw ue;
    out[result as 'added' | 'unsubscribed']++;
  }
  return out;
}

// Saca una dirección de las listas. Dice si ya no está en ninguna.
export async function removeFromLists(key: string, email: string, listIds: number[]): Promise<boolean> {
  let ok = true;
  for (const id of listIds) {
    const res = await brevo(key, 'POST', `/contacts/lists/${id}/contacts/remove`, { emails: [email] });
    // 400: ya no estaba en la lista; se comprueba para no darlo por hecho.
    if (res.ok) continue;
    const c = await brevo(key, 'GET', `/contacts/${encodeURIComponent(email)}?identifierType=email_id`);
    const gone = c.status === 404 || (c.ok && !((await c.json()).listIds ?? []).includes(id));
    if (!gone) { ok = false; console.error('brevo remove', res.status); }
  }
  return ok;
}

// Saca de la lista a quien retiró el permiso en su ficha. Se llama en cada
// pasada de la difusión, no solo al preparar el borrador.
// deno-lint-ignore no-explicit-any
export async function removeWithdrawn(db: any, key: string, listIds: number[]): Promise<number> {
  if (!key || !listIds.length) return 0;
  const { data, error } = await db.rpc('newsletter_item_withdrawn').limit(100);
  if (error) throw error;
  let done = 0;
  for (const { email } of data ?? []) {
    if (!await removeFromLists(key, email, listIds)) continue;
    const { error: de } = await db.from('newsletter_item_contacts').delete().eq('email', email);
    if (de) throw de;
    done++;
  }
  return done;
}
