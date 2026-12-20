import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'banner' | 'compact';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'banner',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Already running as installed standalone app
  if (isInstalled) {
    return null;
  }

  // Native Chromium / Android / Desktop install prompt available
  if (isInstallable) {
    if (variant === 'compact') {
      return (
        <button
          type="button"
          onClick={install}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#2E2018] border border-[#C99A49]/45 text-[#E6C78A] text-xs font-semibold hover:bg-[#3B281E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>نصب اپلیکیشن</span>
        </button>
      );
    }

    return (
      <div className="bg-[#271C14] border border-[#C99A49]/40 rounded-xl p-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/pwa-192x192.png"
            alt="آیکون تخته نرد"
            className="w-10 h-10 rounded-xl border border-[#C99A49]/40 shrink-0"
          />
          <div className="min-w-0">
            <div className="text-xs font-bold text-[#FAF5EC] truncate">
              نصب «تخته نرد» روی گوشی یا دسکتاپ
            </div>
            <div className="text-[11px] text-[#C8B9A4] truncate">
              اجرای تمام‌صفحه و بازی آفلاین حتی بدون اینترنت
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={install}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C99A49] text-[#18110C] text-xs font-bold hover:bg-[#D7B068] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>نصب برنامه</span>
        </button>
      </div>
    );
  }

  // iOS Safari (or fallback manual install guide on mobile browsers)
  if (isIOS || variant === 'banner') {
    return (
      <>
        <div className="bg-[#251A13] border border-[#C99A49]/25 rounded-xl p-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="آیکون تخته نرد"
              className="w-10 h-10 rounded-xl border border-[#C99A49]/35 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#FAF5EC] truncate">
                نسخه قابل نصب اپلیکیشن (PWA)
              </div>
              <div className="text-[11px] text-[#B8A894] truncate">
                {isIOS
                  ? 'افزودن به صفحه اصلی آیفون برای اجرای تمام‌صفحه'
                  : 'قابل نصب در کروم اندروید و دسکتاپ با پشتیبانی آفلاین'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowGuide(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2E2018] border border-[#C99A49]/40 text-[#E6C78A] text-xs font-semibold hover:bg-[#3B281E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span>راهنمای نصب</span>
          </button>
        </div>

        {showGuide && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setShowGuide(false)}
          >
            <div
              className="max-w-sm w-full bg-[#221812] border border-[#C99A49]/40 rounded-2xl p-6 space-y-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-[#C99A49]/20 pb-3">
                <h3 className="text-xl font-display text-[#E6C78A]">
                  {isIOS ? 'نصب روی آیفون و آیپد' : 'نصب روی گوشی اندروید'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="p-1.5 rounded-lg text-[#C8B9A4] hover:text-[#FAF5EC] cursor-pointer"
                  aria-label="بستن"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isIOS ? (
                <ol className="text-xs sm:text-sm text-[#DDD0BE] space-y-2.5 leading-relaxed list-decimal list-inside">
                  <li>
                    در نوار پایین مرورگر Safari دکمه <strong>Share</strong> (مربع با فلش رو به بالا) را لمس کنید.
                  </li>
                  <li>
                    صفحه را کمی به بالا بکشید و گزینه{' '}
                    <strong>Add to Home Screen</strong> را بزنید.
                  </li>
                  <li>
                    دکمه <strong>Add</strong> را بزنید تا آیکون «تخته نرد» روی صفحه اصلی نصب شود.
                  </li>
                </ol>
              ) : (
                <ol className="text-xs sm:text-sm text-[#DDD0BE] space-y-2.5 leading-relaxed list-decimal list-inside">
                  <li>
                    لینک منتشرشده بازی را مستقیماً در مرورگر <strong>Chrome</strong> اندروید باز کنید.
                  </li>
                  <li>
                    منوی سه نقطه بالای کروم (⋮) را لمس کرده و گزینه{' '}
                    <strong>Install app</strong> یا{' '}
                    <strong>Add to Home screen</strong> را انتخاب کنید.
                  </li>
                  <li>
                    پس از نصب، آیکون «تخته نرد» کنار اپلیکیشن‌های گوشی قرار می‌گیرد و بخش آفلاین آن حتی بدون اینترنت اجرا می‌شود.
                  </li>
                </ol>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full py-2.5 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-xs hover:bg-[#D7B068] transition-colors cursor-pointer"
              >
                متوجه شدم
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
