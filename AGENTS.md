# 项目协作规范

## 项目概述

**果核（Guohe）**：面向录音卡与 AI 纪要的 Android App，Expo 57 + React Native 0.86 + Nx 20 单仓；内部后端仍是 WeKnora 0.9.x 的 REST + POST SSE，保留 Open MobileUI 的 UI 组件/主题/交互资产，但对外不使用上游品牌。

> **README.md / CONTRIBUTING.md 是上游 Open WebUI 版本的文档，包含大量已废弃的 Open WebUI 功能与命令。本文档是当前 fork 的唯一事实源。** 不要因为 README 写了 Open WebUI / iOS / 多模型就照做。

- **对外品牌**：App 显示名 `果核`，Android package `com.guohe.mobile`，scheme `guohe`；`WeKnora`、`@open-webui-react-native`、`com.weknora.pnote` 仅作为内部工程名，不面向用户。旧包 `com.weknora.mobile` 不会自动升级到新包，本地录音数据也不会自动迁移。
- **WeKnora 服务端在本仓库 `services/weknora/`**（0.9.0 运行子集，独立 Go/Vue/Python 工程）。后端约束见本文「WeKnora 服务端」；命令在后端目录执行，不要混用根 Nx/npm。

## 项目结构与模块组织

```
apps/mobile/app/                     Expo Router 路由（文件名即路径）
  (auth)/                            登录 / 注册（邮箱密码）
  (main)/(tabs)/{chat,recording,knowledge}.tsx   三个 Tab
  (main)/{chat,recordings,knowledge}/[id].tsx    Tab 外的全屏详情
  (main)/chat/list.tsx  (main)/settings.tsx
libs/shared/data-access/weknora/     WeKnora 数据层（auth/sessions/messages/chat/references/sse/documents/kb/search + http/state/secure-store）
libs/shared/data-access/api/         旧 Open WebUI 数据层，保留但新页面不用
libs/mobile/*                        UI kit、主题、markdown、旧 auth/chat feature
libs/mobile/shared/features/pnote/   录音卡共享会话、导入面板、事件解析、音频缓存、mock
libs/mobile/shared/features/recordings/  录音本地存储、RecordingEngine、分享、通知
apps/mobile/assets/brand/            品牌 SVG 源（icon / icon-foreground / icon-dark）
apps/mobile/tools/gradle/            aliyun.init.gradle（Maven 镜像）、fast/build-release.sh
apps/mobile/android/                 Expo prebuild 产物（.gitignore 忽略）
services/weknora/                    WeKnora 0.9.0 后端 + Vue 管理前端（独立 Go/Vue/Python 工程）
```

- 顶层导航有三个真实 Tab：**问答 / 录音 / 知识库**。录音 Tab 是录音卡主入口；聊天详情、KB 详情、设置都在 Tab 外 Stack，避免 Tab 栏压输入框和引用弹层。
- 新页面放在对应 `(tabs)` 或 Stack 路由；不要把所有功能塞进设置页。
- **新增 Nx lib 必须同步**：`tsconfig.base.json` 的 paths、`project.json`（含 `test` target）、`tsconfig.json`/`tsconfig.lib.json`/`tsconfig.spec.json`、`eslint.config.cjs`、`src/index.ts`。只建目录不注册，import 会解析不到。

## 构建、测试与开发命令

| 命令                                                                                          | 用途                                                         |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `npm install`                                                                                 | 安装依赖；npm workspaces（`apps/*`）+ `node-linker=hoisted`  |
| `npx nx test shared/data-access/weknora --runInBand`                                          | **首选验证**：WeKnora 数据层 62 条单测                       |
| `npx nx test mobile-shared-features-pnote --runInBand`                                        | 录音卡 mock/事件/会话/缓存/绑定/同步交接 102 条单测                |
| `npx nx test mobile-shared-features-recordings --runInBand`                                   | 录音本地存储/引擎/分享 43 条单测                             |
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

### Android 打包（release APK）

日常改 JS/UI 用 dev client（`npm run android:mock` / `npm run start:mock`），只有真机验收才打 release。完整命令、ABI/Gradle 参数、prebuild 与 `.worktrees` 的坑见 [`docs/android-release.md`](docs/android-release.md)。

- 只改 JS → `bash apps/mobile/tools/gradle/fast-release.sh`（2–4 分钟）；改 native → `APP_ABI=arm64-v8a bash apps/mobile/tools/gradle/build-release.sh`；最终分发用不带 `APP_ABI` 的同一个脚本。
- 不要对整条 `assembleRelease` 加 `--rerun-tasks`（会重跑 1500+ 任务），也不要加 `--no-daemon`。
- 模拟器是 x86_64：只打 arm64 的包装模拟器会报 `SoLoaderDSONotFoundError`。
- 必须 `SENTRY_DISABLE_AUTO_UPLOAD=true`；当前 release 用 debug keystore，只能联调，不是发布包，未确认不要改签名。

### 真机联调

```bash
adb devices
adb install -r -d apps/mobile/android/app/build/outputs/apk/release/app-release.apk
adb reverse tcp:8080 tcp:8080   # 手机用 http://localhost:8080 访问 PC 的果核后端
```

