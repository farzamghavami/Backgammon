import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import { toPersianDigits } from '../game/engine';
import { RoomChatMessage } from '../game/types';

interface RoomChatPanelProps {
  messages: RoomChatMessage[];
  myUid: string;
  onSend: (text: string, kind: 'chat' | 'emoji') => Promise<void>;
}

const QUICK_PHRASES = [
  'سلام، خوش اومدی!',
  'چه تاسی آوردی!',
  'عجب حرکتی!',
  'دستت درد نکنه',
  'یه دست دیگه بزنیم؟',
];

const QUICK_EMOJIS = ['👏', '🔥', '🎲', '😅', '🤝', '👑'];

export const RoomChatPanel: React.FC<RoomChatPanelProps> = ({
  messages,
  myUid,
  onSend,
}) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [openMobile, setOpenMobile] = useState(false);
  const [lastSeenMobileCount, setLastSeenMobileCount] = useState(messages.length);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    if (openMobile) {
      setLastSeenMobileCount(messages.length);
    }
  }, [openMobile, messages.length]);

  const unreadMobileCount = Math.max(0, messages.length - lastSeenMobileCount);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = text.trim();
    if (!cleaned || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await onSend(cleaned.slice(0, 160), 'chat');
      setText('');
    } catch {
      setSendError('ارسال پیام انجام نشد. اتصال اینترنت را بررسی کنید.');
    } finally {
      setSending(false);
    }
  };

  const handleQuick = async (val: string, kind: 'chat' | 'emoji') => {
    if (sending) return;
    setSending(true);
    setSendError(null);
    try {
      await onSend(val, kind);
    } catch {
      setSendError('ارسال پیام انجام نشد.');
    } finally {
      setSending(false);
    }
  };

  const chatBody = (
    <div className="flex flex-col h-full bg-[#221812] border border-[#C99A49]/25 rounded-2xl overflow-hidden">
      <div className="px-4 py-3 border-b border-[#C99A49]/15 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-[#C99A49]" />
          <h3 className="text-sm font-semibold text-[#F5EFE6]">گفتگوی اتاق</h3>
        </div>
        <button
          type="button"
          onClick={() => setOpenMobile(false)}
          className="lg:hidden p-1 text-[#C8B9A4] hover:text-[#F5EFE6] cursor-pointer"
          aria-label="بستن گفتگو"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Messages list */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-[180px] max-h-[300px] lg:max-h-[340px]">
        {messages.length === 0 ? (
          <p className="text-xs text-[#A89882] text-center py-8">
            پیامی ارسال نشده است. می‌توانید با پیام کوتاه یا ایموجی با حریف گفتگو کنید.
          </p>
        ) : (
          messages.map((m) => {
            const isMe = m.senderUid === myUid;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMe ? 'items-start' : 'items-end'}`}
              >
                <span className="text-[10px] text-[#A89882] mb-0.5 px-1">
                  {isMe ? 'شما' : m.senderName}
                </span>
                <div
                  className={`px-3 py-1.5 rounded-xl max-w-[85%] break-words ${
                    m.kind === 'emoji'
                      ? 'text-2xl bg-transparent px-1 py-0'
                      : isMe
                      ? 'bg-[#C99A49]/20 text-[#FAF5EC] border border-[#C99A49]/30 text-xs leading-relaxed'
                      : 'bg-[#31231B] text-[#E8DDD0] border border-[#52392B]/60 text-xs leading-relaxed'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Quick emoji row */}
      <div className="px-3 py-2 border-t border-[#C99A49]/15 flex items-center justify-between gap-1">
        {QUICK_EMOJIS.map((em) => (
          <button
            key={em}
            type="button"
            disabled={sending}
            onClick={() => handleQuick(em, 'emoji')}
            className="flex-1 h-9 rounded-lg bg-[#2B1F17] hover:bg-[#3A291F] transition-colors text-base flex items-center justify-center cursor-pointer"
            title="ارسال واکنش"
          >
            {em}
          </button>
        ))}
      </div>

      {/* Quick Persian phrases */}
      <div className="px-3 pb-2 flex flex-wrap gap-1.5">
        {QUICK_PHRASES.map((phrase) => (
          <button
            key={phrase}
            type="button"
            disabled={sending}
            onClick={() => handleQuick(phrase, 'chat')}
            className="text-[11px] px-2.5 py-1 rounded-lg bg-[#2B1F17] text-[#D8CBB8] hover:bg-[#3B281E] hover:text-[#FAF5EC] border border-[#C99A49]/15 transition-colors cursor-pointer whitespace-nowrap"
          >
            {phrase}
          </button>
        ))}
      </div>

      {sendError && (
        <div className="px-3 py-1.5 bg-[#5E1B16]/70 border-t border-[#E07A6F]/30 text-[11px] text-[#FAF5EC]">
          {sendError}
        </div>
      )}

      {/* Custom message input */}
      <form
        onSubmit={handleSubmit}
        className="p-2.5 border-t border-[#C99A49]/15 flex items-center gap-2 bg-[#1C140F]"
      >
        <input
          type="text"
          value={text}
          maxLength={160}
          onChange={(e) => setText(e.target.value)}
          placeholder="پیام کوتاه بنویسید..."
          className="flex-1 bg-[#2A1E17] border border-[#C99A49]/25 rounded-xl px-3 py-2 text-xs text-[#F5EFE6] placeholder:text-[#8E7D6A] focus:outline-none focus:border-[#C99A49]"
        />
        <button
          type="submit"
          disabled={!text.trim() || sending}
          className="p-2.5 rounded-xl bg-[#C99A49] text-[#18110C] hover:bg-[#D7B068] disabled:opacity-40 transition-colors cursor-pointer shrink-0"
          aria-label="ارسال پیام"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );

  return (
    <>
      {/* Desktop inline sidebar panel */}
      <div className="hidden lg:block h-full">{chatBody}</div>

      {/* Mobile collapsible button + drawer */}
      <div className="lg:hidden">
        {!openMobile ? (
          <button
            type="button"
            onClick={() => setOpenMobile(true)}
            className="w-full py-2.5 px-4 rounded-xl bg-[#241913] border border-[#C99A49]/25 text-sm text-[#E6C78A] flex items-center justify-center gap-2 cursor-pointer"
          >
            <MessageSquare className="w-4 h-4" />
            <span>گفتگو و ایموجی اتاق</span>
            {unreadMobileCount > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#C99A49] text-[#18110C] text-[10px] font-bold flex items-center justify-center tabular-nums-fa">
                {toPersianDigits(Math.min(unreadMobileCount, 99))}
              </span>
            )}
          </button>
        ) : (
          <div className="mt-2">{chatBody}</div>
        )}
      </div>
    </>
  );
};
