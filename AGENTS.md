# 项目协作规范

## 项目概述

**果核（Guohe）**：面向录音卡与 AI 纪要的 Android App，Expo 57 + React Native 0.86 + Nx 20 单仓；内部后端仍是 WeKnora 0.9.x 的 REST + POST SSE，保留 Open MobileUI 的 UI 组件/主题/交互资产，但对外不使用上游品牌。

> **README.md / CONTRIBUTING.md 是上游 Open WebUI 版本的文档，包含大量已废弃的 Open WebUI 功能与命令。本文档是当前 fork 的唯一事实源。** 不要因为 README 写了 Open WebUI / iOS / 多模型就照做。

- **对外品牌**：App 显示名 `果核`，Android package `com.guohe.mobile`，scheme `guohe`；`WeKnora`、`@open-webui-react-native`、`com.weknora.pnote` 仅作为内部工程名，不面向用户。旧包 `com.weknora.mobile` 不会自动升级到新包，本地录音数据也不会自动迁移。
- **WeKnora 服务端在本仓库 `services/weknora/`**（0.9.0 运行子集，独立 Go/Vue/Python 工程）。后端约束见本文「WeKnora 服务端」；命令在后端目录执行，不要混用根 Nx/npm。

## 项目结构与模块组织

```
apps/mobile/app/                     Expo Router 路由
  (auth)/                            登录 / 注册（邮箱密码）
  (main)/(tabs)/chat.tsx             问答 Tab：新会话页
  (main)/(tabs)/recording.tsx        录音 Tab：录音卡连接/录音/最近录音
  (main)/recordings/index.tsx        全部录音列表
  (main)/recordings/[id].tsx         录音详情：一屏纪要/逐字稿/分享/存 KB
  (main)/(tabs)/knowledge.tsx        知识库 Tab：KB 列表
  (main)/chat/[id].tsx               聊天详情（Tab 外，全屏）
  (main)/chat/list.tsx               历史会话（Tab 外，从问答 header 进入）
  (main)/knowledge/[id].tsx          KB 详情：文档/上传/预览/搜索
  (main)/settings.tsx                我的：登录账号 / 关于果核 / 退出登录
libs/shared/data-access/weknora/     新 WeKnora 数据层（本文档重点）
  src/auth.ts registration.ts agents.ts sessions.ts messages.ts chat.ts references.ts
  src/sse/parser.ts reducer.ts       SSE 解析与纯状态机
  src/documents.ts kb.ts search.ts   KB/文档/搜索
  src/secure-store.ts http.ts state.ts auth-session.ts auth-policy.ts
libs/shared/data-access/api/         旧 Open WebUI 数据层，保留但新页面不用
libs/mobile/*                        UI kit、主题、markdown、auth/chat 旧 feature
libs/mobile/shared/features/pnote/   PNote 共享会话、导入面板、事件解析、音频缓存/播放、mock
libs/mobile/shared/features/recordings/ 录音本地存储、RecordingEngine、分享、通知
apps/mobile/assets/brand/             果核品牌 SVG 源：icon.svg / icon-foreground.svg / icon-dark.svg
apps/mobile/tools/gradle/aliyun.init.gradle  Maven 阿里云镜像（应纳入版本控制）
apps/mobile/android/                 Expo prebuild 产物（.gitignore 忽略）
services/weknora/                    WeKnora 0.9.0 后端 + Vue 管理前端（独立工程）
  cmd/ internal/ frontend/ docreader/ migrations/ config/ docker/
  go.mod Makefile docker-compose.yml
```

- 顶层导航有三个真实 Tab：**问答 / 录音 / 知识库**。录音 Tab 是录音卡主入口；聊天详情、KB 详情、设置都在 Tab 外 Stack，避免 Tab 栏压输入框和引用弹层。
- 新页面放在对应 `(tabs)` 或 Stack 路由；不要把所有功能塞进设置页。
- **新增 Nx lib 必须同步**：`tsconfig.base.json` 的 paths、`project.json`（含 `test` target）、`tsconfig.json`/`tsconfig.lib.json`/`tsconfig.spec.json`、`eslint.config.cjs`、`src/index.ts`。只建目录不注册，import 会解析不到。

## 构建、测试与开发命令

| 命令                                                                                          | 用途                                                         |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `npm install`                                                                                 | 安装依赖；npm workspaces（`apps/*`）+ `node-linker=hoisted`  |
| `npx nx test shared/data-access/weknora --runInBand`                                          | **首选验证**：WeKnora 数据层 52 条单测                       |
| `npx nx test mobile-shared-features-pnote --runInBand`                                        | 录音卡 mock/事件/会话/缓存/绑定 72 条单测                         |
| `npx nx test mobile-shared-features-recordings --runInBand`                                   | 录音本地存储/引擎/分享 29 条单测                             |
| `npx tsc -p libs/shared/data-access/weknora/tsconfig.lib.json --noEmit`                       | 数据层类型检查                                               |
| `cd apps/mobile && npx expo export --platform android --output-dir ../../dist/weknora-export` | 验证 Metro 能完整打包 Android bundle（不改原生）             |
| `cd apps/mobile && npx expo prebuild -p android --clean --no-install`                         | 重新生成 `apps/mobile/android`；会删除该目录                 |
| `cd services/weknora && go build ./cmd/server`                                                | 编译 WeKnora 后端（本机首选门禁）                            |
| `cd services/weknora && ./scripts/test-go.sh ./docs ./internal/router -count=1`               | 后端定向测试；wrapper 修正 Windows 的 libstdc++ DLL 搜索顺序 |
| `cd apps/mobile && npm run android:mock`                                                      | 启动模拟器 dev client（PNote mock，日常 UI 测试）            |
| `cd apps/mobile && npm run brand:assets`                                                      | 从 `brand/*.svg` 重生成品牌 PNG（需本机 Chrome）             |
| `cd apps/mobile && npm run start:mock`                                                        | 已安装 dev client 时只启动 Metro 热更新                      |
| `cd services/weknora/frontend && npm ci && npm run build`                                     | 管理前端构建（独立锁文件）                                   |
| `docker compose -f services/weknora/docker-compose.yml up -d`                                 | 启动本地 WeKnora 依赖（先按 `.env.example` 建 `.env`）       |

### Android 构建提速

**日常 UI/JS 改动不要每次打 release APK。** 优先用 dev client + Metro 热更新：

```bash
cd apps/mobile
npm run android:mock          # 首次构建 dev client
npm run start:mock            # 后续 JS 改动热更新
```

必须打 release 时，按改动范围选：

| 场景                        | 命令                                                               | 说明                                                                                  |
| --------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| 只改 JS/UI                  | `bash apps/mobile/tools/gradle/fast-release.sh`                    | 只 rerun Expo bundle + 重打包；本机实测约 2–4 分钟（整包 `--rerun-tasks` 约 10 分钟） |
| 改了 native/Kotlin/Manifest | `APP_ABI=arm64-v8a bash apps/mobile/tools/gradle/build-release.sh` | 首次会重编 arm64 native；之后 JS-only 仍用 fast-release                               |
| 最终分发                    | `bash apps/mobile/tools/gradle/build-release.sh`                   | 不设 `APP_ABI`，构建全部 ABI 的 universal APK                                         |

