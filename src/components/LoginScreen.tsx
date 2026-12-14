import React, { useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { LogIn, ShieldCheck, Sparkles } from 'lucide-react';
import {
  BOOTSTRAPPED_OWNER_EMAIL,
  completeFirstBootstrap,
  resolveSignedInSession,
  signInWithGooglePopup,
} from '../lib/portalStore';
import type { PortalUser } from '../types/portal';
import { PWAInstallButton } from './PWAInstallButton';

interface LoginScreenProps {
  onAuthenticated: (user: PortalUser) => void;
  bootstrapFbUser?: FirebaseUser | null;
  onBootstrapComplete?: (user: PortalUser) => void;
  authNotice?: string | null;
  checkingAuth?: boolean;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onAuthenticated,
  bootstrapFbUser,
  onBootstrapComplete,
  authNotice,
  checkingAuth = false,
}) => {
  const [fullName, setFullName] = useState(bootstrapFbUser?.displayName || 'Cadıların Kraliçesi');
  const [username, setUsername] = useState('kralice');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const [unauthorizedHost, setUnauthorizedHost] = useState<string | null>(null);
  const [copiedHost, setCopiedHost] = useState(false);

  const handleGoogleLogin = async () => {
    setLocalError(null);
    setUnauthorizedHost(null);
    setSubmitting(true);
    try {
      const fbUser = await signInWithGooglePopup();
      const resolution = await resolveSignedInSession(fbUser);
      if (resolution.status === 'authenticated') {
        onAuthenticated(resolution.user);
      } else if (resolution.status === 'uninvited') {
        setLocalError(
          `"${resolution.email}" hesabı henüz yetkili listesinde tanımlı değil. Yönetici Panelinden bu Google e-postası için davet oluşturulmalıdır.`
        );
      } else if (resolution.status === 'disabled') {
        setLocalError(resolution.reason);
      }
      // If needs_bootstrap, onAuthStateChanged in App.tsx sets bootstrapFbUser automatically
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google ile giriş yapılamadı.';
      if (msg.includes('auth/unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setUnauthorizedHost(host);
        setLocalError(
          `Bu alan adı (${host}) Firebase Authentication yetkili alan adları listesinde kayıtlı değil. Firebase Console → Authentication → Settings → Authorized domains bölümüne bu adresi eklemeniz gerekir.`
        );
      } else if (msg.includes('popup-closed-by-user')) {
        setLocalError('Giriş penceresi kapatıldı. Lütfen tekrar deneyin.');
      } else if (msg.includes('popup-blocked')) {
        setLocalError(
          'Tarayıcı Google giriş penceresini engelledi. Lütfen bu site için açılır pencerelere (pop-up) izin verip tekrar deneyin.'
        );
      } else {
        setLocalError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bootstrapFbUser) return;
    setLocalError(null);
    setSubmitting(true);
    try {
      const portalUser = await completeFirstBootstrap(bootstrapFbUser, fullName, username);
      if (onBootstrapComplete) {
        onBootstrapComplete(portalUser);
      } else {
        onAuthenticated(portalUser);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'İlk kurulum tamamlanamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeError = localError || authNotice;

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

        {checkingAuth ? (
          <div className="py-10 text-center text-sm text-[#A89F97]">
            Kalıcı oturum durumu kontrol ediliyor...
          </div>
        ) : bootstrapFbUser ? (
          <form onSubmit={handleBootstrap} className="space-y-4">
            <div className="p-3.5 rounded-lg border border-[#C8A45D]/30 bg-[#17131A] text-xs text-[#E8DFD3] leading-relaxed">
              <div className="flex items-center gap-2 font-semibold text-[#E2C483] mb-1">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>İlk Kalıcı Yönetici Kurulumu</span>
              </div>
              Google hesabınız doğrulandı (
              <span className="text-[#F8F3EA] font-medium">{bootstrapFbUser.email}</span>).{' '}
              <span className="text-[#F8F3EA] font-medium">Cadıların Kraliçesi</span> ana yönetici
              profilini oluşturun. Tüm kayıtlar ve yüklenen dosyalar kalıcı olarak buluta kaydedilecektir.
            </div>

            <div>
              <label className="block text-xs font-medium text-[#BFB5AC] mb-1.5">Ad Soyad</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Örn: Cadıların Kraliçesi"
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
                placeholder="Örn: kralice"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#2D232A] bg-[#09080A] text-[#F3EFE8] focus:outline-none focus:border-[#C8A45D]"
              />
            </div>

            {activeError && (
              <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-950/30 text-xs text-rose-200 leading-relaxed">
                {activeError}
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
        ) : (
          <div className="space-y-4">
            <div className="p-3.5 rounded-lg border border-[#2D232A] bg-[#16121A] text-xs text-[#D6CEC5] leading-relaxed">
              <div className="flex items-center gap-2 font-semibold text-[#E2C483] mb-1">
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>Kalıcı Bulut Yetkili Girişi</span>
              </div>
              Tüm kullanıcılar, kurul kayıtları, dosyalar ve arşivler kalıcı veritabanında korunur. Site güncellemelerinde hiçbir kayıt silinmez; aynı hesapla dilediğiniz cihazdan giriş yapabilirsiniz.
            </div>

            {activeError && (
              <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-950/30 text-xs text-rose-200 leading-relaxed space-y-2">
                <div>{activeError}</div>
                {unauthorizedHost && (
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-rose-500/25">
                    <span className="font-mono text-[11px] text-[#E2C483] truncate">
                      {unauthorizedHost}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(unauthorizedHost);
                          setCopiedHost(true);
                          setTimeout(() => setCopiedHost(false), 2500);
                        } catch {
                          // clipboard fallback ignored
                        }
                      }}
                      className="px-2.5 py-1 rounded border border-[#C8A45D]/40 bg-[#1B1216] text-[11px] text-[#F8F3EA] hover:bg-[#2A1820] shrink-0 cursor-pointer"
                    >
                      {copiedHost ? 'Kopyalandı' : 'Alan Adını Kopyala'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2.5 py-3 px-4 text-sm font-semibold rounded-lg bg-[#7C1D30] hover:bg-[#93243A] text-[#F8F3EA] border border-[#C8A45D]/50 transition-colors cursor-pointer disabled:opacity-60"
            >
              <LogIn className="w-4 h-4" />
              <span>{submitting ? 'Google Doğrulanıyor...' : 'Google Hesabı ile Giriş Yap'}</span>
            </button>

            <p className="text-[11px] text-center text-[#8E847C] leading-relaxed">
              Ana yönetici hesabı ({BOOTSTRAPPED_OWNER_EMAIL}) veya Yönetici Panelinden davet edilen yetkili Google hesapları giriş yapabilir.
            </p>
          </div>
        )}

        <div className="mt-5">
          <PWAInstallButton variant="card" />
        </div>
      </div>
    </div>
  );
};
