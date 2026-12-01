import { asc, eq, sql } from 'drizzle-orm';
import { withAutoSchema } from './bootstrapSchema.ts';
import { db } from './index.ts';
import { appCredentials } from './schema.ts';

export interface AppCredentialRecord {
  userUid: string;
  username: string;
  salt: string;
  hash: string;
}

export async function getAppCredentialForUser(
  userUid: string
): Promise<AppCredentialRecord | null> {
  try {
    const rows = await withAutoSchema(() =>
      db
        .select()
        .from(appCredentials)
        .where(eq(appCredentials.userUid, userUid))
        .limit(1)
    );

    if (rows.length === 0) return null;
    return {
      userUid: rows[0].userUid,
      username: rows[0].username,
      salt: rows[0].salt,
      hash: rows[0].hash,
    };
  } catch (error) {
    console.error('Database query failed in getAppCredentialForUser:', error);
    throw new Error('No se pudieron verificar las credenciales de acceso.', {
      cause: error,
    });
  }
}

export async function findAppCredentialByUsername(
  username: string
): Promise<AppCredentialRecord | null> {
  try {
    const rows = await withAutoSchema(() =>
      db
        .select()
        .from(appCredentials)
        .where(sql`lower(${appCredentials.username}) = lower(${username})`)
        .orderBy(asc(appCredentials.id))
        .limit(1)
    );

    if (rows.length === 0) return null;
    return {
      userUid: rows[0].userUid,
      username: rows[0].username,
      salt: rows[0].salt,
      hash: rows[0].hash,
    };
  } catch (error) {
    console.error('Database query failed in findAppCredentialByUsername:', error);
    throw new Error('No se pudieron buscar las credenciales de acceso.', {
      cause: error,
    });
  }
}

export async function getFirstAppCredential(): Promise<AppCredentialRecord | null> {
  try {
    const rows = await withAutoSchema(() =>
      db
        .select()
        .from(appCredentials)
        .orderBy(asc(appCredentials.id))
        .limit(1)
    );

    if (rows.length === 0) return null;
    return {
      userUid: rows[0].userUid,
      username: rows[0].username,
      salt: rows[0].salt,
      hash: rows[0].hash,
    };
  } catch (error) {
    console.error('Database query failed in getFirstAppCredential:', error);
    throw new Error('No se pudieron consultar las credenciales guardadas.', {
      cause: error,
    });
  }
}

export async function upsertAppCredentialForUser(
  userUid: string,
  username: string,
  salt: string,
  hash: string
): Promise<AppCredentialRecord> {
  try {
    const rows = await withAutoSchema(() =>
      db
        .insert(appCredentials)
        .values({
          userUid,
          username,
          salt,
          hash,
        })
        .onConflictDoUpdate({
          target: appCredentials.userUid,
          set: {
            username,
            salt,
            hash,
          },
        })
        .returning()
    );

    return {
      userUid: rows[0].userUid,
      username: rows[0].username,
      salt: rows[0].salt,
      hash: rows[0].hash,
    };
  } catch (error) {
    console.error('Database write failed in upsertAppCredentialForUser:', error);
    throw new Error('No se pudieron guardar las credenciales de acceso.', {
      cause: error,
    });
  }
}