- **不要对整条 `assembleRelease` 加 `--rerun-tasks`**：它会重跑 1500+ 个 native/Java/Kotlin 任务；`fast-release.sh` 只对 `createBundleReleaseJsAndAssets` 加。
- **不要为了“打小包”在 JS-only 改动时切 `APP_ABI`**：ABI 集合变化会让 CMake/native 重新编译，反而更慢；固定 ABI 后再打 JS。
- **模拟器是 x86_64，不是 arm64**：只打 `APP_ABI=arm64-v8a` 的 APK 装模拟器会报 `SoLoaderDSONotFoundError: libreactnative.so`；模拟器验证用不带 `APP_ABI` 的 universal APK，或单独打 `APP_ABI=x86_64`。
- `tools/plugins/withBuildPerf.js` 在 prebuild 时写入 Gradle caching / JVM 4G / 关闭 release PNG crunch；`prebuild --clean` 会重建 android，非 native 配置变化不要跑。
- Gradle 使用 daemon、`--build-cache --parallel`；不要再加 `--no-daemon`。需要断网构建可设 `GRADLE_OFFLINE=1`。
- `prebuild --clean` 前先停止 Gradle daemon（`"$(find "$HOME/.gradle/wrapper/dists/gradle-9.3.1-bin" -path '*/gradle-9.3.1/bin/gradle' | head -1)" --stop`）；否则 Windows 上 `android/app/build/.../classes*.dex` 会被锁住，报 EBUSY。

### Android release 构建（本机验证过的链路）

```bash
cd apps/mobile/android
export JAVA_HOME="D:/software/jdk-21.0.12.1+1"
export ANDROID_HOME="D:/Android/Sdk"
test -f ../tools/gradle/aliyun.init.gradle

# 本机 gradle wrapper 下载 services.gradle.org 会超时；优先使用已下载的 9.3.1 发行版
GRADLE_BIN=$(find "$HOME/.gradle/wrapper/dists/gradle-9.3.1-bin" \
  -path '*/gradle-9.3.1/bin/gradle' | head -1)
SENTRY_DISABLE_AUTO_UPLOAD=true "$GRADLE_BIN" assembleRelease \
  -I ../tools/gradle/aliyun.init.gradle --build-cache --parallel
```

- 产物：`apps/mobile/android/app/build/outputs/apk/release/app-release.apk`。
- **必须设置 `SENTRY_DISABLE_AUTO_UPLOAD=true`**，否则没有 Sentry token 时 `SentryUpload` 任务会让构建失败。
- 当前 release 使用 **debug keystore**（`app/build.gradle` 的 `signingConfigs.debug`），仅用于真机联调，不能当正式发布包。
- 不要在没有确认的情况下改 release keystore / 上架配置。
- **不要在 `.worktrees/` 里硬跑完整 native release**：本机实测 arm64 的 CMake 任务会报 `ninja: manifest 'build.ninja' still dirty after 100 tries`（`react-native-compressor` / `nitro-*`），用 `subst` 缩短路径也会触发 codegen “different roots”。JS 验收改走主仓 universal APK，替换 `assets/index.android.bundle` 后重签再装；正式 native 包在主仓或 CI 构建。
- `prebuild --clean` 会删 `android/`，所以 Maven 镜像脚本放 `apps/mobile/tools/gradle/`（受版本控制），不要只放 `android/`。

### 真机联调

```bash
adb devices
adb install -r -d apps/mobile/android/app/build/outputs/apk/release/app-release.apk
adb reverse tcp:8080 tcp:8080   # 手机用 http://localhost:8080 访问 PC 的果核后端
```

- App 的生产服务地址已内置为 `https://mh.sgszai.com/weknora`，登录页不再提供服务器地址输入；release 构建忽略 `EXPO_PUBLIC_WEKNORA_API_URL`，只有本地开发包可用它覆盖。
- 本地调试可直接 `adb reverse tcp:8080 tcp:8080` 后在开发环境设置 `EXPO_PUBLIC_WEKNORA_API_URL=http://localhost:8080`；不要把这个变量带进 release 构建。
- 真机验证必须读 `logcat`；`UIManagerHelper` soft exception 是已知的 RN Modal 问题，当前应保持为 0；`UiAutomation` 的 FATAL 来自 uiautomator 工具进程，不是 App 崩溃。

## 常见改动怎么做

- **新增 WeKnora API**：在 `libs/shared/data-access/weknora/src/<域>.ts` 加函数 → 在 `src/index.ts` 导出 → 加 colocated `.spec.ts`（如涉及纯逻辑）→ 跑首选测试。不要在页面里直接 `fetch`。
- **新增页面**：`apps/mobile/app/(main)/...`；顶层功能进 `(tabs)`，详情页留在 `(main)` Stack。路由文件名即路径，详情页不要在 Tab 内，否则 Tab 栏会压住输入框/底部弹层。
- **改 WeKnora 服务端**：进入 `services/weknora`，按本文「WeKnora 服务端」的约束；不要从根目录跑 Go/Vue 命令，也不要把后端加入 Nx/npm workspace。
- **新增 Agent/KB 选择**：复用 `AppBottomSheet` + `AppButton`/`AppPressable`；KB 选择按 session 存 `appStorageService.weknoraKbScopes`，请求时传 `knowledge_base_ids`。
- **新增引用来源**：改 `references.ts` 的 `referencesFromToolResult`/`referencesFromAgentSteps`；实时流与历史消息共用同一套逻辑。
- **新增 SSE 事件**：改 `sse/parser.ts`（如需）与 `sse/reducer.ts`，补 `reducer.spec.ts`；不要在 UI 里解析帧。
- **录音卡相关**：UI 日常用 `npm run android:mock`，不要连真机卡；涉及 BLE、真实传输、音频质量才上真机。
- **录音 AI 纪要**：录音停止后自动写入本地 `recording:*` 并上传 `/api/v1/recordings`，不要回到“先选 KB 再导入”的旧流程；保存 KB 在详情页一键完成。分享默认只带纪要，逐字稿需显式选择。
- **改品牌图标**：logo 只有五柱音波，没有外环。三个源在 `apps/mobile/assets/brand/`：`icon.svg`（白底 + 图形 72%）、`icon-foreground.svg`（自适应前景，图形 47%）、`icon-dark.svg`（深色底专用，透明 + 亮蓝 `#3391FE`，配 `#222526` 深底）；改完跑 `cd apps/mobile && npm run brand:assets` 重生成 `icon.png`、`adaptive-icon.png`、`splash*.png`、`ai-logo*.png`（脚本用系统 Chrome 无头渲染，无 npm 依赖，`CHROME_BIN` 可覆盖）。所有派生图保持等比，禁止把非方形主体直接 `resize` 成正方形；自适应前景墨迹不要超过画布 50%，因为系统只露出中间的 66%。换完 PNG 后，登录/注册/启动页的 `AppImage` 必须保留 `cachePolicy='none'`；否则 expo-image 会按稳定的资源 URI 命中旧磁盘缓存，真机仍显示旧 Logo（2026-11-24 已踩）。
- **文件上传**：必须用 `expo-file-system` 的 `File`，`form.append('file', new File(uri), name)`；不要用 RN 的 `{uri,name,type}`（Expo 全局 fetch 会报 `Unsupported FormDataPart implementation`）。
- **新建 KB 的模型**：App 不再让用户选模型，自动取平台内置 Embedding/ASR；`listModels(type)` 仍会在客户端再过滤，服务端 `?type=` 不可靠，别删这个过滤，也不要重新加模型选择 UI。
- **快速问答**：已从移动端 UI 砍掉。Agent 列表过滤 `builtin-quick-answer` 和 `agent_mode === 'quick-answer'`；默认/回退 `builtin-smart-reasoning`。不要重新加回新建会话页。