- App 的生产服务地址已内置为 `https://mh.sgszai.com/weknora`，登录页不再提供服务器地址输入；release 构建忽略 `EXPO_PUBLIC_WEKNORA_API_URL`，只有本地开发包可用它覆盖。
- 本地调试可直接 `adb reverse tcp:8080 tcp:8080` 后在开发环境设置 `EXPO_PUBLIC_WEKNORA_API_URL=http://localhost:8080`；不要把这个变量带进 release 构建。
- 真机验证必须读 `logcat`；`UIManagerHelper` soft exception 是已知的 RN Modal 问题，当前应保持为 0；`UiAutomation` 的 FATAL 来自 uiautomator 工具进程，不是 App 崩溃。
- 同步/整理问题排查：JS 侧日志统一前缀 `[GuoheSync]`（release 包也在 `ReactNativeJS` 标签下），`adb logcat | grep GuoheSync` 能串起 app_state → resume → card_connect/files_list → transfer_* → fgs_handoff → upload_* → poll_*；原生看 `PNoteTrace`（进度 10% 分桶、Ogg 转换耗时/大小、finish）与 `RecordingSyncService`（worker/poll_terminal/give_up）；服务端 grep `recording create|transcribe|summary`。日志只带 id/状态/计数/耗时，**禁止**新增 token、逐字稿、纪要、导入文件名或用户标识。

## 常见改动怎么做

- **新增 WeKnora API**：在 `libs/shared/data-access/weknora/src/<域>.ts` 加函数 → 在 `src/index.ts` 导出 → 加 colocated `.spec.ts`（如涉及纯逻辑）→ 跑首选测试。不要在页面里直接 `fetch`。
- **新增页面**：`apps/mobile/app/(main)/...`；顶层功能进 `(tabs)`，详情页留在 `(main)` Stack。路由文件名即路径，详情页不要在 Tab 内，否则 Tab 栏会压住输入框/底部弹层。
- **改 WeKnora 服务端**：进入 `services/weknora`，按本文「WeKnora 服务端」的约束；不要从根目录跑 Go/Vue 命令，也不要把后端加入 Nx/npm workspace。
- **新增 Agent/KB 选择**：复用 `AppBottomSheet` + `AppButton`/`AppPressable`；KB 选择按 session 存 `appStorageService.weknoraKbScopes`，请求时传 `knowledge_base_ids`。
- **新增引用来源**：改 `references.ts` 的 `referencesFromToolResult`/`referencesFromAgentSteps`；实时流与历史消息共用同一套逻辑。
- **新增 SSE 事件**：改 `sse/parser.ts`（如需）与 `sse/reducer.ts`，补 `reducer.spec.ts`；不要在 UI 里解析帧。
- **录音卡相关**：UI 日常用 `npm run android:mock`，不要连真机卡；涉及 BLE、真实传输、音频质量才上真机。
- **录音 AI 纪要**：录音停止后自动写入本地 `recording:*` 并上传 `/api/v1/recordings`，不要回到“先选 KB 再导入”的旧流程；保存 KB 在详情页一键完成。分享默认只带纪要，逐字稿需显式选择。纪要调用（`service/recording.go`）走 `collectChatStream` 流式 + `ReasoningEffort: high` + `MaxTokens: 65536`，**思考只能走流式**：qwen3.8 的 compat 是 `thinking_always_send` + `thinking_disable_on_non_stream`，改回 `model.Chat()` 会静默关掉思考。`RECORDING_SUMMARY_REASONING_EFFORT` 可覆盖（空=high，off=关，xhigh=最强；qwen3.8 的 high 会被映射成厂商 medium），纪要任务超时 60 分钟（长录音余量；ASR 任务 4 小时、DashScope 轮询 2 小时）。思考分块（`ResponseTypeThinking`）绝不能拼进正文——正文要当 JSON 解析。
- **改品牌图标**：logo 只有五柱音波，没有外环。三个源在 `apps/mobile/assets/brand/`：`icon.svg`（白底 + 图形 72%）、`icon-foreground.svg`（自适应前景，图形 47%）、`icon-dark.svg`（深色底专用，透明 + 亮蓝 `#3391FE`，配 `#222526` 深底）；改完跑 `cd apps/mobile && npm run brand:assets` 重生成 `icon.png`、`adaptive-icon.png`、`splash*.png`、`ai-logo*.png`（脚本用系统 Chrome 无头渲染，无 npm 依赖，`CHROME_BIN` 可覆盖）。所有派生图保持等比，禁止把非方形主体直接 `resize` 成正方形；自适应前景墨迹不要超过画布 50%，因为系统只露出中间的 66%。换完 PNG 后，登录/注册/启动页的 `AppImage` 必须保留 `cachePolicy='none'`；否则 expo-image 会按稳定的资源 URI 命中旧磁盘缓存，真机仍显示旧 Logo（2026-11-24 已踩）。
- **文件上传**：小文件必须用 `expo-file-system` 的 `File`，`form.append('file', new File(uri), name)`；不要用 RN 的 `{uri,name,type}`（Expo 全局 fetch 会报 `Unsupported FormDataPart implementation`）。录音上传走 `/api/v1/recordings` 的 `File.upload` 原生流式 multipart（`recordings.ts`），**不要**改回 FormData + expo/fetch：那条路径会把整文件读进 JS 堆多份，2h+ 录音会 OOM/黑屏。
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

当前 WeKnora 数据层 11 个 suite / 62 条测试 + 录音卡 mock/事件/会话/缓存/绑定/同步交接 5 个 suite / 102 条测试 + 录音记录 4 个 suite / 43 条测试，必须全绿。涉及 UI/原生时再追加：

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

直接 `go test` 在 Git Bash 会先加载 Git 自带的 `libstdc++-6.dll`，导致 `gojieba` cgo 崩溃；`scripts/test-go.sh` 会把当前编译器目录放到 `PATH` 最前。已验证 `docs` / `internal/router` / `internal/types` / `internal/application/service` / `internal/application/repository` 通过；`./internal/handler` 有 4 条与本仓库改动无关的既有失败（`TestDataSourceScheduleAPIRejectsInvalidCron`、`TestDeploymentCapabilityKeysMatchFrontend`、两条 `TestBatchDownloadKnowledge*`），不要当成回归。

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

