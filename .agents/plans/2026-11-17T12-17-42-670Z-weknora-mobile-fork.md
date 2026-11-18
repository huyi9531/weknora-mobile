# WeKnora Mobile Fork 方案

> 文档状态：draft（已按 2026-11-17 决策 + deep-review 修订，待评审）
> 基座：Open MobileUI `v1.19.1`（HEAD `e386a3b`）
> 后端：WeKnora `0.9.0`（HEAD `4f52e53`）
> 目标：保留 Open MobileUI 的界面与交互，把数据层整体替换为 WeKnora；录音卡片与 ASR 入库作为后续阶段。
> 运行环境（已实测）：Open WebUI 容器 `0.13.3` healthy；WeKnora 开发服务 `localhost:8080` health=200；手机 APK v2 可启动、可登录。
>
> **已定决策（2026-11-17）**：仅 Android；包名 `com.weknora.mobile`；单工作区；默认 Agent 为 `builtin-smart-reasoning`；不做消息编辑/重新生成；不做多工作区切换。
>
> **deep-review 修订（2026-11-17）**：补齐 M0 前置配置 runbook、refresh 持久化替换、受保护文件代理、构建脚本版本化、Nx 库注册、`continue-stream` 404 降级、依赖/回滚/成本边界。

---

## 0. 结论

**做，而且方向是对的。但不是“把 App 指向 WeKnora”，而是“保留 UI 层，整体替换数据层”。**

三条硬约束决定了改造边界：

1. **传输**：Open MobileUI 的聊天是 socket.io + Open WebUI 的 `chat:completion` / `response:completion`；WeKnora 是 **POST SSE**，帧里带 `response_type`，段按 `data.event_id` 聚合，断线重连走 `GET /sessions/continue-stream` 且**从 offset 0 重放**。
2. **认证与租户**：Open WebUI 是单 token；WeKnora 是 access/refresh + 工作区（tenant）上下文。登录返回 `token`、刷新请求体却是 camelCase `refreshToken`、刷新响应又是 `access_token`——三处命名不一致，必须按服务端来。**本期只做单工作区，不做切换**。
3. **业务模型**：Open WebUI 的 chat/folder/archive/share/temporary/MFA/model-controls 在 WeKnora 里没有对应物；WeKnora 的 **知识库/文档解析状态/Agent/引用 chunk/工作区** 在 Open MobileUI 里没有 UI。

**可复用的资产**：UI kit、NativeWind 主题、聊天渲染、键盘/手势/滚动、底部弹层、深色模式、i18n 骨架、Toast/错误处理、离线缓存框架。
**必须重写的负债**：`libs/shared/data-access/api`（270 个 Open WebUI 端点文件）、`websocket`、`auth`、`local-db`、`chat-sync`，以及聊天 hooks（`use-send-message`、`use-create-new-chat`、`use-citations`、消息 siblings 等）。

**MVP 边界**（本方案交付，Android 单端）：
登录（单工作区）→ 会话列表 → 默认 `builtin-smart-reasoning` 发消息 → SSE 流式 → 引用展示 → 停止/重连 → 知识库列表/详情/上传/解析状态 → Agent + KB 范围选择。

**不在 MVP**：iOS、多工作区切换、录音卡片、ASR 入库（保留接口与数据模型）、消息编辑/重新生成/fork/rewind/steer、工具调用时间线、KB 分享/FAQ/图谱/Wiki、离线发送。

---

## 1. 盘点

### 1.1 Open MobileUI（基座）

| 项     | 事实                                                                                 |
| ------ | ------------------------------------------------------------------------------------ |
| 版本   | `1.19.1`（`apps/mobile/app.config.ts` 写死；tag `v1.19.1`）                          |
| 技术栈 | Expo SDK 57 / React Native 0.86 / React 19.2.3 / TypeScript ~6.0 / Nx 20.4.6         |
| 路由   | Expo Router 57，`apps/mobile/app/`：`(auth)` 登录+MFA，`(main)` chat/folder/settings |
| 样式   | NativeWind 4 + Tailwind 3.4                                                          |
| 数据   | TanStack Query 5 + MMKV + expo-sqlite + axios（`@ronas-it/axios-api-client`）        |
| 实时   | socket.io-client 4.8（Open WebUI Events）                                            |
| UI     | FlashList、gorhom bottom-sheet、reanimated、gesture-handler、keyboard-controller     |
| 监控   | Sentry 7（可关）                                                                     |
| 测试   | 1160 个 TS/TSX，仅 1 个 spec（`get-selectable-models.spec.ts`）——测试极薄            |
| 构建   | 无 `eas.json`；本次本地构建用 JDK 21 + SDK 36 + NDK 27.0 + Gradle 9.3.1              |

**聊天数据流（现状）**：

1. `create-chat` 调 `useCreateNewChat` → `POST /api/v1/chats` 建会话。
2. 发送时 `use-send-message` 组 `prepareSendMessagePayload` → `PATCH/POST` 保存消息 → `POST /api/v1/chat/completions` 触发。
3. 回复通过 socket.io `events` 通道推送 `chat:completion` / `response:completion`（0.11.1+ Responses API 增量）。
4. `handle-chat-socket-event` 把事件写进 TanStack Query 缓存；消息模型是 Open WebUI 的 `Chat` + `history.messages` 树（`parentId`/`childrenIds`/siblings）。

**认证**：`POST /api/v1/auths/signin` 返回 `token`；token 存 MMKV（`encryptionKey: 'mobile'` 是硬编码，安全问题，见 §5.6）。

**离线**：`expo-sqlite` 本地库（chats/folders/profile/chat_contents）+ 后台 `chat-sync` 拉取；按用户/工作区做 generation 防止旧请求写回。

**可直接复用的 UI 能力**：消息气泡、Markdown/代码块/复制、引用卡片、附件条/图片、底部输入框、键盘避让、停止/重新生成按钮、会话列表/搜索、设置页、Toast、空态/错误态、深色模式、中文 i18n。

### 1.2 WeKnora（后端）

| 项       | 事实                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| 版本     | `0.9.0`（`VERSION`）                                                                                                      |
| 后端     | Go 1.26 + Gin + GORM；`internal/handler` / `application/service` / `chat_pipeline` / `agent`（ReAct）                     |
| 前端     | Vue 3 + TS（`frontend/`），可作为最新 API 用法的参考                                                                      |
| 文档解析 | 独立 Python `docreader`（gRPC；PDF/Office/图片/音频等）                                                                   |
| 知识模型 | 知识库（document/faq/wiki）、文档（parse_status）、chunk、FAQ、标签、文件夹、Wiki、图谱                                   |
| 租户     | 多工作区 + 成员角色（Owner/Admin/Editor/Contributor/Viewer）+ API Key 能力分级；App 本期只用 `active_tenant`，不做切换    |
| 模型     | chat / embedding / rerank / ASR；`/models` 返回 type/source/parameters/is_default                                         |
| ASR      | `POST /api/v1/sessions/transcriptions`（≤25MB，推荐 16k mono WAV）；KB 音频入库需要 KB 级 `asr_config`                    |
| 实时     | **SSE**：`POST /knowledge-chat/:session_id` / `POST /agent-chat/:session_id`；`GET /sessions/continue-stream/:session_id` |
| 引用     | 消息上 `knowledge_references`（按 chunk），模型输出内联 `<kb doc="…" chunk_id="…"/>` / `<web url="…"/>`                   |
| 运行证据 | `http://localhost:8080/health` = 200；`/api/v1/auth/config` = 200                                                         |

**会话/消息**：

- `POST /api/v1/sessions` body `{title?,description?,kind?}` → `201 {success,data:{id,title,...}}`；会话创建时不绑定 KB，KB/Agent 在每次问答时决定。
- `GET /api/v1/sessions?page&page_size&keyword&kind&source&agent_id` → **顶层** `{success,data:[SessionListItem],total,page,page_size}`（注意不是 `data:{items}`）。
- `PUT /api/v1/sessions/:id`、`DELETE`、`POST/DELETE /sessions/:id/pin`、`POST /sessions/:id/generate_title`。
- `GET /api/v1/messages/:session_id/load?limit&before_time` → `{success,data:[Message]}`；`before_time` 用 RFC3339/Nano 做向前翻页。
- `DELETE /api/v1/messages/:session_id/:id`；没有“编辑消息”接口。按已定决策，本期**不做**编辑/重新生成，也不引入 `fork`/`rewind`。

**问答请求**（`CreateKnowledgeQARequest`，`internal/handler/session/types.go`）关键字段：
`query`、`knowledge_base_ids[]`、`knowledge_ids[]`、`agent_enabled`、`agent_id`、`web_search_enabled`、`disable_title`、`images[]`（base64）、`attachment_uploads[]`、`attachment_ids[]`、`mentioned_items[]`、`channel`、`reasoning_effort`。

**端点选择规则**（按当前 Web 端实现 + 本机实测校正）：

- 内置 `builtin-quick-answer` → `POST /knowledge-chat/:session_id`（普通 RAG）。
- 内置 `builtin-smart-reasoning` → `POST /agent-chat/:session_id`，body 带 `agent_enabled:true` + `agent_id`（Web 端就是这么走的；旧移动端“builtin 必须走 knowledge-chat”的结论已过时）。
- 自定义 Agent（`is_builtin=false`，有 `model_id`）→ `POST /agent-chat/:session_id`。
- **前置条件（重要）**：内置 smart-reasoning 在 `/agents` 里的 `config.model_id` 可能为空（本机实测为空）。服务端 `resolveChatModelID` 对空 `model_id` 的内置 Agent 会报 `chat model is not configured`（`internal/application/service/session_qa_helpers.go:157-161`）。所以要么工作区先给这个 Agent 绑定 chat 模型，要么使用带 `model_id` 的自定义 Agent；App 启动时必须检查并给出明确引导。

**本机运行时实测（2026-11-17，`localhost:8080`）**：

- 登录成功（dev 账号）；`GET /agents` 返回 4 个内置 Agent：`builtin-quick-answer`、`builtin-smart-reasoning`、`builtin-wiki-researcher`、`builtin-data-analyst`。
- `builtin-smart-reasoning`：`is_builtin=true`、`agent_mode=smart-reasoning`、`config.model_id=''`、`knowledge_bases=[]`。
- `GET /models` 返回空数组——说明 dev 工作区还没配模型。**M0 开工前必须先配 chat + embedding 模型**，否则任何问答/建库都会失败。