## 禁区

- 不要改 `libs/shared/data-access/api/**` 来适配 WeKnora；那是旧 Open WebUI 数据层，新页面只用 `data-access/weknora`。需要旧代码时先确认调用方。
- 不要把 `services/weknora` 加入根 npm workspaces 或 Nx 项目图；它有自己的 `go.mod`、`frontend/package-lock.json` 和 Python 工程。根 tsc/eslint/prettier/lint-staged 已排除该目录。
- 不要提交 `services/weknora/.env`、`.local-data`、`frontend/node_modules`、`docreader/.venv` 或 Docker 数据卷；只提交 `.env.example`。
- 不要把 JWT/refresh token 放 MMKV 或硬编码；只走 `expo-secure-store`（`secure-store.ts`）。
- 不要把模型 API Key 放进 App；模型配置在 WeKnora 服务端。
- 不要用 RN `Modal` 做引用详情/会话操作/知识库操作；使用 `AppBottomSheet`。RN Modal 会触发 `Fabric View [-1] does not have SurfaceId` soft exception。
- 不要在聊天页恢复 `ScreenWrapper isKeyboardAvoiding` 或 `KeyboardAvoidingView` 作为键盘方案；实测无效。当前方案是监听 `keyboardDidShow/Hide` 给内容加 `paddingBottom: keyboardHeight`，并开启 `tabBarHideOnKeyboard`。
- 不要用 `EventSource`；聊天是 POST SSE，必须用 `expo/fetch`（`sse/transport` 已在 `chat.ts` 封装）。
- 不要把 `resource://` 等私有 scheme 直接上屏；文档预览已走 `requestBase64`，引用正文里的图片代理尚未完整实现，遇到时先补 `ProtectedFileService`，不要直接渲染原始 URL。
- 不要提交 `android/`、`renderer.html`、`.env*`、keystore；`android/` 和生成文件已在 `.gitignore`。
- 不要因为 `npx tsc -p apps/mobile/tsconfig.app.json` 报 `markdown-it-math/no-default-renderer` 就大改 moduleResolution；这是仓库既有基线问题，不属于新代码回归。
- 不要在未确认时做 `git push`、发版、删库/删数据、改正式签名。

## Agent 自主决策与复用约定

- 默认选型：Android-only；Expo Router；现有 UI kit/主题/`AppBottomSheet`；WeKnora 直连（不做 BFF）；默认 Agent 智能推理；录音卡入口固定在底部中间 Tab，不新增其他录音入口。
- 目录落点：数据层进 `libs/shared/data-access/weknora`；页面进 `apps/mobile/app`；共享 UI 进 `libs/mobile/shared/ui`。优先复用现有组件/工具，不重复造轮子。
- 授权边界：缺凭证、不可逆操作（push/删库/发版/扣费/改正式签名）停下确认；其余按最低成本可复用方案直接做，不逐段请示。
- 接任务先补齐五件套：背景、交付物、不做边界、约束、验收。遇到“优化下/完善下”先翻译成可测量标准再开工。

## 最短验证闭环

**首选**：

```bash
npx nx test shared/data-access/weknora --runInBand
npx nx test mobile-shared-features-pnote --runInBand
npx nx test mobile-shared-features-recordings --runInBand
```

当前 WeKnora 数据层 9 个 suite / 52 条测试 + 录音卡 mock/事件/会话/缓存/绑定 4 个 suite / 72 条测试 + 录音记录 4 个 suite / 29 条测试，必须全绿。涉及 UI/原生时再追加：

```bash
cd apps/mobile
npx expo export --platform android --output-dir ../../dist/weknora-export
# 或按上面的 Gradle 命令构建 release APK，再 adb install 真机验证
```

Expo 命令必须在 `apps/mobile` 下执行；在仓库根跑会命中根 `babel.config.json` / 不存在的 `App` 入口而失败。

**后端改动**单独验证：

```bash
cd services/weknora
go build ./cmd/server
./scripts/test-go.sh ./docs ./internal/router -count=1
```

直接 `go test` 在 Git Bash 会先加载 Git 自带的 `libstdc++-6.dll`，导致 `gojieba` cgo 崩溃；`scripts/test-go.sh` 会把当前编译器目录放到 `PATH` 最前。已验证 `docs` / `internal/router` / `internal/types` 通过。

单测通过不等于 UI/真机通过；没有设备时明确报告“未做真机验证”，不要用构建成功代替。

## 任务执行与报告约定

- 真机问题优先看 `adb logcat`、`uiautomator dump`、截图；定位不到就停手质疑假设，不要连续试错。
- 临时验证数据（测试会话/KB/文档）在 ledger 记录；未经用户说“入库”不要写素材库。

## 编码风格与命名约定

- 路由文件用 kebab-case；库内用 named export，`app/**` 页面用 default export（Expo Router 要求）。
- WeKnora wire payload 是 snake_case（`knowledge_base_id`、`response_type`），类型定义处已用 `eslint-disable @typescript-eslint/naming-convention`；不要为了命名规则改 wire 字段。

## 测试指南

- WeKnora 数据层用 Jest + ts-jest，spec 与源码同目录：`*.spec.ts`；纯函数（SSE parser/reducer、citations、references）必须有测试。
- 测试命令：`npx nx test shared/data-access/weknora --runInBand`。`--runInBand` 是本机稳定跑法。
- 后端 ASR 协议测试：`cd services/weknora && ./scripts/test-go.sh ./internal/models/asr ./internal/models/providers -count=1`。
- UI 日常用 Android 模拟器 + PNote mock + Maestro；真机只验证 BLE、真实音频和发布门禁。
- 当前仓库没有可依赖的移动端 UI 单测套件；`npx nx test mobile` 不要当作主门禁。

## 提交与 PR 规范

- `origin` 是 `huyi9531/weknora-mobile`；`upstream` 是 `RonasIT/open-webui-react-native`。只 push origin，绝不 push upstream。
- 功能分支按任务新建，不把无关改动混进同一分支（例：`feat/pnote-recording-card`、`feat/ios-pnote-bridge`）；遵循全局 Git 规则：显式路径 `git add`，不 `git add -A`；每个验证通过的小目标单独提交；默认不 push，用户明确要求时才推。
- `.agents/`（方案/ledger）随仓库版本化，便于追溯；只放文本记录，不放密钥、截图或临时产物。

## 架构概览与关键机制

### 认证

