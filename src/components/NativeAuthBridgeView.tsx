import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, LogIn, ShieldCheck } from 'lucide-react';
import {
  completeGoogleRedirectForBridge,
  signInWithGoogleForBridge,
  startGoogleRedirectForBridge,
} from '../firebase/firebase';
import { encryptNativeAuthTokens } from '../utils/nativeAuth';

const BRIDGE_SESSION_STORAGE_KEY = 'nard_bridge_params_v1';

interface BridgeParams {
  keyB64: string;
  state: string;
}

function readAndPersistBridgeParams(): BridgeParams | null {
  try {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const k = hashParams.get('k');
    const s = hashParams.get('s');
    if (k && s) {
      const params: BridgeParams = { keyB64: k, state: s };
      sessionStorage.setItem(BRIDGE_SESSION_STORAGE_KEY, JSON.stringify(params));
      // Immediately scrub key material from the address bar
      window.history.replaceState({}, '', `${window.location.pathname}?native_auth=1`);
      return params;
    }

    const saved = sessionStorage.getItem(BRIDGE_SESSION_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<BridgeParams>;
      if (typeof parsed.keyB64 === 'string' && typeof parsed.state === 'string') {
        return { keyB64: parsed.keyB64, state: parsed.state };
      }
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export const NativeAuthBridgeView: React.FC = () => {
  const [bridgeParams] = useState<BridgeParams | null>(() => readAndPersistBridgeParams());
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deepLinkUrl, setDeepLinkUrl] = useState<string | null>(null);
  const [loginCode, setLoginCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [signedInName, setSignedInName] = useState<string | null>(null);

  const finalizeTokens = async (
    params: BridgeParams,
    userDisplayName: string | null,
    idToken: string | null,
    accessToken: string | null
  ) => {
    if (!idToken && !accessToken) {
      setErrorMsg(
        'گوگل توکن احراز هویت را برنگرداند. لطفاً یک بار دیگر روی ورود با گوگل بزنید.'
      );
      return;
    }

    const encrypted = await encryptNativeAuthTokens(params.keyB64, params.state, {
      idToken,
      accessToken,
    });
    try {
      sessionStorage.removeItem(BRIDGE_SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
    setSignedInName(userDisplayName || 'کاربر نرد');
    setLoginCode(encrypted.loginCode);
    setDeepLinkUrl(encrypted.deepLinkUrl);

    // When served by the APK's built-in loopback auth server, POST the encrypted code directly
    // back to the app so login completes automatically even if the phone blocks custom URL redirects.
    const isLocalBridge =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (isLocalBridge) {
      await fetch('/__auth_complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: encrypted.loginCode }),
      }).catch(() => {});
    }

    // Trigger Android deep link back into the APK automatically as well
    window.setTimeout(() => {
      window.location.href = encrypted.deepLinkUrl;
    }, 120);
  };

  // Handle redirect-based fallback completion if a browser blocked popups
  useEffect(() => {
    if (!bridgeParams) return;
    let cancelled = false;
    (async () => {
      try {
        const redirectRes = await completeGoogleRedirectForBridge();
        if (cancelled || !redirectRes) return;
        setBusy(true);
        await finalizeTokens(
          bridgeParams,
          redirectRes.user.displayName,
          redirectRes.idToken,
          redirectRes.accessToken
        );
      } catch {
        // Ignore if no redirect result was pending
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bridgeParams]);

  const handlePopupLogin = async () => {
    if (!bridgeParams || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await signInWithGoogleForBridge();
      await finalizeTokens(
        bridgeParams,
        res.user.displayName,
        res.idToken,
        res.accessToken
      );
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      const msg = err instanceof Error ? err.message : '';
      const errTag = code || msg.slice(0, 80);
      if (
        code.includes('popup-blocked') ||
        code.includes('operation-not-supported-in-this-environment') ||
        msg.includes('popup-blocked') ||
        msg.includes('operation-not-supported-in-this-environment')
      ) {
        try {
          await startGoogleRedirectForBridge();
          return;
        } catch {
          setErrorMsg(
            `مرورگر اجازه باز کردن پنجره ورود را نداد. لطفاً با مرورگر Chrome باز کنید و دوباره تلاش کنید.${errTag ? ` (${errTag})` : ''}`
          );
        }
      } else if (code.includes('popup-closed-by-user') || msg.includes('popup-closed-by-user')) {
        setErrorMsg(
          'پنجره ورود گوگل بسته شد. اگر پنجره به‌صورت خودکار بسته شد، از دکمه «روش جایگزین ورود» پایین استفاده کنید.'
        );
      } else if (code.includes('network-request-failed') || msg.includes('network-request-failed')) {
        setErrorMsg(
          'اتصال به سرورهای گوگل/فایربیس برقرار نشد. لطفاً اینترنت یا فیلترشکن گوشی را بررسی کرده و دوباره تلاش کنید.'
        );
      } else {
        setErrorMsg(
          `ورود با حساب گوگل انجام نشد. لطفاً دوباره تلاش کنید.${errTag ? ` (${errTag})` : ''}`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRedirectLogin = async () => {
    if (!bridgeParams || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await startGoogleRedirectForBridge();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setErrorMsg(
        `ورود جایگزین با گوگل انجام نشد.${msg ? ` (${msg.slice(0, 80)})` : ''}`
      );
      setBusy(false);
    }
  };

  const handleCopyCode = () => {
    if (!loginCode) return;
    navigator.clipboard?.writeText(loginCode).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="min-h-[100dvh] bg-[#18110C] text-[#F5EFE6] flex items-center justify-center p-5">
      <div className="max-w-md w-full bg-[#221812] border border-[#C99A49]/35 rounded-2xl p-7 text-center space-y-6 shadow-2xl">
        <div className="space-y-2">
          <ShieldCheck className="w-11 h-11 text-[#C99A49] mx-auto" />
          <h1 className="text-2xl sm:text-3xl font-display text-[#E6C78A]">
            ورود امن به اپلیکیشن تخته نرد
          </h1>
          <p className="text-xs sm:text-sm text-[#D8CBB8] leading-relaxed">
            {!bridgeParams
              ? 'اطلاعات نشست ورود یافت نشد. لطفاً به اپلیکیشن اندروید برگردید و دوباره دکمه «ورود با گوگل» را بزنید.'
              : deepLinkUrl
              ? `ورود با حساب «${signedInName}» انجام شد! اکنون در حال بازگشت به اپلیکیشن تخته نرد هستید.`
              : 'برای فعال‌سازی بازی آنلاین در نسخه اندروید، روی دکمه زیر بزنید و حساب گوگل خود را انتخاب کنید.'}
          </p>
        </div>

        {errorMsg && (
          <div className="px-4 py-3 rounded-xl bg-[#5E1B16]/70 border border-[#C99A49]/35 text-xs text-[#FAF5EC] leading-relaxed">
            {errorMsg}
          </div>
        )}

        {bridgeParams && !deepLinkUrl && (
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={handlePopupLogin}
              className="w-full inline-flex items-center justify-center gap-2.5 py-3.5 px-6 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-sm hover:bg-[#D7B068] disabled:opacity-55 transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>{busy ? 'در حال احراز هویت...' : 'ادامه با حساب گوگل'}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleRedirectLogin}
              className="w-full py-2.5 px-4 rounded-xl bg-[#2E2018] border border-[#C99A49]/35 text-[#E6C78A] text-xs font-medium hover:bg-[#3B281E] disabled:opacity-50 transition-colors cursor-pointer"
            >
              روش جایگزین ورود (بدون پنجره پاپ‌آپ)
            </button>
          </div>
        )}

        {deepLinkUrl && loginCode && (
          <div className="space-y-3 pt-1">
            <a
              href={deepLinkUrl}
              className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-6 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-sm hover:bg-[#D7B068] transition-colors"
            >
              <ExternalLink className="w-4 h-4" />
              <span>بازگشت به اپلیکیشن تخته نرد</span>
            </a>

            <div className="border-t border-[#C99A49]/20 pt-4 space-y-2.5">
              <p className="text-[11px] text-[#B8A894] leading-relaxed">
                اگر برنامه به‌صورت خودکار باز نشد، کد ورود رمزنگاری‌شده زیر را کپی کرده و در اپلیکیشن بچسبانید:
              </p>
              <button
                type="button"
                onClick={handleCopyCode}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#2E2018] border border-[#C99A49]/40 text-[#E6C78A] text-xs font-semibold hover:bg-[#3B281E] transition-colors cursor-pointer"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'کد ورود کپی شد' : 'کپی کد ورود برای اپلیکیشن'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