**SSE 帧**（`types.StreamResponse`）：

```json
{
  "id": "...",
  "response_type": "answer|thinking|progress|references|complete|stop|error|agent_query|tool_call|tool_result|...",
  "content": "...",
  "done": false,
  "knowledge_references": [...],
  "session_id": "...",
  "assistant_message_id": "...",
  "data": { "event_id": "...", "replace": false, "truncated": false, "iteration": 1 }
}
```

帧格式是 `event:message` + `data:<json>`（`c.SSEvent("message", ...)`）。

**旧移动端（已 revert 的 uni-app）留下的契约经验**（`git show 4f52e53^:mobile/README.md` 与 `mobile/src/utils/*`）：

- `data.event_id` 是**段键**：同 id 的帧累加；`data.replace=true` 是覆盖；`progress` 复用 answer 的 id 时**会撤回已流出的文本**（要整段替换）。
- `continue-stream` 从 offset 0 重放：重连前必须**清空本地段**，否则“半段+重复”。
- 停止是两步：abort 本地连接 + `POST /sessions/:id/stop {message_id}`；只 abort 服务端会继续跑。
- 引用是**按 chunk** 的：同一文档 20 块就有 20 条；列表要按文档合并（`knowledge_id` 优先），`<kb/>` 换成 `[n]`，流式中的半个标签要隐藏。
- 登录返回 `token`，刷新请求体 `refreshToken`（camel），刷新响应 `access_token`/`refresh_token`（snake）——不要统一。
- 上传接口只有单次 multipart（无分片）；非 KB 创建者 Contributor 会 403。
- 闲聊意图可能跳过检索（`intent_no_search`），不是 bug。

### 1.3 关键差异（决定改造量）

| 维度     | Open MobileUI                       | WeKnora                                     | 处理                     |
| -------- | ----------------------------------- | ------------------------------------------- | ------------------------ |
| 实时传输 | socket.io                           | POST SSE                                    | 重写 transport           |
| 消息结构 | chat.history 树 + parentId/siblings | 扁平 message 列表                           | 重写模型与渲染适配       |
| 会话     | chat，可归档/文件夹/分享            | session，可 pin/搜索，无归档/文件夹         | 删 archive/folder/share  |
| 模型选择 | 每条消息可换模型 + 参数             | 会话/请求级 Agent + KB 范围                 | 模型面板改 Agent/KB 面板 |
| 引用     | `sources`/`document`                | `knowledge_references` per chunk + 内联标签 | 写适配器                 |
| 认证     | 单 token                            | access+refresh+tenant                       | 重写 auth                |
| 知识库   | Open WebUI Knowledge（集合）        | KB + 文档解析状态 + 模型                    | 新增模块                 |
| 输入     | 文本/图片/文件/知识集合             | 文本/图片 base64/会话附件/KB mention        | 适配                     |
| 工具/MCP | Open WebUI tools + 审批             | Agent ReAct tool_call/tool_result           | MVP 不渲染，阶段 2       |
| 离线     | SQLite + chat-sync                  | 无（服务端生成）                            | 只做只读缓存             |

---

## 2. 目标架构

```
┌──────────────────────────────────────────────┐
│ apps/mobile (Expo Router)                    │
│  (auth) sign-in / workspace picker           │
│  (main) sessions / chat / knowledge / settings│
└──────────────────┬───────────────────────────┘
                   │ UI 只依赖 domain 类型与 hooks
┌──────────────────▼───────────────────────────┐
│ libs/mobile/*   features/ui                  │
│  chat: 消息列表、输入框、引用、停止、附件       │
│  knowledge: KB 列表/详情/上传/解析状态          │
│  settings: 账号、工作区、语言、主题             │
└──────────────────┬───────────────────────────┘
                   │ TanStack Query hooks / services
┌──────────────────▼───────────────────────────┐
│ libs/shared/data-access/weknora              │
│  api: auth/sessions/messages/chat/kb/agents  │
│  sse: POST SSE parser + reducer + reconnect  │
│  adapters: WkMessage → UiMessage / Citation  │
│  local-db: sessions/messages/kb/outbox       │
│  auth: token/refresh/tenant (SecureStore)    │
└──────────────────┬───────────────────────────┘
                   │ HTTPS (Bearer + X-Tenant-ID)
              WeKnora 0.9.x
```

**原则**：

1. **UI 组件不动**（只改 props/hooks），保证后续可挑选上游 UI 修复。
2. **领域类型与后端解耦**：`Session`、`Message`、`Citation`、`KnowledgeBase`、`Document`、`Agent`、`Workspace` 定义在 `libs/shared/domain`（或 `weknora/models`）；UI 不直接 import 后端 DTO。
3. **一个传输实现**：SSE 单独成库，带纯 reducer 和单元测试；聊天组件不碰 fetch。
4. **不做万能抽象**：不引入 BFF、不引入 GraphQL；MVP 直连 WeKnora（JWT 在客户端，天然不需要 API key）。
5. **后端版本钉住**：以 WeKnora 0.9.x 为契约基线；升级时先跑契约测试。

**仓库策略**：

- 从 Open MobileUI `v1.19.1` 新建独立仓库（建议 `weknora-mobile`），保留 `upstream` remote。
- 当前 `build/no-store-review` 分支上的构建补丁（移除 `expo-store-review`、Supabase 缺配置保护）**只作为补丁重放**，不作为 fork 基线。
- 因为数据层会大改，后续与上游的关系是“挑 UI 修复 cherry-pick”，不是持续 rebase。

---

## 3. 模块映射（保留 / 改造 / 删除 / 新增）

### 3.1 apps/mobile/app

| 路由/文件                                                      | 处理 | 说明                                                                                                  |
| -------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------- |
| `(auth)/sign-in.tsx`                                           | 改造 | 邮箱密码 + 服务器地址；去掉 OAuth/MFA 入口                                                            |
| `(auth)/mfa-*.tsx`                                             | 删除 | WeKnora 无 MFA（OIDC 后续单独做）                                                                     |
| `(main)/chat/list.tsx`                                         | 改造 | 会话列表：pin/搜索/重命名/删除；去掉归档/文件夹                                                       |
| `(main)/chat/create.tsx`                                       | 改造 | 新建会话：先输入，首次发送时 `POST /sessions`                                                         |
| `(main)/chat/[id].tsx`                                         | 改造 | 聊天页：数据源换 WeKnora；加入 Agent/KB 范围入口                                                      |
| `(main)/chat/archived-chats.tsx` / `search-archived-chats.tsx` | 删除 | 无归档                                                                                                |
| `(main)/folder/*`                                              | 删除 | 聊天文件夹不存在；KB 文档文件夹阶段 2                                                                 |
| `(main)/settings.tsx`                                          | 改造 | 账号/工作区/语言/主题/关于；删默认模型/系统提示/临时会话等                                            |
| `(main)/_layout.tsx`                                           | 改造 | 启动只拉 profile/sessions/agents/KBs；去掉 socket 初始化                                              |
| `_layout.tsx`                                                  | 改造 | 去掉 Open WebUI 初始化（models/profile/user settings/app config）；保留主题/i18n/Query/Sentry（可选） |

### 3.2 libs/mobile

| 模块                                                                      | 处理      | 说明                                                                 |
| ------------------------------------------------------------------------- | --------- | -------------------------------------------------------------------- |
| `auth/features/sign-in`                                                   | 改造      | 服务器地址校验改为 `GET /api/v1/auth/config`；登录后处理 memberships |
| `auth/features/email-sign-in-form`                                        | 改造      | 保留表单/校验；token 存储与错误映射换 WeKnora                        |
| `auth/features/oauth-*` / `mfa-*`                                         | 删除      | MVP 不做                                                             |
| `chat/features/chat`                                                      | 改造      | **保留 JSX/样式**；`Chat` 的 hooks 换成 WeKnora                      |
| `chat/features/use-send-message`                                          | 重写      | `POST /knowledge-chat                                                | agent-chat` + SSE + 乐观消息 |
| `chat/features/use-create-new-chat`                                       | 重写      | `POST /sessions`，首次发送时创建                                     |
| `chat/features/use-citations`                                             | 改造      | 引用结构改为 WeKnora `knowledge_references`                          |
| `chat/features/source-citation-modal`                                     | 改造      | 展示文档名、chunk 内容、score、页码/时间（若有）                     |
| `chat/features/follow-ups-list`                                           | 改造      | 接 `GET /sessions/:id/messages/:mid/suggestions`                     |
| `chat/features/attach-knowledge-sheet`                                    | 改造      | 从“Open WebUI 知识集合”改成“WeKnora KB 多选”                         |
| `chat/features/model-controls-sheet`                                      | 替换      | 改为 `AgentScopeSheet`：Agent + KB + web search                      |
| `chat/features/message-version-controls` / `use-manage-messages-siblings` | 删除      | 不做；WeKnora 无等价语义（已定）                                     |
| `chat/features/archived-*` / `share-chat-modal`                           | 删除      | 无对应                                                               |
| `chat/features/voice-mode-modal` / `sound-wave-recorder`                  | 暂留/延后 | 录音卡片阶段 2 接 ASR；MVP 可隐藏                                    |
| `chat/features/edit-message-input` / `use-edit-message`                   | 删除      | 服务端无编辑接口；按决策不做编辑/重新生成                            |
| `chat/features/use-delete-message`                                        | 改造      | `DELETE /messages/:session_id/:id`                                   |
| `folder/*`                                                                | 删除      | 聊天文件夹不存在                                                     |
| `settings/features/settings`                                              | 改造      | 见 §6.4                                                              |
| `shared/ui/*`                                                             | 保留      | UI kit、主题、Toast、空态、搜索、bottom sheet                        |
| `shared/features/use-attached-files`                                      | 改造      | 图片 base64 + 会话附件上传                                           |
| `shared/features/use-set-selected-model`                                  | 删除/替换 | 改为 `useSelectedAgent` + `useKnowledgeScope`                        |

### 3.3 libs/shared

