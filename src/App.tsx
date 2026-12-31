import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { User } from 'firebase/auth';
import {
  BookOpen,
  Bot,
  ChevronLeft,
  Globe,
  Home,
  LogIn,
  LogOut,
  Play,
  RotateCcw,
  Trophy,
  Users,
} from 'lucide-react';
import {
  ensurePlayerProfile,
  isNativeSignInCancelledError,
  isNativeSignInConfigError,
  isPlayerProfileSynced,
  joinOnlineRoomByCode,
  signInWithGoogle,
  signInWithGoogleNative,
  signInWithGoogleTokens,
  signOutUser,
  subscribeAuth,
} from './firebase/firebase';
import { toPersianDigits } from './game/engine';
import { AIDifficulty, GameMode, MatchState } from './game/types';
import {
  GameArena,
  OFFLINE_SAVE_KEY,
  OfflineSavedSession,
} from './components/GameArena';
import { LeaderboardView } from './components/LeaderboardView';
import { NativeAuthBridgeView } from './components/NativeAuthBridgeView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OnlineLobbyView } from './components/OnlineLobbyView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RulesModal } from './components/RulesModal';
import { useMobileLandscape } from './hooks/useMobileLandscape';
import { LocalAuthBridge } from './utils/localAuthBridge';
import {
  createNativeAuthRequest,
  decryptNativeAuthPayload,
  extractNativeAuthCode,
  extractRoomCodeFromUrl,
  hasPendingNativeAuth,
} from './utils/nativeAuth';
import { getConfiguredServerUrl, isNativeApp } from './utils/platform';

type ActiveView = 'home' | 'play' | 'lobby' | 'leaderboard';

const HERO_BOARD_IMAGE = '/src/assets/images/khatam_hero_board_1797319307489.jpg';
const WALNUT_BACKDROP = '/src/assets/images/khatam_walnut_backdrop_1797319305663.jpg';
const DICE_LOGO_IMAGE = '/src/assets/images/nard_dice_logo_1797330546449.jpg';

function isNativeAuthBridgePage(): boolean {
  if (typeof window === 'undefined' || isNativeApp()) return false;
  try {
    return new URLSearchParams(window.location.search).get('native_auth') === '1';
  } catch {
    return false;
  }
}

