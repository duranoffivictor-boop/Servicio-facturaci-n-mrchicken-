import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getFirstAppCredential } from '../db/credentials.ts';
import { getUserByUid } from '../db/users.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesión requerida' });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Token de sesión vacío' });
    return;
  }

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    const [existingUser, configuredCredential] = await Promise.all([
      getUserByUid(decodedToken.uid),
      getFirstAppCredential(),
    ]);

    if (
      !existingUser ||
      !configuredCredential ||
      configuredCredential.userUid !== decodedToken.uid
    ) {
      res.status(403).json({
        error:
          'Acceso denegado: la creación de nuevas cuentas está deshabilitada. Solo el usuario autorizado puede ingresar.',
      });
      return;
    }

    req.user = decodedToken;
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token or checking authorized user:', error);
    res.status(401).json({ error: 'Sesión inválida o expirada' });
  }
};
