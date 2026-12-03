import crypto from 'node:crypto';
import { withAutoSchema } from './bootstrapSchema.ts';
import { getSupabaseClient } from './supabaseClient.ts';

export interface AppCredentialRecord {
  userUid: string;
  username: string;
  salt: string;
  hash: string;
}

interface CredentialRow {
  user_uid: string;
  username: string;
  salt: string;
  hash: string;
}

function mapRow(row: CredentialRow | null): AppCredentialRecord | null {
  if (!row) return null;
  return {
    userUid: row.user_uid,
    username: row.username,
    salt: row.salt,
    hash: row.hash,
  };
}

export async function getAppCredentialForUser(
  userUid: string
): Promise<AppCredentialRecord | null> {
  try {
    const supabase = getSupabaseClient();
    const row = await withAutoSchema(async () => {
      const { data, error } = await supabase
        .from('app_credentials')
        .select('user_uid, username, salt, hash')
        .eq('user_uid', userUid)
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return data as CredentialRow | null;
    });

    return mapRow(row);
  } catch (error) {
    console.error('Supabase query failed in getAppCredentialForUser:', error);
    throw new Error('No se pudieron verificar las credenciales de acceso en Supabase.', {
      cause: error,
    });
  }
}

export async function findAppCredentialByUsername(
  username: string
): Promise<AppCredentialRecord | null> {
  try {
    const supabase = getSupabaseClient();
    const row = await withAutoSchema(async () => {
      const { data, error } = await supabase
        .from('app_credentials')
        .select('user_uid, username, salt, hash')
        .ilike('username', username)
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return data as CredentialRow | null;
    });

    return mapRow(row);
  } catch (error) {
    console.error('Supabase query failed in findAppCredentialByUsername:', error);
    throw new Error('No se pudieron buscar las credenciales de acceso en Supabase.', {
      cause: error,
    });
  }
}

export async function getFirstAppCredential(): Promise<AppCredentialRecord | null> {
  try {
    const supabase = getSupabaseClient();
    const row = await withAutoSchema(async () => {
      const { data, error } = await supabase
        .from('app_credentials')
        .select('user_uid, username, salt, hash')
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return data as CredentialRow | null;
    });

    return mapRow(row);
  } catch (error) {
    console.error('Supabase query failed in getFirstAppCredential:', error);
    throw new Error('No se pudieron consultar las credenciales guardadas en Supabase.', {
      cause: error,
    });
  }
}

/**
 * Seeds ONLY the single authorized owner account into Supabase if app_credentials is empty
 * and ADMIN_USERNAME + ADMIN_PASSWORD environment variables are configured.
 * Never overwrites an existing user or allows registering extra accounts.
 */
export async function ensureEnvConfiguredAdminUser(): Promise<AppCredentialRecord | null> {
  const existing = await getFirstAppCredential();
  if (existing) return existing;

  const adminUsername = (process.env.ADMIN_USERNAME || '').trim();
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  if (!adminUsername || !adminPassword) {
    return null;
  }

  const adminUid = (process.env.ADMIN_UID || 'owner-azira-arcia').trim() || 'owner-azira-arcia';
  const adminEmail =
    (process.env.ADMIN_EMAIL || 'admin@victorduran.local').trim() || 'admin@victorduran.local';

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(adminPassword, salt, 64).toString('hex');

  try {
    const supabase = getSupabaseClient();
    await withAutoSchema(async () => {
      const { error: userErr } = await supabase
        .from('users')
        .upsert({ uid: adminUid, email: adminEmail }, { onConflict: 'uid' });
      if (userErr) throw userErr;

      const { error: credErr } = await supabase.from('app_credentials').insert({
        user_uid: adminUid,
        username: adminUsername,
        salt,
        hash,
      });

      // Ignore unique violation if a concurrent request seeded it first
      if (credErr && credErr.code !== '23505') {
        throw credErr;
      }
    });

    return await getFirstAppCredential();
  } catch (error) {
    console.error('Supabase seed failed in ensureEnvConfiguredAdminUser:', error);
    return null;
  }
}
