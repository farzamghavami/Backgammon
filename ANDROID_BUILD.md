# راهنمای ساخت فایل نصبی اندروید (APK / AAB) با ورود بومی گوگل

پروژه «تخته نرد» با **Capacitor** و افزونه بومی **`@capacitor-firebase/authentication`** برای اندروید پیکربندی شده است. کاربران در نسخه APK دقیقاً مانند نسخه وب و **بدون نیاز به وارد کردن هیچ آدرس سروری یا باز کردن مرورگر**، مستقیماً از طریق پنجره بومی حساب گوگل گوشی (Google Account Picker) وارد حساب کاربری خود می‌شوند و آنلاین بازی می‌کنند.

## پیش‌نیازها روی سیستم شما
1. **Node.js** (نسخه ۲۰ به بالا)
2. **Android Studio** (به همراه Android SDK و JDK 21)

## مرحله ۱ (فقط یک‌بار): ثبت اپلیکیشن اندروید و SHA-1 در Firebase Console
برای اینکه سرویس Google Play Services به فایل APK شما اجازه صدور توکن ورود گوگل بدهد:

1. وارد کنسول فایربیس پروژه **`lustrous-pen-fv9wh`** شوید:
   `Project settings → General → Your apps → Add app → Android`
2. مقدار **Android package name** را دقیقاً زیر وارد کنید:
   ```
   ir.takhtenard.app
   ```
3. کلید **SHA-1** امضای اندروید خود را بگیرید و در تنظیمات اپلیکیشن اندروید در Firebase اضافه کنید:
   - در Android Studio از بخش Gradle (یا ترمینال داخل پوشه `android/`) دستور زیر را بزنید:
     ```bash
     ./gradlew signingReport
     ```
   - مقدار **SHA1** مربوط به نسخه `debug` (و برای انتشار عمومی، SHA-1 کلید `release` / keystore خود) را در Firebase Console ثبت کنید.
4. فایل **`google-services.json`** را دانلود کرده و در مسیر زیر قرار دهید:
   ```
   android/app/google-services.json
   ```

## مرحله ۲: ساخت خروجی APK
1. پروژه را دانلود (Export / Download) و از حالت فشرده خارج کنید و فایل `google-services.json` را در `android/app/google-services.json` بگذارید.
2. در پوشه اصلی پروژه دستورات زیر را اجرا کنید:
   ```bash
   npm install
   npm run cap:sync
   ```
3. پوشه `android/` را در **Android Studio** باز کنید (یا دستور `npm run cap:open` را بزنید).
4. پس از اتمام Gradle Sync، از منوی بالای Android Studio خروجی بگیرید:
   - برای تست روی گوشی: **Build → Build Bundle(s) / APK(s) → Build APK(s)**
   - برای انتشار: **Build → Generate Signed Bundle / APK**

## نکات مهم
- **نیازی به `VITE_SERVER_URL` نیست:** ورود گوگل به‌صورت کاملاً بومی (Native) و بازی آنلاین (اتاق خصوصی/عمومی، حرکت مهره‌ها، چت و جدول رده‌بندی) به‌صورت مستقیم و زنده از طریق Firebase Firestore انجام می‌شود.
- **اختیاری:** اگر علاوه بر Firestore بخواهید لینک اشتراک‌گذاری وب و سرور WebSocket هم در APK فعال باشد، می‌توانید پیش از `npm run cap:sync` فایل `.env` با مقدار `VITE_SERVER_URL="https://YOUR-PUBLISHED-APP-URL.run.app"` بسازید (کاربر نهایی هرگز نیازی به وارد کردن هیچ آدرسی ندارد).
