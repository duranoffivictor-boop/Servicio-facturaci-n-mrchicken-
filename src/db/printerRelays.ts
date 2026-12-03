import crypto from 'node:crypto';
import { withAutoSchema } from './bootstrapSchema.ts';
import { getSupabaseClient } from './supabaseClient.ts';

export async function getOrCreateRelayKey(userUid: string): Promise<string> {
  try {
    const supabase = getSupabaseClient();
    return await withAutoSchema(async () => {
      const { data: existing, error: selErr } = await supabase
        .from('printer_relays')
        .select('relay_key')
        .eq('user_uid', userUid)
        .limit(1)
        .maybeSingle();

      if (selErr) throw selErr;
      if (existing?.relay_key) {
        return String(existing.relay_key);
      }

      const newKey = crypto.randomBytes(24).toString('hex');
      const { data: inserted, error: upErr } = await supabase
        .from('printer_relays')
        .upsert(
          { user_uid: userUid, relay_key: newKey },
          { onConflict: 'user_uid', ignoreDuplicates: true }
        )
        .select('relay_key')
        .maybeSingle();

      if (upErr) throw upErr;
      if (inserted?.relay_key) {
        return String(inserted.relay_key);
      }

      const { data: refetch, error: refetchErr } = await supabase
        .from('printer_relays')
        .select('relay_key')
        .eq('user_uid', userUid)
        .limit(1)
        .maybeSingle();
      if (refetchErr) throw refetchErr;
      return String(refetch?.relay_key || newKey);
    });
  } catch (error) {
    console.error('Supabase error in getOrCreateRelayKey:', error);
    throw new Error('No se pudo obtener la clave de enlace de impresora en Supabase.', {
      cause: error,
    });
  }
}

export async function rotateRelayKey(userUid: string): Promise<string> {
  try {
    const supabase = getSupabaseClient();
    const newKey = crypto.randomBytes(24).toString('hex');
    return await withAutoSchema(async () => {
      const { data, error } = await supabase
        .from('printer_relays')
        .upsert({ user_uid: userUid, relay_key: newKey }, { onConflict: 'user_uid' })
        .select('relay_key')
        .single();

      if (error) throw error;
      return String(data.relay_key);
    });
  } catch (error) {
    console.error('Supabase error in rotateRelayKey:', error);
    throw new Error('No se pudo regenerar la clave de enlace de impresora en Supabase.', {
      cause: error,
    });
  }
}

export async function findUserUidByRelayKey(relayKey: string): Promise<string | null> {
  try {
    const supabase = getSupabaseClient();
    const row = await withAutoSchema(async () => {
      const { data, error } = await supabase
        .from('printer_relays')
        .select('user_uid')
        .eq('relay_key', relayKey)
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return data;
    });

    return row?.user_uid ? String(row.user_uid) : null;
  } catch (error) {
    console.error('Supabase error in findUserUidByRelayKey:', error);
    throw new Error('No se pudo validar la clave de impresora en Supabase.', {
      cause: error,
    });
  }
}
