# MyPilot

**اللغات:** [English](README.md) · [Русский](README.ru.md) · [中文](README.zh.md) · [فارسی](README.fa.md) · [العربية](README.ar.md)

وكيل متصفح AI لسطح المكتب. تصف مهمة، وهو يتحكم في Chromium حقيقي، ويعيد لك
النتيجة.

MyPilot هو فرع من [تطبيق سطح المكتب Browser Use](https://github.com/browser-use/desktop)،
أُعيد بناؤه كعميل مفتوح المصدر بالكامل يمكنك قراءته وتشغيله وتعديله. لا توجد
منطق وكيل مملوك في هذا المستودع — الوكيل نفسه هو مكتبة
[browser-use](https://github.com/browser-use/browser-use) upstream، وكل طبقة
سطح المكتب حولها هنا لتُعدَّل.

إذا أردت المساهمة، issues و pull requests مرحب بها.

## طريقتان للتشغيل

**أحضر مفتاحك الخاص (BYOK).** إذا كنت تدفع بالفعل لـ Anthropic أو OpenAI أو
مزود آخر، وجِّه MyPilot إلى حسابك الخاص وادفع لهم مباشرة. لا شيء يُوجَّه عبرنا.

| المحرك | المصادقة |
| --- | --- |
| **MyPilot Agent** | مفتاح API متوافق مع OpenAI (أو استخدم نقطة النهاية المشتركة المدمجة) |

**رصيد مشترك (اختياري).** محرك MyPilot Agent يمكنه أيضاً توجيه كل استدعاء نموذج
عبر بوابة مُدارة تجمع المزودين وتنتقل بينهم عند الفشل. إذا لم ترد إعداد مفاتيح
المزودين، فهذه هي الطريق — ويعني ذلك أن شخصاً آخر يدفع ثمن الرموز.

## الميزات

- **ملفات تعريف متصفح ثابتة** — تبقى عمليات تسجيل الدخول بين المهام، لذا لا
  يعيد الوكيل المصادقة في كل تشغيل.
- **تشغيلات ذاتية الإصلاح.** إذا ماتت عملية المتصفح في منتصف المهمة، يكتشف
  MyPilot ذلك بمجس بروتوكول حقيقي، ويُعيد تشغيل Chromium على نفس الملف
  الشخصي، ويُعيد التخطيط مع بقاء حالة الوكيل سليمة. ترى إشعاراً وليس نافذة
  معلقة. انظر
  [`sidecar/src/bu_sidecar/recovery.py`](sidecar/src/bu_sidecar/recovery.py).
- **لا حاجة لـ Python.** بناءات الإصدار تضم CPython قابلاً للنقل وشجرة
  تبعيات مبنية مسبقاً، لذا يعمل محرك MyPilot Agent على جهاز نظيف.
- **خصوصية افتراضية.** التليمترية مطفأة افتراضياً وتفعيل اختياري، وتُجلب
  الأيقونات من origin الموقع نفسه بدلاً من طرف ثالث، وتُحرَّر السجلات حتى لا
  تصل بيانات الاعتماد وأكواد الاستخدام مرة واحدة ونص المهمة إلى القرص.

## الحالة والمساهمة

أيام مبكرة. كل شيء باستثناء backend الحساب موجود في هذا المستودع وقابل للبناء
اليوم. فجوات معروفة:

- بوابة الرصيد المشترك و backend حسابها غير مستضافين علناً، لذا تعمل محركات
  BYOK فقط من خارج الصندوق. كل شيء آخر يعمل.
- محرك MyPilot Agent يشغّل متصفحه headless الخاص. العرض المباشر التفاعلي يُطبَّق
  حالياً على محركات BYOK، وليس على MyPilot Agent.
- بناءات macOS غير موقعة؛ ستحتاج إلى نقرة يمين → فتح عند أول تشغيل.

مساهمات أولى جيدة: العرض المباشر لمحرك MyPilot Agent، تنظيف كتالوج المزودين
والنماذج، والترجمات. انظر [`app/AGENTS.md`](app/AGENTS.md) لملحوظات
التطوير المحلي و [`app/docs/`](app/docs/) لمرجع مهارات الوكيل و CI.

## البناء من المصدر

يتطلب **Node 20 أو 22** و **yarn 1.x (classic)**.

> **استخدم yarn classic، وليس yarn 2+ / Berry.** ملف القفل في هذا المستودع
> بتنسيق yarn v1. Berry (yarn 4، الذي يحله Node الحديث عبر corepack) يستخدم
> Plug'n'Play ولا يمكنه قراءته. إذا كان لديك yarn أحدث، إما ثبّت classic عبر
> `npm i -g yarn@1.22.22`، أو ثبّته للمشروع.

> **ثبّت إصدار Node.** `.nvmrc` و `.node-version` في جذر المستودع يطلبان
> Node 22. بدون ذلك، Node أحدث سيفشل فحص `engines` (`20.x || 22.x`) في
> `yarn install`.

خطآن يعنيان أنك تخطيت أحد الأمرين أعلاه:

| الرسالة | السبب | الإصلاح |
|---|---|---|
| `The engine "node" is incompatible with this module` | Node 24+ | `nvm use` (يلتقط `.nvmrc`) |
| `.pnp.cjs` errors، أو yarn لا يمكنه تحليل `yarn.lock` | yarn 4 / Berry | `npm i -g yarn@1.22.22` |

```bash
git clone https://github.com/IamFILINT/mypilot.git
git clone https://github.com/browser-use/browser-use

cd mypilot/app/app
yarn install
yarn start
```

يجب أن يكون checkout `browser-use` **بجانب** دليل `mypilot`، كما أعلاه. إذا
أبقيته في مكان آخر، وجِّه البناء إليه:

```bash
export MYPILOT_BROWSER_USE_SRC=/path/to/browser-use
```

أوامر أخرى مفيدة:

```bash
yarn test        # اختبارات الوحدة
yarn typecheck   # tsc --noEmit
yarn lint        # eslint
yarn make        # بناء مثبتات للمنصة الحالية
```

الحزم تستدعي `uv` وتنزيل Chromium headless، لذا `yarn make` كامل يحتاج اتصال
شبكة.

## تخطيط المستودع

```
app/        عميل سطح المكتب Electron + Vite
sidecar/    bu-sidecar — غلاف agent Python، مهمة واحدة لكل استدعاء
```

backend API الحساب، بوابة one-api، و checkout مكتبة browser-use منفصلة وليست
جزءاً من هذا المستودع.

## الاعتمادات والترخيص

MyPilot عمل مشتق من [browser-use/desktop](https://github.com/browser-use/desktop)،
الذي يُنشر تحت MIT license و copyright © 2024 Gregor Zunic. هذا الإشعار محفوظ
في [`app/LICENSE`](app/LICENSE). الوكيل نفسه
[browser-use](https://github.com/browser-use/browser-use)، أيضاً MIT.

مبني على [Browser Harness](https://github.com/browser-use/browser-harness).

## الترخيص

MIT