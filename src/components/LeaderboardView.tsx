import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import { Award, LogIn, RefreshCw, Trophy } from 'lucide-react';
import {
  fetchLeaderboard,
  getPlayerProfile,
  isFirestoreOfflineError,
  syncUnrecordedFinishedMatches,
} from '../firebase/firebase';
import { toPersianDigits } from '../game/engine';
import { PlayerProfile } from '../game/types';

interface LeaderboardViewProps {
  user: User | null;
  authReady: boolean;
  onSignIn: () => Promise<void>;
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  user,
  authReady,
  onSignIn,
}) => {
  const [players, setPlayers] = useState<PlayerProfile[]>([]);
  const [fallbackMyProfile, setFallbackMyProfile] = useState<PlayerProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    if (!user) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      await syncUnrecordedFinishedMatches(user.uid);
      const list = await fetchLeaderboard();
      setPlayers(list);
      if (!list.some((p) => p.uid === user.uid)) {
        const mine = await getPlayerProfile(user.uid).catch(() => null);
        setFallbackMyProfile(mine);
      } else {
        setFallbackMyProfile(null);
      }
    } catch (err) {
      setErrorMsg(
        isFirestoreOfflineError(err)
          ? 'اتصال به سرور Firebase برقرار نشد. لطفاً اینترنت یا فیلترشکن خود را بررسی کرده و دوباره تلاش کنید.'
          : 'دریافت جدول رده‌بندی با خطا مواجه شد.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (authReady && user) {
      load();
    }
  }, [authReady, user]);

  if (!authReady) {
    return (
      <div className="max-w-4xl mx-auto py-16 px-4 text-center text-[#C8B9A4]">
        در حال بارگذاری...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4">
        <div className="bg-[#221812] border border-[#C99A49]/30 rounded-2xl p-8 text-center">
          <Trophy className="w-10 h-10 text-[#C99A49] mx-auto mb-4" />
          <h1 className="text-3xl font-display text-[#F5EFE6] mb-3">
            جدول رده‌بندی بازیکنان
          </h1>
          <p className="text-sm text-[#D8CBB8] leading-relaxed mb-7">
            برای مشاهده رتبه‌بندی برترین بازیکنان آنلاین و ثبت امتیاز مسابقات خود، وارد حساب کاربری گوگل شوید.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-xl bg-[#C99A49] text-[#18110C] font-semibold text-sm hover:bg-[#D7B068] transition-colors cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>ورود با حساب گوگل</span>
          </button>
        </div>
      </div>
    );
  }

  const myRankIdx = players.findIndex((p) => p.uid === user.uid);
  const myProfile = myRankIdx >= 0 ? players[myRankIdx] : fallbackMyProfile;

  return (
    <div className="max-w-5xl mx-auto py-8 px-4 sm:px-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#C99A49]/15 pb-5">
        <div>
          <h1 className="text-3xl sm:text-4xl font-display text-[#F5EFE6]">
            جدول رده‌بندی تخته نرد
          </h1>
          <p className="text-sm text-[#C8B9A4] mt-1">
            رتبه‌بندی بر اساس امتیاز مسابقات آنلاین (امتیاز پایه ۱۰۰۰ + پاداش برد و مارس)
          </p>
        </div>

        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#2A1E17] border border-[#C99A49]/30 text-xs font-medium text-[#E6C78A] hover:bg-[#3B281E] transition-colors cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>بروزرسانی جدول</span>
        </button>
      </div>

      {myProfile && (
        <div className="bg-[#281C15] border border-[#C99A49]/40 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Award className="w-6 h-6 text-[#C99A49] shrink-0" />
            <div>
              <div className="text-sm font-bold text-[#FAF5EC]">
                {myRankIdx >= 0
                  ? `جایگاه فعلی شما: رتبه ${toPersianDigits(myRankIdx + 1)}`
                  : 'آمار فعلی شما (خارج از ۳۰ نفر برتر)'}
              </div>
              <div className="text-xs text-[#C8B9A4] mt-0.5 tabular-nums-fa">
                امتیاز {toPersianDigits(myProfile.rating)} ·{' '}
                {toPersianDigits(myProfile.wins)} برد ·{' '}
                {toPersianDigits(myProfile.losses)} باخت
              </div>
            </div>
          </div>
          <div className="text-xs text-[#D7B068] tabular-nums-fa">
            نرخ پیروزی:{' '}
            {myProfile.gamesPlayed > 0
              ? `${toPersianDigits(Math.round((myProfile.wins / myProfile.gamesPlayed) * 100))}٪`
              : '۰٪'}
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-3 rounded-xl bg-[#5E1B16]/50 border border-[#C99A49]/35 text-sm text-[#FAF5EC]">
          {errorMsg}
        </div>
      )}

      <div className="bg-[#221812] border border-[#C99A49]/25 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-[#C99A49]/20 bg-[#1B130E] text-xs text-[#B8A894]">
                <th className="py-3.5 px-4 font-semibold w-16">رتبه</th>
                <th className="py-3.5 px-4 font-semibold">بازیکن</th>
                <th className="py-3.5 px-4 font-semibold text-center">امتیاز</th>
                <th className="py-3.5 px-4 font-semibold text-center">برد</th>
                <th className="py-3.5 px-4 font-semibold text-center">باخت</th>
                <th className="py-3.5 px-4 font-semibold text-center">درصد برد</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#C99A49]/10 text-sm">
              {loading && players.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[#A89882]">
                    در حال دریافت رتبه‌بندی...
                  </td>
                </tr>
              ) : players.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[#A89882]">
                    هنوز بازیکنی در جدول ثبت نشده است.
                  </td>
                </tr>
              ) : (
                players.map((player, idx) => {
                  const isMe = player.uid === user.uid;
                  const winRate =
                    player.gamesPlayed > 0
                      ? Math.round((player.wins / player.gamesPlayed) * 100)
                      : 0;
                  return (
                    <tr
                      key={player.uid}
                      className={
                        isMe
                          ? 'bg-[#C99A49]/12 text-[#FAF5EC]'
                          : 'hover:bg-[#2A1E17]/70 text-[#E5DAC8]'
                      }
                    >
                      <td className="py-3.5 px-4 font-bold tabular-nums-fa text-[#E6C78A]">
                        {toPersianDigits(idx + 1)}
                      </td>
                      <td className="py-3.5 px-4 font-medium">
                        <div className="flex items-center gap-2.5">
                          <span className="w-7 h-7 rounded-full bg-[#3B281E] border border-[#C99A49]/40 flex items-center justify-center text-xs font-bold text-[#E6C78A] shrink-0">
                            {player.displayName.slice(0, 1)}
                          </span>
                          <span className="truncate max-w-[200px]">
                            {player.displayName}
                            {isMe ? ' (شما)' : ''}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-center font-bold tabular-nums-fa text-[#E6C78A]">
                        {toPersianDigits(player.rating)}
                      </td>
                      <td className="py-3.5 px-4 text-center tabular-nums-fa text-[#A7F3D0]">
                        {toPersianDigits(player.wins)}
                      </td>
                      <td className="py-3.5 px-4 text-center tabular-nums-fa text-[#FCA5A5]">
                        {toPersianDigits(player.losses)}
                      </td>
                      <td className="py-3.5 px-4 text-center tabular-nums-fa text-[#C8B9A4]">
                        {toPersianDigits(winRate)}٪
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
