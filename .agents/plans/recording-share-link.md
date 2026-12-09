# 录音分享链接（v1）：快照 + 匿名只读 `.md`

状态：待批准
日期：2026-12-08
范围：一条录音 → 一个不猜不中的公网只读链接，主要交给外部 agent 抓取一次，1–7 天有效、随时可撤。

## 1. 目标

用户在某条录音详情页点「复制分享链接」，得到

```
https://mh.sgszai.com/weknora/s/<token>      人看的极简页
https://mh.sgszai.com/weknora/s/<token>.md   agent 读的正文
```

无登录、无 Cookie、无 JS 即可读到全文（纪要 + 逐字稿）。

## 2. 不做（v1 边界）

- 不做音频分享（要 range 代理 + 按分享授权，且录音 24h 就被清理，收益不匹配）。
- 不做密码、访问审批、指定人名单、下载次数上限。
- 不做 `30 天/永久` 有效期；不做多链接并存（同一录音同时只有一条有效链接）。
- 不做分享页的播放器、引用、编辑、评论；页面只读。
- 不做 `guohe://` 深链唤起 App。
- 不复用 KB 分享（那是 org 内授权，不是公开链接）。

## 3. 为什么必须是快照

`recordings` 是 24 小时草稿：创建时 `ExpiresAt = now + 24h`（`internal/application/service/recording.go:139`，`types/recording.go:39`），
`startRecordingCleanup` 每 30 分钟删掉到期的 ready/failed 行并删音频（`internal/container/container.go:2305-2325`），存 KB 不延长它。

所以链接不能指向 `recordings`，必须把正文复制进 `recording_shares`。附带收益：撤销、改摘要、删录音三者解耦，页面一次查询即可。

## 4. 契约

### 4.1 表 `recording_shares`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | varchar(36) PK | |
| `token` | varchar(64) UNIQUE | base64url(24 字节) ≈ 32 字符 |
| `tenant_id` | bigint | |
| `creator_id` | varchar(128) | |
| `recording_id` | varchar(36), default '' | 仅用于关联与幂等，不做外键 |
| `title` | varchar(255) | |
| `body_md` | text | 快照正文 |
| `expires_at` | timestamptz | now + 1/3/7 天 |
| `revoked_at` | timestamptz NULL | 撤销时间 |
| `access_count` | int default 0 | |
| `last_accessed_at` | timestamptz NULL | |
| `created_at` / `updated_at` | timestamptz | |

索引：`(tenant_id, creator_id, created_at DESC)`、`(expires_at)`、`UNIQUE(token)`。

**token 存明文**（不是 hash）：它与 `body_md`、`transcript_text` 同库，DB 泄露时正文已泄露，hash 不增加任何保护；存明文才能跨设备「再复制一次」并做访问统计。此决定写进 ledger。

### 4.2 管理接口（JWT，**不进 `apiKeyGroup`**）

公开外链不该由 API key 生成 —— 与 `/api/v1/cards` 同一原则。

- `POST /api/v1/recording-shares`
  ```json
  { "recording_id": "<uuid>", "title": "...", "markdown": "...", "ttl_days": 7 }
  ```
  - `markdown` 必填，`len > 0 && <= 512_000` 字节；`title` 截断到 200 字符。
  - `ttl_days ∈ {1,3,7}`，缺省 7；其他值 400。
  - 幂等：同 owner + 同 `recording_id` 已有未撤销未过期链接 → 原样返回旧链接（不再建第二条）。
  - 响应：`{ success, data: { id, url, expires_at, access_count, last_accessed_at } }`
- `GET /api/v1/recording-shares?recording_id=<uuid>` → 当前 owner 的有效链接（0 或 1 条）。
- `DELETE /api/v1/recording-shares/:id` → 置 `revoked_at`，只允许 creator 本人。

### 4.3 公开接口（注册在全局 `middleware.Auth` 之前）

- `GET /s/:token.md` → `200 text/markdown; charset=utf-8`，正文原样。
- `GET /s/:token` → 200 HTML（`goldmark` 已在依赖里，不新增依赖），见 4.5。
- 不存在 / 已撤销 / 已过期 → **统一 404**，响应体固定字符串，与随机 token 完全一致。
- 响应头：`X-Robots-Tag: noindex, nofollow, noarchive`、`Cache-Control: no-store`、`Referrer-Policy: no-referrer`。
- 限流：进程内 token bucket，60 req/min per (token, client IP)。Lite 无 Redis，不引入 Redis。
- 访问统计：`access_count += 1`、`last_accessed_at = now`，同一 (token, IP) 60 秒内只记一次，避免把 SQLite 写打热。

### 4.4 客户端提交正文，服务端不重渲染

App 复用已有 `renderRecordingShareText`（`libs/mobile/shared/features/recordings/src/share.ts`）生成正文，服务端只存不渲染。理由：

