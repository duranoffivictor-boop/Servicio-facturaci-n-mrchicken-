import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { withAutoSchema } from './bootstrapSchema.ts';
import { users } from './schema.ts';

export async function getUserByUid(uid: string) {
  try {
    const result = await withAutoSchema(() =>
      db.select().from(users).where(eq(users.uid, uid)).limit(1)
    );

    return result[0] ?? null;
  } catch (error) {
    console.error('Database user lookup failed:', error);
    throw new Error('No se pudo verificar el usuario en la base de datos.', {
      cause: error,
    });
  }
}