| 模块                                                     | 处理      | 说明                                                                                        |
| -------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------- |
| `data-access/api`（270 文件）                            | 删除/替换 | 新建 `data-access/weknora`，按 auth/sessions/messages/chat/kb/agents/models 分域            |
| `data-access/api-client`                                 | 改造      | 保留 axios；替换 baseURL/token/refresh/tenant/error 拦截器                                  |
| `data-access/websocket`                                  | 替换      | 新建 `data-access/sse`（fetch streaming + parser + reducer）                                |
| `data-access/auth`                                       | 改造      | access/refresh/tenant 状态；401 单飞刷新                                                    |
| `data-access/local-db`                                   | 重写      | 新 schema：sessions/messages/kb/documents/profile/outbox                                    |
| `data-access/chat-sync`                                  | 重写/简化 | 会话列表与消息的增量缓存；MVP 不做离线发送                                                  |
| `data-access/storage`                                    | 保留+加固 | 非敏感偏好用 MMKV；token/refresh 用 SecureStore                                             |
| `data-access/persist-query-*`                            | 保留      | 查询持久化；tenant 切换时清空                                                               |
| `data-access/app-state` / `query-client` / `base-entity` | 保留      | 基础设施                                                                                    |
| `features/network`                                       | 保留      | 离线/在线状态                                                                               |
| `features/use-init-requests`                             | 改造      | 只预取 profile/sessions/agents/KBs；去掉 models/user settings/app config 的 Open WebUI 依赖 |
| `features/get-chat-as-text`                              | 保留      | 导出为文本（可选）                                                                          |
| `utils/app-env` / `config` / `feature-flag`              | 保留      | 加 `EXPO_PUBLIC_API_URL`、remove store review/Supabase 依赖                                 |
| `utils/supabase-service`                                 | 删除/替换 | 反馈功能可改走自建接口；MVP 直接移除                                                        |
| `utils/store-review-service`                             | 保持移除  | 避免 Play Core 依赖（已在当前构建验证）                                                     |

### 3.4 新增

```
libs/shared/data-access/weknora/
  models/           Session, Message, Citation, KnowledgeBase, Document, Agent, Workspace, Model
  api/              auth.ts sessions.ts messages.ts chat.ts kb.ts agents.ts models.ts tenants.ts
  sse/              parser.ts reducer.ts transport.ts reconnect.ts
  adapters/         message-adapter.ts citation-adapter.ts error-adapter.ts
  local-db/         schema.ts migrations.ts service.ts
libs/mobile/knowledge/
  features/kb-list, kb-detail, kb-create, document-upload, parse-status
  ui/               kb-card, document-row, status-chip
libs/mobile/shared/features/protected-file/   resource:// → 鉴权代理 → base64/本地缓存
libs/mobile/chat/features/agent-scope-sheet/
```

> 每个新 lib 必须同步：`tsconfig.base.json` paths、`project.json`（含 `test` target）、`tsconfig.lib.json`、`eslint.config.cjs`、`src/index.ts`；否则 import 解析不到、`npx nx test` 没有 target。M0 开工前先建 `shared-data-access-weknora` 并用 `npx nx test shared-data-access-weknora` 验证。

---

## 4. API 契约（实现依据）

### 4.1 认证与工作区

| 用途       | 端点                          | 请求                              | 响应/注意                                                                            |
| ---------- | ----------------------------- | --------------------------------- | ------------------------------------------------------------------------------------ |
| 登录       | `POST /api/v1/auth/login`     | `{email,password}`                | `{success,user,active_tenant,memberships,token,refresh_token}`；token 字段是 `token` |
| 刷新       | `POST /api/v1/auth/refresh`   | `{refreshToken}`（**camelCase**） | `{access_token,refresh_token}`（snake）                                              |
| 当前用户   | `GET /api/v1/auth/me`         | —                                 | `{success,data:{user,tenant,memberships,...}}`                                       |
| 当前工作区 | `GET /api/v1/tenants/current` | —                                 | 只读展示；本期不切换                                                                 |
| 注册配置   | `GET /api/v1/auth/config`     | —                                 | 用于服务器地址校验/注册模式                                                          |
| 登出       | `POST /api/v1/auth/logout`    | —                                 | 清 token                                                                             |

实现要求：

- 请求头 `Authorization: Bearer <access>`；单工作区直接用 `active_tenant.id`，可带 `X-Tenant-ID` 但不需要切换逻辑。
- 不做 `switch-tenant`；`memberships` 只用于校验/展示工作区名称，不渲染切换 UI。
- 401 单飞刷新：并发 401 共享一个 refresh Promise；刷新失败 → 清 token → 回登录页。
- **刷新结果必须持久化替换（refresh 先写、access 后写，两者都成功才 resolve）**：服务端刷新时会 revoke 旧 refresh token（`internal/application/service/user.go:1547-1553`），成功响应里的 `access_token` + `refresh_token` 必须一起替换写入 SecureStore；只更新内存/只存 access 会导致 24h 后第二次刷新 401。
- SSE 首次握手 401：刷新后用同一 body 重放一次（此时还没有任何字节流出）。
- token 存储：`expo-secure-store`（Android Keystore；原生模块，M0 前重新 prebuild），不要用 MMKV 的硬编码 key。

### 4.2 会话与消息

| 用途        | 端点                                                               | 注意                                       |
| ----------- | ------------------------------------------------------------------ | ------------------------------------------ |
| 会话列表    | `GET /api/v1/sessions?page&page_size&keyword&kind&source&agent_id` | 响应是**顶层** `data/total/page/page_size` |
| 创建会话    | `POST /api/v1/sessions`                                            | body 可只传 `{}`；返回 `data.id`           |
| 重命名      | `PUT /api/v1/sessions/:id`                                         | `{title}`                                  |
| 删除        | `DELETE /api/v1/sessions/:id`                                      | —                                          |
| 置顶        | `POST /sessions/:id/pin` / `DELETE /sessions/:id/pin`              | —                                          |
| 生成标题    | `POST /sessions/:id/generate_title`                                | `{messages}`；也可等首轮完成后刷新会话     |
| 消息历史    | `GET /api/v1/messages/:session_id/load?limit&before_time`          | `before_time` RFC3339；用于上拉翻页        |
| 删除消息    | `DELETE /api/v1/messages/:session_id/:id`                          | 无编辑接口                                 |
| 停止生成    | `POST /api/v1/sessions/:session_id/stop`                           | `{message_id}`；必须配合 abort             |
| 续流        | `GET /api/v1/sessions/continue-stream/:session_id?message_id=`     | **从 offset 0 重放**                       |
| fork/rewind | `POST /sessions/:id/fork` / `/rewind`                              | 不做（已定）                               |

### 4.3 聊天 SSE（核心）

**请求**：

```
POST /api/v1/knowledge-chat/:session_id   （内置 Agent / 默认）
POST /api/v1/agent-chat/:session_id       （自定义 Agent，body 必须带 agent_id）
Headers: Authorization, Content-Type: application/json, Accept: text/event-stream,
         X-Tenant-ID, Accept-Language
Body: { query, knowledge_base_ids?, agent_id?, agent_enabled?, web_search_enabled?,
        disable_title?, images?, attachment_ids?, attachment_uploads?, channel:"mobile" }
```

**事件表**：

| `response_type`                                | 语义                                 | 客户端动作                                            |
| ---------------------------------------------- | ------------------------------------ | ----------------------------------------------------- |
| `answer`                                       | 回答增量；`data.event_id` 是段键     | 追加；`data.replace=true` 覆盖；`data.truncated` 标记 |
| `thinking`                                     | 思考过程                             | 折叠时间线；同段键规则                                |
| `progress`                                     | 中间进度；复用 answer 的 id 时会撤回 | **整段替换**（`replace:true`）                        |
| `references`                                   | 引用（按 chunk）                     | 存 `knowledge_references`；重渲染引用                 |
| `agent_query`                                  | 携带 `assistant_message_id`          | 立即保存，供 stop/continue                            |
| `tool_call` / `tool_result`                    | 工具卡片                             | MVP 折叠/忽略，阶段 2 渲染                            |
| `complete`                                     | 终止                                 | 标记 done；刷新会话标题/消息                          |
| `stop`                                         | 用户停止                             | 标记 stopped                                          |
| `error`                                        | 失败                                 | 标记 error，保留 error 文本                           |
| `heartbeat`                                    | 心跳                                 | 忽略但重置 idle 计时                                  |
| `work_*` / `install_output` / `command_output` | 后台/沙箱                            | MVP 忽略，阶段 2                                      |

**纯 reducer 状态机**（建议直接移植旧移动端的 `applyStreamEvent` 思路）：

- `segmentKey = data.event_id || event.id`。
- `answer`/`thinking`：同键追加；`replace=true` 覆盖；`truncated` 只做 UI 标记。
- `progress`：同键**覆盖**（因为服务端会撤回该段已流出的文本）。
- `references`：整体替换或合并。
- `agent_query`：记录 `assistant_message_id`。
- `complete`/`stop`/`error`：终态；error 后即使再收到 `complete` 也保持 error。
- `answerText`：只拼接 `answer` 段。

**连接管理**：

- POST SSE（不能用 EventSource，因为要带 body）。
- 空闲超时 30s（与服务端心跳配合；旧移动端用 90s，WeKnora 前端用 30s，建议 30s + 可配）。
- 断线重连：若未收到终态且已拿到 `assistant_message_id` → 退避后 `GET continue-stream`；**重连前清空本地段**；重放完成后继续追加；避免重复终态。
- 停止：`AbortController.abort()` + `POST /stop {message_id}`；若没有 assistant_message_id，用本地占位 ID 不可靠 → 先等 `agent_query` 或从历史刷新。
- 401：握手前刷新并重放；流中 401 走 continue-stream。
- 409：会话忙/回滚中 → 提示，不重试。
- `continue-stream` 返回 404 / `No stream events found`（`internal/handler/session/stream.go:126-129`）→ 不可恢复：停止重连，改调 `GET /messages/:sid/load` 刷新该消息并结束本地流，不要无限退避。

**性能**：

- 事件先入 ref 缓冲，按 16–50ms 或 `requestAnimationFrame` 批量 flush 到 React state/Query cache，避免每个 token 触发整页重渲染。
- 消息列表用 FlatList/FlashList；流式消息单独渲染，完成后再替换为普通消息。
- Markdown 增量渲染要防抖；引用文本替换可延迟到段稳定后。

### 4.4 引用（Citations）

