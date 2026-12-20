import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-[#3B2416] border border-[#C99A49]/60 px-3.5 py-2 text-xs font-medium text-[#FAF5EC] shadow-xl"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#E6C78A] shrink-0" />
      <span>حالت آفلاین — بازی با هوش مصنوعی و دونفره در دسترس است</span>
    </div>
  );
};