- 只维护自己的项目：远端只使用 `origin`（`huyi9531/weknora-mobile`），不配置/不跟进原上游（Open WebUI React Native）仓库；只 push `origin`。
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
- 新增 REST API：handler 必须带 `@x-agent` / `@x-agent-hint` swagger 注解；router 按现有模式挂 `apiKeyGroup` + 角色（Viewer/Admin/Contributor）+ `KBAccessRead`/`KBAccessWrite`；跑 `make docs` 更新 swagger 并补 `_test.go`。**例外与坑**：注解只能加在 `internal/agent/operations/catalog.go` 的 `allowedRouteAreas` 内的路径上，否则 `operations.Builtin()` 在构造期 panic（`route ... is outside the areas an agent may reach`），而这个 catalog 只在 `params.OperationDispatcher != nil` 时才构建——**`./internal/router` 的单测抓不到，生产启动直接崩**。所以改了 handler 注解必须跑 `./scripts/test-go.sh ./internal/agent/operations`；录音相关路由（`recordings` / `recording-shares`）就**不在**该白名单内，不要给它们加 x-agent。
- 数据库迁移：在 `migrations/versioned/` 加一对 `NNNNNN_<name>.up.sql` / `.down.sql`；**已合并的迁移只增不改**；`AUTO_MIGRATE=true` 启动时执行。
- 检索/问答：插件实现 `ActivationEvents()` + `OnEvent()`；新增阶段必须注册到 EventManager，否则不触发。
- ASR：`qwen3-asr-flash` 走兼容 chat 音频；`paraformer-v2` 走 `internal/models/api/dashscopeasr` 的 DashScope 文件协议（临时 `oss://` 上传 → 异步任务 → 轮询 → 下载 JSON）。录音长音频优先走 `TranscribeReader` 流式上传；非流式模型会退化为整段读入，128MB 上限只是产品边界，不是内存安全证明。
- 录音纪要：迁移 `000137_recordings`（SQLite 对应 `000053_recordings`），`recording_exports` 唯一键保证同录音同 KB 不重复；`/api/v1/recordings` 只允许 owner 读写，保存 KB 需要目标 KB Editor 权限。P0 不实现 `/summarize` 重新生成、服务端分享、跨录音问答。
- 生成物：`docs/docs.go`、`docs/swagger.{json,yaml}`、`internal/models/catalog/data/models.generated.json` 不要手改，分别用 `make docs`、`make model-catalog-generate` 重生成。
- 前端：页面在 `frontend/src/views/`，路由在 `frontend/src/router/`；文案进 `frontend/src/i18n/locales/*.ts`，改完跑 `npm run check-i18n`；构建用 `cd frontend && npm ci && npm run build`。
- 测试：后端单测用 `./scripts/test-go.sh`；完整 `go test ./...` 需要 Linux/CI 和数据库依赖，不要拿本机 `go build` 冒充测试通过。
### 线上环境（mh 演示机）

- 主机：`mh.sgszai.com` = `116.62.139.105`（阿里云杭州）。**这是轻量应用服务器 SWAS，不是 ECS**：`ecs.aliyuncs.com` 的 `DescribeInstances` 看不到它，要用 `swas.cn-hangzhou.aliyuncs.com` + `Version=2020-06-01`（`ListInstances` / `RebootInstance` / `StopInstance` / `StartInstance`）。规格 2C / 3.4G / 40G，**没有 swap**。
- SSH：本机 `~/.ssh/config` 里的 `ecs` 别名（root）。**凭据不入库**，AK/SK 只走后环境变量。
- 部署形态：`/opt/weknora-lite`（WeKnora Lite，单进程、SQLite、无 Redis/docreader/Postgres）；systemd 单元 `weknora-lite.service`（`WorkingDirectory=/opt/weknora-lite`、`EnvironmentFile=/opt/weknora-lite/.env.lite`、`ExecStart=/opt/weknora-lite/WeKnora-lite`）；数据库 `/opt/weknora-lite/data/weknora.db`；迁移目录 `/opt/weknora-lite/migrations/sqlite`。
- **禁止在这台机器上编译**。2026-12-07 实测：把 `services/weknora` 源码传上去跑 `go build`（cgo + gojieba）直接把内存吃满，SSH banner 与 80/443 全部无响应，ping 仍通，重启前无法自愈，生产 API 挂了约 20 分钟。正确做法：本地 WSL（8 核 4G）`CGO_ENABLED=1 GOOS=linux GOARCH=amd64 go build -o weknora-lite ./cmd/server`，scp 二进制后只做 `systemctl restart`，编译不落生产机。
- 机器卡死后的恢复顺序：`RebootInstance`（SWAS 会先 stop 再 start，状态 `Stopping` → `Running`，约 3–5 分钟）→ 不行再 `StopInstance` + `StartInstance`。别指望 ACPI 优雅重启，卡死的机器只认真断电。
- **编译用的机器**：`test-ecs`（203.205.91.200，8C/15G）已装 Go 1.26.2 + g++ + libsqlite3-dev，`/usr/local/go/bin` 需手动进 PATH。流程：本地 `tar czf` 源码（排除 `frontend`/`node_modules`/`.venv`/`.local-data`/`*.db`，但**必须保留** `internal/**/data` 与 `docreader/{client,proto}`，否则编译报 `pattern data/... no matching files` 和缺包）→ scp 到 test-ecs → `GOPROXY=https://goproxy.cn,direct CGO_ENABLED=1 go build -o weknora-lite-linux ./cmd/server`（8 核约 45 秒）→ gzip 后 scp 到 mh → `systemctl stop` → 备份 `weknora.db` → 换二进制 + 补 `migrations/sqlite/0000NN_*.sql` → `systemctl start`。
  - 2026-12-16 备用构建路径（test-ecs:22 超时不可达时）：本机 Docker Desktop 跑 `golang:1.26-bookworm`，挂载 `services/weknora` 到 `/src`，容器内 `apt-get install -y libsqlite3-dev` 后 `PATH=/usr/local/go/bin:$PATH GOPROXY=https://goproxy.cn,direct CGO_ENABLED=1 go build -o /out/weknora-lite-linux ./cmd/server`（8 核约 3 分钟，347MB）。注意 Git Bash 调 docker 要 `MSYS_NO_PATHCONV=1`，否则 `-w /src` 会被改成 Windows 路径。
