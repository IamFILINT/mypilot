# MyPilot

**语言：** [English](README.md) · [Русский](README.ru.md) · [中文](README.zh.md) · [فارسی](README.fa.md) · [العربية](README.ar.md)

AI 桌面浏览器代理。你描述一个任务，它驱动真实的 Chromium，然后把结果交给你。

MyPilot 是 [Browser Use 桌面应用](https://github.com/browser-use/desktop) 的一个分支，
重新构建为完全开源的客户端，你可以阅读、运行和修改。本仓库中没有专有的代理逻辑
——代理本身是上游的 [browser-use](https://github.com/browser-use/browser-use) 库，
围绕它的整个桌面层都在这里供你折腾。

欢迎提交 issue 和 pull request。

## 两种运行方式

**自带密钥 (BYOK)。** 如果你已经在向 Anthropic、OpenAI 或其他提供商付费，
把 MyPilot 指向你自己的账户，直接向他们付费。不会经由我们路由。

| 引擎 | 认证 |
| --- | --- |
| **MyPilot Agent** | OpenAI 兼容的 API 密钥（或使用内置的共享端点） |

**共享积分（可选）。** MyPilot Agent 引擎也可以把每次模型调用都路由到一个
托管网关，它汇聚提供商并在它们之间故障转移。如果你不想配置提供商密钥，
就走这条路——这意味着别人在为 token 付费。

## 功能

- **持久化浏览器配置文件** — 登录状态在任务之间保留，因此代理不必每次运行
  都重新认证。
- **自愈运行。** 如果浏览器进程在任务中途崩溃，MyPilot 通过真实的协议探测
  发现它，在同一配置文件上重新启动 Chromium，并在代理状态完整的情况下重新
  规划。你看到的是通知，而不是卡住的窗口。参见
  [`sidecar/src/bu_sidecar/recovery.py`](sidecar/src/bu_sidecar/recovery.py)。
- **无需 Python。** 发布版构建内嵌了可重定位的 CPython 和预构建的依赖树，
  因此 MyPilot Agent 引擎在干净的机器上也能工作。
- **默认隐私。** 遥测默认关闭、按需开启，网站图标从每个站点自己的 origin
  获取而不是第三方，日志会脱敏，以便凭据、一次性代码和任务文本不会落盘。

## 状态与贡献

早期阶段。除账户后端外，所有内容都在这个仓库里，今天就能构建。已知缺口：

- 共享积分网关及其账户后端未公开托管，因此开箱即用的只有 BYOK 引擎。
  其他一切都能用。
- MyPilot Agent 引擎运行自己的 headless 浏览器。交互式实时视图目前适用于
  BYOK 引擎，不适用于 MyPilot Agent。
- macOS 构建未签名；首次启动需要右键 → 打开。

好的首次贡献：为 MyPilot Agent 引擎提供实时视图、清理提供商和模型目录，
以及翻译。本地开发说明见 [`app/AGENTS.md`](app/AGENTS.md)，代理技能和 CI
参考见 [`app/docs/`](app/docs/)。

## 从源码构建

需要 **Node 20 或 22** 和 **yarn 1.x (classic)**。

> **使用 yarn classic，而不是 yarn 2+ / Berry。** 本仓库的锁文件是 yarn v1
> 格式。Berry（yarn 4，现代 Node 通过 corepack 解析）使用 Plug'n'Play，
> 无法读取它。如果你有更新的 yarn，要么用 `npm i -g yarn@1.22.22` 安装
> classic，要么为项目固定版本。

> **固定 Node 版本。** 仓库根目录的 `.nvmrc` 和 `.node-version` 要求 Node 22。
> 没有它，更新的 Node 会在 `yarn install` 时让 `engines` 检查失败
> (`20.x || 22.x`)。

下面两个错误意味着你跳过了上述之一：

| 消息 | 原因 | 修复 |
|---|---|---|
| `The engine "node" is incompatible with this module` | Node 24+ | `nvm use`（读取 `.nvmrc`） |
| `.pnp.cjs` errors，或 yarn 无法解析 `yarn.lock` | yarn 4 / Berry | `npm i -g yarn@1.22.22` |

```bash
git clone https://github.com/IamFILINT/mypilot.git
git clone https://github.com/browser-use/browser-use

cd mypilot/app/app
yarn install
yarn start
```

`browser-use` 的检出必须**放在** `mypilot` 目录**旁边**，如上所示。如果放在
别处，把构建指向它：

```bash
export MYPILOT_BROWSER_USE_SRC=/path/to/browser-use
```

其他有用的命令：

```bash
yarn test        # 单元测试
yarn typecheck   # tsc --noEmit
yarn lint        # eslint
yarn make        # 为当前平台构建安装程序
```

打包会调用 `uv` 和下载 headless Chromium，因此完整的 `yarn make` 需要网络连接。

## 仓库结构

```
app/        Electron + Vite 桌面客户端
sidecar/    bu-sidecar — Python 代理包装器，每次调用一个任务
```

账户 API 后端、one-api 网关和 browser-use 库的检出是独立的，不属于本仓库。

## 致谢与许可

MyPilot 是 [browser-use/desktop](https://github.com/browser-use/desktop) 的衍生作品，
它以 MIT 许可证发布，copyright © 2024 Gregor Zunic。该声明保留在
[`app/LICENSE`](app/LICENSE)。代理本身是
[browser-use](https://github.com/browser-use/browser-use)，也是 MIT。

基于 [Browser Harness](https://github.com/browser-use/browser-harness) 构建。

## 许可

MIT