- `weknoraAuth$` 是 App 唯一登录态；`app/index.tsx` 等 `useRootNavigationState()` 就绪后再 reset，避免“navigation object hasn't been initialized”。
- API 地址固定在 `libs/shared/data-access/weknora/src/config.ts` 的 `BUILT_IN_BASE_URL`，登录页不提供服务器输入；旧 `weknoraApiUrl` 缓存不再读取。
- token 在 `expo-secure-store`；刷新是单飞 Promise，成功后**先写 refresh 再写 access**；刷新响应里的 access + refresh 必须一起保存（旋转语义）。
- 登录态快照存在 MMKV 的 `weknoraAuthSession`（只含 user/tenant/memberships，不含 token）；token 仍只走 `expo-secure-store`。
- `hydrateAuth` 冷启动先用快照进入首页，再在后台校验 `/auth/me`（6 秒上限）；有快照时网络失败/超时保留首页，无快照才落到登录页。只有 401/403 或 refresh 明确失败才清 token；网络错误、超时、5xx 不清，避免弱网每次重登。
- `request` 默认 15 秒超时；401 自动刷新并重试一次。旧 `authState$`/MMKV token 仍存在但新根导航不再使用。
- 「我的」页：问答 Tab 右上角头像进入 `/settings`（标题「我的」），只放登录账号、关于果核（Sheet）、退出登录（二次确认）；不要把知识库管理加回去，知识库管理在知识库 Tab。
- 自助注册：`(auth)/sign-up.tsx` + `register()`/`getAuthConfig()`；登录页只在 `/auth/config` 的 `registration_mode === 'self_serve'` 时显示注册链接。生产已于 2026-11-24 改为 `self_serve`；若改回 `invite_only`，登录页隐藏注册链接且 `/auth/register` 返回 403。新用户默认 `create_personal`，是独立空空间。密码 8–32 位、字母+数字；`complex_password_enabled` 时再加大小写+特殊字符。注册成功自动登录，登录失败回登录页。

### 平台统一模型（百炼）

- 生产统一使用四个**平台内置**百炼模型，所有租户共用，费用由平台承担：`qwen3.8-flash`（KnowledgeQA/Utility）、`text-embedding-v4`（Embedding）、`qwen3-rerank`（Rerank）、`paraformer-v2`（ASR）。`models.is_builtin=1`、`is_default=1`，只有 SystemAdmin 能改；不要再让租户自己配模型。
- App 端不再提供模型选择：新建知识库只填名称/描述，Embedding 与 ASR 自动取平台默认；知识库详情的 ASR 选择已移除，缺 ASR 时自动用平台默认开启。不要再加回“去 Web 控制台配置模型”的提示。
- 内置 Agent 的模型由 App 自动绑定：`libs/shared/data-access/weknora/src/agents.ts` 的 `ensurePlatformAgentModels()` 会把所有可选的 built-in Agent（smart-reasoning / wiki-researcher / data-analyst 等）绑定到平台 chat + rerank 模型；聊天详情挂载和 `startChatStream` 前都会调用。不要删除这段自动绑定，也不要恢复“未绑定模型”的红色拦截。
- 新注册租户不需要任何模型配置：内置模型对所有租户可见，App 首次聊天自动绑 Agent，新建 KB 自动用默认 Embedding/ASR。
- **租户不能管理模型（2026-11-26 起）**：`CreateModel` / `CopyModel` / `UpdateModel` / `PatchModel` / `DeleteModel` 统一走 `ensureModelManagementAllowed`，非 SystemAdmin 返回 403「模型由平台统一配置，租户不能创建、修改或删除模型」。开关是环境变量 `WEKNORA_TENANT_MODEL_MANAGEMENT`，**默认 false**；只有需要租户自助配模型的部署才设 `true`。改模型集只能由部署方（SystemAdmin 或直接改库）完成。
- `PickDefaultModel` 现在**优先 `is_builtin && is_default` 的同类型模型**，再退回租户默认、最后 first。租户管理员仍可 `POST /models` 自建模型，但**不能把内置模型改掉或删掉**（改 403 / 删 400，2026-11-26 实测），也拿不到内置的默认位，所以「平台固定一套模型」不会被单个租户覆盖。
- e2e/本地验证环境复现同一套内置：`paraformer-v2`(ASR)、`qwen3.8-flash`(KnowledgeQA)、`text-embedding-v4`(Embedding)、`qwen3-rerank`(Rerank)，四个都 `is_builtin=1, is_default=1`。
- 本次生产库改动：把 tenant 1 的四个模型标记 `is_builtin=1,is_default=1`，并给已有租户写入同一组 `default_settings`（改库前备份 `<部署数据目录>/weknora.db.bak`）。不要再把模型改回租户私有。
- AI 对用户自称**小果**，由**果核**开发；`config/prompt_templates/` 的 `agent_system_prompt.yaml`、`fallback.yaml`、`intent_prompts.yaml`、`system_prompt.yaml` 已把 WeKnora/Tencent 身份文案改为小果/果核。改品牌或提示词时要四个文件一起改并重启服务，不要恢复 WeKnora/腾讯自称。服务器改前备份提示词目录与数据库（见部署备忘），不要恢复 WeKnora/腾讯自称。

### 聊天 SSE

- `startChatStream`：`POST /api/v1/agent-chat/:session_id`（智能推理/自定义 Agent）或 `/knowledge-chat/:session_id`（普通 RAG）；体含 `agent_enabled`、`agent_id`、`knowledge_base_ids`、`disable_title`。
- 帧格式 `event: message` + `data: <json>`；`response_type` 包括 `agent_query`、`answer`、`thinking`、`progress`、`references`、`session_title`、`tool_call`、`tool_result`、`collaboration_status`、`complete`、`stop`、`error`、`heartbeat`。
- `data.event_id` 是 answer 段 key；`data.replace` 覆盖该段，`progress` 同 key 覆盖；error 是终态，后续 complete 不覆盖。
- 断线重连用 `GET /sessions/continue-stream/:session_id?message_id=`，从 offset 0 重放；重放前必须清空本地段。
- 停止 = abort + `POST /sessions/:id/stop {message_id}`；两者都要。
- 引用：`tool_result` 的 `search_knowledge`/`search_results` 与 `read_document` 数据 → `referencesFromToolResult`；历史消息从 `agent_steps.tool_calls[].result.data` 回填；内联 `<kb .../>` 转 `[n](citation-<id>)`。
- AI 输出中的 HTML 标签由 `formatAnswerWithCitations` 清洗；`<sub>`、`<br>` 等不直接上屏，代码块里的 HTML 保留。
- Agent 模式可能触发 `spawn_agent`/`wait_agent`，UI 用 `collaboration_status.tasks` 显示子任务卡片；不要把它当成普通 answer 文本。

### WeKnora 服务端