- 2026-12-07 升级 schema 到 56（`card_bindings`、`recordings.card_sn`）；2026-12-09 到 57（`recording_shares`）。**线上上传强制校验卡归属**：未登记卡的 `source=card` 上传返回 400 `card_not_bound`，所以「先连卡登记、再同步」是现在的正确顺序。
- 2026-12-16 已部署当时 HEAD 到 mh（含 12h 录音上限与 `[GuoheSync]` 日志）：旧二进制备份 `/opt/weknora-lite/WeKnora-lite.20261216-before`，DB 备份 `data/weknora.db.bak-20261216-server`，`schema_migrations=57`（本次无新迁移）；实测 7500s 上传 201、转写与纪要走通。再往后的服务端改动需重新构建部署。
- 线上数据库没有 `sqlite3` CLI，用 `python3 -c "import sqlite3..."` 查；改动前先做一致性备份（停服务后 `cp` 或 sqlite3 backup API），且替换二进制前先 `systemctl stop`、启动后看 `journalctl -u weknora-lite`。无 token 时任何路径都返回 401（鉴权中间件先跑），**不能用 401 判断路由是否存在**。
- 本机环境：`.env` 从 `.env.example` 生成且不入库；`JWT_SECRET`、`SYSTEM_AES_KEY`、模型 Key 只在服务端。cgo 构建用 `CGO_ENABLED=1 CGO_LDFLAGS=-lsqlite3`（SQLite 头/库在 mingw 默认路径）；启动加 `DUCKDB_SKIP_EXTENSION_LOAD=1`，避免 DuckDB 扩展联网挂起。
- `builtin-smart-reasoning` 必须同时绑定 KnowledgeQA chat 模型和 Rerank 模型；缺 chat 报 `chat model is not configured`，缺 rerank 报 `rerank model is not configured`。App 的 `ensurePlatformAgentModels()` 会自动绑定所有可选内置 Agent；Web/手工调用仍需遵守这条。
- App 不保存模型 API Key；模型由服务端 `/api/v1/models` 配置，客户端只读模型列表。
- 后端本地开发服务默认 `http://localhost:8080`，API 前缀 `/api/v1`；dev 测试数据（M0 测试库/测试会话）不属于产品初始化，清理前确认引用验证是否还需要。

### 录音卡（PNote）

**代码落点**：Android SDK 在 `apps/mobile/modules/pnote/`（AAR 在 `android/libs/com/wind/pnote/...`，由 `tools/plugins/withPnoteRepo.js` 注入 Maven repo，`prebuild --clean` 后不注入就解析不到）；正式 JS/UI 在 `libs/mobile/shared/features/pnote/`，旧 `modules/pnote/index.ts` 仅兼容用，不要把业务逻辑写回去。主入口是底部中间录音 Tab，知识库详情的「录音卡导入」是旧版快捷入口；两个入口必须共用同一个 `pnoteSession`，不要各自 `subscribePNote`/`connectDevice`。

**连接与归属（一张卡同一时间只属于一个账号）**