WeKnora `SearchResult` 字段（`internal/types/search.go`）：
`id`（chunk id）、`knowledge_id`、`knowledge_title`、`knowledge_filename`、`content`、`score`、`chunk_index`、`start_at/end_at`、`metadata`、`chunk_type`、`image_info`、`match_type`。

规则（沿用旧移动端已验证的实现）：

1. **按 chunk 收到，按文档合并**：`knowledge_id` 优先，其次标题，最后 chunk id；同文档显示“N 处”。
2. **内联标签替换**：`<kb doc="…" chunk_id="…"/>`、`<web url="…"/>` → `[n]`；`n` 对应合并后的文档序号。
3. **流式半标签**：隐藏 `<(k|kb|w|web|kb\s[^>]*)` 结尾的片段，别让 `<kb chunk_` 闪现。
4. **未知标签**：没有对应引用就丢弃，不把原始标签上屏。
5. **空白清理**：删标签后合并双空格、去掉标点前空格。
6. **引用详情**：点 `[n]` 打开底部弹层：文档名、chunk 内容、score、chunk 序号；可选“打开文档”（`GET /api/v1/knowledge/:id/preview`）。
7. **受保护文件**：`resource://|local://|minio://|cos://|tos://|s3://|oss://|ks3://|obs://` 及 `storage://...` 不能直接上屏。按上下文走代理：`/files?file_path=`（登录态 Bearer + X-Tenant-ID）、`/api/v1/knowledge-bases/:id/files`（KB 共享）、`/api/v1/sessions/:id/messages/:mid/files`（会话消息）；用带鉴权的 fetch 取回再转 base64/本地缓存，Markdown 图片渲染器统一走 `ProtectedFileService`。不处理会让带图 PDF/OCR 的引用全裂。

历史消息里的 `knowledge_references` 用同一套渲染；不要依赖模型输出里一定有标签。

### 4.5 知识库与文档

| 用途              | 端点                                                                               | 注意                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| KB 列表           | `GET /api/v1/knowledge-bases`                                                      | `{success,data:[KB]}`；可能含 pin 状态                                               |
| 创建 KB           | `POST /api/v1/knowledge-bases`                                                     | `{name,description?,embedding_model_id,chunking_config?}`；**必须选 embedding 模型** |
| KB 详情/更新/删除 | `GET/PUT/DELETE /knowledge-bases/:id`                                              | 权限：创建者/Admin                                                                   |
| KB 置顶           | `POST/DELETE /knowledge-bases/:id/pin`                                             | 阶段 2                                                                               |
| 文档列表          | `GET /knowledge-bases/:id/knowledge?page&page_size&keyword&parse_status&file_type` | 分页；用于状态轮询                                                                   |
| 上传文件          | `POST /knowledge-bases/:id/knowledge/file`                                         | multipart；默认上限 50MB（`MAX_FILE_SIZE_MB`）                                       |
| 从 URL            | `POST /knowledge-bases/:id/knowledge/url`                                          | —                                                                                    |
| 手工文本          | `POST /knowledge-bases/:id/knowledge/manual`                                       | `{title,content,status}`；转写稿入库用这个                                           |
| 文档详情          | `GET /api/v1/knowledge/:id`                                                        | 含 `parse_status` / `error_message`                                                  |
| 解析阶段          | `GET /knowledge/:id/stages` / `spans`                                              | 进度条/失败原因                                                                      |
| 重解析/取消       | `POST /knowledge/:id/reparse` / `cancel-parse`                                     | —                                                                                    |
| 预览/下载         | `GET /knowledge/:id/preview` / `download`                                          | 预览用于引用跳转                                                                     |
| 检索              | `POST /knowledge-search` 或 `POST /knowledge-bases/:id/hybrid-search`              | KB 内搜索/引用定位                                                                   |

**解析状态**：`pending`、`processing`、`finalizing`、`completed`、`failed`、`deleting`、`cancelled`。
UI 用状态 chip + 失败原因；`pending/processing/finalizing` 时每 2–5s 轮询，终态停止。

**KB 创建的前置条件**：工作区必须有一个 embedding 模型（`GET /models` type=embedding）。没有时不要卡死在表单里，直接提示“去 Web 控制台配置 embedding 模型”。模型 `source=remote`，`parameters.provider` 填厂商；这是服务端配置坑，App 只做引导。

**音频（后续）**：KB 级 `asr_config` 开启后可直接上传 mp3/wav/m4a/flac/ogg；否则 `processDocument` 会失败并提示“上传音频文件需要设置ASR语音识别模型”。录音卡片阶段建议“先转写为 Markdown 再 `/manual` 入库”，以保留时间戳/可控分块；`POST /sessions/transcriptions` 仅适合输入框语音。

### 4.6 Agent 与模型

| 用途       | 端点                     | 注意                                                                                |
| ---------- | ------------------------ | ----------------------------------------------------------------------------------- |
| Agent 列表 | `GET /api/v1/agents`     | `CustomAgent`：`id/name/is_builtin/config{agent_mode,model_id,knowledge_bases,...}` |
| Agent 详情 | `GET /api/v1/agents/:id` | 自定义 Agent                                                                        |
| 模型列表   | `GET /api/v1/models`     | `type`（chat/embedding/rerank/asr）、`source`、`parameters.provider`、`is_default`  |
| 工作区默认 | `GET /tenants/current`   | 可能需要展示当前 KB/模型配置                                                        |

**默认 Agent（已定）**：`builtin-smart-reasoning`。首次启动读取 `/agents`：

- 若 `config.model_id` 非空 → 直接作为默认，走 `/agent-chat`。
- 若为空 → **阻塞发送**并提示：“工作区尚未给智能推理绑定模型”。两条路径：管理员在 Web 端给该 Agent 绑定 chat 模型；或用户选择带 `model_id` 的自定义 Agent。
- 不把 `/knowledge-chat` 当作 smart-reasoning 的兜底（它不会进入 Agent 引擎）。

**端点选择**（必须写进代码注释/单测）：

- 内置 `builtin-quick-answer` → `/knowledge-chat`，不送 `agent_id`。
- 内置 `builtin-smart-reasoning` → `/agent-chat`，`agent_enabled:true` + `agent_id`。
- 自定义 Agent → `/agent-chat`，`agent_enabled:true` + `agent_id`。
- 会话的 `last_request_state` 会保存上次的 agent/KB/web search，可用于恢复输入栏状态（`GET /sessions/:id` 返回）。

**本机实测**：dev 工作区 `GET /models` 为空，`builtin-smart-reasoning.config.model_id` 为空——这正是 M0 必须先解决的配置项。

### 4.7 附件、建议、其他

| 用途          | 端点                                                                               | 注意                                                    |
| ------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 会话附件上传  | `POST /sessions/:session_id/attachments`                                           | 临时文档；返回 attachment id，发送时放 `attachment_ids` |
| 附件列表/删除 | `GET /sessions/:id/attachments`、`DELETE /sessions/:id/attachments/:attachment_id` | —                                                       |
| 图片          | 直接放请求体 `images[{data:"data:image/...;base64,..."}]`                          | 大图注意请求体大小                                      |
| 建议问题      | `GET /sessions/:id/messages/:message_id/suggestions`                               | 用于 follow-ups                                         |
| 生成建议      | `POST /sessions/:id/messages/:message_id/suggestions`                              | —                                                       |
| 建议事件      | `POST /sessions/:id/suggestion-events`                                             | 埋点/去重                                               |
| 语音转写      | `POST /sessions/transcriptions`（multipart）                                       | `file`、`agent_id`、`locale`；≤25MB                     |

---

## 5. 数据层设计

### 5.1 领域类型（UI 只认这些）

```ts
type Workspace = { id: number; name: string; role: string };
type Session = { id: string; title: string; pinned: boolean; createdAt: string; updatedAt: string };
type Message = {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  done: boolean;
  error?: string;
  references: Citation[];
  agentSteps?: AgentStep[];
};
type Citation = {
  chunkId: string;
  knowledgeId: string;
  title: string;
  content: string;
  score?: number;
  chunkIndex?: number;
  startAt?: number;
  endAt?: number;
  filename?: string;
};
type KnowledgeBase = { id: string; name: string; description?: string; docCount?: number; pinned?: boolean };
type Document = {
  id: string;
  kbId: string;
  title: string;
  fileName: string;
  fileType: string;
  size: number;
  parseStatus: ParseStatus;
  errorMessage?: string;
  createdAt: string;
};
type Agent = { id: string; name: string; isBuiltin: boolean; modelId?: string; knowledgeBases: string[] };
```

### 5.2 Services / Query Keys

- `authService`: login/refresh/me/logout（不做 switchTenant）。
- `sessionService`: list/create/update/delete/pin。
- `messageService`: load/delete/stream。
- `chatStreamService`: POST SSE + continue + stop；返回 `StreamHandle`。
- `protectedFileService`: scheme 识别 → 代理 URL → 鉴权 fetch → base64/本地缓存。
- `kbService`: list/create/update/delete/documents/upload/reparse/preview/search。
- `agentService`: list/get。
- `modelService`: list。
- Query keys：`['sessions', tenantId, page, keyword]`、`['session', tenantId, id]`、`['messages', tenantId, sessionId]`、`['kbs', tenantId]`、`['kb', tenantId, id]`、`['docs', tenantId, kbId, page, status]`、`['agents', tenantId]`、`['models', tenantId]`。

### 5.3 适配器

- `toUiMessage(wk: WkMessage): Message`：`is_completed → done`；`knowledge_references → Citation[]`；`created_at → ISO`；`agent_steps` 保留。
- `toUiCitation(ref: WkReference): Citation`。
- `toUiSession(item: SessionListItem): Session`。
- `toUiDocument(k: Knowledge): Document`。
- 错误适配：WeKnora `{success:false,error:{code,message}}` / `{message}` / 字符串 → 统一 `ApiError { status, code, message, details }`。

### 5.4 缓存与乐观更新

- 发送消息：先插入本地 `user` 消息 + 空的 `assistant` 占位（`done:false`），再发请求；SSE 事件写占位消息。
- 完成后：用服务端消息刷新（拿 canonical id/时间/引用）；会话标题可能被服务端生成 → 失效 `['sessions']` 与 `['session']`。
- 失败：占位消息标 error，保留可重试。
- 停止：标 stopped，不删除已生成内容。
- 重连：清空占位消息的 segments，再重放。

