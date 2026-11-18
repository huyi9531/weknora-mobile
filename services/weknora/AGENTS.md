# 项目协作规范

## 项目概述

WeKnora（维娜拉）是腾讯开源的企业级知识管理框架：RAG 问答、ReAct Agent、自动 Wiki 共享同一套知识库。Go 1.26 后端（Gin + GORM）、Vue 3 + TypeScript 前端、Python `docreader` 文档解析服务（gRPC）。

## 项目结构与模块组织

- `cmd/server/` 主服务入口（`main.go` → `bootstrap.go` → `listen.go`；`shutdown_test.go` 覆盖优雅退出）
- `cmd/desktop`、`cmd/download`、`cmd/milvus-migrate` 其他二进制
- `internal/handler/` HTTP 层，按资源一文件；`internal/router/` 路由注册 + RBAC 守卫，按域拆成 `routes_*.go`
- `internal/application/` 业务层：`service/`（最厚）、`repository/`、`access/`（RBAC）、`attachment/`
- `internal/agent/` ReAct 引擎、工具注册、技能；`internal/application/service/chat_pipeline/` 检索与生成流水线（事件驱动，每个插件响应一种 EventType）
- `internal/models/` 模型抽象：`providers/`（厂商定义）、`catalog/`（能力目录，按正则匹配厂商特性）、`api/`（各协议客户端）
- `internal/types/` 是跨层共享契约；改这里等于改公共接口
- `internal/sandbox/`、`internal/mcp/`、`internal/mcpserver/`、`internal/im/`、`internal/datasource/`
- `docreader/` 独立的 Python gRPC 服务（版式分析 / OCR / 分块），不在 Go module 内
- `frontend/src/` Vue 3：`views/`（页面）、`components/`、`api/`、`i18n/locales/`、`types/`
- `third_party/anydoc-go/` 有**独立 `go.mod`**，不在根 module 内——改它要在对应目录跑 go 命令
- 本目录是 WeKnora 的**运行必需子集**：不包含 `cli/`、`client/`、`mcp-server/`、`packages/`、`miniprogram/` 和 `website-docs/` 的站点构建/图片/视频；只保留 `website-docs/embed.go` 与编号 Markdown（服务端内置产品文档）
- 导入来源与版本见 [UPSTREAM.md](UPSTREAM.md)；不要把它当成 Tencent 上游完整镜像

## 构建、测试与开发命令

| 命令 | 用途 |
|---|---|
| `go build ./cmd/server` | 编译主服务（首次会下载全部依赖，见「最短验证闭环」） |
| `make build` | 同上，输出 `./WeKnora` |
| `make build-anydoc` | 先编 Rust 静态库再带 `-tags anydoc` 构建，启用进程内 Office 解析 |
| `make build-lite` | 前端先 `npm ci && npm run build` 再打进 `web/`，产出零依赖 Lite 二进制 |
| `make test` | `bash scripts/docker-entrypoint_test.sh` + `go test -v ./...` |
| `go test ./internal/<包> -count=1` | 定向测试；Windows Git Bash 请改用 `./scripts/test-go.sh ./internal/<包> -count=1` |
| `make lint` | `golangci-lint run`（配置 `.golangci.yml`） |
| `make fmt` | `go fmt ./...`，**格式化整个仓库**，会改出大量无关 diff |
| `make docs` | swag 重新生成 `docs/swagger.{json,yaml}` 与 `docs/docs.go`（需先 `make install-swagger`） |
| `make model-catalog-generate` | 重新生成 `internal/models/catalog/data/models.generated.json` |
| `make migrate-create name=xxx` | 新建一对版本化迁移文件 |
| `make dev-start` / `dev-app` / `dev-frontend` | 本地开发三件套（基础设施 / 后端热重载 / 前端热更新） |
| `cd frontend && npm run type-check` | `vue-tsc --build` 类型检查（先 `npm install`/`npm ci`；本机实测 exit 0） |
| `cd frontend && npm test` | `tsx --test` 跑 `*.test.ts` |

## 常见改动怎么做

**新增模型厂商**
1. `internal/models/providers/<name>.go` 实现 `newXxxProvider() *Definition`（参考同目录 `aliyun.go`、`volcengine.go`）
2. 在 `internal/models/providers/builtin.go` 的 `Builtins()` 数组里**加一行**——不注册就不会出现在厂商列表
3. 如需能力元数据，跑 `make model-catalog-generate` 重新生成目录
4. 补 `providers_test.go` 风格的校验