- 后端在 `services/weknora/`，是 0.9.0 运行子集；根 Go module 在 `services/weknora/go.mod`，`frontend/` 有独立 `package-lock.json`，`docreader/` 是独立 Python gRPC 服务，`third_party/anydoc-go/` 也有独立 `go.mod`。不要混用根 Nx/npm。
- 当前低配演示部署见 `docs/deployment/weknora-deployment-memo.md`：Lite 单进程 + SQLite，无 docreader/Redis/Postgres；PDF/Word/图片上传解析不可用，手工/录音链路可用。
- 分层：`cmd/server` 入口；`internal/handler` HTTP，`internal/router` 路由 + RBAC，`internal/application/service` 业务，`internal/types` 跨层契约，`internal/application/service/chat_pipeline/` 检索/生成插件。业务逻辑不要写进 handler。
- 新增 REST API：handler 必须带 `@x-agent` / `@x-agent-hint` swagger 注解；router 按现有模式挂 `apiKeyGroup` + 角色（Viewer/Admin/Contributor）+ `KBAccessRead`/`KBAccessWrite`；跑 `make docs` 更新 swagger 并补 `_test.go`。
- 数据库迁移：在 `migrations/versioned/` 加一对 `NNNNNN_<name>.up.sql` / `.down.sql`；**已合并的迁移只增不改**；`AUTO_MIGRATE=true` 启动时执行。
- 检索/问答：插件实现 `ActivationEvents()` + `OnEvent()`；新增阶段必须注册到 EventManager，否则不触发。
- ASR：`qwen3-asr-flash` 走兼容 chat 音频；`paraformer-v2` 走 `internal/models/api/dashscopeasr` 的 DashScope 文件协议（临时 `oss://` 上传 → 异步任务 → 轮询 → 下载 JSON）。录音长音频优先走 `TranscribeReader` 流式上传；非流式模型会退化为整段读入，128MB 上限只是产品边界，不是内存安全证明。
- 录音纪要：迁移 `000137_recordings`（SQLite 对应 `000053_recordings`），`recording_exports` 唯一键保证同录音同 KB 不重复；`/api/v1/recordings` 只允许 owner 读写，保存 KB 需要目标 KB Editor 权限。P0 不实现 `/summarize` 重新生成、服务端分享、跨录音问答。
- 生成物：`docs/docs.go`、`docs/swagger.{json,yaml}`、`internal/models/catalog/data/models.generated.json` 不要手改，分别用 `make docs`、`make model-catalog-generate` 重生成。
- 前端：页面在 `frontend/src/views/`，路由在 `frontend/src/router/`；文案进 `frontend/src/i18n/locales/*.ts`，改完跑 `npm run check-i18n`；构建用 `cd frontend && npm ci && npm run build`。
- 测试：后端单测用 `./scripts/test-go.sh`；完整 `go test ./...` 需要 Linux/CI 和数据库依赖，不要拿本机 `go build` 冒充测试通过。
- 本机环境：`.env` 从 `.env.example` 生成且不入库；`JWT_SECRET`、`SYSTEM_AES_KEY`、模型 Key 只在服务端。cgo 构建用 `CGO_ENABLED=1 CGO_LDFLAGS=-lsqlite3`（SQLite 头/库在 mingw 默认路径）；启动加 `DUCKDB_SKIP_EXTENSION_LOAD=1`，避免 DuckDB 扩展联网挂起。
- `builtin-smart-reasoning` 必须同时绑定 KnowledgeQA chat 模型和 Rerank 模型；缺 chat 报 `chat model is not configured`，缺 rerank 报 `rerank model is not configured`。App 的 `ensurePlatformAgentModels()` 会自动绑定所有可选内置 Agent；Web/手工调用仍需遵守这条。
- App 不保存模型 API Key；模型由服务端 `/api/v1/models` 配置，客户端只读模型列表。
- 后端本地开发服务默认 `http://localhost:8080`，API 前缀 `/api/v1`；dev 测试数据（M0 测试库/测试会话）不属于产品初始化，清理前确认引用验证是否还需要。

### 录音卡（PNote）

- Android 录音卡 SDK 在 `apps/mobile/modules/pnote/`：AAR 放在 `android/libs/com/wind/pnote/...`（本地 Maven repo）。`apps/mobile/tools/plugins/withPnoteRepo.js` 负责把这些 repo 注入 `android/build.gradle`，否则 `prebuild --clean` 后 app 解析不到 AAR。
- 正式 JS/UI 在 `libs/mobile/shared/features/pnote/`（`session.ts`、`PNoteImportContent`、事件解析、Ogg 文件名）；旧 `modules/pnote/index.ts` 仅为兼容保留，不要再把业务逻辑写回 native module 目录。
- 主入口是底部中间 **录音 Tab**（`apps/mobile/app/(main)/(tabs)/recording.tsx`）；知识库详情 → 添加文档 → **录音卡导入** 保留为指定 KB 快捷入口。两个入口必须共用 `pnoteSession`，不要各自 `subscribePNote`/`connectDevice`。
- AI 整理完成后，若录音标题仍是自动生成的“录音 YYYY-MM-DD HH:mm”，用 `summary.title` 覆盖列表标题；用户手改过的标题不覆盖。