### 5.5 本地库（expo-sqlite）

```
profile(id, name, email, avatar, tenant_id)
workspaces(tenant_id, name, role)
sessions(id, tenant_id, title, pinned, created_at, updated_at)
messages(id, session_id, role, content, references_json, created_at, done, error)
knowledge_bases(id, tenant_id, name, description, updated_at)
documents(id, kb_id, title, parse_status, updated_at)
outbox(id, session_id, payload_json, created_at, attempts)   -- 阶段 2
```

- 每次登录/切换工作区 bump `generation`，旧请求写回直接丢弃（沿用现有思路）。
- 退出/切换工作区：清空本地库 + Query cache + SecureStore token。
- MVP 只做**只读缓存**：会话列表与最近消息可离线看；发送/生成必须在线。
- 删除 Open MobileUI 的 folders/chat_contents 表；新迁移从 version 1 开始（不要兼容旧 schema）。

### 5.6 认证存储与安全

- token/refresh token 放 `expo-secure-store`（iOS Keychain / Android Keystore）。
- MMKV 只放非敏感偏好（语言、主题、haptics、last server URL）。
- 当前 Open MobileUI 的 MMKV `encryptionKey: 'mobile'` 是硬编码，**不能沿用**。
- 服务器 URL 允许明文 HTTP（自建局域网），但 release 提示风险；自签证书 RN 默认拒绝，需要额外信任配置（阶段 2）。

### 5.7 错误与状态

- 统一错误码：401 刷新/登出；403 权限不足（提示工作区角色）；404 资源不存在；409 会话忙/回滚；429 退避；5xx 可重试。
- 会话列表/聊天/知识库分别有空态、加载态、错误态、重试按钮。
- SSE 断线：顶部“连接中断，正在重连…”；超过 N 次失败转为错误态。
- `continue-stream` 404/无事件：转为“无法恢复，已刷新消息”，结束本地流，不无限重试。
- 离线：顶部 banner；禁止发送/上传；允许浏览缓存。

---

## 6. 页面与交互

### 6.1 登录 / 工作区

1. 服务器地址（默认 dev 地址可配）→ 校验 `GET /api/v1/auth/config`。
2. 邮箱密码 → `POST /auth/login`。
3. 单工作区：直接使用 `active_tenant`；`memberships` 只用于校验/展示，不渲染切换页。
4. 进入会话列表；顶部显示工作区名称（只读）。

### 6.2 会话列表

- 列表项：标题、更新时间、pin 标记、消息数（可选）。
- 操作：新建、搜索（`keyword`）、重命名、删除、置顶/取消。
- 删除确认；删除后本地缓存同步移除。
- 去掉归档、文件夹、分享。

### 6.3 聊天页

- 顶部：返回、会话标题（可重命名）、Agent/KB 范围入口（替代模型选择）。
- 消息区：用户/助手气泡；Markdown/代码块/复制；思考过程折叠；引用 `[n]`。
- 输入区：多行输入、附件（图片/文件）、发送/停止、KB/Agent 范围提示。
- 发送流程：首次发送 → `POST /sessions` → SSE；后续复用 session。
- 停止：abort + `POST /stop`；按钮状态与流式状态一致。
- 重连：应用回前台/断网恢复时，若未完成 → `continue-stream`，清空本地段。
- 引用点击：底部弹层（文档名、chunk、score）；文档预览（可选）。
- 历史翻页：上拉 `before_time` 加载更早消息。
- 删除消息：长按 → 删除（`DELETE /messages/...`）。
- 编辑/重新生成：不做（WeKnora 无编辑接口；按决策不引入 fork/rewind）。
- 默认模式：`builtin-smart-reasoning`；若未绑定模型，输入区禁用并显示配置引导。
- 附件：图片 base64；文件先 `POST /sessions/:id/attachments`，再带 `attachment_ids`。
- 建议问题：首轮完成后拉 `suggestions`，显示在输入框上方。

### 6.4 知识库

- 列表：KB 名称、描述、文档数、更新时间；新建/编辑/删除（按角色）。
- 新建：名称、描述、embedding 模型（必选；没有则引导去 Web 控制台）、分块默认值。
- 详情：文档列表（状态 chip、文件名、大小、时间、失败原因）；上传文件/URL/手工文本；重解析/取消/删除；预览；KB 内搜索。
- 状态轮询：仅对非终态文档；页面不可见时暂停。
- 权限：非创建者 Contributor 可能只读/403，给出明确提示。

### 6.5 设置

- 账号：名称/头像（`/auth/me` 更新是否可用需确认；WeKnora 有 preferences 接口）。
- 工作区：当前工作区（只读）、成员列表（只读）；不提供切换。
- 通用：语言、主题、haptics、Markdown 渲染器（保留）。
- 默认 Agent（替代默认模型）。
- 关于/版本/服务器地址。
- 移除：默认模型、系统提示、Web 搜索常开、临时会话、消息队列、聊天气泡样式、导出/归档全部、评分、Supabase 反馈（可改自建）。

### 6.6 i18n

- 保留 `i18n/mobile/{app,auth,chat,folder,shared}` 结构；删除 folder 命名空间；新增 `knowledge`、`workspace`。
- 中文文案优先；服务端 `Accept-Language`（WeKnora 前端会带）。
- 时区：服务端 RFC3339 → 本地时间（默认 Asia/Shanghai）展示；不要直接把 UTC 当本地。

### 6.7 入口取舍清单（UI 验收用）

**原则**：

1. 每个可见入口必须对应一个 MVP 可用的 WeKnora 能力；没有对应物就**连路由、组件、i18n key、API service 一起删**，不做 `display:none` 的死按钮。
2. 能力存在但不在 MVP：入口先不显示，阶段 2 再开；不占位、不置灰。
3. 纯本地偏好（语言/主题/haptics/Markdown 渲染器/本地 TTS）可保留，它们不依赖后端。

| 位置     | 入口                                                              | 处理        | 说明                                      |
| -------- | ----------------------------------------------------------------- | ----------- | ----------------------------------------- |
| 登录     | 服务器地址、邮箱密码、登录/登出                                   | 留          | 单工作区                                  |
| 登录     | Google / Microsoft / GitHub / SSO                                 | 删          | MVP 不做 OAuth                            |
| 登录     | MFA 四件套                                                        | 删          | WeKnora 无 MFA                            |
| 会话列表 | 新建、搜索、重命名、删除、置顶                                    | 留          | 对应 `/sessions`                          |
| 会话列表 | 文件夹、归档、归档搜索                                            | 删          | WeKnora 无对应                            |
| 会话列表 | 分享聊天                                                          | 删          | 无对应                                    |
| 会话列表 | 清空全部                                                          | 留/改造     | `DELETE /sessions/batch`                  |
| 会话列表 | 临时会话                                                          | 删          | 无对应                                    |
| 聊天     | 消息列表、输入、发送、停止                                        | 留          | SSE                                       |
| 聊天     | 模型选择                                                          | **换**      | 改为 Agent/KB 范围 sheet                  |
| 聊天     | 模型参数面板                                                      | 删          | 无对应                                    |
| 聊天     | 消息版本/siblings/重新生成/编辑                                   | 删          | 已定不做                                  |
| 聊天     | 图片/文件附件                                                     | 留          | 图片 base64；文件先传 session attachments |
| 聊天     | 知识集合选择                                                      | **换**      | 改为 WeKnora KB 多选                      |
| 聊天     | 语音模式                                                          | 藏          | 录音卡片阶段再开                          |
| 聊天     | 朗读（本地 TTS）                                                  | 可选留      | 本地 `expo-speech`，不依赖后端            |
| 聊天     | 工具调用/MCP 卡片                                                 | 藏          | 阶段 2                                    |
| 聊天     | 引用 `[n]`、建议问题                                              | 留          | references / suggestions                  |
| 设置     | 账号信息                                                          | 只读/待确认 | WeKnora 无自助改名/头像接口时只读         |
| 设置     | 修改密码                                                          | 留          | `/auth/change-password`                   |
| 设置     | 当前工作区、成员列表                                              | 只读        | 单工作区，不切换                          |
| 设置     | 语言、主题、haptics、Markdown 渲染器                              | 留          | 本地偏好                                  |
| 设置     | 默认 Agent                                                        | 留          | 默认 `builtin-smart-reasoning`            |
| 设置     | 默认模型、系统提示、常开 web search、消息队列、临时会话、气泡样式 | 删          | 无对应/已由 Agent 接管                    |
| 设置     | 导出全部、归档全部                                                | 删          | 无对应；单条复制可留                      |
| 设置     | 评分（Rate app）                                                  | 删          | 无 Play 依赖                              |
| 设置     | 意见反馈（Supabase）                                              | 删/改自建   | MVP 不走 Supabase                         |
| 设置     | 关于、版本、服务器地址                                            | 留          | —                                         |
| 知识库   | 列表、新建、编辑、删除、文档、上传、解析、预览、搜索              | 留          | 新模块                                    |
| 知识库   | 分享、FAQ、图谱、Wiki                                             | 藏          | 阶段 2                                    |
| 全局     | 离线 banner                                                       | 留          | —                                         |
| 全局     | Store review                                                      | 删          | 已移除                                    |
| 全局     | Open WebUI 的 models/user settings/app config 预取                | 删          | 换 WeKnora 预取                           |

**验收方式**：M0/M1 每完成一个页面对照本表过一遍——表中标“删”的入口在 UI、路由、i18n、service 四层都必须消失；标“藏”的入口不能出现在 MVP 构建里。

---

## 7. 实施计划（可变层）

### M0 垂直切片（3–5 天）

**目标**：证明“登录 → 会话 → POST SSE → 引用渲染”这条链路。

