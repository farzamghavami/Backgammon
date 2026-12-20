import React from 'react';
import { BookOpen, X } from 'lucide-react';

interface RulesModalProps {
  open: boolean;
  onClose: () => void;
}

export const RulesModal: React.FC<RulesModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rules-modal-title"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="max-w-2xl w-full max-h-[86vh] overflow-y-auto bg-[#221812] border border-[#C99A49]/40 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#C99A49]/20 pb-4">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-[#C99A49]" />
            <h2
              id="rules-modal-title"
              className="text-2xl font-display text-[#E6C78A]"
            >
              قوانین و راهنمای تخته نرد
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-[#C8B9A4] hover:text-[#FAF5EC] hover:bg-[#33231A] transition-colors cursor-pointer"
            aria-label="بستن راهنما"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4 text-sm text-[#DDD0BE] leading-relaxed">
          <section className="space-y-1">
            <h3 className="font-bold text-[#FAF5EC]">۱. هدف بازی و جهت حرکت</h3>
            <p>
              هر بازیکن ۱۵ مهره دارد. مهره‌های سفید (عاجی) از خانه ۲۴ به سمت خانه ۱ (خانه خودی پایین راست) حرکت می‌کنند و مهره‌های سیاه (آبنوس) از خانه ۱ به سمت خانه ۲۴ می‌روند. اولین نفری که تمام ۱۵ مهره‌اش را به خانه خودی رسانده و از تخته خارج کند، برنده آن دست است.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="font-bold text-[#FAF5EC]">۲. زدن مهره و ورود از بار (تیرک میانی)</h3>
            <p>
              اگر مهره شما روی خانه‌ای بنشیند که تنها یک مهره حریف در آن است (تک‌مهره)، مهره حریف زده شده و به تیرک میانی (بار) می‌رود. تا زمانی که مهره‌ای روی بار دارید، ابتدا باید با تاس مناسب آن را وارد خانه خودی حریف کنید. خانه‌هایی که ۲ یا بیشتر مهره حریف دارند «بسته» هستند.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="font-bold text-[#FAF5EC]">۳. جفت آوردن و الزام استفاده از تاس‌ها</h3>
            <p>
              اگر هر دو تاس یک عدد باشند (جفت)، ۴ بار همان عدد را بازی می‌کنید. در هر نوبت باید در صورت امکان از هر دو تاس استفاده کنید؛ و اگر فقط یکی از دو تاس غیرجفت قابل بازی باشد، استفاده از تاس بزرگ‌تر الزامی است.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="font-bold text-[#FAF5EC]">۴. امتیازدهی، مارس و مکعب دابل (داو)</h3>
            <p>
              برد عادی ۱ امتیاز دارد. اگر حریف هیچ مهره‌ای خارج نکرده باشد «مارس» (۲ امتیاز) و اگر علاوه بر آن هنوز مهره‌ای در بار یا خانه خودی شما داشته باشد «بک‌گمون» (۳ امتیاز) محاسبه می‌شود. با مکعب دابل (داو) می‌توانید پیش از ریختن تاس امتیاز دست را ۲ برابر کنید؛ در مسابقات چنددستی وقتی بازیکنی تنها ۱ امتیاز تا قهرمانی فاصله دارد، «قانون کرافورد» اجرا شده و دابل برای یک دست غیرفعال می‌شود.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="font-bold text-[#FAF5EC]">۵. میانبرهای صفحه‌کلید</h3>
            <p className="text-[#C8B9A4]">
              کلید فاصله (Space): ریختن تاس · کلید Enter: تأیید پایان نوبت · کلید Z: بازگشت حرکت · دوبار کلیک روی مهره: حرکت سریع
            </p>
          </section>
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl bg-[#C99A49] text-[#18110C] font-semibold text-sm hover:bg-[#D7B068] transition-colors cursor-pointer"
          >
            متوجه شدم
          </button>
        </div>
      </div>
    </div>
  );
};