- **一张卡只绑一个账号（本地绑定）**：`pnoteLastDevice` 存 `{name,address,sn}`。首次连接是 TOFU（用户点选即绑定），之后 `autoConnect` 只连该地址；扫描到别的卡不自动连，手动点也会被 `connect()` 拒绝且不发 `connectDevice`。连上后 3 秒内 `getSn()` 回包与绑定 SN 比对，不一致立即断开，超时放行（老固件不一定回 SN），**录音中不校验**。换卡走设备面板「更换录音卡」→ `forgetDevice()`。不要恢复「扫到第一台就自动连」的写法——那会把同事的卡连上并把录音传进错账号。
- 服务端归属登记（`card_bindings` 表 + 连接前准入 + 上传校验）：一张卡同一时间只属于一个账号，换手机跟账号走，只有 owner 能解绑。接口在 `/api/v1/cards`：`GET /lookup?mac=`（只返回 mine/other/unbound，不泄露属主）、`POST /bind`（幂等，他人已绑返回 409）、`DELETE /bind?sn=|mac=`、`GET /cards`。这些路由**只走 JWT、不进 apiKeyGroup**，不能让 API key 抢卡。
- 扫描到设备后 session 会 debounce 300ms 调 `lookupCard`，结果写进 `devices[].cardState`；`connect()` 遇到 `other` 不发起 BLE 连接，无本地绑定且 lookup 失败（离线）时拒绝连接。
- 首次连接不再直接可用：`phase` 先停在 `binding`，`bindCard` 成功后才是 `connected`（所以 `startRecording` 在登记完成前是关闭的）；服务端 409 或网络失败会断开并清掉本地绑定。固件不回 SN 时 3 秒后用 MAC 登记。
- 录音上传（`source=card`）必须带 `card_sn`（没有则用 `device_id` MAC），服务端 `VerifyOwnership` 校验不属于当前用户就拒绝入库；`source=upload` 的手工上传不校验。
- **本地绑定 ≠ 服务端登记**：旧版本地有绑定、服务端没记录（或换新账号）时，`matched` 为真会跳过 `bindCard`，结果整台手机能用但服务端查不到这张卡。修法是 `connect()` 记住 `device.cardState`，连接后 `pendingRegistration = !matched || cardState === 'unbound'`；`unknown`（离线）仍放行，保证没网也能用。
- **导入本地音频**：录音 Tab「最近录音」右侧有「导入音频」，用 `expo-document-picker` 选文件 → `recordingEngine.ingestUpload()`（`source='upload'`，不走卡片归属校验）→ 复用同一条上传/转写/纪要链路。实现要点：读真实时长用 `readAudioDuration()`（`createAudioPlayer` 轮询 3 秒），并且**必须保留原文件扩展名**（`sourceFileName`）——engine 默认把文件命名成 `${id}.ogg`，导入 mp3 会被服务端按 ogg 解析而失败。
- **已知 UI 缺陷（2026-11-26 真机发现）**：`AppBottomSheet` 打开时点「更换录音卡」/扫描列表里的「其他账号」，`Alert.alert` 在真机上弹不出来或点不掉（`back` 无效，`uiautomator` 抓不到节点）；**列表页的 Alert 正常**（删除录音的确认框可用），只在 sheet 内失效。官方路径是不要用原生 Alert 做确认，改用 `AppBottomSheet` 里的内嵌确认区。未修，解绑能力目前在 HTTP 层可用。
- 真机固件**确实回 SN**（实测 `sD1A1D6000001`，小写 `s` 前缀 + MAC 主体），所以 MAC 兜底路径正常情况走不到；UI 只显示尾 6 位。
- 录音卡空闲一段时间会**自动关机**，表现是 GATT `BTA_GATTC_Open` 之后再也等不到 `connection state=2`（12 秒后被我们的超时断开）。排查顺序：卡片是否关机 → 按侧键 2 秒让指示灯常亮 → 再确认没有别的手机连着它。
- 固件不会加鉴权，所以**非果核客户端仍能连卡读原件**——这是已知且接受的风险，不要在文案/文档里声称「他人无法连接」。
- 录音 Tab 通过 `(tabs)/_layout.tsx` 在整个 Tab 容器内持有 `pnoteSession`，切 Tab 不重新连接；优先上次设备地址（5 秒），失败后扫描（15 秒）。停止录音后的传输/上传由 `RecordingSyncService` 前台服务保持，其他情况下后台不保证传输。录音中可保留连接。连接空闲时按 5 分钟（前台）/60 秒（后台）休眠；**停止录音后同样按前后台判定**（不要写死 60 秒，前台会一分钟掉线），录音、传输、上传或灵敏度写入中不断开。休眠后 Chip 显示“已休眠”，点按重新连接。
- 录音 Tab 不再要求先选知识库。录完自动进入本地“最近录音”并上传整理；只有详情页“存知识库”才选择目标 KB，默认记住上次选择。知识库详情入口的录音卡导入保留为旧版兼容路径。主页面只保留最近录音和底部录音条；设备参数、待同步文件、收音灵敏度收进右上角设备 Sheet，缓存/SN/固件/地址不上主页面。详情页只保留“分享纪要 + 更多”，复制、含逐字稿分享、删除在“更多”里，逐字稿是折叠行。
- 录音 Tab 最近录音和全部录音列表支持逐条删除（确认后清理本地/服务端草稿，知识库已保存文档不动）；设备 Sheet 的待同步文件也支持逐条删除，传输/上传中禁用，调用 `pnoteSession.deleteFiles`。
- `pnoteSession.acquire()` 使用引用计数；录音 Tab 和导入面板同时打开时只创建一个 native 订阅。最后一个使用者释放后才停止扫描/关闭连接（录音中除外）。
- 录音控制：`startRecord`/`pauseRecord`/`continueRecord`/`stopRecord`；`cmd:3 record_state=0/1/2` 同步停止/录音/暂停。`cmd:8` 物理键仍由 native 即时 ack；正式 UI 只保留物理键和录音 Tab。
- 只做文件同步，不做 BLE 实时音频流。SDK 文件数据是 40 字节裸 Opus 帧；native 在传输完成后用 Ogg Opus 封装，JS 只上传最终 `.ogg`，不在 App 里转写。
- 本地 `recording:*` 行要等整段音频从卡传到手机后才写入（`ingestFromCard` 需要真实 `audioUri`），所以录音 Tab 在停止后立刻显示「正在等待录音卡文件…/正在从录音卡同步 N%」占位行，底部录音条保持保存态；占位行由页面态 `cardSync` 驱动，不进 store（避免半条记录污染 hydrate/重试）。传输按「60 秒无进度」判超时（`TRANSFER_STALL_TIMEOUT_MS`），不要改回总时长上限——旧 180 秒会把超过约 30 分钟的录音判死。找新文件用 `waitForCardFile`（订阅文件列表 + 2 秒兜底刷新，预算 30 秒），不要回收 polling 5 秒就放弃的写法。
- 本地录音按 `tenantId:userId` 作用域隔离：`RecordingStore.ownerKey` 只允许当前账号读写，`recordingEngine` 由 `weknoraAuth$` 同步作用域。旧版无 `ownerKey` 的记录默认隐藏，只有服务端 `/recordings` 返回同 ID 时才由 `adoptLegacy` 认领。不要改回读取全部 `recording:*` 的全局列表，否则新注册账号会看到上一账号的录音。
- 扫描/连接需要 `BLUETOOTH_SCAN` + `BLUETOOTH_CONNECT`（Android 11 及以下用定位权限）；连接后调用 `syncTime`/`sendAppShowState(1)`。
- **录音卡出问题先查文档，别猜**：`docs/android SDK开发文档(最新版本)-*.md`（另有 iOS 版）是唯一事实源，`docs/pnote-android-sdk/` 放 AAR。传输相关：`startGetFile(name, offset)`、状态回调 `cmd:5 record_file_state`（0 传输完成 / 1 文件不存在 / 2 offset 过大 / 3 其他停止 / 4 传输中）、**录音中取文件名用 `getFileNameOnlyRecording()` → `cmd:11 data.recordName`**；文件列表是 `cmd:4`（含 size/time/name，`finish` 0 传输中 1 完成）。遇到「同步 0% / transfer cancelled / 名字为 null」先按这几条对照日志，再改代码。