- 新建 `data-access/weknora` 骨架 + auth/session/chat 三个 service。
- 登录 + 单工作区（直接使用 `active_tenant`）。
- 会话列表（第一页）+ 新建会话。
- 发送一条消息：默认 `builtin-smart-reasoning` → `POST /agent-chat`，SSE 解析 + answer 渲染 + references 渲染。
- 同时验证 `builtin-quick-answer` → `POST /knowledge-chat` 作为对照。
- **前置配置（M0 阻塞项；负责人：项目负责人；开工前完成）**：
  1. `POST /api/v1/models` 建 KnowledgeQA：`{"name":"qwen3.8-flash","type":"KnowledgeQA","source":"remote","parameters":{"provider":"aliyun","base_url":"https://dashscope.aliyuncs.com/compatible-mode/v1","api_key":"<DASHSCOPE_API_KEY>"}}`；
  2. `POST /api/v1/models` 建 Embedding：`{"name":"text-embedding-v4","type":"Embedding","source":"remote","parameters":{"provider":"aliyun","base_url":"https://dashscope.aliyuncs.com/compatible-mode/v1","api_key":"<DASHSCOPE_API_KEY>"}}`；
  3. `PATCH /api/v1/agents/builtin-smart-reasoning` body `{"model_id":"<KnowledgeQA model id>"}`（路由 `internal/router/routes_agent.go:48`；内置更新见 `internal/application/service/custom_agent.go:268-270,360-427`）；
  4. 判据：`GET /api/v1/models` 两类各一条；`GET /api/v1/agents` 的 `builtin-smart-reasoning.config.model_id` 非空。
  - 如果 PATCH 403：用工作区 Owner/Admin 账号；仍失败则创建自定义 smart-reasoning Agent 并绑定 `model_id`（同样依赖第 1 步的模型）。
- 停止按钮：abort + POST stop。
- 断线重连：continue-stream + 清空重放。
- 纯 reducer 单测（event_id/replace/progress/truncated/terminal）。

**验收**：

- 真实 WeKnora 服务（localhost:8080）上，默认 smart-reasoning 的中文问题能流式出字。
- `builtin-smart-reasoning.config.model_id` 为空时，App 给出明确“未绑定模型”提示，而不是发出去后报错。
- 引用 `[n]` 正确，点开有文档名 + chunk 内容。
- 停止后服务端不再生成；重连不出现“半段+重复”。
- 401 过期时自动刷新并重放一次。

### M1 聊天完整（2–3 周）

- 会话列表分页/搜索/重命名/删除/置顶。
- 消息历史翻页、空态/错误态、离线 banner。
- Markdown/代码块/复制、思考折叠、附件（图片/文件）、受保护文件图片。
- 建议问题（suggestions）。
- 删除消息；不做编辑/重发。
- 流式性能：批量 flush、长回答不卡。
- **验收**：与 Web 端对同一会话的内容/引用一致（抽样对比）；含一张带图 PDF 的引用正文/图片能显示，不出现 `resource://` 原文。

### M2 知识库（1.5–2 周）

- KB 列表/新建/编辑/删除；embedding 模型选择与缺失引导。
- 文档列表、上传（file/url/manual）、解析状态轮询、失败原因、重解析/取消/删除、预览。
- KB 内搜索（hybrid-search）。
- **验收**：上传一份 PDF，状态从 pending→completed；问答能引用到该文档；删除文档后引用消失。

### M3 Agent / 范围 / 默认 Agent（1 周）

- Agent 列表 + Agent/KB 范围 sheet；内置/自定义端点规则。
- 会话级范围恢复（`last_request_state`）。
- 默认 Agent = `builtin-smart-reasoning`（含“未绑定模型”引导）。
- **验收**：自定义 Agent + 指定 KB 的问答只引用该 KB；默认 smart-reasoning 在绑定模型后可用；quick-answer 对照正常。

### M4 离线/打磨/发布（1 周）

- 本地库缓存、退出/切换清理、错误映射、i18n、主题、性能。
- Maestro E2E（登录→发送→引用→停止；KB 上传→解析→问答）。
- 正式签名/包名/版本/隐私说明；关闭 expo-updates（自建场景）或配置自有更新服务。
- **验收**：冷启动 < 3s（中端机）；无 Play 依赖；release APK 可安装。

### M5 录音卡片 / ASR（后续）

- 卡片 SDK → App → WeKnora：
  - 方案 A（快）：音频直接 `POST /knowledge-bases/:id/knowledge/file`（KB 开 ASR）。
  - 方案 B（推荐终态）：先转写为带时间戳的 Markdown → `POST /knowledge-bases/:id/knowledge/manual`，保留引用可跳转。
- 语音输入：`POST /sessions/transcriptions`。
- 同步队列/幂等/删除级联；细节另立方案。

**工作量判断**（1 名熟手 RN，不含录音卡片）：M0–M4 约 **6–8 周**；2 人并行可压到 **4–5 周**。这是判断，不是承诺。

---

## 8. 测试策略

### 8.1 单元（必须）

- SSE `splitFrames`：跨 chunk 切帧、`data:` 多行、CRLF、心跳注释、半帧。
- reducer：event_id 追加/替换、progress 撤回、truncated、error 后 complete、stop、replay 清空。
- citations：按文档合并、`<kb/>`→`[n]`、半标签、未知标签、空格清理。
- auth：401 单飞刷新；连续两次刷新都持久化替换 `access_token`+`refresh_token`；并发 401 只发一次 `/auth/refresh`；刷新失败登出；不做 switch tenant。
- continue-stream 404/无事件 → 停止重连并 reload 消息。
- protected file：scheme 识别、代理路径选择、带鉴权 fetch 失败时的占位。
- adapters：时间、引用、错误 envelope。
- 可跑命令：`npx nx test shared-data-access-weknora`（M0 起每个新 lib 都要有 test target）。

### 8.2 契约（必须）

- 用本地 WeKnora 生成 fixtures：login、sessions、messages、KB list、upload、SSE 序列（answer/references/complete/stop/error）。
- 每个 service 的请求/响应映射测试；字段名（`token`/`refreshToken`/`access_token`）单独回归。

### 8.3 E2E（Maestro）

- 登录（单工作区）→ 会话列表 → 新建 → 发送 → 引用 → 停止。
- KB：新建（选 embedding）→ 上传 → 状态轮询 → 问答引用。
- 断网/恢复：continue-stream 不重复。

### 8.4 性能

- 1000 字回答流式：帧率、内存、输入框可交互。
- 100 条会话/100 篇文档列表滚动。
- 冷启动/切工作区耗时。

---

## 9. 构建与发布

### 9.1 环境（本机已具备）

- JDK 21：`D:\software\jdk-21.0.12.1+1`
- Android SDK：`D:/Android/Sdk`（platform 36 / build-tools 36 / NDK 27.0.12077973 / cmake 3.22.1）
- Node 24：`C:\Users\18758\AppData\Roaming\fnm\node-versions\v24.21.0\installation`
- Gradle 9.3.1（wrapper 改 Tencent 镜像）
- Maven：把当前 `apps/mobile/android/aliyun.init.gradle` 移到 `apps/mobile/tools/gradle/aliyun.init.gradle` 并提交（受版本控制；`android/` 被 `.gitignore:8` 忽略且 `prebuild --clean` 会删掉）
- 构建命令：
  ```bash
  cd apps/mobile
  test -f tools/gradle/aliyun.init.gradle
  npx expo prebuild -p android --clean --no-install
  cd android && ./gradlew assembleRelease -I ../tools/gradle/aliyun.init.gradle
  ```

### 9.2 配置

- `EXPO_PUBLIC_APP_NAME/SLUG/SCHEME/OWNER/APP_ID/PROJECT_ID/APP_ENV`。
- 包名：`com.weknora.mobile`（已定；与 Open MobileUI 区分，避免签名/升级冲突）。
- Android 单端：本期不构建 iOS。
- 移除/关闭：`expo-updates`（自建无更新服务时）、Supabase、`expo-store-review`。
- 新增依赖：`expo-secure-store`（原生模块；需重新 `prebuild` + 重装 dev client）；SSE 优先 SDK 内置 `expo/fetch`（零新依赖），Stream/ReadableStream 不可用再评估 `react-native-sse`，二者都封在 `SseTransport` 后。
- Sentry 可选；DSN 为空时确保不崩（当前已在 `_layout.tsx` 初始化，建议加 guard）。
- 正式版：生成 release keystore，`signingConfig` 替换 debug；版本号/versionCode 策略。

### 9.3 发布

- 本期只交付 Android（APK/AAB）；iOS 不做（需要 macOS/Xcode，后续单独立项）。
- 隐私：录音阶段再补麦克风/蓝牙权限说明；MVP 只网络/相册/文件。
- 自建服务器：默认允许 HTTP；HTTPS 自签证书需额外信任策略。

### 9.4 回滚与成本边界

- 回滚点：保留 `v1.19.1` tag 与上一版 APK；服务端配置（新建模型、Agent 绑定、KB）可逆；本地库可整库删除。
- 功能开关：用 `EXPO_PUBLIC_FEATURE_*` 控制 KB/自定义 Agent 入口；出问题先关入口，不整包回滚。
- 成本：M0 记录单次问答 token/首字延迟；上传单文件上限 50MB、移动网络重试上限 3 次；按百炼/DeepSeek 实际账单核对，不在计划里编单价。

---

## 10. 风险与待决策

### 10.1 风险

| 风险                    | 影响                                              | 对策                                                                                                       |
| ----------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| RN 的 POST SSE 流式支持 | 阻塞 M0                                           | 先做 1 天 spike：`expo/fetch` ReadableStream / `react-native-sse` / XHR onprogress；抽 `SseTransport` 接口 |
| 事件量大导致掉帧        | 长回答卡顿                                        | 批量 flush、流式消息独立渲染、Markdown 防抖、FlatList                                                      |
| 引用/半标签处理错误     | 回答里露出 `<kb ...>`                             | 移植旧移动端 `renderCitations` + 单测                                                                      |
| 认证字段命名不一致      | 登录/刷新随机 401                                 | 契约测试钉死 `token`/`refreshToken`/`access_token`                                                         |
| 单工作区缓存串数据      | 登录/登出脏读                                     | generation + 登录/登出清 Query/本地库/SecureStore                                                          |
| KB 缺 embedding 模型    | 无法建库                                          | UI 明确引导；M2 前置检查                                                                                   |
| 内置 Agent 端点/模型错  | smart-reasoning 报 `chat model is not configured` | 启动检查 `config.model_id`；端点规则单测；未绑定时阻塞发送                                                 |
| Open MobileUI 测试极薄  | 回归无保护                                        | 新增 reducer/citations/auth 测试；E2E                                                                      |
| 服务端版本漂移          | 字段/事件变化                                     | 钉 0.9.x；契约测试；升级前跑 fixtures                                                                      |
| 本地库旧 schema         | 启动崩溃/脏数据                                   | 新库从 version 1 开始；不迁移 Open WebUI schema                                                            |
| 回滚无开关/本地库不可逆 | 出问题只能整包回退                                | 保留 tag/上一版 APK；新库可整库删除；功能 flag 控入口（§9.4）                                              |
| 成本/流量失控           | 长上下文/大文件重试烧钱                           | M0 记录 token/延迟；上传上限 50MB + 重试 3 次（§9.4）                                                      |