**新增 REST API**
1. `internal/handler/<资源>.go` 写 handler，**必须带 `@x-agent` 与 `@x-agent-hint` swagger 注解**（格式见 `internal/handler/automation.go`），否则 Agent 工具面看不到这个端点
2. 在 `internal/router/routes_<域>.go` 注册，按现有模式挂**三层守卫**：`g.apiKeyGroup(...)` + 角色（`g.Viewer()` / `g.Admin()` / `g.Contributor()`）+ 资源范围（`g.KBAccessRead("id")` / `g.KBAccessWrite("id")`）
3. `make docs` 重生成 swagger；`docs/swagger_contract_test.go` 会校验契约
4. 同名 `_test.go` 加测试

**新增数据库迁移**
- 在 `migrations/versioned/` 加一对 `NNNNNN_<name>.up.sql` / `.down.sql`，序号递增（当前已到 137 组）
- **只增不改**：已合并的迁移文件不许编辑，回滚靠 down 文件
- 迁移由 `AUTO_MIGRATE=true` 在启动时自动执行

**改检索/问答行为**
- 流水线在 `internal/application/service/chat_pipeline/`，每个插件实现 `ActivationEvents()` + `OnEvent()`
- 新增阶段要同时注册到 EventManager，否则不触发

**改前端页面**
- 页面放 `frontend/src/views/<域>/`，路由在 `frontend/src/router/`
- 文案进 `frontend/src/i18n/locales/*.ts`，改完跑 `npm run check-i18n`（键不一致会挂）
- 组件测试与被测文件同目录，`*.test.ts`

## 禁区

- `docs/docs.go`、`docs/swagger.json`、`docs/swagger.yaml` 由 `make docs` 生成（文件头写着 `DO NOT EDIT`）
- `internal/models/catalog/data/models.generated.json` 由 `make model-catalog-generate` 生成
- `migrations/versioned/` 已合并的迁移文件不许改
- `frontend/dist/` 不入库（`.gitignore` 有 `/dist/`），别提交构建产物
- `.env` 是本地文件（已 gitignore）；模板只改 `.env.example`
- `frontend/node_modules`、`frontend/dist`、根目录 `server`/`server.exe` 构建产物不入库

## Agent 自主决策与复用约定

- **默认选型**：先用仓库已有的 provider / handler 模式 / `internal/types` 里的现成类型，不新造抽象；相似能力优先复用 `internal/models/providers` 与 `chat_pipeline` 插件机制
- **目录落点**：业务逻辑进 `internal/application/service/`，HTTP 进 `internal/handler/`，跨层契约进 `internal/types/`；不要在 handler 里写业务逻辑
- **授权边界**：拿不准默认选最低成本可复用方案；缺凭证、不可逆操作（push / 删库 / 发版 / 扣费 / 改已合并迁移）停下找人，其余直接定、不问人
- 接任务先补齐五件套（背景、交付物、不做边界、约束、验收）；「优化下 / 完善下」先翻译成可测量标准再开工

## 最短验证闭环

**Go 改动**：`go build ./cmd/server` 先过编译；目标包测试用 `./scripts/test-go.sh <包> -count=1`。

> **Windows 测试 DLL 顺序**：直接 `go test` 会先加载 Git 自带的 `libstdc++-6.dll`，与 cgo 实际使用的 WinLibs 运行时不一致，导致 `gojieba` 在包初始化时崩溃（`Exception 0xc0000005`）。`scripts/test-go.sh` 会把当前 `gcc` 所在目录放到 `PATH` 最前；已验证 `docs`、`internal/router`、`internal/types` 通过。

> **首次构建会跑 15 分钟以上**（数千个依赖下载 + 全量编译），超时不代表失败。依赖缓存后增量编译是秒级。别用 `make test`（会跑 2000+ 测试文件）当验证手段。

**本机拉依赖要显式 `GOPROXY=https://goproxy.cn,direct`**：默认的 `proxy.golang.org` 在这里会静默 stall（`go: downloading …` 之后长时间无新输出、模块缓存不涨、进程 CPU 接近 0），不是编译慢。

**本机缺的工具**：`swag`、`golangci-lint`、`rustc`/`cargo` 都未安装，所以 `make docs` / `make lint` / `make build-anydoc` 在本机跑会直接失败，先装工具再判断是不是代码问题（`python3` 可用，3.12）。

**本机（Windows）编译要先备好 cgo 工具链**：`internal/container/container.go` 直接 import 了 `sqlite-vec-go-bindings/cgo` 和 `duckdb-go/v2`，`CGO_ENABLED=0` 时会报 `build constraints exclude all Go files`。需要：

