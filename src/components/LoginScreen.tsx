import React, { useState } from 'react';
import { motion } from 'motion/react';
import { signInWithPopup } from 'firebase/auth';
import { Eye, EyeOff, Lock, LogOut, ShieldCheck, User } from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase';

interface LoginScreenProps {
  googleUser: { email: string; token: string } | null;
  skippedGoogle: boolean;
  needsSetup: boolean;
  checkingAppAuth: boolean;
  onGoogleSignedIn: (payload: { token: string; email: string }) => void;
  onSkipGoogle: () => void;
  onUseGoogle: () => void;
  onSwitchGoogleAccount: () => void;
  onAppAuthenticated: (payload: {
    appToken: string;
    username: string;
    ownerName: string;
  }) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  googleUser,
  skippedGoogle,
  needsSetup,
  checkingAppAuth,
  onGoogleSignedIn,
  onSkipGoogle,
  onUseGoogle,
  onSwitchGoogleAccount,
  onAppAuthenticated,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const token = await result.user.getIdToken();
      onGoogleSignedIn({
        token,
        email: result.user.email || result.user.displayName || 'Cuenta Google',
      });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setError('Se cerró la ventana de inicio de sesión antes de completar el acceso.');
      } else if (code === 'auth/popup-blocked') {
        setError('El navegador bloqueó la ventana emergente. Permite ventanas emergentes e intenta de nuevo.');
      } else if (code === 'auth/unauthorized-domain') {
        setError(
          'Este dominio aún no está autorizado en Firebase para Google. Usa "Saltar paso de Google" para entrar directo con tu usuario y contraseña.'
        );
      } else {
        setError('No se pudo iniciar sesión con Google. Intenta nuevamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCredentialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!googleUser && !skippedGoogle) return;
    setError(null);

    if (needsSetup && password !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }

    setLoading(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };

      let endpoint = '';
      if (googleUser) {
        const freshToken = auth.currentUser
          ? await auth.currentUser.getIdToken()
          : googleUser.token;
        headers.Authorization = `Bearer ${freshToken}`;
        endpoint = needsSetup ? '/api/app-auth/setup' : '/api/app-auth/login';
      } else {
        endpoint = needsSetup ? '/api/app-auth/direct-setup' : '/api/app-auth/direct-login';
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ username: username.trim(), password }),
      });

      const data = (await res.json()) as {
        appToken?: string;
        username?: string;
        ownerName?: string;
        error?: string;
      };

      if (!res.ok || !data.appToken) {
        setError(data.error || 'Usuario o contraseña incorrectos.');
        return;
      }

      onAppAuthenticated({
        appToken: data.appToken,
        username: data.username || username.trim(),
        ownerName: data.ownerName || 'Azira Arcia',
      });
    } catch {
      setError('Error de conexión con el servidor. Intenta nuevamente.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4 sm:p-6 relative overflow-hidden">
      <div
        aria-hidden="true"
        className="fixed inset-x-0 top-0 h-1.5 bg-gradient-to-r from-rose-500 via-amber-500 to-sky-500"
      />

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-md bg-white border border-slate-300 rounded-2xl shadow-sm overflow-hidden"
      >
        <div className="px-7 pt-8 pb-6 border-b border-slate-200 bg-gradient-to-br from-rose-50/70 via-white to-amber-50/60">
          <div className="flex items-center gap-2.5 text-rose-800 mb-2.5">
            <ShieldCheck className="w-5 h-5" />
            <span className="text-xs font-bold tracking-wider">
              {googleUser
                ? 'PASO 2 DE 2 · VERIFICACIÓN DE ACCESO'
                : skippedGoogle
                ? 'ACCESO DIRECTO · USUARIO Y CONTRASEÑA'
                : 'PASO 1 DE 2 · ACCESO CON GOOGLE'}
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-950 tracking-tight leading-tight">
            Victor Duran Work system
          </h1>
          <p className="text-sm text-slate-700 font-medium mt-1.5">
            Paletas de Helado, Dulces y Postres · Administración Azira Arcia
          </p>
        </div>

        {!googleUser && !skippedGoogle ? (
          <div className="p-7 space-y-5">
            <p className="text-sm text-slate-800 font-medium leading-relaxed">
              Inicia sesión con tu cuenta de Google o salta este paso para entrar directamente con tu usuario y contraseña del sistema.
            </p>

            {error && (
              <p
                role="alert"
                className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-300 rounded-lg px-3.5 py-2.5"
              >
                {error}
              </p>
            )}

            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={loading}
              className="w-full py-3.5 px-4 inline-flex items-center justify-center gap-3 text-sm font-bold text-slate-950 bg-white border border-slate-400 hover:bg-slate-50 hover:border-slate-600 disabled:opacity-60 rounded-xl transition-colors shadow-sm"
            >
              <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>{loading ? 'Conectando con Google...' : 'Continuar con Google'}</span>
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-200" />
              <span className="mx-3 text-xs font-bold text-slate-500 uppercase">o</span>
              <div className="flex-grow border-t border-slate-200" />
            </div>

            <button
              type="button"
              onClick={() => {
                setError(null);
                onSkipGoogle();
              }}
              disabled={loading}
              className="w-full py-3 px-4 inline-flex items-center justify-center gap-2 text-sm font-bold text-slate-900 bg-slate-100 border border-slate-400 hover:bg-slate-200 hover:border-slate-600 disabled:opacity-60 rounded-xl transition-colors"
            >
              <Lock className="w-4 h-4 text-slate-700" />
              <span>Saltar paso de Google</span>
            </button>
          </div>
        ) : checkingAppAuth ? (
          <div className="p-7 text-center">
            <p className="text-sm font-semibold text-slate-800">Verificando acceso del sistema...</p>
          </div>
        ) : (
          <form onSubmit={(e) => void handleCredentialSubmit(e)} className="p-7 space-y-5">
            {googleUser ? (
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-emerald-50 border border-emerald-300 rounded-lg text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-emerald-950">Cuenta Google conectada</p>
                  <p className="text-emerald-900 truncate font-medium">{googleUser.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setPassword('');
                    setConfirmPassword('');
                    onSwitchGoogleAccount();
                  }}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-emerald-400 bg-white text-emerald-950 hover:bg-emerald-100 font-semibold"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Cambiar
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-100 border border-slate-300 rounded-lg text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-slate-950">Acceso directo sin Google</p>
                  <p className="text-slate-700 font-medium">Ingresa con tu usuario y contraseña</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setPassword('');
                    setConfirmPassword('');
                    onUseGoogle();
                  }}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-400 bg-white text-slate-950 hover:bg-slate-50 font-semibold"
                >
                  Usar Google
                </button>
              </div>
            )}

            {needsSetup ? (
              <div className="p-3.5 bg-sky-50 border border-sky-300 rounded-lg text-xs text-sky-950 leading-relaxed">
                <p className="font-bold">Confirma tu usuario y contraseña</p>
                <p className="mt-0.5">
                  Registra el usuario y contraseña que usarás para entrar al punto de venta después de iniciar sesión con Google.
                </p>
              </div>
            ) : (
              <p className="text-sm text-slate-800 font-medium">
                Ahora ingresa tu usuario y contraseña para acceder a caja, catálogo y reportes.
              </p>
            )}

            <label className="block">
              <span className="text-xs font-bold text-slate-900 tracking-wide">Usuario</span>
              <div className="relative mt-1.5">
                <User className="w-4 h-4 text-slate-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Ej. Azira"
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-950 placeholder:text-slate-500 focus:outline-none focus:bg-white focus:border-rose-600 focus:ring-1 focus:ring-rose-600"
                />
              </div>
            </label>

            <label className="block">
              <span className="text-xs font-bold text-slate-900 tracking-wide">Contraseña</span>
              <div className="relative mt-1.5">
                <Lock className="w-4 h-4 text-slate-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete={needsSetup ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-12 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-950 placeholder:text-slate-500 focus:outline-none focus:bg-white focus:border-rose-600 focus:ring-1 focus:ring-rose-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:text-slate-950 hover:border-slate-400"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>

            {needsSetup && (
              <label className="block">
                <span className="text-xs font-bold text-slate-900 tracking-wide">Confirmar contraseña</span>
                <div className="relative mt-1.5">
                  <Lock className="w-4 h-4 text-slate-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-950 placeholder:text-slate-500 focus:outline-none focus:bg-white focus:border-rose-600 focus:ring-1 focus:ring-rose-600"
                  />
                </div>
              </label>
            )}

            {error && (
              <p
                role="alert"
                className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-300 rounded-lg px-3.5 py-2.5"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 text-sm font-bold text-white bg-rose-600 border border-rose-800 hover:bg-rose-700 disabled:opacity-60 rounded-lg transition-colors"
            >
              {loading
                ? 'Verificando...'
                : needsSetup
                ? 'Registrar Acceso y Entrar'
                : 'Entrar al Sistema'}
            </button>
          </form>
        )}
      </motion.div>
    </div>
  );
};