### 10.2 待决策（剩余项）

1. **目标 WeKnora 版本/部署**：只支持 0.9.x 自建，还是要兼容后续版本？
2. **登录方式**：MVP 只做邮箱密码？OIDC/SSO 是否必须？
3. **KB 拓扑**：每个用户一个默认 KB，还是团队共享 KB？谁有建库权限？
4. **离线**：只读缓存够不够？是否需要离线排队发送？
5. **录音卡片**：接口按“音频入库”还是“转写 Markdown 入库”定？时间点？
6. **自定义 Agent 是否首发支持**：先只做两个内置 Agent（quick-answer + smart-reasoning），还是同时开放自定义 Agent 选择？

> 原“smart-reasoning 的 model_id 由谁绑定”已转为 M0 执行项，见 §7 M0 前置配置，不再作为待决策。

---

## 附录 A：端点速查

```
POST   /api/v1/auth/login              {email,password}
POST   /api/v1/auth/refresh            {refreshToken}
GET    /api/v1/auth/me
GET    /api/v1/auth/config
POST   /api/v1/auth/logout

GET    /api/v1/sessions?page&page_size&keyword&kind
POST   /api/v1/sessions                {title?}
PUT    /api/v1/sessions/:id            {title}
DELETE /api/v1/sessions/:id
POST   /api/v1/sessions/:id/pin
DELETE /api/v1/sessions/:id/pin
POST   /api/v1/sessions/:id/generate_title {messages}
GET    /api/v1/messages/:session_id/load?limit&before_time
DELETE /api/v1/messages/:session_id/:id
POST   /api/v1/knowledge-chat/:session_id
POST   /api/v1/agent-chat/:session_id
GET    /api/v1/sessions/continue-stream/:session_id?message_id
POST   /api/v1/sessions/:session_id/stop {message_id}
POST   /api/v1/sessions/:session_id/attachments
GET    /api/v1/sessions/:id/attachments
DELETE /api/v1/sessions/:id/attachments/:attachment_id
GET    /api/v1/sessions/:id/messages/:message_id/suggestions
POST   /api/v1/sessions/:id/messages/:message_id/suggestions
POST   /api/v1/sessions/transcriptions (multipart)

GET    /api/v1/knowledge-bases
POST   /api/v1/knowledge-bases         {name,embedding_model_id,...}
GET    /api/v1/knowledge-bases/:id
PUT    /api/v1/knowledge-bases/:id
DELETE /api/v1/knowledge-bases/:id
GET    /api/v1/knowledge-bases/:id/knowledge?page&page_size&keyword&parse_status
POST   /api/v1/knowledge-bases/:id/knowledge/file
POST   /api/v1/knowledge-bases/:id/knowledge/url
POST   /api/v1/knowledge-bases/:id/knowledge/manual
GET    /api/v1/knowledge/:id
GET    /api/v1/knowledge/:id/stages
POST   /api/v1/knowledge/:id/reparse
POST   /api/v1/knowledge/:id/cancel-parse
DELETE /api/v1/knowledge/:id
GET    /api/v1/knowledge/:id/preview
GET    /api/v1/knowledge/:id/download
POST   /api/v1/knowledge-search
POST   /api/v1/knowledge-bases/:id/hybrid-search

GET    /api/v1/agents
GET    /api/v1/agents/:id
GET    /api/v1/models
GET    /api/v1/tenants/current
```

## 附录 B：文件级改动清单（MVP）

**删除**

- `libs/shared/data-access/websocket/**`
- `libs/shared/data-access/api/src/lib/{ai-models,app-configuration,audio,auth,chats,files,folders,groups,knowledge,mfa,retrieval,supabase,tasks,tools,users}/**`
- `libs/shared/data-access/chat-sync/**`（替换为 weknora 的轻量 sync）
- `libs/mobile/folder/**`
- `libs/mobile/chat/features/{archived-chat-item,archived-chats-filters-sheet,archived-chats-list,search-archived-chats,share-chat-modal,message-version-controls,use-manage-messages-siblings}/**`
- `apps/mobile/app/(auth)/mfa-*.tsx`
- `apps/mobile/app/(main)/chat/{archived-chats,search-archived-chats}.tsx`
- `apps/mobile/app/(main)/folder/**`
- `libs/shared/utils/supabase-service/**`（或改成自建反馈）

**新增**

- `libs/shared/data-access/weknora/**`（models/api/sse/adapters/local-db）
- `libs/mobile/knowledge/**`
- `libs/mobile/chat/features/agent-scope-sheet/**`
- `libs/mobile/shared/features/workspace-switcher/**`
- `libs/shared/domain/**`（可选，放共享类型）

**改造**

- `apps/mobile/app/_layout.tsx`：去掉 Open WebUI 初始化；加 auth 初始化/主题/i18n。
- `apps/mobile/app/(main)/_layout.tsx`：启动预取改为 sessions/agents/kbs；去掉 socket。
- `apps/mobile/app/(main)/chat/[id].tsx`：数据源换 WeKnora；Agent/KB 入口。
- `apps/mobile/app/(main)/chat/create.tsx`、`list.tsx`：会话 API 换 WeKnora。
- `apps/mobile/app/(main)/settings.tsx`：见 §6.4。
- `apps/mobile/app/(auth)/sign-in.tsx`：邮箱密码 + 服务器地址；单工作区（直接使用 `active_tenant`，不渲染切换）。
- `libs/mobile/chat/features/chat/**`：保留 JSX；hooks 换 WeKnora。
- `libs/mobile/chat/features/{use-send-message,use-create-new-chat,use-citations,source-citation-modal,follow-ups-list,attach-knowledge-sheet,use-delete-message}/**`。
- `libs/shared/data-access/api-client/**`：baseURL/token/refresh/tenant/error。
- `libs/shared/data-access/storage/**`：token 移 SecureStore；保留偏好。
- `libs/shared/data-access/local-db/**`：新 schema/migrations。
- `libs/shared/features/use-init-requests/**`：新预取集合。
- `i18n/mobile/**`：新增 knowledge/workspace；删 folder。

## 附录 C：SSE 事件 → UI 状态

| 事件                      | UI                                                  | 缓存                     |
| ------------------------- | --------------------------------------------------- | ------------------------ |
| `answer`                  | 追加/覆盖回答段                                     | 更新占位消息 content     |
| `thinking`                | 折叠“思考中”                                        | 更新 thinking 段         |
| `progress`                | 进度行（可撤回）                                    | 覆盖对应段               |
| `references`              | 引用列表/`[n]`                                      | 更新消息 references      |
| `agent_query`             | 无                                                  | 记录 assistantMessageId  |
| `complete`                | 结束、显示操作                                      | done=true；刷新会话/消息 |
| `stop`                    | 显示“已停止”                                        | done=true，保留内容      |
| `error`                   | 错误卡片/重试                                       | error 字段；保留         |
| `heartbeat`               | 无                                                  | 重置 idle                |
| `tool_call`/`tool_result` | `tool_result` 在 M0 生成引用卡片；其余阶段 2 时间线 | 更新消息 references      |
| `work_*`                  | 阶段 2                                              | 阶段 2                   |

---

## 11. 下一步（评审通过后）

1. 建 fork 仓库，打 `v1.19.1` 基线；重放构建补丁（去 store-review、Supabase guard）。
2. 做 M0 的 SSE spike（1 天内出结论：`expo/fetch` 还是 XHR/`react-native-sse`）。
3. 落 `data-access/weknora` 的 auth/session/chat + reducer 单测。
4. 用本地 WeKnora（localhost:8080）跑通第一条流式问答 + 引用。
5. M0 验收后再开 M1/M2，避免一次性大改。

---

## 12. 实施记录（2026-11-18，M0 垂直切片）

已完成：

- WeKnora dev 模型配置：`qwen3.8-flash`（KnowledgeQA）、`text-embedding-v4`（Embedding）、`qwen3-rerank`（Rerank）；`builtin-smart-reasoning` 与 `builtin-quick-answer` 均已绑定 chat model，smart-reasoning 另绑 rerank。
- 新库 `libs/shared/data-access/weknora`：SecureStore token、401 单飞刷新、sessions/messages/agents、POST SSE + `continue-stream` 重放、纯 reducer、引用格式化与单测（21 条）。
- 登录/会话列表/新建会话/聊天/设置五个 M0 页面已接新数据层；默认 Agent 为 `builtin-smart-reasoning`，未绑定模型时在输入区上方提示。
- 构建：`expo export` 成功；release APK 已产出（`com.weknora.mobile`，debug keystore 签名，仅 M0 测试）。

真机已验证（Xiaomi 2407FRK8EC / Android 16）：

- USB + `adb reverse tcp:8080 tcp:8080` 下登录成功；会话列表正常。
- 新会话发送 `What is the M0 color code?` 能流式出字，正文出现内联 `[1]`，底部出现 `[1] M0 颜色代号` 引用卡片；点卡片弹出文档内容。
- 引用来自 `search_knowledge` 的 `search_results`（不是 `references` 事件）；`read_document` 也已覆盖。
- 停止按钮可用；启动时服务端不可达会在约 6s 后落到登录页，不再卡 splash。

已知限制：

- M0 页面是新写的精简版，尚未把 Open MobileUI 的 Chat/ChatList 完整 JSX 接过来；M1 再做 UI 对齐。
- 复杂问题可能触发 `spawn_agent`/`wait_agent` 协作链，服务端会长时间不返回最终 answer；M0 的简单知识问答不受影响，M1 需要展示 progress/协作状态或限制该 Agent 的协作工具。
- 历史消息里 agent 的 `knowledge_references` 为空；M1 已从 `agent_steps.tool_calls[].result.data` 回填（`extractMessageReferences`），实时流与历史消息都能显示引用。
- 当前测试通过 `adb reverse` 走 USB；手机直接用局域网时服务器地址要填 PC 当前 IP（本轮为 `192.168.1.63:8080`）。

