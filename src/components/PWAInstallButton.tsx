import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'header' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const buttonClasses =
    variant === 'card'
      ? 'w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#C4C9D4]/35 bg-[#070609] text-white hover:border-white transition-colors cursor-pointer'
      : 'inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-[#C4C9D4]/35 bg-[#0B090E] text-white hover:border-white transition-colors whitespace-nowrap shrink-0 cursor-pointer';

  if (isInstallable) {
    return (
      <button type="button" onClick={install} className={buttonClasses}>
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Uygulamayı Yükle</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={buttonClasses}
        >
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
          <span>Ana Ekrana Ekle</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-xl border border-[#C4C9D4]/40 bg-[#0E0C12] p-6 text-white shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-serif text-lg font-semibold text-white">
                    iPhone / iPad Ana Ekrana Ekle
                  </h3>
                  <p className="mt-1 text-xs text-[#D1D5DB]">
                    The Witches Community portalını tam ekran uygulama olarak açın.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Kapat"
                  className="rounded-lg border border-[#C4C9D4]/30 p-1.5 text-[#D1D5DB] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="mt-4 space-y-3 rounded-lg border border-[#C4C9D4]/25 bg-[#070609] p-4 text-xs leading-relaxed text-[#E5E7EB]">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#EAECEF] text-[11px] font-semibold text-[#09080C]">
                    1
                  </span>
                  <span>
                    Bu sayfayı <strong>Safari</strong> tarayıcısında açın ve alt menüdeki{' '}
                    <span className="inline-flex items-center gap-1 font-semibold text-white">
                      <Share className="w-3.5 h-3.5 inline" /> Paylaş
                    </span>{' '}
                    düğmesine dokunun.
                  </span>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#EAECEF] text-[11px] font-semibold text-[#09080C]">
                    2
                  </span>
                  <span>
                    Açılan menüyü aşağı kaydırıp <strong className="text-white">Ana Ekrana Ekle</strong> seçeneğine dokunun.
                  </span>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#EAECEF] text-[11px] font-semibold text-[#09080C]">
                    3
                  </span>
                  <span>
                    Sağ üstten <strong className="text-white">Ekle</strong> diyerek kurulumu tamamlayın.
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-lg border border-white bg-[#EAECEF] py-2.5 text-xs font-semibold text-[#09080C] hover:bg-white transition-colors cursor-pointer"
              >
                Anladım
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
