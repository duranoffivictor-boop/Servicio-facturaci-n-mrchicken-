import crypto from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { withAutoSchema } from './bootstrapSchema.ts';
import { getFirstAppCredential } from './credentials.ts';
import { db } from './index.ts';
import { authSessions } from './schema.ts';

export interface ActiveAuthSession {
  userUid: string;
  username: string;
  ownerName: string;
  authMethod: string;
  expiresAt: Date;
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
    await withAutoSchema(() =>
      db.insert(authSessions).values({
        tokenHash,
        userUid,
        username,
        ownerName,
        authMethod,
        expiresAt,
      })
    );
    return { rawToken, expiresAt };
  } catch (error) {
    console.error('Database write failed in createAuthSession:', error);
    throw new Error('No se pudo crear la sesión persistente.', {
      cause: error,
    });
  }
}

export async function findValidAuthSession(
  rawToken: string
): Promise<ActiveAuthSession | null> {
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);

  try {
    const [rows, configured] = await Promise.all([
      withAutoSchema(() =>
        db
          .select()
          .from(authSessions)
          .where(
            and(
              eq(authSessions.tokenHash, tokenHash),
              gt(authSessions.expiresAt, new Date())
            )
          )
          .limit(1)
      ),
      getFirstAppCredential(),
    ]);

    if (rows.length === 0 || !configured) return null;
    if (rows[0].userUid !== configured.userUid) return null;

    return {
      userUid: rows[0].userUid,
      username: rows[0].username,
      ownerName: rows[0].ownerName,
      authMethod: rows[0].authMethod,
      expiresAt: rows[0].expiresAt,
    };
  } catch (error) {
    console.error('Database lookup failed in findValidAuthSession:', error);
    throw new Error('No se pudo validar la sesión guardada.', {
      cause: error,
    });
  }
}

export async function deleteAuthSession(rawToken: string): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  try {
    await withAutoSchema(() =>
      db.delete(authSessions).where(eq(authSessions.tokenHash, tokenHash))
    );
  } catch (error) {
    console.error('Database delete failed in deleteAuthSession:', error);
  }
}