- 本地绑定：`pnoteLastDevice` 存 `{name,address,sn}`，首次连接是 TOFU（用户点选即绑定），之后 `autoConnect` 只连该地址；扫到别的卡不自动连，手动点也会被 `connect()` 拒绝。连上 3 秒内 `getSn()` 与绑定 SN 比对，不一致立即断开，超时放行（老固件不一定回 SN），录音中不校验。换卡走「更换录音卡」→ `forgetDevice()`。**不要恢复「扫到第一台就自动连」**——那会把同事的卡连上并传进错账号。
- 服务端登记：`card_bindings` 表 + `/api/v1/cards`（`GET /lookup?mac=` 只返回 mine/other/unbound、不泄露属主；`POST /bind` 幂等、他人已绑 409；`DELETE /bind?sn=|mac=`；`GET /cards`）。这些路由**只走 JWT、不进 apiKeyGroup**，不能让 API key 抢卡。
- 扫描到设备后 debounce 300ms 调 `lookupCard` → `devices[].cardState`；`connect()` 遇 `other` 不发 BLE 连接，离线 lookup 失败时也拒绝。**本机第一次见这张卡**时 `phase` 先停 `binding`，`bindCard` 成功才 `connected`（登记完成前开不了录音）；`unknown`（离线且本地已匹配）仍放行。
- **本地绑定只是离线缓存，不是服务端登记的证明**：每次连接后（3 秒绑定校验窗口内，拿到 SN 就带 SN、拿不到就按 MAC）都做一次幂等 `bindCard`。409 → 立刻断开 + 清本地绑定 + 明确文案；网络错误 → 保留离线兜底、不阻塞录音，下次连接自动补登记。`matched` 只决定"离线是否放行连接"，**不再决定是否登记**——旧实现用 `pendingRegistration = !matched || cardState === 'unbound'` 跳过登记，导致本地能用但服务端查不到这张卡。
- **换绑只能由原账号操作**：`DELETE /api/v1/cards/bind` 只允许卡主本人（`Unbind` 按 userID 校验），跨账号换卡在服务端没有管理接口。调试/交接需要把卡给别的账号时：先备份 `weknora.db`，删掉 `card_bindings` 里那行，让新账号在 App 里首次连接自动 `bindCard`；收回时按记录的 `id/sn/mac/device_name/owner_*` 与原始时间戳原样 insert 回去——不要伪造 owner 行，否则 `VerifyOwnership` 会挡住上传。
- 换账号即解绑：`acquire()` 比对本地绑定的 `ownerUserId` 与当前登录用户，不一致直接清掉并提示。`logout()` 本身不清 `pnoteLastDevice`，这层比对是唯一防线，不要删。
- 身份键规范化（`normalizeMAC`：去 `:`/`-`/`.`/空格 后大写）：同一张卡的 `D1:A1:D6:00:00:01` 与 `d1a1d6000001` 曾写成两行、各属一个账号，于是两个人都能通过上传校验。`Bind` 同时按 SN 与 MAC 查并交叉校验：任一命中他人 → 409；同账号拆成两行时合并到 `bound_at` 最早的一行，跨账号拆行则拒绝（交人工）。存量数据由迁移 `000140`/`000056` 去重并规范化，down 不可逆。
- 上传 `source=card` 必须带 `card_sn`（无则用 `device_id` MAC），服务端 `VerifyOwnership` 校验；`source=upload` 的手工上传不校验。
- 固件不加鉴权，非果核客户端仍能连卡读原件——已知且接受，不要在文案里声称「他人无法连接」。

**已知未修**：`AppBottomSheet` 里用 `Alert.alert` 做确认在真机上弹不出来或点不掉（`back` 无效，`uiautomator` 抓不到节点），**列表页的确认框正常**，只在 sheet 内失效——换卡与「其他账号」提示目前只在 HTTP 层可用，官方路径是改用 sheet 内嵌确认区。

**固件怪癖**：空闲会自动关机（表现是 `BTA_GATTC_Open` 后等不到 `connection state=2`，12 秒被我们的超时断开；排查顺序：卡是否关机 → 侧键 2 秒让指示灯常亮 → 有没有别的手机连着）；连接成功事件可能是 `connect_state:"true"` 而非 `"1"`；**文件列表 `cmd:4` 是分包发送的（每包通常 4 条，真机 68 条分 17 包），必须按 name 去重累积并全局排序，不能每包覆盖——否则只剩最后 4 条，老的多小时录音全消失；空 `finish:1` 只是结束标记，不能覆盖累计列表；refreshFiles/重连/断开要重置缓冲**；重连时 `name/address` 可能是字符串 `"null"`，解析层要过滤、设备名坏了用「录音卡」兜底；扫描不到 CB08 先查并停掉系统 `com.milink.service`。真机确实回 SN（`sD1A1D6000001` 形式，小写 `s` + MAC 主体），UI 只显示尾 6 位，所以 MAC 兜底路径正常走不到。

**设备 Sheet 滚动**：待同步文件可能 60+ 条，必须用 `AppBottomSheet` 的 `isScrollable` + 固定 `snapPoints`（当前 `['88%']`）+ `DeviceSheet` 内部 `BottomSheetScrollView`；默认 dynamic sizing + 普通 RN `ScrollView(maxHeight)` 会被 sheet 手势吃掉，滑不动。

**页面与生命周期**：录音 Tab 通过 `(tabs)/_layout.tsx` 持有 session，切 Tab 不重连（先试上次地址 5 秒，失败再扫 15 秒）。空闲按前后台 5 分钟 / 60 秒休眠，**停止录音后同样按前后台判定**（写死 60 秒会让前台一分钟就掉线）；录音、传输、上传、灵敏度写入中不断开。`acquire()` 引用计数，最后一个使用者释放才断开（录音中除外）。

**息屏同步（2026-12-07 修）**：RN 在 Activity `onPause` 时清掉 JS 定时器的帧回调（`JavaTimerManager.onHostPause`），所以熄屏期间所有 `setTimeout`/`setInterval` 冻结、回前台一次性补跑。配合 `setForeground(false)` 那 60 秒原生 idle 断连，「停止录音 → 等卡回文件 → 传输」这段窗口一熄屏就断。三条不可回退的约束：
- `setBackgroundSync(true)` 必须同时 `clearIdleTimer()`；`setForeground(false)` 与 `scheduleIdleDisconnect` 的守卫都要看 `backgroundSync`，否则前台的 60 秒休眠会杀掉后台同步。
- `closeConnection` / `disconnect` / 设备断开事件必须 **reject** 在途传输。只把 `pendingTransfer` 置空会让 `await` 永远悬挂，重入锁 `autoIngestPending` 就永远不放，之后任何自动同步都不再触发。
- `waitForCardFile` 超时后要问 `session.wasBackgroundedSince(startedAt)`：期间进过后台说明定时器被冻结过，是"中断"不是"卡没回应"——不弹错误、保留同步意图，由「卡重新连上 + 卡上确有待同步文件」的恢复 effect 续跑（最多 2 次）。`AppState active` 时同时跑 `recordingEngine.resume()` 与 `autoRetryUploadFailures()`（后者兜 Doze 造成的上传失败，每行每次启动只自动重试一次）。
- 录音 Tab 不要求先选 KB：录完自动进本地「最近录音」并上传整理，只有详情页「存知识库」才选 KB（记住上次选择）。主页只有最近录音 + 底部录音条；设备参数/待同步文件/灵敏度收进右上角 Sheet，缓存与 SN 不上主页；详情页只有「分享纪要 + 更多」，逐字稿折叠。
- 逐条删除：列表与设备 Sheet 都支持（确认后清本地/服务端草稿，已存 KB 的文档不动），传输/上传中禁用，调 `pnoteSession.deleteFiles`。

