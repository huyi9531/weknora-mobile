# 果核后端部署备忘录

## 当前目标

- App 端服务地址已内置为 `https://mh.sgszai.com/weknora`，登录页不再要求用户填写。
- 先用 `mh.sgszai.com` 做低配演示，保证 App 登录、录音、问答链路可走通。
- 正式部署再升级到标准 WeKnora Compose 方案。

## 低配演示方案（当前 mh）

目标机器：

```text
mh.sgszai.com
116.62.139.105
2C / 3.4GB / 40GB
```

当前低配部署（已完成）：

```text
服务目录：/opt/weknora-lite
systemd：weknora-lite.service
API：http://127.0.0.1:8080
公网：https://mh.sgszai.com/weknora
数据库：/opt/weknora-lite/data/weknora.db（SQLite）
运行方式：WeKnora Lite，一个进程，无 Redis/Postgres/docreader
演示账号：demo@guohe.local / guohe123456
演示知识库：果核演示库（含“果核产品演示”手工文档）
```

已停止并禁用旧的 `pi-web`、`roledesk`、`video-mcp`、`mihomo` 服务以释放资源。


为了避开标准 Compose 的 docreader / Postgres / Redis 峰值，低配演示使用 WeKnora Lite：

```text
单个 WeKnora-lite 进程
SQLite FTS5 + sqlite-vec
内存队列，不使用 Redis
本地文件存储
外部百炼模型 API
不启动 docreader
```

端口与入口：

```text
127.0.0.1:8080  WeKnora-lite
https://mh.sgszai.com/weknora/  Nginx 反向代理
```

Nginx 必须配置：

```nginx
location /weknora/ {
    proxy_pass http://127.0.0.1:8080/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 600s;
    proxy_send_timeout 600s;
    client_max_body_size 200m;
}

# 录音分享链接：https://<host>/share/<token>(.md)
# 故意放在 /weknora/ 之外——链接会发给外部的人，路径里不能出现后端项目名。
# 后端路由同样是 /share/:token，所以这里不重写路径。
location /share/ {
    proxy_pass http://127.0.0.1:8080/share/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 60s;
    proxy_send_timeout 60s;
}
```

App 使用的服务地址（已内置在 App，不需要用户填写）：

```text
https://mh.sgszai.com/weknora
```

低配限制：

- 不运行 docreader，PDF/Word/图片上传解析不是演示重点；手工/录音链路可用。
- 单用户/少量用户；不保证多人并发。
- SQLite 单 writer，录音多时性能有限。
- 必须用外部 DashScope/百炼模型，不在 mh 跑本地模型。
- 磁盘 40GB 只适合演示；正式环境升到 100GB+。

已配置的模型（租户默认）：

```text
qwen3.8-flash      KnowledgeQA
qwen3.8-flash      utility
text-embedding-v4  Embedding
qwen3-rerank       Rerank
paraformer-v2      ASR
```

## 平台统一模型（2026-11-24）

四个模型已标记为**平台内置**（`models.is_builtin=1, is_default=1`），所有租户共用、平台承担费用，租户不再配置：

```text
qwen3.8-flash      KnowledgeQA / Utility
text-embedding-v4  Embedding
qwen3-rerank       Rerank
paraformer-v2      ASR
```

- App 新建知识库自动使用内置 Embedding + ASR；知识库详情不再提供 ASR 模型选择。
- App 首次聊天会把所有可选的内置 Agent（smart-reasoning / wiki-researcher / data-analyst）自动绑定到平台 chat + rerank 模型，不再需要手动 PATCH。
- 新注册租户自动看到内置模型；不需要给新租户复制模型或写 `default_settings`。
- 改动前的 SQLite 备份：`/opt/weknora-lite/data/weknora.db.bak-20261124-models`。

### AI 品牌

- AI 自称**小果**，由**果核**开发；`config/prompt_templates/{agent_system_prompt,fallback,intent_prompts,system_prompt}.yaml` 的身份文案已统一改为小果/果核。
- 服务端 prompt 模板改前备份：`/opt/weknora-lite/config/prompt_templates.bak-20261124-brand.tar.gz`；改完必须重启 `weknora-lite`。
- 用户身份提问已验证返回「我是小果（Xiaoguo），由果核开发的 AI 助手…」。

内置 Agent 的模型不会自动继承租户默认，必须单独绑定，否则问答会报
`chat model is not configured: please set model_id on agent builtin-smart-reasoning`：

```text
PATCH /api/v1/agents/builtin-smart-reasoning
model_id        = 472187b1-2073-43ef-980a-73611b656c75  (qwen3.8-flash)
rerank_model_id = 9175ce5f-df2d-403d-b6f1-727a7a9fdedf  (qwen3-rerank)
```

`builtin-quick-answer` 也已同样绑定，避免后续切换 Agent 时再次报错。

同一地址已内置在 App，登录页不再显示服务器输入框。

```text
https://mh.sgszai.com/weknora
```

账号：

```text
demo@guohe.local
guohe123456
```


## 标准部署方案（后续正式）

推荐：

```text
4C8G / 100GB SSD      内部试用最低
8C16G / 200GB SSD     正式使用推荐
Ubuntu 22.04/24.04 LTS
x86_64
Docker 24+ / Compose v2
```

核心服务：

```text
frontend   Nginx + Vue
app        Go API / SSE / 录音 / 纪要
docreader  文档解析（LibreOffice + Playwright）
postgres   ParadeDB PostgreSQL
redis      Redis + 队列
```

正式部署要求：

- 独立子域名，例如 `guohe.sgszai.com` 或 `api.guohe.example.com`
- TLS 证书
- `MAX_FILE_SIZE_MB=200`，Nginx `client_max_body_size 200m`
- SSE 关闭代理缓冲
- 每日备份 Postgres 与 `/data/files`
- `DISABLE_REGISTRATION=true`，由管理员创建账号
- `JWT_SECRET`、`SYSTEM_AES_KEY`、数据库/Redis 密码只放 `.env`
- 百炼模型 Key 只在服务端配置
- 健康检查：`GET /health`
- 需要文档解析时不能省略 docreader

## 重要教训

**不要在 2C3.4G 的 mh 上直接编译整个 WeKnora Go 依赖图。**  
本次编译拉取并构建了大量依赖，导致 mh 内存/CPU 被打满，SSH 和 Nginx 失去响应。后续二进制应在本地或大机器上编译，再复制到 mh，仅运行 Lite 进程。

## 恢复步骤

1. 在云控制台重启 `116.62.139.105`。
2. 确认 SSH 和 Nginx 恢复。
3. 清理 `mh` 上残留的 Go build 进程和临时源码。
4. 使用本地预编译的 `WeKnora-lite` 二进制部署，不在 mh 上编译。
5. 配置 `/opt/weknora-lite`、`.env.lite`、systemd 和 Nginx `/weknora/`。
6. 创建演示账号，配置百炼模型，验证 App 登录和录音链路。
