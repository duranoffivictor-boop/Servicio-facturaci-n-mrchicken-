import crypto from 'node:crypto';
import { withAutoSchema } from './bootstrapSchema.ts';
import { getFirstAppCredential } from './credentials.ts';
import { getSupabaseClient } from './supabaseClient.ts';

export interface ActiveAuthSession {
  userUid: string;
  username: string;
  ownerName: string;
  authMethod: string;
  expiresAt: Date;
}

interface AuthSessionRow {
  user_uid: string;
  username: string;
  owner_name: string;
  auth_method: string;
  expires_at: string;
}

const SESSION_DURATION_MS = 365 * 24 * 60 * 60 * 1000; // 1 year durable session

function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export async function createAuthSession(
  userUid: string,
  username: string,
  ownerName: string,
  authMethod: 'google' | 'direct'
): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  try {
    const supabase = getSupabaseClient();
    await withAutoSchema(async () => {
      const { error } = await supabase.from('auth_sessions').insert({
        token_hash: tokenHash,
        user_uid: userUid,
        username,
        owner_name: ownerName,
        auth_method: authMethod,
        expires_at: expiresAt.toISOString(),
      });
      if (error) throw error;
    });
    return { rawToken, expiresAt };
  } catch (error) {
    console.error('Supabase write failed in createAuthSession:', error);
    throw new Error('No se pudo crear la sesión persistente en Supabase.', {
      cause: error,
    });
  }
}

export async function findValidAuthSession(
  rawToken: string
): Promise<ActiveAuthSession | null> {
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);
  const nowIso = new Date().toISOString();

  try {
    const supabase = getSupabaseClient();
    const [sessionRow, configured] = await Promise.all([
      withAutoSchema(async () => {
        const { data, error } = await supabase
          .from('auth_sessions')
          .select('user_uid, username, owner_name, auth_method, expires_at')
          .eq('token_hash', tokenHash)
          .gt('expires_at', nowIso)
          .limit(1)
          .maybeSingle();

        if (error) throw error;
        return data as AuthSessionRow | null;
      }),
      getFirstAppCredential(),
    ]);

    if (!sessionRow || !configured) return null;
    if (sessionRow.user_uid !== configured.userUid) return null;

    return {
      userUid: sessionRow.user_uid,
      username: sessionRow.username,
      ownerName: sessionRow.owner_name,
      authMethod: sessionRow.auth_method,
      expiresAt: new Date(sessionRow.expires_at),
    };
  } catch (error) {
    console.error('Supabase lookup failed in findValidAuthSession:', error);
    throw new Error('No se pudo validar la sesión guardada en Supabase.', {
      cause: error,
    });
  }
}

export async function deleteAuthSession(rawToken: string): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  try {
    const supabase = getSupabaseClient();
    await withAutoSchema(async () => {
      const { error } = await supabase
        .from('auth_sessions')
        .delete()
        .eq('token_hash', tokenHash);
      if (error) throw error;
    });
  } catch (error) {
    console.error('Supabase delete failed in deleteAuthSession:', error);
  }
}