- **停止后取文件：只认卡报的名字，别猜顺序**。`getFileNameOnlyRecording()`（`cmd:11 data.recordName`）**只在录音进行中应答**——App 内停止在 `stopRecording()` 前问一次，物理键停止在检测到 `recordingState === 'recording'` 时问；两者都落到 `session.recordingFileName`，入库时用它精确匹配。按「文件名最大 / 未入库的最新一条」挑选会命中卡上的僵尸条目，表现为 `start` 成功、`bytes=0`、60 秒后超时。
- **传输是单通道**：`startTransfer` 第一件事是 `cancelTransfer("previous transfer replaced")`。同时发起两个入库会互相取消，界面上就是 `transfer cancelled` + 两条「同步中」。入库入口只能有一个（`ingestStoppedRecording`），停止路径和文件列表监听不要各自触发。
- **等待期间不要刷文件列表**：`refreshFiles()` 会把 BLE 会话重建，胶囊名称闪烁一次，随后的传输必然 0 字节。等卡上报时只等事件。
- **Tailwind 的 `size-*` 有洞**：`tailwind.config.js` 的 spacing 只有 0/4/6/8/10/12/14/16/18/20/24/32/40/44/48/64，写 `size-38`、`size-52` 这类不存在的档位会让元素宽高为 0（按钮会「消失」）。自定义尺寸用 `h-[52px] w-[52px]` 或选最近的已有档位。
- **新增颜色要三处一起加**：`apps/mobile/global.css`（含 `.dark` 覆盖）、`apps/mobile/tailwind.config.js` 的 `colors`、`libs/mobile/shared/ui/styles/src/lib/variables.ts`。本次新增 `text-secondary-strong` / `brand-primary-text` / `status-success-text` / `status-warning-text`：品牌蓝 `#167BF1` 作小字只有 3.6:1，正文级蓝字用 `#0C64D0`。
- 固件连接成功事件可能是 `connect_state:"true"`，不一定是 `"1"`；文件列表会先发真实文件、再发一条空 `finish:1`，空包不能覆盖已有列表。传输终态用 `onTransferComplete`/`onTransferError`，不要轮询 `getLastTransfer`。
- 自动重连时固件可能把 `name/address` 发成字符串 `"null"`；解析层必须过滤，设备名保存损坏时用“录音卡”兜底。本机若扫描不到 CB08，先检查/停止系统 `com.milink.service` 是否抢连。
- 物理录音键 `cmd:8` 需要 App 回应 `startBtnBackRecord`/`stopBtnBackRecord`；后台不保证响应，当前只支持前台导入。
- 新流程上传到 `/api/v1/recordings`，由 `RecordingEngine` 自动轮询转写/总结；旧的知识库 `uploadDocumentFile` 导入仅保留兼容。导入完成默认保留设备文件，删除需用户手动操作。
- P0 上限是 **2 小时 / 128MB**（`types.RecordingMaxDurationSeconds` / `RecordingMaxFileSizeBytes`），超限音频保留但不生成纪要；12 小时属于 P1 章节化，不要偷偷放宽。
- 录音停止后启动 `RecordingSyncService` 前台服务，App 切后台不取消传输；服务在原生侧轮询 `/api/v1/recordings/:id`，ready/failed 时发本地通知，正文不含纪要内容；token 只在内存 Intent 中传递，不落盘。
- 无语音录音的 DashScope `SUCCESS_WITH_NO_VALID_FRAGMENT` 应视为空转写而不是任务失败。
- `PNoteImportContent` 的清理由共享会话的 `acquire/release` 负责，不要自己订阅 native 事件；不要用 RN `Modal`。
- 自动化/诊断可用 native `startRecord`/`stopRecord` 发起卡片录音；正式 UI 只通过录音 Tab 或设备物理键录音。
- 厂商 SDK 资料在 `docs/pnote-android-sdk/`（AAR）、`docs/pnote-ios-sdk/`（`libPNote.a` + `PNode.h`）与 `docs/android|iOS SDK开发文档*.md`；AAR 运行时副本仍在 `apps/mobile/modules/pnote/android/libs/`，两处都要保留。iOS 端的 Windows 零支出开发方案见 `docs/ios-development-plan.md`，签名材料准备步骤见 `docs/ios-signing.md`。
- **iOS 桥在 `apps/mobile/modules/pnote/ios/`**：`PNote.podspec`（vendored 静态库，运行时副本是 `ios/libs/libPNoteSDK.a`，与 Android AAR 一样两处保留）、`PNoteModule.swift`（33 个函数 + 4 个事件，逐条端口自 `PNoteModule.kt`）、`PNoteShim.m`（`PNode` 单例的 ObjC 出口，避免猜 Swift 导入名）。Ogg 封装写成 C（`OggOpus.c`）不是 Swift，因为它是整条桥里唯一的纯逻辑，C 才能在 Windows 上用 `bash apps/mobile/modules/pnote/tools/test-ogg-opus.sh` 验（CRC 对 `mock-note.ogg` 自校 + ffprobe 认容器），不用等 CI。两个平台必须产出同一种容器：40 字节裸 Opus 帧 → OpusHead/OpusTags + 每帧一页，granule 960，最后一页 EOS。
- **iOS SDK 与 Android 不逐字段对齐**：`startGetFile`/`startGetFileByFromToEnd` 的偏移量与结束位置是 `NSString`（Android 是 int），`setDeviceGain`/`sendAppShowState` 是 `int`；`PNode.h` **没有**传输封装与 `RecordingSyncService` 的等价物，这两块必须在 Swift 里自己实现。
- **iOS 模块不能用 bridging header**：含 Swift 的 pod 会被 CocoaPods 编成 framework 目标，而 framework 拒绝 bridging header（`using bridging headers with framework targets is unsupported`）。做法是手写 `ios/libs/module.modulemap` 把厂商头文件与 `PNoteShim.h` 暴露成 clang 模块 `PNoteSDK`，Swift 侧 `import PNoteSDK`，podspec 里给 `SWIFT_INCLUDE_PATHS` / `HEADER_SEARCH_PATHS` 指到 `libs`。
- **vendored 静态库不能跟 pod 产物同名**：厂商原件叫 `libPNote.a`，而 CocoaPods 也会把 `PNote` 这个 pod 编成 `libPNote.a`，macOS 大小写不敏感 → `pod install` 报 `libraries with conflicting names: libpnote.a`。运行时副本改名 `libs/libPNoteSDK.a`（归档不关心自己的文件名），`docs/pnote-ios-sdk/` 里保留原名。
- **ObjC 选择器不等于 Swift 导入名**：`deviceRecordData:` 导入成 `deviceRecord(_:)`，`startGetFileByFromToEnd:::` 导入成 `startGetFileByFrom(ToEnd:_:_:)`。写 Swift 桥时照编译器的 `has been renamed to` 提示改，不要照头文件猜；`definition()` 里其余直通方法名与选择器一致。
- **iOS 编译验证走 CI**：`.github/workflows/ios-compile.yml` 用 `CODE_SIGNING_ALLOWED=NO` 跑真机 arm64 编译，不需要证书/账号/设备；推 `feat/ios-pnote-bridge` 触发。里面先单编 `PNote` target（几分钟出 Swift 错误），再整包编（约 20 分钟）。已实测：pod install、`libPNoteSDK.a` 链接、Swift 全部编译、整包构建均通过。
- **EAS 已绑定**：项目 `@onductor/guohe-mobile`，projectId 写在 `app.config.ts`（`EXPO_PUBLIC_PROJECT_ID` 仍可覆盖）。`eas-cli` 自己带 TS 加载器读 `app.config.ts`，只转译 app 目录内的文件——配置里任何跨目录的**值**导入（如 `libs/shared/utils/app-env/src/app-env`）都会让 `eas init`/`eas build` 报 `Cannot find module`，只能写成 `import type`。另：`npx eas` 跑不起来，包名是 `eas-cli`；`device:create` 是纯交互式命令（要登苹果账号，无任何非交互参数）。首次操作步骤见 `docs/ios-first-run-guide.md`。
- **iOS SDK 只能真机跑**：`docs/pnote-ios-sdk/libPNote.a` 是 26 个 arm64 目标文件（`LC_VERSION_MIN_IPHONEOS 11.0`，无 x86_64 / arm64-simulator 切片），iOS 模拟器链不上，只能真机；头文件 `PNode.h` 暴露 `PNode` 单例 + `WindBleDelegate`（`deviceDataEvent` / `deviceRecordData` / `deviceFileData` / `logInfo`），方法集与 Android 侧 `native.ts` 一一对应，底层是内嵌的 BabyBluetooth。**没有同步等价的 `RecordingSyncService`**：iOS 侧 `startRecordingSync` 目前是 no-op，只有前台传输可靠。`libPNote.a` 里含 `CBCentralManagerOptionRestoreIdentifierKey` 与 `willRestoreState:`，`bluetooth-central` 后台模式已在 `app.config.ts` 声明，但后台能撑多久尚未真机实测。

### 知识库

- KB 列表/详情/上传/轮询/预览/搜索都在 `data-access/weknora`；不要在页面里拼 URL。
- 上传后每 3 秒轮询 `parse_status`，终态停止；`pending/processing/finalizing` 才算活动。
- 文档删除要乐观移除 + 1.2 秒后刷新，否则立即 refetch 可能读到旧行。
- 预览走 `requestBase64` → WebView；文字/图片可用，PDF 暂只提示不支持。
- `hybrid-search` 是 KB 内原始召回；问答走 Agent 的 `search_knowledge`，两者不要混。
- 音频文档必须先在 KB 设置里启用 `asr_config`（`enabled: true`、`model_id`、`language`）；更新 KB 时 `asr_config` 要放在 `config` 对象里，创建 KB 时是顶层字段。否则上传音频会在入库前置校验失败。
- 知识库详情“添加文档”有“录音”：手机只负责录 m4a、调用现有 `uploadDocumentFile`、轮询 `parse_status`；不要在 App 里调用转写接口。录音面板要等麦克风启动成功后延迟 present，不能在关闭 add-document sheet 的同一帧弹出，否则会被一起收起。
- 服务端默认单文件上传上限 `MAX_FILE_SIZE_MB=50`；`paraformer-v2` 支持 12 小时/2GB，但部署层和 nginx 也要同步调大，否则长录音会先被上传环节拒绝。

