import { withAutoSchema } from './bootstrapSchema.ts';
import { getSupabaseClient } from './supabaseClient.ts';

export async function getUserByUid(uid: string) {
  try {
    const supabase = getSupabaseClient();
    const row = await withAutoSchema(async () => {
      const { data, error } = await supabase
        .from('users')
        .select('id, uid, email, created_at')
        .eq('uid', uid)
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return data;
    });

    return row ?? null;
  } catch (error) {
    console.error('Supabase user lookup failed:', error);
    throw new Error('No se pudo verificar el usuario en Supabase.', {
      cause: error,
    });
  }
}
