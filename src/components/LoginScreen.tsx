import React, { useEffect, useState } from 'react';
import { ArrowLeft, KeyRound, Lock, ShieldCheck, User } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { PortalUser } from '../types/portal';

interface LoginScreenProps {
  onAuthenticated: (user: PortalUser, token: string) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onAuthenticated }) => {
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [hasEnvPasscode, setHasEnvPasscode] = useState(false);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState<'login' | 'forgot' | 'bootstrap'>('login');

  // Login fields
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // Bootstrap fields
  const [fullName, setFullName] = useState('');
  const [envPasscode, setEnvPasscode] = useState('');

  // Forgot password fields
  const [forgotUsername, setForgotUsername] = useState('');
  const [forgotNote, setForgotNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<{ needsBootstrap: boolean; hasEnvPasscode: boolean }>('/api/auth/bootstrap-status')
      .then((res) => {
        if (!active) return;
        setNeedsBootstrap(res.needsBootstrap);
        setHasEnvPasscode(res.hasEnvPasscode);
        setMode(res.needsBootstrap ? 'bootstrap' : 'login');
      })
      .catch(() => {
        if (active) setMode('login');
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: PortalUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Giriş yapılamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: PortalUser }>('/api/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          username,
          full_name: fullName,
          password,
          env_passcode: hasEnvPasscode ? envPasscode : undefined,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İlk kurulum tamamlanamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ username: forgotUsername, note: forgotNote }),
      });
      setSuccessMsg(res.message);
      setForgotNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Talep gönderilemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09080A] text-[#F3EFE8] flex items-center justify-center p-6 relative overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          background:
            'radial-gradient(circle at 50% 20%, rgba(124, 29, 48, 0.24), transparent 55%), radial-gradient(circle at 80% 85%, rgba(200, 164, 93, 0.12), transparent 45%)',
        }}
      />

      <div className="relative z-10 w-full max-w-md border border-[#2D232A] bg-[#110F14] rounded-xl p-8 shadow-2xl">
        <div className="flex flex-col items-center text-center mb-8">
          <div className="w-24 h-24 rounded-xl overflow-hidden border border-[#C8A45D]/40 bg-[#09080A] mb-5 shadow-lg">
            <img
              src="/assets/aistudio/WhatsApp_Image_2026-12-11_at_8.21.11_PM_81aeca6a.jpeg"
              alt="The Witches Community"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <h1 className="font-serif text-2xl font-semibold tracking-wide text-[#F8F3EA]">
            THE WITCHES COMMUNITY
          </h1>
          <p className="text-xs tracking-[0.2em] text-[#C8A45D] mt-1">
            KURUMSAL YÖNETİM VE YETKİLİ PORTALI
          </p>
        </div>

        <div className="h-px bg-gradient-to-r from-transparent via-[#C8A45D]/40 to-transparent mb-6" />

        {checking ? (
          <div className="py-10 text-center text-sm text-[#A89F97]">
            Sistem durumu kontrol ediliyor...
          </div>
        ) : mode === 'bootstrap' && needsBootstrap ? (
          <form onSubmit={handleBootstrap} className="space-y-4">
            <div className="p-3.5 rounded-lg border border-[#C8A45D]/30 bg-[#17131A] text-xs text-[#E8DFD3] leading-relaxed">
              <div className="flex items-center gap-2 font-semibold text-[#E2C483] mb-1">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>İlk Yönetici Kurulumu</span>
              </div>
              Sistemde henüz kayıtlı yetkili bulunmamaktadır. İlk kurulum olarak{' '}
              <span className="text-[#F8F3EA] font-medium">Cadıların Kraliçesi</span> ana yönetici
              hesabını oluşturun.
            </div>

            {hasEnvPasscode && (
              <div>
                <label className="block text-xs font-medium text-[#BFB5AC] mb-1.5">
                  Ortam Kurulum Şifresi
                </label>
                <input
                  type="password"
                  required
                  value={envPasscode}
                  onChange={(e) => setEnvPasscode(e.target.value)}
                  placeholder="ADMIN_INITIAL_PASSCODE"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#2D232A] bg-[#09080A] text-[#F3EFE8] focus:outline-none focus:border-[#C8A45D]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#BFB5AC] mb-1.5">Ad Soyad</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Örn: Selene Valerius"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#2D232A] bg-[#09080A] text-[#F3EFE8] focus:outline-none focus:border-[#C8A45D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#BFB5AC] mb-1.5">
                Kullanıcı Adı
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Örn: krealice"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#2D232A] bg-[#09080A] text-[#F3EFE8] focus:outline-none focus:border-[#C8A45D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#BFB5AC] mb-1.5">
                Yönetici Şifresi (en az 6 karakter)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#2D232A] bg-[#09080A] text-[#F3EFE8] focus:outline-none focus:border-[#C8A45D]"
              />
            </div>

            {error && (
              <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-950/30 text-xs text-rose-200">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-[#7C1D30] hover:bg-[#93243A] text-[#F8F3EA] border border-[#C8A45D]/40 transition-colors cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Kurulum Tamamlanıyor...' : 'Yönetici Hesabını Oluştur ve Gir'}
            </button>
          </form>
        ) : mode === 'forgot' ? (
          <form onSubmit={handleForgot} className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#E2C483]">Şifre Sıfırlama Talebi</h2>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setSuccessMsg(null);
                }}
                className="inline-flex items-center gap-1 text-xs text-[#A89F97] hover:text-[#F3EFE8]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Girişe Dön</span>
              </button>
            </div>
            <p className="text-xs text-[#A89F97] leading-relaxed">
              Güvenlik gereği şifreler yalnızca üst yönetim tarafından sıfırlanır. Kullanıcı adınızı
              girerek yönetici paneline talep iletebilirsiniz.
            </p>
            <div>
              <label className="block text-xs font-medium text-[#BFB5AC] mb-1.5">
                Kullanıcı Adı
              </label>
              <input
                type="text"
                required
                value={forgotUsername}
                onChange={(e) => setForgotUsername(e.target.value)}
                placeholder="yetkili_kullanici"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#2D232A] bg-[#09080A] text-[#F3EFE8] focus:outline-none focus:border-[#C8A45D]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#BFB5AC] mb-1.5">
                Açıklama / Kurul Bilgisi (Opsiyonel)
              </label>
              <textarea
                rows={2}
                value={forgotNote}
                onChange={(e) => setForgotNote(e.target.value)}
                placeholder="İletişim veya doğrulama notunuz..."
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#2D232A] bg-[#09080A] text-[#F3EFE8] focus:outline-none focus:border-[#C8A45D]"
              />
            </div>

            {error && (
              <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-950/30 text-xs text-rose-200">
                {error}
              </div>
            )}
            {successMsg && (
              <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-950/30 text-xs text-emerald-200">
                {successMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-[#7C1D30] hover:bg-[#93243A] text-[#F8F3EA] border border-[#C8A45D]/40 transition-colors cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Gönderiliyor...' : 'Sıfırlama Talebi Gönder'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#BFB5AC] mb-1.5">
                Kullanıcı Adı
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-[#8E847C] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Kullanıcı adınız"
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-lg border border-[#2D232A] bg-[#09080A] text-[#F3EFE8] focus:outline-none focus:border-[#C8A45D]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#BFB5AC] mb-1.5">Şifre</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#8E847C] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-lg border border-[#2D232A] bg-[#09080A] text-[#F3EFE8] focus:outline-none focus:border-[#C8A45D]"
                />
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-950/30 text-xs text-rose-200 leading-relaxed">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-[#7C1D30] hover:bg-[#93243A] text-[#F8F3EA] border border-[#C8A45D]/40 transition-colors cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Doğrulanıyor...' : 'Giriş Yap'}
            </button>

            <div className="flex items-center justify-between pt-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setMode('forgot');
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 text-[#C8A45D] hover:text-[#E2C483] transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Şifremi unuttum</span>
              </button>
              <span className="text-[#786F68]">Yalnızca yetkili hesaplar</span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
