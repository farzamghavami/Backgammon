import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Check,
  Globe,
  KeyRound,
  Link2,
  Lock,
  LogIn,
  Plus,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import {
  cancelWaitingRoom,
  createOnlineRoom,
  joinOnlineRoomByCode,
  subscribeMyRooms,
  subscribePublicRooms,
  syncUnrecordedFinishedMatches,
} from '../firebase/firebase';
import { toPersianDigits } from '../game/engine';
import { OnlineRoom } from '../game/types';
import {
  getConfiguredServerUrl,
  isNativeApp,
  setCustomServerUrl,
  verifyServerUrlReachable,
} from '../utils/platform';

interface OnlineLobbyViewProps {
  user: User | null;
  authReady: boolean;
  initialJoinCode?: string;
  initialFeedback?: string | null;
  nativeAuthWaiting?: boolean;
  nativeAuthCompleting?: boolean;
  onSignIn: () => Promise<void>;
  onCompleteNativeCode?: (rawCode: string) => Promise<void>;
  onEnterRoom: (roomCode: string) => void;
}

export const OnlineLobbyView: React.FC<OnlineLobbyViewProps> = ({
  user,
  authReady,
  initialJoinCode = '',
  initialFeedback = null,
  nativeAuthWaiting = false,
  nativeAuthCompleting = false,
  onSignIn,
  onCompleteNativeCode,
  onEnterRoom,
}) => {
  const native = isNativeApp();
  const [configuredServerUrl, setConfiguredServerUrl] = useState<string | null>(() =>
    getConfiguredServerUrl()
  );
  const [editingServerUrl, setEditingServerUrl] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState<string>(
    () => getConfiguredServerUrl() || ''
  );
  const [checkingServer, setCheckingServer] = useState(false);
  const [serverUrlFeedback, setServerUrlFeedback] = useState<string | null>(null);
  const [manualAuthCode, setManualAuthCode] = useState('');
  const [manualAuthError, setManualAuthError] = useState<string | null>(null);

  const [publicRooms, setPublicRooms] = useState<OnlineRoom[]>([]);
  const [myRooms, setMyRooms] = useState<OnlineRoom[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);

  // Create room form state
  const [isPublic, setIsPublic] = useState(true);
  const [targetScore, setTargetScore] = useState(3);
  const [useDoublingCube, setUseDoublingCube] = useState(true);
  const [creating, setCreating] = useState(false);

  // Join by code state
  const [codeInput, setCodeInput] = useState(initialJoinCode);
  const [joining, setJoining] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(initialFeedback);

  useEffect(() => {
    if (initialJoinCode) {
      setCodeInput(initialJoinCode);
    }
  }, [initialJoinCode]);

  useEffect(() => {
    if (initialFeedback) {
      setFeedback(initialFeedback);
    }
  }, [initialFeedback]);

  useEffect(() => {
    if (!authReady || !user) return;
    void syncUnrecordedFinishedMatches(user.uid);
    setLoadingRooms(true);
    const unsubPublic = subscribePublicRooms(
      (rooms) => {
        setPublicRooms(rooms);
        setLoadingRooms(false);
      },
      () => setLoadingRooms(false)
    );
    const unsubMine = subscribeMyRooms(user.uid, (rooms) => {
      setMyRooms(rooms);
    });
    return () => {
      unsubPublic();
      unsubMine();
    };
  }, [authReady, user]);

  const handleSaveServerUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (checkingServer) return;
    setServerUrlFeedback(null);
    setCheckingServer(true);
    try {
      const result = await verifyServerUrlReachable(serverUrlInput);
      if (!result.normalizedUrl) {
        setServerUrlFeedback(
          'لطفاً یک آدرس معتبر HTTPS وارد کنید (مثلاً https://your-app.run.app).'
        );
        return;
      }
      if (!result.ok) {
        setServerUrlFeedback(
          'اتصال به این آدرس برقرار نشد یا آدرس عمومی (Publish) نیست. مطمئن شوید اپ را Publish کرده و آدرس عمومی آن را وارد کرده‌اید.'
        );
        return;
      }
      const saved = setCustomServerUrl(result.normalizedUrl);
      if (saved) {
        setConfiguredServerUrl(saved);
        setServerUrlInput(saved);
        setEditingServerUrl(false);
        setServerUrlFeedback(null);
      }
    } finally {
      setCheckingServer(false);
    }
  };

  const handleManualCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCompleteNativeCode || !manualAuthCode.trim() || nativeAuthCompleting) return;
    setManualAuthError(null);
    try {
      await onCompleteNativeCode(manualAuthCode.trim());
      setManualAuthCode('');
    } catch (err) {
      setManualAuthError(
        err instanceof Error && err.message
          ? err.message
          : 'کد ورود معتبر نیست. لطفاً دوباره امتحان کنید.'
      );
    }
  };

  const handleCreateRoom = async () => {
    if (!user || creating) return;
    setCreating(true);
    setFeedback(null);
    try {
      const roomCode = await createOnlineRoom(user, {
        isPublic,
        targetScore,
        useDoublingCube,
      });
      onEnterRoom(roomCode);
    } catch {
      setFeedback('ساخت اتاق با خطا روبه‌رو شد. لطفاً دوباره تلاش کنید.');
    } finally {
      setCreating(false);
    }
  };

  const handleJoinCode = async (rawCode: string) => {
    if (!user || joining) return;
    const cleaned = rawCode.trim().toUpperCase();
    if (cleaned.length < 4) {
      setFeedback('کد اتاق باید معتبر باشد (مثلاً K7M4P2).');
      return;
    }
    setJoining(true);
    setFeedback(null);
    try {
      const result = await joinOnlineRoomByCode(user, cleaned);
      if (result.status === 'joined' || result.status === 'rejoined') {
        onEnterRoom(result.roomCode);
      } else if (result.status === 'not_found') {
        setFeedback('اتاقی با این کد پیدا نشد یا لغو شده است.');
      } else if (result.status === 'full') {
        setFeedback('ظرفیت این اتاق تکمیل شده و بازی آغاز شده است.');
      }
    } catch {
      setFeedback('ورود به اتاق انجام نشد. لطفاً مجدداً امتحان کنید.');
    } finally {
      setJoining(false);
    }
  };

  const handleDeleteWaiting = async (roomCode: string) => {
    try {
      await cancelWaitingRoom(roomCode);
    } catch {
      setFeedback('لغو اتاق انجام نشد.');
    }
  };

  if (!authReady) {
    return (
      <div className="max-w-5xl mx-auto py-16 px-4 text-center text-[#C8B9A4]">
        در حال بررسی وضعیت حساب کاربری...
      </div>
    );
  }

  if (!user) {
    const needsServerUrl = native && (!configuredServerUrl || editingServerUrl);

    return (
      <div className="max-w-xl mx-auto py-10 px-4">
        <div className="bg-[#221812] border border-[#C99A49]/30 rounded-2xl p-6 sm:p-8 text-center space-y-6">
          <div>
            <Users className="w-10 h-10 text-[#C99A49] mx-auto mb-4" />
            <h1 className="text-3xl font-display text-[#F5EFE6] mb-3">
              ورود به تالار بازی آنلاین
            </h1>
            <p className="text-sm text-[#D8CBB8] leading-relaxed">
              برای ساخت اتاق خصوصی با کد دعوت، بازی در لابی عمومی، گفتگو با حریف و ثبت امتیاز در جدول رده‌بندی، با حساب گوگل وارد شوید. بازی آفلاین همچنان بدون نیاز به ورود در دسترس است.
            </p>
          </div>

          {needsServerUrl ? (
            <form
              onSubmit={handleSaveServerUrl}
              className="bg-[#18110C] border border-[#C99A49]/30 rounded-xl p-4 sm:p-5 text-right space-y-3"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-[#E6C78A]">
                <Link2 className="w-4 h-4 shrink-0" />
                <span>اتصال نسخه اندروید به سرور آنلاین</span>
              </div>
              <p className="text-xs text-[#C8B9A4] leading-relaxed">
                آدرس عمومی نسخه منتشرشده (Publish) بازی را یک بار اینجا وارد کنید تا ورود با گوگل و بازی زنده آنلاین روی گوشی فعال شود:
              </p>
              <input
                type="url"
                dir="ltr"
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                placeholder="https://your-app.run.app"
                className="w-full text-left font-mono text-xs sm:text-sm bg-[#221812] border border-[#C99A49]/35 rounded-xl px-3.5 py-2.5 text-[#FAF5EC] placeholder:text-[#786858] focus:outline-none focus:border-[#E6C78A]"
              />
              {serverUrlFeedback && (
                <p className="text-xs text-[#FCA5A5] leading-relaxed">
                  {serverUrlFeedback}
                </p>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={checkingServer || !serverUrlInput.trim()}
                  className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-xs hover:bg-[#D7B068] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {checkingServer ? 'در حال بررسی سرور...' : 'بررسی و ذخیره آدرس سرور'}
                  </span>
                </button>
                {configuredServerUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingServerUrl(false);
                      setServerUrlFeedback(null);
                    }}
                    className="py-2.5 px-3.5 rounded-xl bg-[#2A1E17] text-[#D8CBB8] text-xs font-medium hover:bg-[#3B281E] transition-colors cursor-pointer"
                  >
                    انصراف
                  </button>
                )}
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <button
                type="button"
                disabled={nativeAuthCompleting}
                onClick={onSignIn}
                className="inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-xl bg-[#C99A49] text-[#18110C] font-semibold text-sm hover:bg-[#D7B068] disabled:opacity-55 transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>
                  {nativeAuthCompleting
                    ? 'در حال تکمیل ورود...'
                    : 'ورود با حساب گوگل'}
                </span>
              </button>

              {native && (
                <p className="text-[11px] text-[#B8A894] leading-relaxed">
                  صفحه امن ورود گوگل در مرورگر Chrome باز می‌شود و پس از انتخاب حساب، به‌صورت خودکار به اپلیکیشن برمی‌گردید.
                </p>
              )}

              {native && nativeAuthWaiting && onCompleteNativeCode && (
                <form
                  onSubmit={handleManualCodeSubmit}
                  className="bg-[#18110C] border border-[#C99A49]/30 rounded-xl p-4 text-right space-y-2.5"
                >
                  <label className="block text-xs font-medium text-[#E6C78A]">
                    اگر پس از ورود به‌صورت خودکار به برنامه برنگشتید، کد ورود را اینجا بچسبانید:
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      dir="ltr"
                      value={manualAuthCode}
                      onChange={(e) => setManualAuthCode(e.target.value)}
                      placeholder="v1...."
                      className="flex-1 min-w-0 font-mono text-xs bg-[#221812] border border-[#C99A49]/35 rounded-xl px-3 py-2 text-[#FAF5EC] placeholder:text-[#786858] focus:outline-none focus:border-[#E6C78A]"
                    />
                    <button
                      type="submit"
                      disabled={nativeAuthCompleting || !manualAuthCode.trim()}
                      className="px-4 py-2 rounded-xl bg-[#3B281E] border border-[#C99A49]/40 text-[#E6C78A] text-xs font-semibold hover:bg-[#4B3427] disabled:opacity-45 transition-colors cursor-pointer shrink-0"
                    >
                      تأیید
                    </button>
                  </div>
                  {manualAuthError && (
                    <p className="text-xs text-[#FCA5A5]">{manualAuthError}</p>
                  )}
                </form>
              )}

              {native && configuredServerUrl && (
                <div className="pt-2 border-t border-[#C99A49]/15 flex items-center justify-center gap-2 text-[11px] text-[#A89882]">
                  <span dir="ltr" className="truncate max-w-[220px] font-mono">
                    {configuredServerUrl.replace(/^https?:\/\//, '')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setServerUrlInput(configuredServerUrl);
                      setEditingServerUrl(true);
                    }}
                    className="text-[#E6C78A] underline cursor-pointer"
                  >
                    تغییر سرور
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const joinablePublicRooms = publicRooms.filter((r) => r.whiteUid !== user.uid);

  return (
    <div className="max-w-6xl mx-auto py-8 px-4 sm:px-6 space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#C99A49]/15 pb-5">
        <div>
          <h1 className="text-3xl sm:text-4xl font-display text-[#F5EFE6]">
            تالار آنلاین تخته نرد
          </h1>
          <p className="text-sm text-[#C8B9A4] mt-1">
            اتاق خصوصی بسازید و کد را برای دوستتان بفرستید، یا به یکی از میزهای عمومی بپیوندید.
          </p>
        </div>
        <div className="text-xs text-[#C8B9A4] flex items-center gap-2">
          <span>بازیکن: {user.displayName || 'کاربر نرد'}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums-fa">
            {toPersianDigits(joinablePublicRooms.length)} میز آماده در لابی
          </span>
        </div>
      </div>

      {feedback && (
        <div className="px-4 py-3 rounded-xl bg-[#5E1B16]/50 border border-[#C99A49]/35 text-sm text-[#FAF5EC]">
          {feedback}
        </div>
      )}

      {/* Create Room & Join by Code Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Create Room Card */}
        <section className="lg:col-span-7 bg-[#221812] border border-[#C99A49]/25 rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-display text-[#E6C78A]">ساخت میز جدید</h2>
            <span className="text-xs text-[#A89882]">شما با مهره سفید بازی می‌کنید</span>
          </div>

          {/* Public vs Private Segmented Control */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#C8B9A4]">نوع اتاق</label>
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#18110C] border border-[#C99A49]/20">
              <button
                type="button"
                onClick={() => setIsPublic(true)}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  isPublic
                    ? 'bg-[#C99A49] text-[#18110C]'
                    : 'text-[#C8B9A4] hover:text-[#F5EFE6]'
                }`}
              >
                <Globe className="w-4 h-4" />
                <span>اتاق عمومی (لابی)</span>
              </button>
              <button
                type="button"
                onClick={() => setIsPublic(false)}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  !isPublic
                    ? 'bg-[#C99A49] text-[#18110C]'
                    : 'text-[#C8B9A4] hover:text-[#F5EFE6]'
                }`}
              >
                <Lock className="w-4 h-4" />
                <span>اتاق خصوصی (کد دعوت)</span>
              </button>
            </div>
          </div>

          {/* Target Score & Doubling Cube */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#C8B9A4]">
                تعداد امتیاز مسابقه
              </label>
              <div className="grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#18110C] border border-[#C99A49]/20">
                {[1, 3, 5, 7].map((pts) => (
                  <button
                    key={pts}
                    type="button"
                    onClick={() => setTargetScore(pts)}
                    className={`py-2 rounded-lg text-xs font-semibold tabular-nums-fa transition-colors cursor-pointer ${
                      targetScore === pts
                        ? 'bg-[#3B281E] text-[#E6C78A] border border-[#C99A49]/40'
                        : 'text-[#A89882] hover:text-[#F5EFE6]'
                    }`}
                  >
                    {toPersianDigits(pts)} دست
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#C8B9A4]">
                قانون مکعب دابل (داو)
              </label>
              <button
                type="button"
                onClick={() => setUseDoublingCube((v) => !v)}
                className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold border transition-colors cursor-pointer flex items-center justify-between ${
                  useDoublingCube
                    ? 'bg-[#2B1F17] border-[#C99A49]/55 text-[#E6C78A]'
                    : 'bg-[#18110C] border-[#52392B]/50 text-[#A89882]'
                }`}
              >
                <span>مکعب دابل و کرافورد</span>
                <span>{useDoublingCube ? 'فعال' : 'غیرفعال'}</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={creating}
            onClick={handleCreateRoom}
            className="w-full py-3 px-5 rounded-xl bg-[#C99A49] text-[#18110C] font-bold text-sm hover:bg-[#D7B068] disabled:opacity-50 transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>
              {creating
                ? 'در حال ساخت اتاق...'
                : isPublic
                ? 'ساخت میز در لابی عمومی'
                : 'ساخت اتاق خصوصی و دریافت کد دعوت'}
            </span>
          </button>
        </section>

        {/* Join by Private Code Card */}
        <section className="lg:col-span-5 bg-[#221812] border border-[#C99A49]/25 rounded-2xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-[#C99A49]" />
              <h2 className="text-xl font-display text-[#E6C78A]">ورود با کد دعوت</h2>
            </div>
            <p className="text-xs text-[#C8B9A4] leading-relaxed">
              اگر دوستتان اتاقی ساخته است، کد ۶ کاراکتری اتاق را در کادر زیر وارد کنید تا بلافاصله روبه‌روی هم بنشینید.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleJoinCode(codeInput);
            }}
            className="space-y-3"
          >
            <input
              type="text"
              dir="ltr"
              value={codeInput}
              maxLength={12}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              placeholder="مثال: K7M4P2"
              className="w-full text-center tracking-[0.28em] font-mono text-lg uppercase bg-[#18110C] border border-[#C99A49]/35 rounded-xl px-4 py-3 text-[#FAF5EC] placeholder:text-[#786858] placeholder:tracking-normal focus:outline-none focus:border-[#E6C78A]"
            />
            <button
              type="submit"
              disabled={joining || codeInput.trim().length < 4}
              className="w-full py-3 px-5 rounded-xl bg-[#3B281E] text-[#FAF5EC] border border-[#C99A49]/40 font-semibold text-sm hover:bg-[#4B3427] disabled:opacity-45 transition-colors cursor-pointer"
            >
              {joining ? 'در حال پیوستن...' : 'ورود به اتاق خصوصی'}
            </button>
          </form>
        </section>
      </div>

      {/* My Active / Waiting Rooms */}
      {myRooms.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-display text-[#E6C78A]">میزهای فعال شما</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {myRooms.map((room) => {
              const isWaiting =
                room.lobbyState === 'public_waiting' ||
                room.lobbyState === 'private_waiting';
              return (
                <div
                  key={room.roomCode}
                  className="bg-[#251A13] border border-[#C99A49]/30 rounded-2xl p-4 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#FAF5EC]">
                      <span dir="ltr" className="font-mono text-[#E6C78A]">
                        {room.roomCode}
                      </span>
                      <span aria-hidden="true" className="text-[#8E7D6A]">
                        ·
                      </span>
                      <span className="truncate">
                        {isWaiting
                          ? 'در انتظار پیوستن حریف'
                          : `${room.whiteName} در برابر ${room.blackName}`}
                      </span>
                    </div>
                    <div className="text-xs text-[#B8A894] mt-1 flex items-center gap-2">
                      <span className="tabular-nums-fa">
                        تا {toPersianDigits(room.targetScore)} امتیاز
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{room.isPublic ? 'عمومی' : 'خصوصی'}</span>
                      {!isWaiting && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums-fa">
                            نتیجه {toPersianDigits(room.scoreWhite)} -{' '}
                            {toPersianDigits(room.scoreBlack)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onEnterRoom(room.roomCode)}
                      className="px-4 py-2 rounded-xl bg-[#C99A49] text-[#18110C] text-xs font-bold hover:bg-[#D7B068] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      ادامه بازی
                    </button>
                    {isWaiting && room.whiteUid === user.uid && (
                      <button
                        type="button"
                        onClick={() => handleDeleteWaiting(room.roomCode)}
                        className="p-2 rounded-xl bg-[#3B281E] text-[#E8B4AE] hover:bg-[#5E1B16] transition-colors cursor-pointer"
                        title="لغو اتاق"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Public Open Lobby List */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-display text-[#E6C78A]">
            میزهای عمومی آماده بازی
          </h2>
          {loadingRooms && (
            <span className="text-xs text-[#A89882] flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>در حال بارگذاری...</span>
            </span>
          )}
        </div>

        {joinablePublicRooms.length === 0 ? (
          <div className="bg-[#221812] border border-[#C99A49]/15 rounded-2xl p-8 text-center">
            <p className="text-sm text-[#C8B9A4]">
              در حال حاضر میز عمومی منتظر حریف وجود ندارد. می‌توانید همین الان یک میز عمومی بسازید تا بازیکنان دیگر به شما بپیوندند.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {joinablePublicRooms.map((room) => (
              <div
                key={room.roomCode}
                className="bg-[#221812] border border-[#C99A49]/25 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-[#C99A49]/55 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <h3 className="font-semibold text-base text-[#FAF5EC] truncate">
                      میز {room.whiteName}
                    </h3>
                    <span dir="ltr" className="text-xs font-mono text-[#C99A49]">
                      {room.roomCode}
                    </span>
                  </div>
                  <div className="text-xs text-[#B8A894] flex items-center gap-2">
                    <span className="tabular-nums-fa">
                      مسابقه {toPersianDigits(room.targetScore)} دستی
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {room.useDoublingCube ? 'با مکعب دابل' : 'بدون دابل'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={joining}
                  onClick={() => handleJoinCode(room.roomCode)}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#C99A49] text-[#18110C] text-xs font-bold hover:bg-[#D7B068] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  پیوستن به بازی
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