1. mingw-w64 gcc（本机用 `winget install BrechtSanders.WinLibs.POSIX.UCRT`，落在 `%LOCALAPPDATA%\Microsoft\WinGet\Packages\BrechtSanders.WinLibs.POSIX.UCRT_*\mingw64\bin`，注意 winget 不写 PATH）；
2. sqlite 头/静态库：sqlite-vec 的 `#include "sqlite3.h"` 没有自带的，要下载 amalgamation，`gcc -c sqlite3.c && ar rcs libsqlite3.a`，把 `sqlite3.h` 放进 mingw `include/`、`libsqlite3.a` 放进 mingw `lib/`；
3. 跑构建/启动时显式 `CGO_ENABLED=1 CGO_LDFLAGS=-lsqlite3`（`scripts/dev.sh` 会覆盖 `CGO_CFLAGS`，所以头文件必须进编译器默认 include 路径，不要指望用 `CGO_CFLAGS=-I` 传）。

**本机启动后端还要 `DUCKDB_SKIP_EXTENSION_LOAD=1`**：`NewDuckDB()` 启动时对 `extensions.duckdb.org` 跑 `INSTALL spatial/excel`，国内网络会**无超时挂死**（表现为日志停在 `Register postgres retrieve engine success`、8080 不监听，进程空闲但有一条到 Cloudflare 的外连）。跳过只影响 xlsx/xls 的 DuckDB 解析路径。

**本地开发环境（`make dev-start` / `dev-app`）的默认行为**，不读脚本容易踩：

- `dev-start` 默认带 `--profile langfuse`（5 个容器）；不需要就 `make dev-start DEV_ARGS=--no-langfuse`。
- dev 容器名带 `-dev`、数据卷是 `*_dev`（如 `weknora_postgres-data-dev`），与 `docker-compose.yml` 那套（`WeKnora-postgres` 等）**不是同一份数据**，切换模式后库里是空的，要重新注册账号。
- `dev.sh app` 会把 `DB_HOST` / `REDIS_ADDR` / `DOCREADER_ADDR` / `NEO4J_URI` 强制改写成 `127.0.0.1`（除非设了 `DEV_REMOTE_HOST`），并把 `LOCAL_STORAGE_BASE_DIR` 默认落到仓库内 `.local-data/files`。
- `.env.example` 里 Langfuse 的占位 key 会让上报**自动启用**；没起 langfuse 栈时会刷上报错误，本机跑加 `LANGFUSE_ENABLED=false`。

**Air 热重载在本机不可用**：`.air.toml` 的 `cmd` 用了 POSIX `$(...)`，Windows 上 air 直接报 `CMD will not recognize non .exe file for execution`。`make dev-app` 会把 air 当首选，在 Windows 上要么改 `.air.toml`（改 `cmd`/`bin` 为 `.exe`），要么临时用不含 `%GOPATH%\bin` 的 PATH 跑 `./scripts/dev.sh app` 走 `go run` 分支。

**前端改动**：`npm run type-check`（本机实测 exit 0）。

**只改文档/YAML**：无需构建。

## 任务执行与报告约定

- 复杂任务先定位根因或明确方案再拆步实施；≤3 文件的局部改动直接改并验证
- 步骤 ≥3 用 todo 跟踪，一次一个 in_progress，做完立即标 completed
- 交付用通俗语言报告：改了什么、验证结果、对使用者的影响

## 编码风格与命名约定

- Go：`gofmt`；文件 `snake_case.go`，handler 方法 `PascalCase`；测试与被测文件同目录同名 + `_test.go`
- 错误：用 `internal/errors` 的 `errors.NewBadRequestError` 等构造，`c.Error(...)` 交给中间件统一输出，不要自己 `c.JSON` 错误体
- 日志：用 `internal/logger` 的 `logger.Infof/Errorf`，敏感字段过 `secutils.SanitizeForLog`
- Vue：组件 `PascalCase.vue`，组合式 API + `<script setup>`
- 中文注释与中文 i18n 并存，跟随所在文件的既有语言

## 测试指南

- Go：`*_test.go` 与源码同目录，全仓约 2000 个测试文件；用 `-count=1` 禁用缓存
- 前端：`tsx --test`，测试文件与被测文件同目录
- CI（`.github/workflows/app.yml`）依次跑：`go mod download` → entrypoint 权限测试 → 第三方声明校验 → gofmt 检查 → model catalog 生成校验 → git hooks 测试 → `go vet` + `go test` → `go build ./cmd/server`
- `go-lint.yml` 只对 PR 新增代码跑 lint（`--new-from-merge-base`），仓库存在存量告警基线

## 提交与 PR 规范