export default function App() {
  const [bridgeMode] = useState<boolean>(() => isNativeAuthBridgePage());
  const [view, setView] = useState<ActiveView>('home');
  const [rulesOpen, setRulesOpen] = useState(false);

  // Firebase Auth state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [nativeAuthWaiting, setNativeAuthWaiting] = useState<boolean>(() =>
    isNativeApp() ? hasPendingNativeAuth() : false
  );
  const [nativeAuthCompleting, setNativeAuthCompleting] = useState(false);

  // Quick match configuration state
  const [selectedMode, setSelectedMode] = useState<'ai' | 'local'>('ai');
  const [aiDifficulty, setAiDifficulty] = useState<AIDifficulty>('medium');
  const [targetScore, setTargetScore] = useState<number>(3);
  const [useDoublingCube, setUseDoublingCube] = useState<boolean>(true);

  // Active game session props
  const [activeMode, setActiveMode] = useState<GameMode>('ai');
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
  const [resumedOfflineState, setResumedOfflineState] = useState<MatchState | null>(null);
  const [savedOffline, setSavedOffline] = useState<OfflineSavedSession | null>(null);
  const [pendingInviteCode, setPendingInviteCode] = useState<string>('');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [logoImgFailed, setLogoImgFailed] = useState(false);

  // Automatically request landscape orientation when launched as an installed mobile PWA
  useMobileLandscape();

  // Load saved offline game from localStorage
  const refreshSavedOffline = () => {
    try {
      const raw = localStorage.getItem(OFFLINE_SAVE_KEY);
      if (!raw) {
        setSavedOffline(null);
        return;
      }
      const parsed = JSON.parse(raw) as OfflineSavedSession;
      if (parsed && parsed.state && Array.isArray(parsed.state.points) && parsed.state.points.length === 24) {
        setSavedOffline(parsed);
      } else {
        setSavedOffline(null);
      }
    } catch {
      setSavedOffline(null);
    }
  };

  const authCompletionLockRef = useRef<boolean>(false);
  const lastCompletedAuthCodeRef = useRef<string | null>(null);

  const completeNativeAuthInput = useCallback(async (rawInput: string) => {
    const extracted = extractNativeAuthCode(rawInput) || rawInput.trim();
    if (!extracted) return;
    if (
      authCompletionLockRef.current ||
      lastCompletedAuthCodeRef.current === extracted
    ) {
      return;
    }

    authCompletionLockRef.current = true;
    setNativeAuthCompleting(true);
    setAuthError(null);
    try {
      const tokens = await decryptNativeAuthPayload(extracted);
      await signInWithGoogleTokens(tokens.idToken, tokens.accessToken);
      lastCompletedAuthCodeRef.current = extracted;
      setNativeAuthWaiting(false);
      await Browser.close().catch(() => {});
      await LocalAuthBridge.stopServer().catch(() => {});
      setView((cur) => (cur === 'home' ? 'lobby' : cur));
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'تکمیل ورود با حساب گوگل ناموفق بود. لطفاً دوباره تلاش کنید.';
      setAuthError(msg);
      throw err;
    } finally {
      authCompletionLockRef.current = false;
      setNativeAuthCompleting(false);
    }
  }, []);

  useEffect(() => {
    if (bridgeMode) return;
    refreshSavedOffline();

    // Check URL invite parameter (?room=CODE)
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam) {
      const cleaned = roomParam.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (cleaned.length >= 4) {
        setPendingInviteCode(cleaned);
        setView('lobby');
      }
    }

    const unsub = subscribeAuth(async (u) => {
      setUser(u);
      setAuthReady(true);
      if (u) {
        setNativeAuthWaiting(false);
        try {
          await ensurePlayerProfile(u);
        } catch {
          // Handled inside ErrorBoundary or console
        }
      }
    });
    return unsub;
  }, [bridgeMode]);

  // Retry syncing Firestore player profile once connectivity returns or when entering online views
  useEffect(() => {
    if (bridgeMode || !authReady || !user) return;
    if ((view === 'lobby' || view === 'leaderboard') && !isPlayerProfileSynced(user.uid)) {
      void ensurePlayerProfile(user).catch(() => {});
    }
    const handleOnline = () => {
      if (!isPlayerProfileSynced(user.uid)) {
        void ensurePlayerProfile(user).catch(() => {});
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [bridgeMode, authReady, user, view]);

  // Listen for Android APK local auth callback & deep links (ir.takhtenard.app://auth#code=... & room invites)
  useEffect(() => {
    if (bridgeMode || !isNativeApp()) return;
    let disposed = false;

    const handleDeepLinkUrl = async (url: string) => {
      if (disposed || !url) return;

      const authCode = extractNativeAuthCode(url);
      if (authCode) {
        await Browser.close().catch(() => {});
        await completeNativeAuthInput(authCode).catch(() => {});
        return;
      }

      const roomCode = extractRoomCodeFromUrl(url);
      if (roomCode) {
        setPendingInviteCode(roomCode);
        setView('lobby');
      }
    };

    const appUrlListener = CapacitorApp.addListener('appUrlOpen', ({ url }) => {
      void handleDeepLinkUrl(url);
    });

    const localBridgeListener = LocalAuthBridge.addListener('authCodeReceived', ({ code }) => {
      if (disposed || !code) return;
      void completeNativeAuthInput(code).catch(() => {});
    });

    const browserFinishedListener = Browser.addListener('browserFinished', () => {
      if (disposed) return;
      if (!authCompletionLockRef.current) {
        setNativeAuthCompleting(false);
      }
    });

    void CapacitorApp.getLaunchUrl()
      .then((launch) => {
        if (launch?.url) {
          void handleDeepLinkUrl(launch.url);
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      void appUrlListener.then((handle) => handle.remove()).catch(() => {});
      void localBridgeListener.then((handle) => handle.remove()).catch(() => {});
      void browserFinishedListener.then((handle) => handle.remove()).catch(() => {});
    };
  }, [bridgeMode, completeNativeAuthInput]);

  // Auto-join invite code once user signs in if `?room=CODE` was present
  useEffect(() => {
    if (bridgeMode || !authReady || !user || !pendingInviteCode) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await joinOnlineRoomByCode(user, pendingInviteCode);
        if (cancelled) return;
        if (res.status === 'joined' || res.status === 'rejoined') {
          setPendingInviteCode('');
          setInviteError(null);
          setActiveMode('online');
          setActiveRoomCode(res.roomCode);
          setView('play');
          window.history.replaceState({}, '', window.location.pathname);
        } else if (res.status === 'not_found') {
          setPendingInviteCode('');
          setInviteError('اتاق دعوت‌شده پیدا نشد یا لغو شده است.');
          window.history.replaceState({}, '', window.location.pathname);
        } else if (res.status === 'full') {
          setPendingInviteCode('');
          setInviteError('ظرفیت این اتاق تکمیل شده و بازی آغاز شده است.');
          window.history.replaceState({}, '', window.location.pathname);
        }
      } catch {
        if (!cancelled) {
          setInviteError('ورود خودکار به اتاق انجام نشد. لطفاً کد را مجدداً وارد کنید.');
          setPendingInviteCode('');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bridgeMode, authReady, user, pendingInviteCode]);

  const handleSignIn = async () => {
    if (nativeAuthCompleting) return;
    setAuthError(null);
    if (isNativeApp()) {
      setNativeAuthCompleting(true);
      try {
        // 1) If google-services.json was added during APK build, try native Google Play Services picker first
        const nativeCfg = await LocalAuthBridge.hasNativeGoogleConfig().catch(() => ({
          configured: false,
        }));
        if (nativeCfg.configured) {
          try {
            await signInWithGoogleNative();
            setNativeAuthWaiting(false);
            return;
          } catch (err) {
            if (isNativeSignInCancelledError(err)) {
              return;
            }
            if (!isNativeSignInConfigError(err)) {
              throw err;
            }
            // Fall through to built-in zero-config local auth bridge below
          }
        }

        // 2) Zero-config Firebase-authorized domain bridge (uses built-in published app URL in real Chrome
        // because AI Studio Firebase projects do not allow `localhost` in Firebase Auth authorizedDomains).
        const bridgeBaseUrl = getConfiguredServerUrl();
        if (!bridgeBaseUrl) {
          setAuthError(
            'آدرس سرور احراز هویت تنظیم نشده است. لطفاً برنامه را به‌روزرسانی کنید.'
          );
          return;
        }

        const { authUrl } = createNativeAuthRequest(bridgeBaseUrl);
        setNativeAuthWaiting(true);
        try {
          await LocalAuthBridge.openSystemBrowser({ url: authUrl });
        } catch {
          await Browser.open({
            url: authUrl,
            toolbarColor: '#18110C',
            presentationStyle: 'fullscreen',
          });
        }
      } catch (err) {
        if (!isNativeSignInCancelledError(err)) {
          const detail =
            err instanceof Error && err.message ? ` (${err.message.slice(0, 80)})` : '';
          setAuthError(
            `ورود با حساب گوگل انجام نشد. لطفاً اتصال اینترنت و فعال بودن مرورگر Chrome روی گوشی را بررسی کنید.${detail}`
          );
        }
      } finally {
        setNativeAuthCompleting(false);
      }
      return;
    }

    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError('ورود با حساب گوگل انجام نشد. لطفاً مسدودکننده پاپ‌آپ را بررسی کنید.');
      }
    }
  };

  if (bridgeMode) {
    return <NativeAuthBridgeView />;
  }

  const handleSignOut = async () => {
    try {
      await signOutUser();
      if (activeMode === 'online' && view === 'play') {
        setActiveRoomCode(null);
        setView('home');
      }
    } catch {
      setAuthError('خروج از حساب کاربری با خطا روبه‌رو شد.');
    }
  };

  const startOfflineGame = () => {
    setResumedOfflineState(null);
    setActiveMode(selectedMode);
    setActiveRoomCode(null);
    setView('play');
  };

  const resumeSavedGame = () => {
    if (!savedOffline) return;
    setSelectedMode(savedOffline.mode);
    setAiDifficulty(savedOffline.aiDifficulty);
    setTargetScore(savedOffline.state.targetScore);
    setUseDoublingCube(savedOffline.state.useDoublingCube);
    setResumedOfflineState(savedOffline.state);
    setActiveMode(savedOffline.mode);
    setActiveRoomCode(null);
    setView('play');
  };

  const enterOnlineRoom = (roomCode: string) => {
    setActiveMode('online');
    setActiveRoomCode(roomCode);
    setResumedOfflineState(null);
    setView('play');
  };

  const handleExitGame = () => {
    refreshSavedOffline();
    if (activeMode === 'online') {
      setActiveRoomCode(null);
      setView('lobby');
    } else {
      setView('home');
    }
  };

  return (
    <div
      className="min-h-[100dvh] bg-[#18110C] text-[#F5EFE6] flex flex-col bg-cover bg-center md:bg-fixed"
      style={{
        backgroundImage: `linear-gradient(180deg, rgba(20,13,9,0.88) 0%, rgba(24,17,12,0.94) 100%), url('${WALNUT_BACKDROP}')`,
      }}
    >
      {/* Top Bar: Hidden on mobile/mobile-landscape during active gameplay for full-screen board focus */}
      <header
        className={`sticky top-0 z-40 bg-[#18110C]/95 backdrop-blur-md border-b border-[#C99A49]/20 pt-safe ${
          view === 'play' ? 'hidden md:block mobile-landscape:hidden' : ''
        }`}
      >
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 mobile-landscape:px-safe h-14 mobile-landscape:h-12 md:h-16 flex items-center justify-between gap-4 md:gap-8">
          {/* Zone 1: Brand Emblem & Wordmark */}
          <button
            type="button"
            onClick={() => {
              refreshSavedOffline();
              setView('home');
            }}
            className="inline-flex items-center gap-2.5 text-2xl mobile-landscape:text-xl sm:text-[26px] font-display text-[#E6C78A] tracking-normal whitespace-nowrap shrink-0 cursor-pointer hover:text-[#F5E0B5] transition-colors"
          >
            {!logoImgFailed ? (
              <img
                src={DICE_LOGO_IMAGE}
                alt="لوگوی تاس تخته نرد"
                referrerPolicy="no-referrer"
                onError={() => setLogoImgFailed(true)}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg object-cover border border-[#C99A49]/60 shadow-[0_2px_8px_rgba(0,0,0,0.5)] shrink-0"
              />
            ) : (
              <span
                aria-hidden="true"
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-[#2A1E17] border border-[#C99A49]/60 flex items-center justify-center text-sm text-[#E6C78A] shrink-0"
              >
                ⚄
              </span>
            )}
            <span>تخته نرد</span>
          </button>

          {/* Zone 2: Desktop & Mobile-Landscape Navigation Links (Portrait Mobile uses Bottom Tab Bar) */}
          <nav
            aria-label="ناوبری اصلی"
            className="hidden mobile-landscape:flex md:flex items-center gap-5 md:gap-7 text-xs md:text-sm font-medium text-[#C8B9A4]"
          >
            <button
              type="button"
              onClick={() => {
                refreshSavedOffline();
                setView('home');
              }}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                view === 'home'
                  ? 'text-[#FAF5EC] border-[#C99A49]'
                  : 'border-transparent hover:text-[#FAF5EC]'
              }`}
            >
              خانه
            </button>
            <button
              type="button"
              onClick={() => setView('lobby')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                view === 'lobby' || (view === 'play' && activeMode === 'online')
                  ? 'text-[#FAF5EC] border-[#C99A49]'
                  : 'border-transparent hover:text-[#FAF5EC]'
              }`}
            >
              تالار آنلاین
            </button>
            <button
              type="button"
              onClick={() => setView('leaderboard')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                view === 'leaderboard'
                  ? 'text-[#FAF5EC] border-[#C99A49]'
                  : 'border-transparent hover:text-[#FAF5EC]'
              }`}
            >
              رده‌بندی
            </button>
            <button
              type="button"
              onClick={() => setRulesOpen(true)}
              className="py-1 border-b-2 border-transparent hover:text-[#FAF5EC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              قوانین
            </button>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                title="خروج از حساب"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#2A1E17] border border-[#C99A49]/30 text-xs font-medium text-[#E6C78A] hover:bg-[#3B281E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="max-w-[110px] truncate">
                  {user.displayName || 'کاربر'}
                </span>
                <LogOut className="w-3.5 h-3.5 shrink-0" />
              </button>
            ) : (
              <button
                type="button"
                disabled={nativeAuthCompleting}
                onClick={handleSignIn}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C99A49] text-[#18110C] text-xs font-bold hover:bg-[#D7B068] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span>{nativeAuthCompleting ? 'در حال ورود...' : 'ورود با گوگل'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Optional Auth Error Strip */}
      {authError && (
        <div className="max-w-5xl mx-auto mt-4 px-4 w-full">
          <div className="px-4 py-2.5 rounded-xl bg-[#5E1B16]/70 border border-[#C99A49]/35 text-xs text-[#FAF5EC] flex items-center justify-between">
            <span>{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              className="text-[#E6C78A] underline cursor-pointer"
            >
              بستن
            </button>
          </div>
        </div>
      )}

      {/* Main Content Router */}
      <main
        className={`flex-1 ${
          view !== 'play' ? 'pb-24 mobile-landscape:pb-4 md:pb-8' : ''
        }`}
      >
        {view === 'home' && (
          <div className="max-w-[1260px] mx-auto px-3.5 mobile-landscape:px-safe sm:px-6 py-4 mobile-landscape:py-3 sm:py-10 space-y-6 sm:space-y-10">
            {/* Hero 2-Column Split (Balanced items-stretch on desktop & mobile-landscape, sleek banner-first on portrait mobile) */}
            <section className="grid grid-cols-1 mobile-landscape:grid-cols-12 lg:grid-cols-12 gap-4 sm:gap-8 items-stretch">
              {/* Right Column (in RTL): Setup & Immediate Launch */}
              <div className="mobile-landscape:col-span-7 lg:col-span-6 order-2 mobile-landscape:order-1 lg:order-1 flex flex-col justify-between bg-[#221812]/95 border border-[#C99A49]/25 rounded-2xl p-4 mobile-landscape:p-4 sm:p-8 space-y-5 mobile-landscape:space-y-3 sm:space-y-6">
                <div className="space-y-2 sm:space-y-3">
                  <div className="text-[11px] sm:text-xs text-[#C99A49] font-medium flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <span>خاتم‌کاری اصیل ایرانی</span>
                    <span aria-hidden="true">·</span>
                    <span>آنلاین و آفلاین</span>
                    <span aria-hidden="true">·</span>
                    <span>مکعب دابل</span>
                  </div>
                  <h1 className="text-3xl sm:text-5xl font-display text-[#FAF5EC] leading-[1.2]">
                    تخته نرد
                  </h1>
                  <p className="text-xs sm:text-base text-[#D4C5B0] leading-relaxed">
                    امکان بازی به صورت آفلاین و آنلاین با قابلیت ساخت میز به صورت عمومی و خصوصی
                  </p>
                </div>

                {/* Resume Unfinished Offline Game Banner */}
                {savedOffline && (
                  <button
                    type="button"
                    onClick={resumeSavedGame}
                    className="w-full px-4 py-3 rounded-xl bg-[#2E2118] border border-[#E6C78A]/45 hover:border-[#E6C78A] transition-colors flex items-center justify-between gap-3 text-right cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <RotateCcw className="w-4 h-4 text-[#E6C78A] shrink-0" />
                      <div>
                        <div className="text-xs font-bold text-[#FAF5EC]">
                          ادامه بازی آفلاین ناتمام
                        </div>
                        <div className="text-[11px] text-[#C8B9A4] tabular-nums-fa">
                          {savedOffline.mode === 'ai' ? 'با هوش مصنوعی' : 'دونفره آفلاین'} · دست{' '}
                          {toPersianDigits(savedOffline.state.roundNumber)} · امتیاز{' '}
                          {toPersianDigits(savedOffline.state.scoreWhite)} -{' '}
                          {toPersianDigits(savedOffline.state.scoreBlack)}
                        </div>
                      </div>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-[#E6C78A] shrink-0" />
                  </button>
                )}

                {/* Offline Mode Selector */}
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#18110C] border border-[#C99A49]/20">
                    <button
                      type="button"
                      onClick={() => setSelectedMode('ai')}
                      className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        selectedMode === 'ai'
                          ? 'bg-[#C99A49] text-[#18110C]'
                          : 'text-[#C8B9A4] hover:text-[#FAF5EC]'
                      }`}
                    >
                      <Bot className="w-4 h-4" />
                      <span>بازی با هوش مصنوعی</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedMode('local')}
                      className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        selectedMode === 'local'
                          ? 'bg-[#C99A49] text-[#18110C]'
                          : 'text-[#C8B9A4] hover:text-[#FAF5EC]'
                      }`}
                    >
                      <Users className="w-4 h-4" />
                      <span>دونفره آفلاین</span>
                    </button>
                  </div>

                  {/* Difficulty (when AI mode selected) */}
                  {selectedMode === 'ai' && (
                    <div className="space-y-1.5">
                      <label className="block text-xs text-[#C8B9A4]">
                        سطح هوش مصنوعی
                      </label>
                      <div className="grid grid-cols-3 gap-2 p-1 rounded-xl bg-[#18110C] border border-[#C99A49]/20">
                        {(
                          [
                            { id: 'easy', label: 'آسان' },
                            { id: 'medium', label: 'متوسط' },
                            { id: 'hard', label: 'استاد' },
                          ] as { id: AIDifficulty; label: string }[]
                        ).map((lvl) => (
                          <button
                            key={lvl.id}
                            type="button"
                            onClick={() => setAiDifficulty(lvl.id)}
                            className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              aiDifficulty === lvl.id
                                ? 'bg-[#3B281E] text-[#E6C78A] border border-[#C99A49]/40'
                                : 'text-[#A89882] hover:text-[#FAF5EC]'
                            }`}
                          >
                            {lvl.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Match Length + Doubling Cube */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs text-[#C8B9A4]">
                        طول مسابقه
                      </label>
                      <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#18110C] border border-[#C99A49]/20">
                        {[1, 3, 5].map((pts) => (
                          <button
                            key={pts}
                            type="button"
                            onClick={() => setTargetScore(pts)}
                            className={`py-2 rounded-lg text-xs font-semibold tabular-nums-fa transition-colors cursor-pointer ${
                              targetScore === pts
                                ? 'bg-[#3B281E] text-[#E6C78A] border border-[#C99A49]/40'
                                : 'text-[#A89882] hover:text-[#FAF5EC]'
                            }`}
                          >
                            {toPersianDigits(pts)} دست
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs text-[#C8B9A4]">
                        مکعب دابل (داو)
                      </label>
                      <button
                        type="button"
                        onClick={() => setUseDoublingCube((v) => !v)}
                        className={`w-full h-[42px] px-3.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer flex items-center justify-between ${
                          useDoublingCube
                            ? 'bg-[#2B1F17] border-[#C99A49]/50 text-[#E6C78A]'
                            : 'bg-[#18110C] border-[#52392B]/50 text-[#A89882]'
                        }`}
                      >
                        <span>دابل و کرافورد</span>
                        <span>{useDoublingCube ? 'فعال' : 'غیرفعال'}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Primary & Secondary CTAs */}
                <div className="flex flex-col sm:flex-row gap-3 pt-1">
                  <button
                    type="button"
                    onClick={startOfflineGame}
                    className="flex-1 inline-flex items-center justify-center gap-2 py-3.5 px-6 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-sm hover:bg-[#D7B068] shadow-[0_10px_28px_rgba(201,154,73,0.3)] transition-all cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>شروع بازی آفلاین</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('lobby')}
                    className="inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#2E2018] border border-[#C99A49]/40 text-[#E6C78A] font-semibold text-sm hover:bg-[#3B281E] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Globe className="w-4 h-4" />
                    <span>ورود به تالار آنلاین</span>
                  </button>
                </div>

                {/* In-App PWA Install Prompt (auto-hides once installed) */}
                <PWAInstallButton variant="banner" />
              </div>

              {/* Left Column (in RTL): Handcrafted Khatamkari Board Hero Media */}
              <div className="mobile-landscape:col-span-5 lg:col-span-6 order-1 mobile-landscape:order-2 lg:order-2 relative rounded-2xl overflow-hidden border border-[#C99A49]/35 bg-[#231711] h-44 mobile-landscape:h-auto sm:h-64 lg:h-auto lg:min-h-full shadow-2xl">
                {!heroImgFailed ? (
                  <img
                    src={HERO_BOARD_IMAGE}
                    alt="تخته نرد خاتم‌کاری اصیل ایرانی از چوب گردو با مهره‌های عاجی و آبنوس"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full khatam-border-pattern flex items-center justify-center p-10 text-center">
                    <span className="font-display text-3xl text-[#E6C78A]">
                      تخته نرد
                    </span>
                  </div>
                )}
              </div>
            </section>

            {/* Full-Width 3-Column Feature Strip below hero */}
            <section className="grid grid-cols-1 md:grid-cols-3 gap-5 border-t border-[#C99A49]/15 pt-8">
              <div className="space-y-1.5">
                <h2 className="text-lg font-display text-[#E6C78A]">
                  موتور قوانین کامل و بی‌نقص
                </h2>
                <p className="text-xs sm:text-sm text-[#C8B9A4] leading-relaxed">
                  پشتیبانی دقیق از ورود اجباری از بار، الزام بازی با تاس بزرگ‌تر، خارج کردن مهره، محاسبه مارس و بک‌گمون، مکعب دابل و قانون کرافورد.
                </p>
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-display text-[#E6C78A]">
                  اتاق خصوصی، لابی عمومی و چت
                </h2>
                <p className="text-xs sm:text-sm text-[#C8B9A4] leading-relaxed">
                  در چند ثانیه اتاق خصوصی با کد ۶ کاراکتری و لینک مستقیم بسازید یا در لابی عمومی با بازیکنان آنلاین رقابت کنید و در جدول رده‌بندی بالا بروید.
                </p>
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-display text-[#E6C78A]">
                  بازی آفلاین فوری بدون اینترنت
                </h2>
                <p className="text-xs sm:text-sm text-[#C8B9A4] leading-relaxed">
                  هوش مصنوعی سه سطحی (آسان، متوسط و استاد) به همراه حالت دونفره روی یک دستگاه و ذخیره خودکار بازی نیمه‌تمام در مرورگر شما.
                </p>
              </div>
            </section>
          </div>
        )}

        {view === 'play' && (
          <GameArena
            key={`${activeMode}-${activeRoomCode || 'offline'}-${resumedOfflineState ? 'resumed' : 'fresh'}`}
            mode={activeMode}
            aiDifficulty={aiDifficulty}
            targetScore={targetScore}
            useDoublingCube={useDoublingCube}
            initialOfflineState={resumedOfflineState}
            onlineRoomCode={activeRoomCode}
            user={user}
            onExit={handleExitGame}
          />
        )}

        {view === 'lobby' && (
          <OnlineLobbyView
            user={user}
            authReady={authReady}
            initialJoinCode={pendingInviteCode}
            initialFeedback={inviteError}
            nativeAuthWaiting={nativeAuthWaiting}
            nativeAuthCompleting={nativeAuthCompleting}
            onSignIn={handleSignIn}
            onCompleteNativeCode={completeNativeAuthInput}
            onEnterRoom={enterOnlineRoom}
          />
        )}

        {view === 'leaderboard' && (
          <LeaderboardView
            user={user}
            authReady={authReady}
            onSignIn={handleSignIn}
          />
        )}
      </main>

      {/* Native-Feel Mobile Portrait Bottom Tab Bar (hidden in mobile-landscape, gameplay, and desktop) */}
      {view !== 'play' && (
        <nav
          aria-label="منوی پایین موبایل"
          className="md:hidden mobile-landscape:hidden fixed bottom-0 inset-x-0 z-40 bg-[#1B130E]/96 backdrop-blur-md border-t border-[#C99A49]/25 pb-safe"
        >
          <div className="grid grid-cols-4 h-15">
            <button
              type="button"
              onClick={() => {
                refreshSavedOffline();
                setView('home');
              }}
              className={`flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                view === 'home' ? 'text-[#E6C78A]' : 'text-[#A89882]'
              }`}
            >
              <Home className="w-5 h-5" />
              <span className="text-[11px] font-medium">خانه</span>
            </button>

            <button
              type="button"
              onClick={() => setView('lobby')}
              className={`flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                view === 'lobby' ? 'text-[#E6C78A]' : 'text-[#A89882]'
              }`}
            >
              <Globe className="w-5 h-5" />
              <span className="text-[11px] font-medium">آنلاین</span>
            </button>

            <button
              type="button"
              onClick={() => setView('leaderboard')}
              className={`flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                view === 'leaderboard' ? 'text-[#E6C78A]' : 'text-[#A89882]'
              }`}
            >
              <Trophy className="w-5 h-5" />
              <span className="text-[11px] font-medium">رده‌بندی</span>
            </button>

            <button
              type="button"
              onClick={() => setRulesOpen(true)}
              className="flex flex-col items-center justify-center gap-1 cursor-pointer text-[#A89882] active:text-[#E6C78A] transition-colors"
            >
              <BookOpen className="w-5 h-5" />
              <span className="text-[11px] font-medium">قوانین</span>
            </button>
          </div>
        </nav>
      )}

      <RulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} />
      <OfflineIndicator />
    </div>
  );
}
