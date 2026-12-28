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