**前台服务被拒绝（2026-12-10 修）**：Android 12+ 在进程没有可见 Activity 时拒绝 `startForegroundService()`，抛 `ForegroundServiceStartNotAllowedException: mAllowStartForeground false`，而且这个异常会跨 JS 桥抛到 JS 侧。`startRecordingSync` 的三个调用点全在 `useEffect` 或停录处理里，以前只有 `ingestCardFile` 那处包了 try/catch，另两处（`stopAndIngest` / `ingestStoppedRecording`）一抛就 unmount React 树，落到 expo-router 的「Something went wrong」整屏——**release 包同样会炸，不是 dev 浮层**，典型触发是熄屏时物理键停录。现在的口径：
- native `RecordingSyncService.start()` 自己 catch 并返回 `Boolean`（iOS 桥返回 `true`），`PNoteModule` 透传；JS 一律走 `startRecordingSyncSafely()`（`libs/mobile/shared/features/pnote/src/sync-handoff.ts`），失败返回 `false`、**绝不抛**。不要改回 void 或加回未包裹的裸调用。
- 带真实 `recordingId` 的失败任务会被记住，`(tabs)/_layout.tsx` 的 `AppState active` 里调 `retryPendingRecordingSync()` 补启动；空白窗口调用（`startRecordingSync('','','')`）失败不记——它只是替传输窗口占住进程，回前台补启动会留下一条永远收不掉的 ongoing 通知。记忆只在 JS 内存里，进程被杀就丢（上传/轮询本来就有 `resume()` 与 `autoRetryUploadFailures()` 兜底）。
- 前台服务只是「进程锚点 + 整理好通知」，被拒绝不影响上传与轮询（JS 自己跑），所以不要为它加权限、exemption 或 WorkManager，也不要让它挡住同步流程。
- 2026-12-10 真机验证过：录音中熄屏 → 卡上物理键停录 → logcat 两次 `foreground service start refused: ForegroundServiceStartNotAllowedException`、进程存活无 FATAL、回前台无错误屏；传输/上传/纪要照常完成（服务端 `status=ready`），4108「录音已整理好」正常发出。

**分享链接（2026-12-09）**：给外部 agent 或同事一个公网只读链接。

- **必须是快照，不能引用录音**：`recordings` 是 24h 草稿（`RecordingDraftTTL`），`startRecordingCleanup` 每 30 分钟删掉到期行并删音频，存 KB 也不延长。正文由 App 用 `renderRecordingShareText`（含逐字稿）渲染后 POST 到 `/api/v1/recording-shares`，服务端只存不重渲染——这样录音被删、只存在手机里、上传失败都能分享，也不会长出第二套 Markdown 格式。
- 公开路由 `GET /s/:token`（人看）与 `GET /s/:token.md`（agent 抓）注册在全局 `middleware.Auth` **之前**；`.md` 后缀在 handler 里剥，不要把路由写成 `/s/:token.md`（gin 的通配段不能带静态后缀）。管理路由 `/api/v1/recording-shares` **故意不进 `apiKeyGroup`**：API key 不能给用户录音生成公开外链。
- 有效期只有 1/3/7 天（默认 7），token 24 字节 base64url、**明文存库**（与正文同库，hash 不增加保护，还会让跨设备再复制一次失效）；撤销 = 置 `revoked_at`；管理侧删别人的链接返回 404 而不是 403。
- 公开侧口径：未知/撤销/过期统一一段固定 404 文本，`X-Robots-Tag: noindex`、`Cache-Control: no-store`、页面 CSP `default-src 'none'`；限流 60 次/分钟/（token,IP），Lite 无 Redis 走 `ratelimit` 的本地回退；访问计数同一链接每分钟最多写一次（SQLite 单写者）。
- App：入口在详情页「更多」sheet 里，做成**就地状态机**——未生成时一行「分享链接」（副标题写清含逐字稿、任何人可读、7 天失效），点击后**不关 sheet**、行内显示「正在生成链接…」，成功后同一 sheet 变成「分享链接已开启 · 到期日 · 已读 N 次」+「复制链接」/「停止分享」，反馈写在 sheet 内的 `shareHint` 里。**铁律：请求发出前绝不 dismiss 这个 sheet**——从 sheet 行里 dismiss 后立刻发请求，在本机 HyperOS 2 / Android 16 上约 1/3 概率把输入层弄死（进程健康、JS 心跳继续、`gfxinfo` 0 帧、无 ANR，只有 app 的触摸失效）；就地版本跑 8 轮 ×（生成/复制/撤销）零复现。到期日用 `shortDate` 手写格式化——Hermes 的 Intl 是残缺的，`toLocaleDateString('zh-CN')` 会渲染成 `12/16/2026`。
- **公开路径是 `/share/<token>`，不是 `/weknora/s/`**：链接会发给外部的人，路径里不能出现 `weknora`。后端路由 `GET /share/:token`（注册在 Auth 之前），nginx 需要一条 `location /share/ { proxy_pass http://127.0.0.1:8080/share/; }`（见 `docs/deployment/weknora-deployment-memo.md`）；老链接 `…/weknora/s/<token>` 保留为兼容别名，7 天后自然失效。App 用 **origin + path** 拼（`new URL(getBaseUrl()).origin + share.path`），不要用 API base 拼，否则会拼出 `/weknora/share/…`。
- 页面页脚里的 `.md` 整链由 handler 用请求头（`X-Forwarded-Proto` + `Host`）拼成绝对地址，别用相对路径——相对路径会丢掉 `/share/` 前缀（2026-12-09 线上就因此点出 502）。
- **不要给这三个接口加 `@x-agent`**：录音不在 `allowedRouteAreas` 里，加了会让 `operations.Builtin()` 在启动时 panic（2026-12-09 首次上线就是这么炸的，旧二进制已回滚，修好后重新上线）。公开链接本质上是把内容交出去，应由用户自己点，而不是由 agent 代劳；真要开放，先在那个白名单里显式加 `recording-shares`。

