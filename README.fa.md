# MyPilot

**زبان‌ها:** [English](README.md) · [Русский](README.ru.md) · [中文](README.zh.md) · [فارسی](README.fa.md) · [العربية](README.ar.md)

عامل مرورگر هوش مصنوعی برای دسکتاپ شما. شما یک وظیفه را توصیف می‌کنید، آن
Chromium واقعی را کنترل می‌کند و نتیجه را به شما برمی‌گرداند.

MyPilot یک fork از [برنامه دسکتاپ Browser Use](https://github.com/browser-use/desktop)
است که به عنوان یک کلاینت کاملاً متن‌باز بازسازی شده، که می‌توانید آن را بخوانید،
اجرا کنید و تغییر دهید. هیچ منطق اختصاصی agent در این مخزن نیست — خود agent
کتابخانه upstream [browser-use](https://github.com/browser-use/browser-use) است و
کل لایه دسکتاپ اطراف آن اینجا برای هک کردن شماست.

اگر می‌خواهید مشارکت کنید، issue و pull request خوش‌آمد است.

## دو روش اجرا

**کلید خودتان (BYOK).** اگر قبلاً به Anthropic، OpenAI یا ارائه‌دهنده دیگری
پرداخت می‌کنید، MyPilot را به حساب خودتان متصل کنید و مستقیماً به آن‌ها پرداخت
کنید. هیچ چیز از طریق ما مسیریابی نمی‌شود.

| موتور | احراز هویت |
| --- | --- |
| **MyPilot Agent** | کلید API سازگار با OpenAI (یا استفاده از endpoint مشترک داخلی) |

**اعتبارات مشترک (اختیاری).** موتور MyPilot Agent همچنین می‌تواند هر فراخوانی
مدل را از طریق یک gateway مدیریت‌شده مسیریابی کند که ارائه‌دهندگان را تجمیع
می‌کند و بین آن‌ها failover می‌کند. اگر نمی‌خواهید کلیدهای ارائه‌دهنده را
تنظیم کنید، این مسیر است — و یعنی کسی دیگر هزینه tokenها را می‌پردازد.

## امکانات

- **پروفایل‌های پایدار مرورگر** — ورودها بین وظایف باقی می‌مانند، بنابراین agent
  در هر اجرا دوباره احراز هویت نمی‌کند.
- **خودترمیمی.** اگر فرآیند مرورگر در میانه وظیفه بمیرد، MyPilot آن را با یک
  probe واقعی پروتکل تشخیص می‌دهد، Chromium را روی همان پروفایل دوباره راه‌اندازی
  می‌کند و با حفظ وضعیت agent دوباره برنامه‌ریزی می‌کند. شما یک اعلان می‌بینید
  نه یک پنجره hand. ببینید
  [`sidecar/src/bu_sidecar/recovery.py`](sidecar/src/bu_sidecar/recovery.py).
- **Python لازم نیست.** بیلدهای release یک CPython قابل جابه‌جایی و درخت وابستگی
  از پیش ساخته‌شده را bundle می‌کنند، بنابراین موتور MyPilot Agent روی یک ماشین
  تمیز کار می‌کند.
- **حریم خصوصی به صورت پیش‌فرض.** telemetry به صورت پیش‌فرض خاموش و اختیاری است،
  faviconها از origin خود سایت گرفته می‌شوند نه از یک third party، و لاگها
  redact می‌شوند تا اعتبارنامه‌ها، کدهای یک‌بارمصرف و متن وظیفه هرگز روی دیسک
  نیفتند.

## وضعیت و مشارکت

روزهای اولیه. همه چیز به جز backend حساب در این مخزن هست و امروز قابل ساخت است.
گپ‌های شناخته‌شده:

- gateway اعتبارات مشترک و backend حساب آن به صورت عمومی میزبانی نشده‌اند، بنابراین
  فقط موتورهای BYOK از جعبه کار می‌کنند. بقیه همه کار می‌کنند.
- موتور MyPilot Agent مرورگر headless خودش را اجرا می‌کند. نمایش زنده تعاملی
  فعلاً برای موتورهای BYOK اعمال می‌شود، نه MyPilot Agent.
- بیلدهای macOS امضا نشده‌اند؛ در اولین اجرا باید راست‌کلیک → Open کنید.

مشارکت‌های خوب برای شروع: نمایش زنده برای موتور MyPilot Agent، پاکسازی کاتالوگ
ارائه‌دهندگان و مدل‌ها، و ترجمه‌ها. برای یادداشت‌های توسعه محلی
[`app/AGENTS.md`](app/AGENTS.md) و برای مرجع agent-skill و CI
[`app/docs/`](app/docs/) را ببینید.

## ساخت از منبع

نیاز به **Node 20 یا 22** و **yarn 1.x (classic)** دارد.

> **از yarn classic استفاده کنید، نه yarn 2+ / Berry.** lockfile در این مخزن
> فرمت yarn v1 است. Berry (yarn 4، که Node مدرن از طریق corepack resolve
> می‌کند) از Plug'n'Play استفاده می‌کند و نمی‌تواند آن را بخواند. اگر yarn
> جدیدتری دارید، classic را با `npm i -g yarn@1.22.22` نصب کنید یا برای پروژه
> pin کنید.

> **نسخه Node را pin کنید.** `.nvmrc` و `.node-version` در ریشه مخزن Node 22
> را می‌خواهند. بدون آن، Node جدیدتر بررسی `engines` (`20.x || 22.x`) را در
> `yarn install` fail می‌کند.

دو خطایی که یعنی یکی از بالا را رد کرده‌اید:

| پیام | علت | رفع |
|---|---|---|
| `The engine "node" is incompatible with this module` | Node 24+ | `nvm use` (`.nvmrc` را می‌گیرد) |
| `.pnp.cjs` errors، یا yarn نمی‌تواند `yarn.lock` را parse کند | yarn 4 / Berry | `npm i -g yarn@1.22.22` |

```bash
git clone https://github.com/IamFILINT/mypilot.git
git clone https://github.com/browser-use/browser-use

cd mypilot/app/app
yarn install
yarn start
```

چکاوت `browser-use` باید **کنار** دایرکتوری `mypilot` باشد، مثل بالا. اگر
جای دیگری نگهش می‌دارید، build را به آن اشاره کنید:

```bash
export MYPILOT_BROWSER_USE_SRC=/path/to/browser-use
```

دستورات مفید دیگر:

```bash
yarn test        # تست‌های واحد
yarn typecheck   # tsc --noEmit
yarn lint        # eslint
yarn make        # ساخت نصب‌کننده برای پلتفرم فعلی
```

Packaging به `uv` و دانلود Chromium headless شل out می‌کند، بنابراین `yarn make`
کامل به اتصال شبکه نیاز دارد.

## ساختار مخزن

```
app/        کلاینت دسکتاپ Electron + Vite
sidecar/    bu-sidecar — wrapper agent Python، یک وظیفه در هر invocation
```

Backend API حساب، gateway one-api و چکاوت کتابخانه browser-use جدا هستند و
بخشی از این مخزن نیستند.

## اعتبارات و مجوز

MyPilot یک اثر مشتق از [browser-use/desktop](https://github.com/browser-use/desktop)
است که تحت MIT license منتشر شده و copyright © 2024 Gregor Zunic. این اعلان در
[`app/LICENSE`](app/LICENSE) حفظ شده است. خود agent
[browser-use](https://github.com/browser-use/browser-use) است که آن هم MIT است.

ساخته شده روی [Browser Harness](https://github.com/browser-use/browser-harness).

## مجوز

MIT