### 导航/UI

- **根 Tab 标题用 `<AppHeader variant='large' />`**：26/34/600 左对齐 + 右上动作，左右边距 20、不画下边框。不要在页面里手写标题行，也不要给根 Tab 用默认（居中 15px）变体 —— 那是 Stack 详情页的样式。默认变体的左右边距是 `px-content-offset`（16），large 是 20，两者不要互相套。
- **深色模式下 Tab 栏与原生控件拿不到 CSS 变量**：Tab 栏由 React Navigation 用颜色字符串绘制、输入框 placeholder 走原生 prop，两处都必须从 `useColorScheme()` 取值，并用 `variables.ts` 的 `darkInk / darkInkMuted / darkInkFaint / darkLine / darkWash`。这几项必须与 `global.css` 的 `.dark` 块逐字一致，改色要同步两处。
- **手势/动画里不要用硬编码的浅色**：`bg-[#F1EFEA]`、`#C9C4BA` 这类值在深色下不会翻转，一律换成 `bg-wash` / `border-ink-faint-2` / `bg-ink` + `text-paper`。
- 首页 reset 到 `(tabs)/chat`（新会话）；发送才 `createSession`，用 `initialQuery` 自动发一次，避免空会话。
- 历史列表 header 必须有返回：`router.replace('/chat')`；否则 Tab 外 Stack 会死胡同。
- 历史会话页只保留返回 + 标题 + 搜索；设置走问答头像，知识库/新会话走底部 Tab。不要再加回设置/知识库/新建会话三个快捷图标。
- 新会话发送后用 `replace` 进聊天详情，栈内没有上一页；详情返回按钮必须 `router.canGoBack() ? back() : replace('/chat')`，不能直接 `router.back()`。
- Tab 页 `ScreenWrapper` 不重复 top safe-area；键盘靠手动 `keyboardHeight` padding + `tabBarHideOnKeyboard`。**但** RN Android 上报的 `keyboardDidShow` 高度是 `imeInset - systemBars.bottom`（`ReactRootView.checkForKeyboardEvents`），Tab 页 `edges: []` 时没人补这截，底部输入框会被键盘压掉一个系统导航栏高度（本机手势导航 16dp）。凡是自己监听键盘的 Tab 页，键盘可见时用 `keyboardHeight + insets.bottom`，收起时仍为 0（底部 insets 归 Tab 栏，别重复加）。`chat.tsx` 已按这个写法。
- 新会话的 KB 选择只在右上角数据库图标；不要放回输入框上方。

### 声带 UI（录音阅读态）

- 新增语义色 `ink / ink-body / ink-muted / ink-faint / line / wash / paper / rec-red`，必须同时改 `apps/mobile/global.css`（含 `.dark`）、`apps/mobile/tailwind.config.js`、`libs/mobile/shared/ui/styles/src/lib/variables.ts`。蓝色只做动作，录音黑/红只做仪器语言。
- 录音详情是阅读态：章节带、要点、待办、决定/风险、逐字稿共用 `useRecordingTransport` 的同一个时钟；点时间锚点 = seek + 播放。组件在 `libs/mobile/shared/features/recordings/src/reader.tsx`、`transport.tsx`、`summary-editor.tsx`，不要放到 `apps/mobile/components/`（Tailwind content 不覆盖该目录）。
- 待办勾选是本地 UI 状态：`LocalRecording.todoChecks` 用 task 文本作 key，由 `recordingEngine.setTodoChecked` 写入本地并 notify；**不写服务端**，`applyRemote` 必须保留该字段。
- `AppText` 检测调用方是否显式给了字号（`text-[26px]`、`text-sm` 等）；显式字号会移除默认 `sm:text-md`，否则 media query 会盖掉任意字号。只把 `text-[数字...]` 视为字号，别把 `text-[#颜色]` 误判。
- `AppBottomSheet` 的 grab bar 画在内容顶部（不依赖 `handleComponent`）；`onChange(-1)` 必须 `dismiss()` 且 backdrop 只在 `isSheetOpen` 时渲染，否则关闭后会留下透明遮罩拦截全屏触摸。
- `AppBottomSheet` 的 `useImperativeHandle` 必须把 `present/close/dismiss` 转发到内部 `elementRef.current`；不要直接返回 `elementRef.current`（挂载时为空，父 ref 会一直是 null，sheet 打不开）。

## 安全与配置说明

- 环境变量只列名，不写值：`EXPO_PUBLIC_APP_ID`、`EXPO_PUBLIC_APP_NAME`、`EXPO_PUBLIC_APP_SLUG`、`EXPO_PUBLIC_APP_SCHEME`、`EXPO_PUBLIC_APP_ENV`、`SENTRY_DSN`；`EXPO_PUBLIC_WEKNORA_API_URL` 仅用于本地开发覆盖，release 构建忽略。旧 Supabase 变量仅为兼容保留。
- 模型 API Key 只存在 WeKnora 服务端；App 只持有用户 JWT。
- 构建开关：`SENTRY_DISABLE_AUTO_UPLOAD=true`（本机无 Sentry token）。
- 不要读取/提交 `.env`、`.env.local`；模板见 `apps/mobile/.env.template`。

## 模拟器与 PNote mock（日常 UI 测试）

真机只用于 BLE/录音卡/音频质量和发布验收，不再作为每次 UI 改动的门禁。

```bash
export ANDROID_HOME=D:/Android/Sdk
export JAVA_HOME=D:/software/jdk-21.0.12.1+1
export PATH="/d/Android/Sdk/platform-tools:/d/Android/Sdk/emulator:/d/Android/Sdk/cmdline-tools/latest/bin:/d/software/jdk-21.0.12.1+1/bin:$HOME/.maestro/bin:$PATH"

# 启动本机 API 34 x86_64 模拟器
emulator -avd weknora-api34 -gpu swiftshader_indirect -no-audio -no-boot-anim

# 首次构建 dev client（mock PNote，含 3 秒样本 OGG）
cd apps/mobile
npm run android:mock

# 仅改 JS 时，复用已安装 dev client
npm run start:mock

# 跑 mock Maestro 流程
cd ../..
maestro test -e APP_ID=com.guohe.mobile \
  -e API_URL=http://localhost:8080 \
  -e EMAIL="$E2E_EMAIL" -e PASSWORD="$E2E_PASSWORD" \
  .maestro/mock/recording.yaml
```

- mock 由 `EXPO_PUBLIC_PNOTE_MOCK=1` 编译开启，入口在 `libs/mobile/shared/features/pnote/src/mock.ts`；生产包不要设置该变量。
- 模拟器可测录音状态、文件列表、传输进度、试听、导入 UI；**不能**验证 BLE 扫描/连接、物理按键、真实麦克风/降噪和真实卡文件传输。
- 详细说明见 `docs/testing/android-emulator.md`；CI 仍使用 `.github/workflows/e2e.yml` 的 API 34 emulator + Maestro。

## 文档维护约定（常驻，不删除）

当本文档缺失/过时导致你走弯路时，在任务收尾顺手更新对应章节，只改受影响的最小范围。公共接口、命令、目录约定变化必须同步更新；一次性的会话经验不写入，只收下次还会踩的坑。