**录音控制与权限**：`startRecord`/`pauseRecord`/`continueRecord`/`stopRecord`，`cmd:3 record_state` 0/1/2 = 停止/录音/暂停；`cmd:8` 物理键由 native 即时 ack，但后台不保证响应，只支持前台，正式 UI 只保留物理键和录音 Tab。扫描/连接要 `BLUETOOTH_SCAN` + `BLUETOOTH_CONNECT`（Android 11 及以下用定位），连上后调 `syncTime` + `sendAppShowState(1)`。自动化/诊断可直接调 native `startRecord`/`stopRecord`。
- 只做文件同步，不做 BLE 实时音频流。SDK 给的是 40 字节裸 Opus 帧，native 在传输完成后封成 Ogg Opus，JS 只上传最终 `.ogg`，不在 App 里转写。

**本地存储**：`recording:*` 行要等整段音频传到手机后才写（`ingestFromCard` 需要真实 `audioUri`），停止后先用页面态 `cardSync` 显示占位行（不进 store，避免半条记录污染 hydrate/重试）。传输按「60 秒无进度」判超时（`TRANSFER_STALL_TIMEOUT_MS`），不要改回总时长上限——旧 180 秒会把超过约 30 分钟的录音判死；找新文件用 `waitForCardFile`（订阅事件 + 2 秒兜底刷新，预算 30 秒），不要用 5 秒就放弃的轮询。录音按 `tenantId:userId` 隔离（`RecordingStore.ownerKey`），旧版无 ownerKey 的记录默认隐藏、只在服务端 `/recordings` 返回同 ID 时由 `adoptLegacy` 认领；不要改回读全部 `recording:*` 的全局列表，否则新账号会看到上一账号的录音。

**cmd 对照表（出问题先查厂商文档，别猜）**：`docs/android SDK开发文档(最新版本)-*.md`（另有 iOS 版）是唯一事实源，`docs/pnote-android-sdk/` 放 AAR。`cmd:4` 文件列表（含 size/time/name，`finish` 0 传输中 1 完成）；`cmd:5 record_file_state` 0 传输完成 / 1 文件不存在 / 2 offset 过大 / 3 其他停止 / 4 传输中；`cmd:11 recordName` 只在录音进行中应答。传输终态用 `onTransferComplete`/`onTransferError`，不要轮询 `getLastTransfer`。遇到「同步 0% / transfer cancelled / 名字为 null」先照这张表对日志，再改代码。

**传输三条铁律**
- 文件名只认卡报的：`getFileNameOnlyRecording()`（`cmd:11`）只在录音中应答——App 内停止在 `stopRecording()` 前问一次，物理键停止在检测到 `recordingState==='recording'` 时问，落到 `session.recordingFileName` 精确匹配。按「文件名最大 / 未入库的最新一条」挑选会命中卡上的僵尸条目，表现为 `start` 成功、`bytes=0`、60 秒后超时。
- 单通道：`startTransfer` 第一件事是**静默**清理残留流（`cancelTransfer("previous transfer replaced", notify = false)`，不再发错误事件）；同时发起两个入库仍会互相取消，入库入口只能有一个（`ingestStoppedRecording`）。所有把 `pendingTransfer` 置空的路径（`cancelPendingTransfer`/`failPendingTransfer`：断线、用户断开、进后台、页面释放、60s watchdog）都必须调用 `pnote.stopTransfer` 通知原生；原生 `closeConnect`/idle 断连也静默清 `transferName`。`handleTransferError` 只处理 `name` 与当前 pending 相同的错误，无主/旧名事件只记日志（2026-12-18 修，否则残留会让同名文件重试被 `previous transfer replaced` 瞬间误杀）。
- 等待期间不要 `refreshFiles()`：它会重建 BLE 会话（胶囊名字闪一次），后续传输必然 0 字节；只等事件。

