# WeKnora 上游来源

本目录是 [Tencent/WeKnora](https://github.com/Tencent/WeKnora) 的**运行必需子集**，随移动端仓库一起维护，不是完整上游镜像。

## 导入记录

- 上游仓库：`https://github.com/Tencent/WeKnora.git`
- 导入基准：本地 WeKnora `main` 的 `4f52e53`（2026-11-17，`revert(mobile): 移除移动端 App 工程（需求取消）`）；该提交尚未进入远端 `origin/main`（当前远端为 `cbdceba`），因此它不是 Tencent 发布 tag
- 上游版本：`0.9.0`（见 `VERSION`）
- 导入日期：2026-11-18
- 许可证：MIT（第三方组件许可见 `LICENSE` 与 `THIRD_PARTY_NOTICES.md`）

## 已包含

- Go 主服务：`cmd/`、`internal/`、`migrations/`、`config/`、`go.mod`、`go.sum`、`Makefile`
- 管理前端：`frontend/`（Vue 3，独立 `package-lock.json`）
- 文档解析服务：`docreader/`（Python gRPC）
- 运行/构建资产：`docker/`、`docker-compose*.yml`、`scripts/`、`deploy/`、`licenses/`、`third_party/anydoc-go/`
- 生成文档所需的最小集：`docs/docs.go`、`docs/swagger.{json,yaml}`、`docs/swagger_contract_test.go`、`docs/swag.overrides`
- 内置产品文档：`website-docs/embed.go`、`website-docs/.vitepress/config.mts` 与 7 个编号目录下的 Markdown（约 1.9MB）
- 上游规范：已合并到根仓库 `AGENTS.md`；本目录不再单独维护 `AGENTS.md`
- 示例环境变量：`.env.example`、`.env.lite.example`
- 测试夹具：`testdata/`、`tests/`

## 未包含

`website-docs/` 的站点构建、`public/` 图片/视频、`docs/images/`、`docs/assets/`、`docs/design/`、`docs/poc/`、`cli/`、`client/`、`mcp-server/`、`packages/`、`miniprogram/`、`helm/`、`examples/`、`dataset/`、`misc/`、`Formula/` 等发布物料。

`website-docs` 只保留 `embed.go`、`.vitepress/config.mts` 和 7 个编号目录下的 Markdown；服务端内置产品文档需要这些内容，站点其余资产不需要。

这些目录不影响 `go build ./cmd/server` 与 `docker compose` 的默认运行路径；需要时从上游对应提交取回。

## 本仓库本地改动

- `internal/models/api/dashscopeasr/`：`paraformer-v2` 的 DashScope 临时上传 + 异步任务客户端（不属于上游 0.9.0）。
- `internal/models/asr/protocol.go`、`internal/models/api/transcriptions.go`：注册 `dashscope-asr-file` 协议。
- `internal/models/catalog/data/overrides.json`：为 `paraformer-v2` 增加 ASR 目录覆盖，并重新生成 `models.generated.json`。
- `internal/models/providers/aliyun.go`：ASR 默认 base URL 和协议说明。
- `internal/models/asr/paraformer_test.go`：临时上传/提交/轮询/结果的 httptest 单测。

## 本地配置

- 不提交 `.env`、`.local-data/`、`frontend/node_modules/`、`docreader/.venv/`、Docker 数据卷。
- 首次运行从 `.env.example` 生成本地 `.env`，密钥只留在本地环境。
- 根仓库的 Nx/npm/tsc/eslint/prettier 均已排除本目录；后端命令必须在本目录执行。
- `scripts/test-go.sh` 是本仓库新增的 Windows 测试包装（修正 Git MinGW / WinLibs 的 `libstdc++-6.dll` 加载顺序），不属于上游。

## 同步策略

当前采用**快照**而不是 git subtree。升级上游时：

1. 在独立 WeKnora 工作区拉取目标提交并跑通后端测试；
2. 用 `git diff 4f52e53..<target> -- <已包含路径>` 审阅差异；
3. 只把运行必需路径的变更合入本目录；
4. 更新本文件的基准提交与 `VERSION`；
5. 重新跑 `go build ./cmd/server` 和 `./scripts/test-go.sh ./docs ./internal/router -count=1`；Windows 的 cgo DLL 顺序由 wrapper 修正。

不要直接在根目录跑 `go test ./...`：本目录有独立 Go module，且部分测试依赖上游未导入的资产。
