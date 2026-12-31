import React from 'react';
import { RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'خطای غیرمنتظره‌ای رخ داد.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Application ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      let friendly = 'ارتباط با سرور یا اجرای بازی با مشکل روبه‌رو شد.';
      if (this.state.message.includes('Missing or insufficient permissions')) {
        friendly = 'دسترسی لازم برای این عملیات وجود ندارد. لطفاً دوباره وارد حساب خود شوید.';
      } else if (this.state.message.includes('Quota exceeded')) {
        friendly = 'سهمیه روزانه سرور به پایان رسیده است. لطفاً فردا مجدداً تلاش کنید.';
      } else if (
        this.state.message.includes('client is offline') ||
        this.state.message.includes('Could not reach Cloud Firestore')
      ) {
        friendly =
          'اتصال به سرور Firebase برقرار نشد. لطفاً اینترنت یا فیلترشکن خود را بررسی کرده و دوباره تلاش کنید.';
      }

      return (
        <div className="min-h-screen bg-[#18110C] text-[#F5EFE6] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#241913] border border-[#C99A49]/25 rounded-2xl p-8 text-center shadow-2xl">
            <h2 className="text-2xl font-display text-[#E6C78A] mb-3">
              بروز خطا در اجرای برنامه
            </h2>
            <p className="text-sm text-[#D8CBB8] leading-relaxed mb-6">
              {friendly}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#C99A49] text-[#18110C] font-semibold text-sm hover:bg-[#D7B068] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>بارگذاری مجدد</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