**上传与纪要**：上传走 `/api/v1/recordings`（客户端用 `expo-file-system` 的 `File.upload` 流式 multipart，别把整文件读进 JS），`RecordingEngine` 自动轮询转写/总结（旧 KB `uploadDocumentFile` 只保留兼容）；录完默认保留卡上的文件，删除需手动。上限 12 小时 / 128MB（`RecordingMaxDurationSeconds` / `RecordingMaxFileSizeBytes`，按 PRD 放宽；2026-12-16 前是 2 小时，真实 2h+ 会议会被 400 拒收），超限服务端 400，本地音频保留并可在详情页重试；12 小时章节化仍属 P1，不要进一步放宽。上传失败把 HTTP status 写进 `error.status`，`autoRetryUploadFailures` 只自动重试 408/429/5xx 与无 status 的网络错误，4xx 不重传；服务端草稿 404（`recording_missing`）时点重试会重新上传本地音频。`ingestCardFile`/`importAudio` 都先起空白 `RecordingSyncService` 抢占传输窗口，并用 `recordingEngine.beginForegroundSyncWindow()` 包住本次任务：该窗口内即使锁屏 `AppState=background` 也允许上传发起（普通后台仍受 `canUpload` 守卫）；`upload_ok` 后通过 `startProcessing(id,{onUploadAccepted})` 才把真实 id 交给 `RecordingSyncService` 轮询（不要在 `upload_ok` 前启动，否则 30s `missing_row` 会自停）；失败置 error 并 `stopRecordingSync`。`RecordingSyncService` 启动即持 `PARTIAL_WAKE_LOCK`（60 分钟超时，销毁释放，日志 `wake_lock_acquired/released`），否则长录音传输/上传/等 ASR 时 CPU 在 Doze 休眠、原生轮询会被冻住；上传交给真实 id 后服务保持轮询（`/api/v1/recordings/:id`，ready/failed 发本地通知、正文不含纪要，token 只在内存 Intent），其他情况后台不保证传输。AI 整理后若标题仍是「录音 YYYY-MM-DD HH:mm」，用 `summary.title` 覆盖列表标题（用户手改过的不覆盖）。无语音的 DashScope `SUCCESS_WITH_NO_VALID_FRAGMENT` 视为空转写，不是失败。
- 导入本地音频：录音 Tab「最近录音」右侧「导入音频」→ `expo-document-picker` → `recordingEngine.ingestUpload()`（`source='upload'`，不走卡片归属校验）→ 复用同一条上传链路；`PNoteImportContent` 的清理交给共享会话的 `acquire/release`。时长用 `readAudioDuration()`（`createAudioPlayer` 轮询 3 秒），**必须保留原扩展名**（`sourceFileName`）：engine 默认命名 `${id}.ogg`，导入 mp3 会被服务端按 ogg 解析而失败。
- 厂商 SDK 资料：`docs/pnote-ios-sdk/`（`libPNote.a` + `PNode.h`）、`docs/pnote-android-sdk/`（AAR）、`docs/android|iOS SDK开发文档*.md`；运行时副本在 `apps/mobile/modules/pnote/{android,ios}/libs/`，两处都保留。
- **iOS 桥**在 `apps/mobile/modules/pnote/ios/`：`PNote.podspec`（vendored 静态库，副本 `libs/libPNoteSDK.a`）、`PNoteModule.swift`（33 函数 + 4 事件，逐条端口自 Kotlin）、`PNoteShim.m`（`PNode` 单例出口）。Ogg 封装写成 C（`OggOpus.c`）而不是 Swift——它是唯一纯逻辑，C 才能在 Windows 上验：`bash apps/mobile/modules/pnote/tools/test-ogg-opus.sh`（CRC 对 `mock-note.ogg` 自校 + ffprobe 认容器）。两端必须产出同一种容器：40 字节裸 Opus 帧 → OpusHead/OpusTags + 每帧一页，granule 960，末页 EOS。
- **iOS 三个必踩的坑**：含 Swift 的 pod 被编成 framework 目标，**禁用 bridging header**（改用 `libs/module.modulemap` 暴露 clang 模块 `PNoteSDK` + `SWIFT_INCLUDE_PATHS`）；vendored 静态库不能与 pod 产物同名（`libPNote.a` → `libPNoteSDK.a`）；ObjC 选择器 ≠ Swift 导入名（`deviceRecordData:` → `deviceRecord(_:)`、`startGetFileByFromToEnd:::` → `startGetFileByFrom(ToEnd:_:_:)`），照编译器的 `has been renamed to` 提示改。
- **iOS 与 Android 的差异**：`startGetFile*` 的 offset/end 是 `NSString`，`setDeviceGain`/`sendAppShowState` 是 `int`；**没有 `RecordingSyncService` 等价物**，`startRecordingSync` 目前 no-op，只有前台传输可靠。SDK 是 26 个 arm64 目标文件、**只能真机**（无模拟器切片），底层 BabyBluetooth 含 `CBCentralManagerOptionRestoreIdentifierKey` + `willRestoreState:`，`bluetooth-central` 已在 `app.config.ts` 声明，后台能撑多久未实测。
- **iOS 编译验证**：`.github/workflows/ios-compile.yml`，`CODE_SIGNING_ALLOWED=NO`，不需要证书/账号/设备；先单编 `PNote` target（几分钟出 Swift 错误）再整包（约 20 分钟），已实测通过。EAS 已绑定 `@onductor/guohe-mobile`（projectId 在 `app.config.ts`）；`eas-cli` 的 TS 加载器只转译 app 目录内文件，跨目录**值**导入会让 `eas init`/`eas build` 报 `Cannot find module`，只能写 `import type`。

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
- **Tailwind 的 `size-*` 有洞**：`tailwind.config.js` 的 spacing 只有 0/4/6/8/10/12/14/16/18/20/24/32/40/44/48/64，不存在的档位（`size-38`、`size-52`）会让元素宽高为 0（按钮「消失」）；自定义尺寸用 `h-[52px] w-[52px]`。
- **新增颜色要三处一起加**：`apps/mobile/global.css`（含 `.dark`）、`apps/mobile/tailwind.config.js` 的 `colors`、`libs/mobile/shared/ui/styles/src/lib/variables.ts`。品牌蓝 `#167BF1` 作小字只有 3.6:1，正文级蓝字用 `#0C64D0`。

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