---

## 13. M1 切片 1（2026-11-18）

已完成：

- **历史引用回填**：新增 `references.ts`，从 `agent_steps.tool_calls[].result.data` 还原 `search_knowledge`/`read_document` 引用；聊天页历史消息现在也有 `[n]` 与引用卡片。
- **流式过程状态**：`tool_call` →“正在调用工具…”，`collaboration_status` →“子任务运行中…”，`progress` 显示在回答下方；复杂问题不再完全空白。
- **会话列表**：分页加载、关键词搜索、长按置顶/取消置顶/重命名/删除。
- **消息复制**：回答下方“复制”，写入系统剪贴板并提示。
- 单测 24 条全绿；release APK 构建成功。

真机已验证（M1 切片 2，Xiaomi 2407FRK8EC / Android 16）：

- 历史消息：打开旧会话能看到正文内联 `[1]`、底部 `[1] M0 颜色代号` 卡片，点开有文档正文。
- 会话列表：搜索 `M0` 过滤正常；长按置顶/取消置顶、重命名、删除入口正常；测试会话已改为 `[置顶] M0 Renamed`。
- 复制：回答下方“复制”可用。
- 引用详情与会话操作已从 RN `Modal` 改为 `AppBottomSheet`；`UIManagerHelper` soft exception 计数为 0。

真机已验证（M1 切片 3）：

- 新建 `Pagination Test` 会话（52 条消息）；首屏取最新 50 条，顶部出现“加载更早”，点击后补回 `hi 1` 且按钮消失。
- 长按消息弹出删除确认；确认后该条从列表移除，服务端删除成功。
- 整个过程 `UIManagerHelper` soft exception 计数为 0。

真机已验证（M1 切片 4）：

- 聊天页 header 显示 Agent 名称与下拉箭头，右侧数据库图标打开 `Agent + 知识库` 面板。
- 选择 `快速问答` + `M0 测试库` 后 header 变为“快速问答”；发送 `What is the M0 color code?` 走 `/knowledge-chat`，回答出现「蓝色海豚」、内联 `[1]` 与引用卡片。
- 长会话（《论海》等长回答）下输入框不再被挤出屏幕：去掉 `ScreenWrapper isKeyboardAvoiding`（它把内容放进 ScrollView 导致高度不受限），FlatList 加 `flex:1`。
- `UIManagerHelper` soft exception 仍为 0。

真机已验证（M1 切片 5）：

- 发送 `Use spawn_agent ...` 后，助手气泡内出现子任务卡片 `sea_essay`，状态从“运行中”→“已完成”，并显示任务 progress（如正在调用 `search_knowledge`）。
- 子任务完成后，父回答继续流式输出；最终 512 词文章完整显示，`UIManagerHelper` 为 0。

未做（下一刀）：

- 完整 Open MobileUI Chat/ChatList JSX 移植。
- 协作任务目前只展示任务行，不展开子任务的完整对话/工具调用细节。

---

## 14. M2 切片 1（2026-11-18）

已完成：

- 聊天列表右上角数据库图标进入知识库管理；`knowledge/list` 支持列表/新建/删除，`knowledge/[id]` 支持文档列表、手动文本、URL 导入、文件上传入口、解析状态轮询、重解析/删除/取消解析。
- 新建 KB 时只显示 `type=Embedding` 的模型（服务端忽略 `?type=`，客户端已过滤），避免把 chat 模型当 embedding 选。
- 根导航修复：`index.tsx` 用 `useRootNavigationState()` 等导航 key 就绪后再 `reset`，避免新路由加载慢时卡 splash。

真机已验证：

- 从聊天列表进入知识库，看到 `M0 测试库`。
- 新建 `M1 Test KB` 成功（embedding 只显示 `text-embedding-v4`）。
- 进入 `M1 Test KB`，手动添加 `M1 Manual Doc`，状态到“已完成”，`M1 Manual Doc.md` 出现在列表。
- `UIManagerHelper` 为 0。

待验证/未做：

- 文件选择器上传、URL 导入、重解析/删除/取消解析的真机回归。
- KB 编辑/置顶、文档预览、KB 内搜索（hybrid-search）。

### M2 切片 2（2026-11-18）

- **文件上传修复**：真机报 `Unsupported FormDataPart implementation`；根因是 Expo 的全局 fetch（winter fetch）不接受 RN 的 `{uri,name,type}` FormDataPart。改为 `expo-file-system` 的 `File`（实现 Blob），`form.append('file', new File(asset.uri), asset.name)`。代码已构建，**待重新插回手机回归**。
- **KB 编辑/删除**：详情页更多菜单支持编辑名称/描述、删除知识库；删除后返回列表。
- **URL 导入**：服务端用 `https://example.com` 已成功创建 `URL test` 并完成解析；App 的 URL 表单在 adb 输入时漏掉域名点号，未完成端到端回归。
- 当前 release APK 构建成功；因手机 USB 断开，未安装。

清理项：`M1 Test KB` / `M1 Manual Doc` / `URL test` / `M0 测试库` 都是 dev 验证数据。

### M2 切片 3（2026-11-18）

真机已验证：

- **文件上传成功**：系统选择器选 `m2-upload-test.md`，上传后列表出现并到“已完成”。
- **KB 编辑成功**：`M1 Test KB` 改为 `M1 Test KB Edited`，header 与列表同步。
- **KB 删除成功**：确认后返回列表，`M1 Test KB` 消失，只剩 `M0 测试库`。
- **重解析**：长按 `m2-upload-test.md` → 重解析，无报错，状态仍为已完成。
- `UIManagerHelper` 为 0。

修复/待复测：

- 文档删除服务端已成功，但列表在删除后立即刷新会读到旧数据；已加 `setQueryData` 乐观移除。修复包已构建，**该条待复测**。
- App 内 URL 表单仍未端到端；服务端 URL 导入已验证。
- 取消解析、KB 置顶、文档预览未做。

### M2 切片 4（2026-11-18）

- **KB 内搜索**：详情页新增搜索框，调用 `POST /knowledge-bases/:id/hybrid-search`（`query_text`）；结果展示标题、语义/关键词、score、chunk 正文；有“清除”回到文档列表。
- 真机在 `M0 测试库` 搜 `M0`，返回 `M0 颜色代号`，`语义 · 1.000`，正文正确；`UIManagerHelper` 为 0。

清理项：`M1 Test KB` 已删；`M0 测试库` 保留用于引用验证。

### M2 切片 5（2026-11-18）

- **KB 置顶**：列表长按置顶/取消置顶，标题显示 `[置顶]`；真机验证 `M0 测试库` 置顶成功。
- **文档预览**：点击文档拉 `/knowledge/:id/preview`（鉴权 + base64），文字/图片用 WebView 展示；真机打开 `M0 颜色代号` 看到 Markdown 正文。PDF 暂只提示不支持内嵌。
- **文档删除 UI 修复复测**：临时 `Delete Me` 文档删除后行立即消失（`setQueryData` 乐观移除 + 1.2s 后刷新），服务端也已删除。
- `UIManagerHelper` 为 0；`UiAutomation` 的 FATAL 来自 uiautomator 工具进程，不是 App。

清理项：`Delete Me` 已删；`M0 测试库` 保留用于引用验证。

### M2/M3 收口（2026-11-18）

- 会话 KB 范围写入 MMKV（`weknoraKbScopes`），重新进会话恢复；KB 列表加载后过滤已删除的 ID，避免把失效 KB 传给 Agent。
- 设置页新增“知识库管理”入口。
- 当前 release APK：`weknora-mobile-mvp_76ae9212.apk`。

当前可用范围：登录/会话/流式问答/引用/协作任务卡片/停止与重连/历史引用/会话搜索置顶重命名删除/知识库列表新建编辑删除置顶/文件上传手动文本 URL 导入/解析轮询/重解析删除/预览/KB 内搜索。

未收口：录音卡片与 ASR 入库、完整 Open MobileUI Chat/ChatList 视觉移植、PDF 内嵌预览、正式 release keystore、iOS。

### 首页改为新会话页（2026-11-18）

- 启动/登录后不再落在会话列表，而是 `chat/create` 新会话页；返回才到列表。
- `create` 页输入问题后按需 `POST /sessions`，再 `replace` 到 `chat/[id]`，用 `initialQuery` 参数自动发送一次；不输入不会产生空会话。
- `ChatScreenParams` 增加 `initialQuery`；聊天页用 `initialQuerySentRef` 防重复发送。
- 真机验证：启动显示“新会话/问点什么”；输入 `What is the M0 color code?` 后自动创建会话、流式回答并出现 `[1]` 引用；`UIManagerHelper` 为 0。
- 当前 APK：`weknora-mobile-home-chat_5627cbfd.apk`。

### 底部 Tab 与导航收口（2026-11-18）

- 采纳“先做问答 + 知识库两个真实 Tab、录音后续再加”的方案。
- `(main)/(tabs)` 两个 Tab：问答（新会话页，header 历史入口）、知识库（列表）。
- 聊天详情、KB 详情、设置放在 Tab 外的 Stack，Tab 栏不会压住输入框/引用弹层。
- 首页 reset 目标改为 `(tabs)/chat`；历史列表 header 增加 `strokeLeft`，`router.replace('/chat')` 返回问答 Tab，修复点历史后无法返回的死胡同。
- 新会话 header 右上角数据库图标选择知识库；选中范围写入 `weknoraKbScopes`，聊天页按 session 恢复。
- 快速问答已从 Agent 列表过滤（内置 `builtin-quick-answer` 与 `agent_mode=quick-answer` 的自定义 Agent 都不显示），默认/回退为智能推理。
- 顶部留白：Tab 页 `ScreenWrapper` 改用 `edges:['bottom']`/`[]`，由 `AppHeader` 的 `mt-safe` 承担状态栏，避免双重 safe-area。
- 输入框：放弃不生效的 KeyboardAvoidingView，改为监听 `keyboardDidShow/Hide`，给内容加 `paddingBottom: keyboardHeight`；Tab 开启 `tabBarHideOnKeyboard`。真机上“问点什么”被整体推上去、输入框可见，不再从中间被挡。
- 当前 APK：`weknora-mobile-tabs_c31f29e4.apk`。
