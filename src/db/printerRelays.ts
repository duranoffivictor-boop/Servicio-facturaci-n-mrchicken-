import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { withAutoSchema } from './bootstrapSchema.ts';
import { db } from './index.ts';
import { printerRelays } from './schema.ts';

export async function getOrCreateRelayKey(userUid: string): Promise<string> {
  try {
    const existing = await withAutoSchema(() =>
      db
        .select()
        .from(printerRelays)
        .where(eq(printerRelays.userUid, userUid))
        .limit(1)
    );

    if (existing.length > 0) {
      return existing[0].relayKey;
    }

    const newKey = crypto.randomBytes(24).toString('hex');
    const inserted = await withAutoSchema(() =>
      db
        .insert(printerRelays)
        .values({ userUid, relayKey: newKey })
        .onConflictDoUpdate({
          target: printerRelays.userUid,
          set: { userUid },
        })
        .returning()
    );

    return inserted[0].relayKey;
  } catch (error) {
    console.error('Database error in getOrCreateRelayKey:', error);
    throw new Error('No se pudo obtener la clave de enlace de impresora.', {
      cause: error,
    });
  }
}

export async function rotateRelayKey(userUid: string): Promise<string> {
  try {
    const newKey = crypto.randomBytes(24).toString('hex');
    const updated = await withAutoSchema(() =>
      db
        .insert(printerRelays)
        .values({ userUid, relayKey: newKey })
        .onConflictDoUpdate({
          target: printerRelays.userUid,
          set: { relayKey: newKey },
        })
        .returning()
    );

    return updated[0].relayKey;
  } catch (error) {
    console.error('Database error in rotateRelayKey:', error);
    throw new Error('No se pudo regenerar la clave de enlace de impresora.', {
      cause: error,
    });
  }
}

export async function findUserUidByRelayKey(relayKey: string): Promise<string | null> {
  try {
    const rows = await withAutoSchema(() =>
      db
        .select()
        .from(printerRelays)
        .where(eq(printerRelays.relayKey, relayKey))
        .limit(1)
    );

    return rows.length > 0 ? rows[0].userUid : null;
  } catch (error) {
    console.error('Database error in findUserUidByRelayKey:', error);
    throw new Error('No se pudo validar la clave de impresora.', {
      cause: error,
    });
  }
}