- 一份渲染器，一份测试（`share.spec.ts` 已存在），不产生「服务端渲染 vs 客户端渲染」双格式漂移。
- 录音只在手机里（上传失败）时同样能分享 —— 不依赖 `recordings` 行还在。
- 服务端 `renderRecordingMarkdown` 面向 KB，带「录音 ID / 模板：通用」等元信息，不适合给外部 agent。

### 4.5 页面

单列、无 JS、无外链资源、内联样式（约 120 行 Go 模板）：

```
果核                     有效期至 2026-12-15 14:20
<标题>
2026-12-08 · 32:10
────
<正文 HTML>
────
由「果核」生成 · 任何人凭此链接可读，到期自动失效
```

`.md` 链接在页面顶部以文本形式展示（方便复制给 agent），不做二维码。

## 5. App 改动

- `libs/shared/data-access/weknora/src/recording-shares.ts`：`createRecordingShare / getRecordingShare / revokeRecordingShare` + 类型 + `.spec.ts`（mock fetch）。
- 录音详情页「更多」sheet 增加：
  - 无链接：`分享链接`（生成 + 复制 + 弹出网页/Safari 预览一次）
  - 有链接：`复制链接`、`撤销链接`
  - 文案必须写清「拿到链接的人都能看，7 天后自动失效」。
- `LocalRecording` 增加 `share?: { id, url, expiresAt }`（`applyRemote` 必须保留该字段，参考 `todoChecks`）。
- 分享失败（离线）时降级到现有「分享纪要」文本，不阻塞。

## 6. 验收（每条都能跑）

| # | 判据 |
|---|---|
| 1 | `curl -i .../weknora/s/<token>.md` → 200、`content-type: text/markdown`、正文含 `## 待办`、头含 `noindex` 与 `no-store` |
| 2 | 手动删除该 `recordings` 行后再 curl → 仍 200（证明是快照） |
| 3 | `DELETE` 后再 curl → 404；`expires_at = now-1min` 后再 curl → 404 |
| 4 | 随机 32 位 token 的 404 与真实撤销后的 404：状态码、body 字节数一致 |
| 5 | 用户 B 用用户 A 的 share id 调 `DELETE` / `GET` → 404，且 A 的链接仍可用 |
| 6 | `ttl_days=0`、`ttl_days=30`、`markdown=""`、`markdown` 512KB+1 → 400 |
| 7 | 同一 `recording_id` 连续 POST 两次 → 两条响应 `id` 相同，表里只有 1 行 |
| 8 | 页面在 Android Chrome 无 JS 环境下正文完整；`view-source` 无任何外链 CSS/JS |
| 9 | 真机：详情页生成 → 复制 → 微信打开 → 撤销 → 立刻 404 |

单元测试（后端）：`internal/handler/recording_share_test.go`（建/列/撤/越权/幂等/校验）、
`internal/router/recording_share_public_test.go`（公开路由 200/404/头/限流），SQLite 内存库。
App：`recording-shares.spec.ts`（URL 拼接、错误映射）+ `share.spec.ts` 增加「快照包含逐字稿」用例。

## 7. 风险与回退

- **内容外泄是设计的一部分**：拿到链接的任何人和抓取它的 agent 运营方都能读。页面与 App 文案都必须直说，不能只放小字。
- **不可枚举**：只靠 token，不提供任何 id 递增或列表泄漏；公开侧不做任何 `LIKE`/前缀查询。
- **回退路径**：新表 + 新路由，不触碰现有 `/recordings` 行为。异常时 `DELETE` 全表 + 撤路由即可回到现状；App 侧功能开关跟随后端 404 自然降级为「分享纪要」文本。
- **部署**：mh 不能编译，按既有流程 test-ecs 交叉编译 → scp → 停服 → 备份 `weknora.db` → 换二进制 + 补 `migrations/sqlite/000057_*` → 起服。停机约 15 分钟。
- **已知不解决**：链接一旦被第三方 agent 读取，无法撤回；这是用户点「生成链接」时应承担的、已告知的后果。

## 8. 任务分解（不入库，随做随改）

1. 迁移：`migrations/versioned/000141_recording_shares.{up,down}.sql` + `migrations/sqlite/000057_recording_shares.{up,down}.sql`
2. 类型 + 仓储 + 服务（含 ttl 白名单、幂等、撤销、过期判定）+ 单测（先 RED）
3. 公开 handler（`.md` + 页面 + 头 + 限流 + 访问计数节流）+ 路由注册（Auth 之前）+ 单测
4. 管理 handler + 路由（JWT，不进 apiKeyGroup）+ 单测
5. App 数据层函数 + spec
6. 详情页 UI + `LocalRecording.share` + 文案
7. 全量门禁：`go build ./cmd/server`、`./scripts/test-go.sh ./internal/handler ./internal/router ./internal/application/service -count=1`、`npx nx test shared/data-access/weknora --runInBand`、`npx nx test mobile-shared-features-recordings --runInBand`
8. 部署 + 线上 6 条 curl 验收 + 真机一轮