- Conventional Commits：`feat:` / `fix:` / `docs:` / `test:` / `refactor:`，可带 scope，如 `fix(chat): ...`
- 提交前对改动的 Go 文件跑 `gofmt`
- PR 用 `.github/pull_request_template.md`；前端改动附 `npm run type-check` 结果

## 架构概览与关键机制

**分层与依赖方向**：`router` → `handler` → `application/service` → `repository` → `internal/database`。`internal/types` 被所有层引用。

**多租户与权限**：`tenant_id` 贯穿所有数据表；角色四级 `Owner` / `Admin` / `Contributor` / `Viewer`；JWT 里带 tenant 与角色，中间件注入 `types.TenantIDContextKey`；KB 级另有 `OwnedKBOrAdmin` / `KBAccessRead|Write` 守卫。API Key 有独立的能力位（`apiKeyRetrieve` / `apiKeyIngest` / `apiKeyChat` / `apiKeyManageModels` 等），scope 可限定到具体 KB。

**凭据加密**：模型 API Key、数据源凭证等用 `SYSTEM_AES_KEY`（AES-256-GCM）落盘。凭证**不走** `PUT /models/:id` 的 body——服务端会忽略并保留原值，改凭证用 `PUT /models/:id/credentials`。`SYSTEM_AES_KEY` 丢失则已加密数据不可恢复。

**检索流水线**（`chat_pipeline/`）：`SearchParallel` 并行跑 chunk 检索（向量 + 关键词）与 entity 检索（图数据库）。**关键坑**：`types.ChatManage.NeedsRetrieval()` 只在 intent 为 `kb_search` / `clarification` / 空时返回 true（`web_search` intent 另看 `WebSearchEnabled`），`follow_up` 会**整条链路跳过检索**——表现为回答没有引用、内容靠对话历史编。排查问答「不查库」先看日志 `stage=SearchParallel action=skip reason="intent_no_search"`。

**Agent 引擎**（`internal/agent/`）：ReAct 多轮；`MaxIterations` 写 0 表示未设置（custom agent 填 10、smart-reasoning 填 `-1` 即无限），显式 `-1` 也是无限轮，见 `internal/types/custom_agent.go` 与 `internal/agent/const.go`；`allowed_tools` 决定可用工具（`search_knowledge` / `read_document` / `list_documents` / `query_knowledge_graph` / `ask_user`）。**smart-reasoning 模式必须有 `rerank_model_id`**，否则启动即报 `rerank model is not configured`——空间默认设置对它不生效，必须配在 Agent 自身上。`ask_user` 工具会挂起等待用户输入，API/批量场景要留意。

**模型能力目录**（`internal/models/catalog/`）：按厂商 + 正则匹配推导协议、context window、thinking 档位、视觉能力，结果写进 `models.generated.json`。改厂商能力要动生成脚本再重跑，不要手改生成物。

**异步任务**：`internal/background` + Redis/Asynq；文档解析、向量化、Wiki 生成、图谱抽取都是队列任务，有 Worker 池与并发上限（`CONCURRENCY_POOL_SIZE`）。

**图谱**：Neo4j + APOC。两级开关——全局 `NEO4J_ENABLE=true` 与知识库 `indexing_strategy.graph_enabled` + `extract_config.enabled`。`extract_config` 的 `nodes` / `relations` 是 few-shot 示例，**不给示例会导致模型输出结构不符合 `ParseGraph` 预期，抽取结果全丢**（日志 `Unsupported graph group`）。

**docreader**：独立 Python 服务，Go 侧通过 `DOCREADER_ADDR` + `DOCREADER_TRANSPORT=grpc` 调用；PDF 版式分析、OCR、分块都在它里面。

## 安全与配置说明

- 配置全部走环境变量，模板 `.env.example` 分 A~J 段：部署基础 / 数据与存储 / 检索与图谱 / 模型 / 文档解析 / 认证与空间隔离 / Agent 与沙箱 / 可选集成 / 可观测性 / 安全与部署调优
- 必需项：`DB_*`、`REDIS_PASSWORD`、`JWT_SECRET`（留空则启动时随机生成，重启后 token 全失效）、`SYSTEM_AES_KEY`（32 字节）
- 生产必须显式设 `JWT_SECRET` 与 `SYSTEM_AES_KEY`；不要提交 `.env`
- 官方建议私有化内网部署，不直接暴露公网

## 文档维护约定

当本文档缺失/过时导致你走弯路时，在任务收尾顺手更新对应章节，只改受影响的最小范围。公共接口、命令、目录约定变化必须同步更新；一次性的会话经验不写入，只收下次还会踩的坑。
