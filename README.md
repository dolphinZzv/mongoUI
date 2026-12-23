<div align="center">

# MongoUI

**轻量、自托管的 MongoDB Web 管理台 —— 一个二进制，开箱即用。**

[![CI](https://github.com/dolphinZzv/mongoUI/actions/workflows/ci.yml/badge.svg)](https://github.com/dolphinZzv/mongoUI/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dolphinZzv/mongoUI?sort=semver)](https://github.com/dolphinZzv/mongoUI/releases)
[![Go](https://img.shields.io/github/go-mod/go-version/dolphinZzv/mongoUI?filename=backend%2Fgo.mod&logo=go)](backend/go.mod)
[![pnpm](https://img.shields.io/badge/pnpm-12.4.1-f69220?logo=pnpm&logoColor=white)](https://pnpm.io)
[![Docker](https://img.shields.io/badge/ghcr.io-mongoui-2496ED?logo=docker&logoColor=white)](https://github.com/dolphinZzv/mongoUI/pkgs/container/mongoui)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[功能特性](#功能特性) · [快速开始](#快速开始) · [使用指南](#使用指南) · [MCP 与 Agent](#mcp-与浏览器-agent) · [配置](#配置) · [安全](#安全说明)

</div>

---

## 简介

MongoUI 是一个用 Go + React 编写的 MongoDB 可视化管理工具。前端构建产物通过 `go:embed` 内嵌进 Go 二进制，**单文件部署、无需 Node 运行时或独立静态服务器**，适合在本地、内网或容器里长期常驻。

除常规的数据浏览与增删改查外，MongoUI 着重打磨了「日常查库的效率」：可视化查询构造器、命名视图、跨页批量更新、跨集合全文搜索、SQL 查询、执行计划与索引建议，并内置 **MCP server** 与**浏览器 Agent** 通道，让 AI 助手可以直接操作你的 MongoDB。

> 所有 BSON 值在前后端之间以 **MongoDB Extended JSON（relaxed）** 传输，`ObjectId` / `Date` / `Decimal128` / `Long` / `Binary` 等类型无损保留。

```json
{ "_id": { "$oid": "507f1f77bcf86cd799439011" }, "createdAt": { "$date": "2024-01-01T00:00:00Z" } }
```

## 界面预览

### 内置 AI 助手（底部浮动聊天框）

![内置 AI 助手](docs/agent-dock-markdown.png)

在任意页面底部直接向 AI 提问：自动带入当前连接 / 数据库 / 集合 / 过滤条件与子文档 Schema，通过工具调用查询数据、生成聚合并执行页面操作（如应用过滤条件、运行查询、打开图表、保存视图）；写操作只生成提案，需管理员批准后执行并支持回滚与审计。

### 集合浏览

![集合浏览](docs/home-light.png)

右上角的 **设置** 菜单汇集了主题与语言、浏览器 Agent、MCP 开关、自动更新，以及账号与定时备份管理；`Ctrl/⌘ + K` 打开命令面板，可快速跳转连接、切换标签页、打开固定查询。顶栏的终端按钮打开右侧可折叠的**脚本控制台**，可直接运行 mongosh 风格脚本。

### 左表右图

![表格与可视化](docs/split-view.png)

### 共享 Dashboard

![共享 Dashboard](docs/dashboard-light.png)

把常用图表固定到 Dashboard，即可在一个页面里跨连接监控关键指标：支持多个命名看板、1/2/3 列宽布局、全局筛选与可视化构造器、全局时间范围、自动刷新、团队共享和链接分享。完整上手步骤见下方 [仪表盘（Dashboard）](#仪表盘dashboard)。

### 单元格右键查询

![右键按此值筛选](docs/cell-context-filter.png)

右键任意单元格即可 **按此值筛选 / 仅显示此值 / 排除此值 / 按此字段筛选 / 隐藏此列**，新条件会与当前 MQL 通过 `$and` 合并；ObjectId、日期等原始 BSON 类型保持不变。过滤栏与常用查询工具压缩在同一行，表格更靠近集合标题，留出更多数据空间。


## 功能特性

### 浏览与查询

- **文档浏览器**：树形导航数据库 / 集合，支持过滤、排序、投影、分页（每页 25–250，底部展示当前页返回数据大小），列宽 / 拖放列序 / 显隐 / 固定列按集合记忆（`_id` 默认固定在左侧），离屏行按需渲染，并显示查询耗时；默认按 `_id` 倒序展示最新文档，SQL / 聚合结果表同样跳过离屏行布局；支持列渲染：默认 / 值字典 / 复选框 / 开关 / 日期（Unix 秒或毫秒 → 本地可读日期）/ 时长（毫秒 → ms / s / min / h / d）/ 链接 / 图片 / 安全过滤器清洗后的 HTML / 二维码，并可按列配置条件颜色（等于 / 包含 / 数值比较 / 为空等，支持文字色或背景高亮），内联编辑仍使用原始值。
- **左表右图**：在表头选择列（`Alt/Cmd/Ctrl` 点击或列菜单），右侧直接生成折线图；支持多列、过滤条件同步、拖动分隔条调整宽度，并可展开为完整图表对话框。
- **MQL 入口**：文档页过滤框就是 MongoDB Query Language（MQL）入口，支持语法高亮、基于整库 Schema 的字段补全（含 `profile.address.city` 等子文档路径）、操作符提示、快捷模板、JSON 行列号错误定位，以及一键 JSON 美化；`MQL` 标识在过滤框右下角，`AI 修复` 在错误提示旁；格式化、清空过滤和查询构造器收纳在 `...` 菜单。
- **可视化查询构造器**：字段 / 运算符 / 值逐条添加，支持嵌套 AND / OR 分组；根据字段类型提供 ObjectId、日期、布尔、数字等类型化输入与校验；可视化选择返回列（投影）；实时预览 JSON。
- **MQL + AI 生成 / 修复（BYOK）**：在「设置 → AI」配置 OpenAI 兼容接口、Google Gemini 或 Google ADK；输入自然语言可生成 filter，MQL 写错时可一键让 AI 结合解析错误、字段名和类型修复草稿，确认后再运行。API Key 加密保存。
- **团队 MQL 收藏**：过滤条件可保存到团队查询库（与 SQL / 聚合片段共用），在任意连接 / 集合快速复用。
- **命名视图**：把「过滤 + 排序 + 投影 + 每页条数」保存为命名视图，随时复用或固定到侧栏；也支持查询历史与收藏。
- **高效操作**：命令面板（`Ctrl/⌘ + K`）、表格快捷键（`j/k` 移动、`Space` 选择、`e` 编辑、`Delete` 删除、`/` 聚焦过滤）、双击单元格行内编辑（回车保存、Esc 取消；单行字符串按纯文本编辑，其他类型用 JSON 并保持 ObjectId、日期等类型；保存时带原值校验，检测到并发修改会提示并重新加载）、只读预览自动格式化并高亮字符串中的 JSON，结构化值提供可展开 JSON 树并支持复制字段路径、按路径追加或替换筛选；链接 / 图片 / 二维码 / HTML 渲染器可在预览弹框内打开、放大、下载或安全预览（二维码单元格改为紧凑图标，悬停显示大图，点击打开完整预览/下载）；单元格右键按此值（追加）/ 仅显示此值（替换）/ 排除此值 / 按字段筛选 / 隐藏此列以及复制（值 / JSON / 字段名 / `_id` / `$set` 片段 / insert 语句），多选行后还可批量复制 `insertMany`、`_id` 或当前列值、删除撤销、跨页「全选匹配」与按过滤批量更新。
- **数据库 / 集合别名**：为库和集合设置显示别名，可在「设置 → 别名」选择保存在当前浏览器或团队共享（服务端）；侧边栏、标签页、搜索与集合页统一显示，查询仍使用真实名称，悬停可查看原始名称。
- **多标签页**：同时打开多个集合为标签，切换 / 关闭并恢复上次的标签与过滤条件。

### 分析与洞察

- **Query 工作台**：把 SQL 与聚合管道收进同一个查询标签页，用 SQL / 聚合模式切换；SQL 自动翻译为 find / aggregation，支持 `WHERE / IN / LIKE / GROUP BY / HAVING / DISTINCT / 聚合函数`、`INNER / LEFT JOIN` 与表别名，并可用 `FROM 其他库.集合` 跨库查询；按集合记住上次 SQL / 管道，支持最近查询、收藏与团队共享保存。
- **脚本控制台**：右侧可折叠面板，直接运行 mongosh 风格脚本（`db.users.find(...)`、`updateMany`、`aggregate`、`createIndex` 等），支持多语句、`ObjectId()` / `ISODate()` / `NumberLong()` / `NumberDecimal()` 等构造器，结果以 JSON 查看；写操作同样受只读连接与账号角色限制，并计入审计。**注意：这是 mongosh 语句子集，不支持变量、循环、函数、条件判断等完整 JavaScript。**
- **聚合管道**：在 Query 工作台里切换到聚合模式，多行 JSON 编辑器 + 常用模板，表格 / JSON / 图表结果视图；可切换源数据库 / 集合执行跨库管道，按源集合记住上次管道，支持最近 / 收藏 / 团队共享保存，一键复制为 `db.getSiblingDB(...).<c>.aggregate(...)`。
- **执行计划（Explain）**：对 find / 聚合运行 `explain`，展示关键指标；当命中全表扫描时给出**索引建议并可一键创建**，超过 100ms 的查询会标记为慢查询。
- **查询结果可视化**：把结果切换为柱状 / 折线 / 面积 / 饼图，自选 X 轴与数值聚合，纯 SVG 实现、无额外依赖。
- **共享 Dashboard**：图表视图保存在服务端并可标记为 pinned；`/dashboard` 会把所有已连接、已授权的固定图表汇总成跨连接团队 Dashboard，连接概览则展示单连接视图。图表工具栏可一键固定 / 取消固定，视图列表可逐项固定；Dashboard 支持**多个命名看板**、服务端共享的布局 / 筛选 / 时间范围 / 刷新间隔、1/2/3 列宽与隐藏排序、链接分享、全局筛选与 AND/OR 可视化构造器、滚动时间范围、全局 / 图表级自动刷新。
- **全库搜索**：在一个数据库的集合中按「值」或「字段名」模糊搜索，给出每个集合的命中数与样例；使用 `$facet` 单次扫描、受限并发与部分结果提示，避免全库扫描串行拖慢数据库。
- **导出为 SQL / mongosh**：把当前查询导出为 SQL `SELECT` 或 `db.<c>.find(...)` 片段，方便沉淀为脚本。

### 数据管理

- 插入（支持数组批量）、整文档编辑、单条 / 批量 / 按条件删除；按条件删除和全量匹配更新需要输入确认文本 / 条数。
- JSON（Extended JSON 数组或 NDJSON）与 CSV 导入 / 导出，导出可套用当前过滤 / 排序 / 投影。
- 集合复制 / 迁移到同一连接或跨连接的其它库 / 集合，可选字段映射、排除字段、复制索引、先清空目标；默认复制后校验文档数与按 `_id` 排序的 100 条样例哈希。
- 完整的**索引编辑器**：复合键（升/降序、text、hashed、2dsphere、2d）、唯一 / 稀疏 / 隐藏 / TTL / 部分索引 / collation / 全文权重等，附原始 JSON 模式。
- Schema 抽样分析、`collStats` / `dbStats` 统计、服务器信息。

### 集成与运维

- **MCP server**：内置 Model Context Protocol（stdio / HTTP），工具分读 / 写两组，可分别开关；HTTP 支持个人访问令牌（PAT）按 scope 限制读写。所有破坏性写工具支持 `propose: true` 先预览影响与样例，管理员在 **设置 → AI 写操作审批** 中批准、执行或回滚；提案持久化，多实例可通过协调库共享，MCP 写操作也进入审计。
- **浏览器 Agent**：通过 `window.mongouiAgent` 把连接 / 查询 / 聚合 / 索引等操作暴露给浏览器扩展、书签脚本或控制台，默认关闭、需显式开启。
- **写操作审计**：记录通过界面、API、MCP 或 AI 脚本 / 浏览器 JS 执行的写操作（成功与失败），包含操作者、PAT、IP、连接 / 库 / 集合 / 操作 / 状态；登录、改密、令牌与账号变更也计入。支持 JSONL / CSV 导出、协调库集中存储与可签名 Webhook 转发（SIEM）。AI 提案的批准 / 执行 / 回滚同样经过审计。
- **MongoDB 数据库用户管理**：管理员可在连接菜单或连接概览中列出、创建、修改角色 / 密码、删除 MongoDB 数据库用户，支持「全部数据库」或指定库；用户名与所属库创建后不可修改。只读连接会禁止变更，所有变更都会写入审计日志。
- **锁屏与自动锁屏**：顶栏可一键锁定屏幕，也可按无操作时间自动锁定；自动锁屏默认关闭，时间可自定义（秒）。锁定后的会话仍保持登录态，但服务端会拒绝数据 API，解锁需要当前账号的密码或 TOTP 验证码。
- **多账号与角色**：账号密码和 / 或 TOTP 登录，分 `管理员 / 读写 / 只读` 角色；只读账号的写操作在服务端被拒。管理员还可为每个账号配置**连接级权限**：每个连接可单独设为只读 / 读写（空表示全部继承账号角色），PAT 继承同一限制。
- **个人访问令牌（PAT）**：为 API 客户端签发带作用域（`read` / `write` / `admin`）的令牌，权限不会超过账号当前角色。
- **单点登录（OIDC）**：接入任意 OpenID Connect 提供方，支持发现、PKCE、JWKS 校验与「用户组 → 角色」映射，可限制邮箱域名 / 邮箱。
- **定时备份与恢复**：按计划把集合导出为 JSON/CSV 文件，保留最近若干份，并记录上次运行状态；备份同时生成 SHA-256 校验和。历史文件可一键流式恢复（可选先写 staging 集合并原子替换目标），恢复同样受只读连接限制。
- **定时数据报表**：按计划对集合执行只读 find / 聚合，把结果（最多 500 行）通过 Webhook 或 SMTP 邮件发送，作为轻量团队日报 / 周报。
- **内置反馈**：右下角 Feedback 入口通过服务端 `gh` CLI 创建 GitHub Issue，支持关闭并从设置菜单重新打开。
- **登录（账号密码 / TOTP）**、后退 / 前进与刷新可恢复的 URL 状态。
- 守护进程（`-daemon`）、系统服务安装（`service`，systemd / launchd）、一键安装脚本、Homebrew formula（`brew services`）、Docker 镜像与**内置自动更新**。

## 快速开始

### 环境要求

- Go 1.26+
- Node.js 24+ 与 [pnpm](https://pnpm.io) 12+
- 一个可访问的 MongoDB（本地、Docker 或 Atlas 均可）

仓库根目录的 `mise.toml` 锁定了 Node、pnpm 与 Go 的版本，推荐用 [mise](https://mise.jdx.dev/) 一次性安装并对齐版本：

```bash
mise install        # 按 mise.toml 安装 node / pnpm / go
```

> 不使用 mise 时，也可自行安装 Node 24+ 与 pnpm，并在 `frontend/` 下执行 `pnpm install`。

### 生产模式（单二进制）

```bash
make build     # 构建前端 → 复制到 backend/web/dist → 编译 Go
make run       # 默认监听 :8080，数据目录 ./data
```

打开 <http://localhost:8080>。

### 开发模式（前后端分离）

```bash
make install        # 安装前端依赖

# 终端 1：后端（:8080）
make dev-backend

# 终端 2：前端（:5173，已配置 /api 代理到 :8080）
make dev-frontend
```

打开 <http://localhost:5173>。

### 本地 MongoDB 与演示数据

```bash
make docker-mongo   # docker run -p 27017:27017 mongo:8
make seed           # 写入 mongoui_demo 演示集合（users / orders / events）
```

## 安装

### 一键安装（GitHub Releases）

无需 Go / Node 环境，直接下载对应平台的预编译二进制（已内嵌前端）：

```bash
curl -fsSL https://raw.githubusercontent.com/dolphinZzv/mongoUI/main/scripts/install.sh | sh
```

指定版本、目录，或顺便安装系统服务（Linux systemd / macOS launchd）：

```bash
# 指定版本与安装目录
curl -fsSL https://raw.githubusercontent.com/dolphinZzv/mongoUI/main/scripts/install.sh \
  | sh -s -- --version v0.2.25 --dir "$HOME/.local/bin"

# 或先下载脚本再执行（避免管道问题）
curl -fsSL -o install.sh https://raw.githubusercontent.com/dolphinZzv/mongoUI/main/scripts/install.sh
sh install.sh --dir /usr/local/bin --service
```

脚本自动识别 `linux/darwin` × `amd64/arm64`，下载归档并用 `checksums.txt` 校验 SHA-256。

### Docker

镜像已内嵌前端，单容器即可运行；连接配置持久化在 `/data` 卷。

```bash
docker run -d --name mongoui -p 8080:8080 -v mongoui-data:/data \
  ghcr.io/dolphinzzv/mongoui:latest

# 或使用仓库内的 compose
docker compose up -d
```

对公网暴露时请启用账号登录，并为 MCP 客户端创建个人访问令牌（PAT）：

```bash
docker run -d -p 8080:8080 -v mongoui-data:/data \
  ghcr.io/dolphinzzv/mongoui:latest
```

> 容器内连接宿主机 MongoDB：Linux 下用 `--network host`，或把连接串指向宿主机 IP；Docker Desktop 用 `host.docker.internal:27017`。

### Homebrew（macOS / Linuxbrew）

```bash
brew tap dolphinZzv/tap
brew install mongoui
brew services start mongoui     # 后台常驻，默认 127.0.0.1:8080
brew services stop mongoui
```

数据目录默认为 `$(brew --prefix)/var/mongoui`。

### 从源码构建

```bash
git clone https://github.com/dolphinZzv/mongoUI.git
cd mongoUI
mise install
make build        # 产出 bin/mongoui（内嵌前端）
./bin/mongoui -addr :8080 -data ./data
```

## 使用指南

### 文档页与查询构造器

文档页的过滤框是一个轻量 MongoDB 过滤器编辑器，支持高亮、补全与模板：

```json
{ "status": "paid", "total": { "$gte": 100 }, "createdAt": { "$gte": { "$date": "2024-01-01T00:00:00Z" } } }
```

过滤框右下角的 **MQL** 标识说明这是 MongoDB Query Language 入口；`Enter` 运行，`Shift+Enter` 换行。字段补全会同时使用当前页文档和集合 Schema，避免翻页后字段消失。

点击 **可视化** 打开构造面板：按「字段 / 运算符 / 值」添加条件、用 AND / OR 分组，并根据字段类型提供类型化输入；也可以输入一句自然语言，让已配置的 BYOK 模型生成条件。面板内还能选择返回哪些列（投影），并实时预览最终 JSON。

MQL 解析失败时，错误会带行列号；点击 **AI 修复** 会把原始片段、解析错误、可用字段与类型发给已配置的模型，生成合法草稿后回填编辑器，确认无误再运行。过滤条件还可以保存到 **团队查询库**，与 SQL / 聚合片段一起复用。

把当前「过滤 + 排序 + 投影 + 每页条数」保存为**命名视图**，下次一键复用；视图也可固定到左侧边栏，或直接固定当前过滤条件。

### Query 工作台（SQL / 聚合）

集合视图的 **Query** 标签页把 SQL 与聚合管道收进同一个工作台，顶部切换 `SQL` / `聚合` 模式。SQL 模式支持 `Ctrl/⌘ + Enter` 运行，翻译为 find / aggregation 执行；长查询可随时取消。结果面板支持表格 / JSON / 图表、服务端翻页、行选择、列显隐、复制 JSON、导出 JSON / CSV，列宽与固定列按查询范围记忆；最近查询会记录行数、耗时与执行时间；大数据量只拉取当前页。也可以直接写跨库查询：

```sql
SELECT status, COUNT(*) AS n, SUM(total) AS revenue
FROM orders
WHERE total > 0
GROUP BY status
HAVING n > 1
ORDER BY revenue DESC
LIMIT 20
```

支持范围：

- `SELECT` / `SELECT DISTINCT`，字段别名 `AS`
- `WHERE`：`= != <> > >= < <=`、`IN` / `NOT IN`、`LIKE` / `NOT LIKE`、`IS [NOT] NULL`、`AND` / `OR` / `NOT`、括号
- `ORDER BY ... [ASC|DESC]`、`LIMIT n [OFFSET m]`（也支持 MySQL 的 `LIMIT m, n`）
- `GROUP BY` / `HAVING`，聚合函数 `COUNT / SUM / AVG / MIN / MAX`
- 点号字段路径（如 `address.city`）
- 跨库查询：`FROM analytics.events`（第一段作为数据库名）
- JOIN：`FROM users u JOIN orders o ON u._id = o.userId`，支持 `INNER` / `LEFT [OUTER]`、表别名和跨库等值 JOIN（跨库 JOIN 仅支持 SELECT / WHERE / ORDER BY / LIMIT）
- 这是面向常见查询的 SQL 子集，不是完整 SQL 引擎；不支持子查询、UNION、窗口函数、复杂表达式等

### 导入 / 导出与集合复制

| 操作 | 接口 | 说明 |
| --- | --- | --- |
| 导出 | `POST .../export` | body `{ format: "json"\|"csv", filter?, sort?, projection?, limit? }`，流式返回文件（`Content-Disposition`）；CSV 额外返回 `X-Mongoui-Export-Count` |
| 导入 | `POST .../import` | body `{ format: "json"\|"csv", content, drop? }`；JSON 支持数组或 NDJSON，CSV 自动推断类型 |
| 复制 | `POST .../copy` | body `{ targetDatabase, targetCollection, filter?, dropTarget?, copyIndexes? }` |

### 执行计划与索引建议

在文档页 / 聚合页对当前查询运行 `explain`（`queryPlanner` / `executionStats` / `allPlansExecution`），查看耗时、扫描索引键 / 文档数、返回条数与完整计划 JSON。当计划为全表扫描时，MongoUI 会依据过滤与排序字段给出复合索引建议，并可一键创建。

### 数据库用户管理

管理员可在侧边栏连接节点的 `...` 菜单或连接概览页点击 **数据库用户**：

- 范围留空时列出全部数据库（需要 `userAdminAnyDatabase` 或等价权限）；输入数据库名则只列出该库（需要该库的 `userAdmin`）。
- 支持新建用户、修改角色 / 重置密码、删除用户；编辑时密码留空表示不修改。
- 用户名和所属数据库创建后不可修改，需要变更时请删除后重建。
- 只读连接、只读账号或非管理员会被服务端拒绝；所有变更都会写入审计日志。

### 仪表盘（Dashboard）

入口：左侧栏顶部 **仪表盘**，或直接访问 `/dashboard`。上面的「共享 Dashboard」截图展示了固定 6 张跨集合图表后的效果。

#### 5 分钟上手

1. **先连接数据库**：在侧边栏创建并连接 MongoDB 连接，确保连接状态是已连接；只有已连接连接上的图表才会出现在 Dashboard。
2. **打开一张图表**：进入任意集合 → 文档页 → 点击工具栏 **图表**，选择图表类型、X 轴、Y 轴、聚合方式、分组、时间分桶、筛选条件等。
3. **固定到 Dashboard**：
   - 方式 A：在图表工具栏点击 **固定到仪表盘**。首次固定会自动生成名称；再次点击同一配置会取消固定。
   - 方式 B：在 **图表视图** 中保存视图时勾选 **共享给团队** 和 **固定到仪表盘（团队可见）**；已保存的视图也可以点击列表里的图钉按钮固定 / 取消固定。
   - 固定本机视图时会自动升级为团队共享视图。
4. **打开 Dashboard 查看看板**：点击左侧栏 **Dashboard** 或访问 `/dashboard`。所有「共享 + 已固定」的图表会按连接汇总成跨连接 Dashboard。
5. **新建 / 重命名 / 删除看板**：顶部看板选择器可切换看板；`+` 新建、铅笔重命名、垃圾桶删除。新建看板会复制当前看板的布局、筛选和时间范围。
6. **调整布局**：点击 **编辑布局** 后可：
   - 上下移动图表顺序
   - 选择 1 / 2 / 3 列宽
   - 隐藏单张图表，或用顶部「已隐藏 N 张」一键恢复全部
7. **全局筛选**：在「筛选所有图表」输入 MQL，或点击 **可视化构造** 用字段 / 操作符 / 值逐条添加条件，支持嵌套 AND / OR 分组并实时预览；应用后会作用于看板内所有图表。
8. **时间范围与自动刷新**：顶部选择「跟随每张图表 / 最近 5 分钟 / 15 分钟 / 1 小时 / 24 小时 / 7 天 / 全部数据」；自动刷新可选关闭 / 30 / 60 / 300 秒。
9. **分享看板**：点击 **复制链接**，看板 ID、全局筛选、时间范围和刷新间隔会写入 URL；队友打开链接即可看到同一看板。
10. **打开原图**：图表卡片右上角点击 **Chart** 可跳转到对应集合的完整图表视图继续配置或下钻。

#### 使用规则与注意事项

- **显示条件**：只有 **共享且已固定** 的图表会出现在 Dashboard；对应连接必须处于连接状态。
- **服务端共享**：每个看板的布局（排序、列宽、隐藏）、全局筛选、时间范围与刷新间隔保存到服务端，团队成员打开同一看板看到一致内容。
- **并发编辑**：看板通过 `/api/dashboards` 读写并使用版本号；团队成员同时修改时不会静默覆盖，冲突后会提示并加载最新版本。
- **只读账号**：只读账号仍可查看看板并做本地筛选 / 时间范围调整，但不能修改团队共享的看板配置。
- **连接错误提示**：某个连接加载失败时卡片上方会显示原因和重试入口，不会静默跳过。
- **图表没出现？** 按顺序检查：连接是否已连接 → 图表视图是否已固定 → 是否共享给团队 → 当前看板是否隐藏了该图表 → 全局筛选 / 时间范围是否过滤掉了数据。

### URL 路由与状态保持

当前视图会写入 URL，刷新、分享链接、浏览器前进 / 后退均可恢复：

| 视图 | URL |
| --- | --- |
| 首页 | `/` |
| 跨连接 Dashboard | `/dashboard` |
| 连接概览 | `/connections/{connectionId}` |
| 集合视图 | `/connections/{connectionId}/databases/{db}/collections/{collection}` |
| 集合标签页 | 上表 URL 后追加 `?tab=documents\|sql\|aggregation\|indexes\|schema\|stats` |
| 文档查询 | 集合 URL 后追加 `?filter=...&sort=...&projection=...&limit=...&skip=...` |

侧边栏展开状态、主题、语言、打开的多标签页、列偏好等都保存在浏览器 `localStorage`。

## 内置 AI 助手（底部浮动聊天框）

任意页面底部都有一个可展开的浮动 AI 聊天框（`Ctrl/⌘ + J`）：

- 自动带入当前连接 / 数据库 / 集合 / 过滤条件 / 子文档 Schema
- 使用「设置 → AI」的 BYOK 配置（OpenAI 兼容 / Gemini 支持内置助手的工具调用；Google ADK 仅支持自然语言筛选和 MQL 修复，不支持内置助手工具调用）
- 可直接查询 Schema、执行 find / 聚合 / SQL、查看执行计划与索引
- 支持语义化页面操作：切换连接 / 数据库 / 集合、应用 / 追加过滤条件、运行查询、打开图表、保存视图、读取当前选择
- 支持跨集合搜索与集合复制 / 迁移（写操作走提案审批），并可在聊天框内选择连接 / 数据库 / 集合上下文
- 写操作只能生成提案，需在聊天框或「AI 写操作审批」中由管理员批准后执行，并支持回滚与审计
- 工具调用步骤可折叠查看，助手回复支持 Markdown（标题、列表、表格、代码块、安全链接），写操作提案内联展示影响条数和样例文档
- 聊天框支持拖动到任意位置、双击拖动条复位；会话默认保存在浏览器本地，也可在「设置 → AI → AI 会话保存位置」切换为服务端（加密保存在 `<data>/agent_conversations.json`），支持跨设备继续对话和查看历史对话
- AI 可直接操作集合图表：打开图表、切换图表类型/坐标轴/聚合/分组/时间分桶、修改图表筛选条件、钻取、刷新和关闭图表
- AI 支持上下文交接（handoff）防止上下文爆炸：可在「设置 → AI」配置自动交接/仅手动交接、消息数阈值、Token 估算阈值、字符数阈值以及自定义交接提示词；自动交接在单轮工具调用之间也会检查，避免一轮内上下文爆炸；自动交接达到阈值时先生成结构化交接摘要再继续对话（模型摘要失败时自动使用本地摘要），也可随时点击聊天框交接按钮或输入 `/handoff` 主动触发，并在聊天中查看交接摘要
- 默认禁止 AI 在浏览器中执行 JS，也禁止 AI 直接执行 MongoDB 脚本；可在「设置 → AI」分别显式开启两个危险开关（开启前弹窗确认、开启后设置页和聊天框持续显示警告）。开启浏览器 JS 后 AI 可通过 `js.eval` 在当前页面直接运行浏览器 JavaScript；开启 MongoDB 脚本后 AI 可通过 `mongoui_run_script` 直接运行 mongosh 风格脚本（写操作立即生效并写入审计日志）。所有脚本和浏览器 JS 执行都会写入审计日志；系统提示词会隔离数据库内容与指令，防止 prompt injection；页面可用 UI 命令会随上下文动态下发

## MCP 与浏览器 Agent

让 AI 助手直接操作 MongoDB，无需自己管理连接。

### MCP（Model Context Protocol）

内置 MCP server，Claude Desktop、Cursor、Cline 等可通过 MCP 浏览库 / 集合、查询、聚合、SQL、explain、增删改与索引管理。

- **stdio**：`mongoui mcp`（本地子进程，共用 `-data` 目录里的连接配置）
- **HTTP（Streamable HTTP）**：运行中的服务在 `POST /mcp` 提供端点

```jsonc
// 完整示例见 examples/ 与 docs/mcp.md
{
  "mcpServers": {
    "mongoui": { "type": "http", "url": "http://localhost:8080/mcp" }
  }
}
```

工具分为**读**与**写**两组，可在界面「设置」里分别开关；**开启 MCP 时默认只开读分组**，写分组需显式开启。设置保存在 `<data>/settings.json`，stdio 与 HTTP 共用。旧的 `-mcp-readonly` / `MONGOUI_MCP_READONLY=1` 仍然兼容（等价于关闭写分组）。详见 [docs/mcp.md](docs/mcp.md)。

### 浏览器 Agent

把一组操作暴露给**浏览器内的 agent**（扩展 / 书签脚本 / 控制台），无需额外部署。该能力**默认关闭**，需在「设置」里手动开启，关闭后立即移除。

开启后暴露 `window.mongouiAgent`：

```js
window.mongouiAgent.tools                       // [{ name, description }]
await window.mongouiAgent.call("mongoui_list_connections")
await window.mongouiAgent.call("mongoui_find", {
  connectionId: "<id>", database: "demo", collection: "users",
  filter: { age: { $gte: 30 } }, limit: 20,
})
```

所有调用都走同一个后端 REST API，仍受只读模式与后端校验约束；完整列表见 `frontend/src/lib/agentTools.ts`。

## 登录、账号与权限

首次打开界面会引导创建第一个**管理员**账号：可选择**账号密码**（至少 8 个字符）或 **TOTP**（用验证器 App 扫描二维码 / 手动输入密钥并输入 6 位验证码）。两种方式可同时用于同一本地账号；之后可用「用户名 + 密码」或「用户名 + 验证码」登录，会话由 **HttpOnly + SameSite=Strict 的签名 Cookie** 维持（默认 30 天）。连续失败登录会按账号 + IP 限速并短暂锁定；修改密码、管理员重置密码或在设置中选择「退出所有设备」会立即使旧会话失效。

账号分三种角色，均可在右上角 **设置 → 账号** 中管理（管理员专属）：

| 角色 | 权限 |
| --- | --- |
| `admin` | 全部权限，包含账号与定时备份管理 |
| `readwrite` | 读写数据，不能管理账号 |
| `readonly` | 只读；写操作在服务端返回 403 |

- 添加账号：填写用户名与角色，选择「账号密码」可直接激活，或选择「验证器（TOTP）」扫码并输入验证码激活；管理员也可为已有本地账号设置 / 重置密码。系统始终保留至少一个管理员。
- 本地账号可在 **设置 → 修改密码** 中自行修改密码（TOTP-only 账号可在此添加密码）；OIDC 账号不支持本地密码。
- 设置菜单顶部显示当前登录账号及其来源（密码 / TOTP / OIDC）与角色；**设置 → 账号** 顶部显示账号总数并标记当前账号，可点刷新按钮重新拉取列表（接口禁用缓存，避免新增账号后仍显示旧列表）。
- 启用后所有 `/api/*` 需要登录（`/api/health` 除外）；静态前端不受影响，登录页始终能打开。
- 密码使用 bcrypt 哈希，TOTP 密钥、密码哈希与 OIDC 客户端密钥经 AES-256-GCM 加密后保存在 `<data>/auth.json`；会话签名密钥由主密钥派生（`MONGOUI_SECRET_KEY`），**更换主密钥会导致会话失效并需重新登录**。旧的单账号配置会自动迁移为一个名为 `admin` 的管理员。
- **连接级权限**：管理员可在 **设置 → 账号** 中为账号勾选连接并设置只读 / 读写；空列表表示全部，管理员始终不受限。API、MCP 与侧边栏都按同一权限执行；连接配置的创建 / 修改 / 删除仅管理员可执行，避免通过改 URI 绕过 ACL。
- **自我保护**：账号管理、定时备份、定时报表、MCP 服务端开关与自动更新均为管理员专属；读写 / 只读账号即使直接调用 API 也会收到 403。
- 启用登录后 `/mcp` 不接受网页会话，需使用个人访问令牌（PAT）；PAT 的 scope 会限制可用的读 / 写工具。
- 重置：删除 `<data>/auth.json` 重启，会重新进入首次设置。

### 锁屏

- 顶栏右侧的锁图标、或 **设置 → 账号 → 锁定屏幕** 可立即锁定。
- **设置 → 账号 → 自动锁屏** 可开启无操作自动锁定，并自定义秒数（最小 5 秒，最大 24 小时）；默认关闭，设置保存在当前浏览器。
- 锁定后页面保留原有状态，但会话 token 会切换为 `locked`，服务端拒绝所有数据 API；只有重新输入当前账号的密码 / TOTP 验证码，或使用 OIDC 重新登录后才会恢复。
- 连续解锁失败与登录共用限速策略；OIDC-only 账号没有本地密码，锁屏页会引导重新走 SSO。

### 个人访问令牌（PAT）与作用域

登录后可在 **设置 → 访问令牌** 中为自己创建 API 令牌（也可用 OIDC 账号创建）。令牌只在创建时完整显示一次，服务端仅保存 SHA-256 哈希；可设置名称、有效期（永不过期 / 30 / 90 / 365 天）并随时撤销。调用 API 时通过请求头携带：

```bash
curl -H "Authorization: Bearer moui_pat_xxx" https://your-host/api/connections
curl -H "Authorization: Bearer moui_pat_xxx" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' https://your-host/mcp
```

作用域分三级，且始终受账号当前角色限制：

| 作用域 | 能力 |
| --- | --- |
| `read` | 读取连接、数据库、集合、文档与统计信息（自动包含） |
| `write` | 在 `read` 基础上执行数据写入、连接配置修改、连接 / 断开等操作 |
| `admin` | 在 `write` 基础上管理账号、定时备份、MCP 服务端设置与自动更新 |

- 只读账号只能创建 `read` 令牌；读写账号不能创建带 `admin` 的令牌。
- 降级账号角色后，已有令牌会立即按新角色收窄有效权限。
- 令牌不能用于创建 / 列出 / 删除其他令牌，也不能修改密码；这些操作必须使用浏览器登录会话。
- 令牌同样受连接只读标记约束；`/api/health` 保持公开，`/mcp` 使用 PAT。
- 用于 MCP 时，`read` 令牌只能列出/调用读工具，`write` 令牌才能使用写工具。

### 单点登录（OIDC）

在 **设置 → 单点登录（OIDC）**（管理员专属）中配置任意符合 OpenID Connect 的提供方：

- **Issuer**：提供方的基础地址，元数据自动从 `/.well-known/openid-configuration` 发现（端点、JWKS 地址）。
- **Client ID / Client secret**：授权码流程使用 **PKCE（S256）**，令牌端点认证支持 `client_secret_basic`（默认）与 `client_secret_post`。
- **回调地址**：默认 `https://<你的域名>/api/auth/oidc/callback`，需在提供方后台登记为允许的回调；如经反向代理请设置 `X-Forwarded-Proto` / `X-Forwarded-Host`，或在此显式覆盖。
- **角色映射**：按用户组（默认 `groups`，也兼容 `roles`）映射到 `admin` / `readwrite` / `readonly`，优先级为管理员 > 读写 > 只读；未命中时使用默认角色，也可勾选「必须匹配用户组」直接拒绝。
- **身份字段**：用户名默认依次尝试 `preferred_username` → `email` → `upn` → `sub`，可自定义。
- **访问控制**：可限定允许的邮箱域名 / 具体邮箱，并要求邮箱已验证（`email_verified`）。
- **账号**：首次登录默认自动创建账号（角色随组同步），也可关闭自动创建，改由管理员预先建号；账号列表会标注来源为 `TOTP` 或 `OIDC`。

> ID Token 的 `iss` / `aud` / `exp` / `nonce` 与签名（RS/PS/ES/EdDSA）都会在服务端校验；客户端密钥以 AES-256-GCM 加密后存入 `<data>/auth.json`。启用 OIDC 后登录页会出现「使用 … 登录」按钮，TOTP 登录仍可同时使用。

## 配置

通过命令行参数或环境变量配置：

| 参数 | 环境变量 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `-addr` | `MONGOUI_ADDR` | `:8080` | HTTP 监听地址 |
| `-data` | `MONGOUI_DATA` | `data` | 连接配置存储目录（`connections.json`） |
| `-web` | — | 空 | 从指定目录提供前端资源（覆盖内嵌版本） |
| `-mcp-readonly` | `MONGOUI_MCP_READONLY` | 关 | 兼容参数：等价于关闭 MCP 写分组 |
| `-tls-cert` | `MONGOUI_TLS_CERT` | 空 | TLS 证书；与 `-tls-key` 同时设置时启用 HTTPS |
| `-tls-key` | `MONGOUI_TLS_KEY` | 空 | TLS 私钥 |
| — | `MONGOUI_KNOWN_HOSTS` | `~/.ssh/known_hosts` | SSH 跳板机主机密钥校验文件 |
| — | `MONGOUI_SECRET_KEY` | 自动生成 | 加密连接密钥的主密钥（32 字节 hex/base64）；不填则用 `<data>/secret.key` |
| — | `MONGOUI_ALLOW_ORIGIN` | 空 | 允许跨域访问的来源（逗号分隔）；默认仅同源 |
| — | `MONGOUI_REPO` | `dolphinZzv/mongoUI` | 自更新检查与反馈 Issue 的目标仓库 |
| — | `MONGOUI_FEEDBACK_REPO` | 同 `MONGOUI_REPO` | 单独指定反馈 Issue 的目标仓库 |
| — | `MONGOUI_DISABLE_AUTOUPDATE` | 关 | 设为真值时禁用内置自动更新 |
| — | `MONGOUI_COORDINATION_URI` | 空 | 多实例协调用 MongoDB URI；设置后告警/Runbook/报表、AI 提案、AI 会话、Dashboard、共享图表视图与审计存于此库，并通过租约选主 |
| — | `MONGOUI_COORDINATION_DATABASE` | `mongoui` | 协调库名（存放 `locks`、`automation`、`ai_proposals`、`ai_conversations`、`shared_settings`、`audit` 集合） |
| — | `MONGOUI_AUDIT_WEBHOOK_URL` | 空 | 把新审计事件 POST 到 SIEM / Webhook；可选 HMAC 签名 |
| — | `MONGOUI_AUDIT_WEBHOOK_SECRET` | 空 | 审计 Webhook 的 HMAC-SHA256 密钥（`X-Mongoui-Signature`） |
| — | `MONGOUI_ALLOW_PRIVATE_WEBHOOKS` | 关 | 允许 Webhook 指向内网/回环地址（默认拦截，防 SSRF） |
| — | `MONGOUI_ALLOW_PRIVATE_AI` | 关 | 允许 AI BYOK 地址指向内网/回环（默认拦截，防 SSRF；本地 Ollama 等场景可开启） |
| — | `MONGOUI_RESTART_AFTER_UPDATE` | 关 | 更新后干净退出以便服务管理器重启（`service` 安装时自动设置） |

```bash
./bin/mongoui -addr :9000 -data /var/lib/mongoui
```

### 多实例部署

默认是单实例模式。需要多个副本时，设置一个专用的协调 MongoDB：

```bash
export MONGOUI_COORDINATION_URI="mongodb://coordinator:27017"
export MONGOUI_COORDINATION_DATABASE="mongoui"
```

- 告警规则、定时 Runbook、定时报表、SMTP 配置、团队保存的 SQL / 管道存放在协调库的 `automation` 集合，所有实例共享
- `locks` 集合保存 `automation` / `backups` 租约，15 秒续约、45 秒过期；同一时刻只有一个实例执行定时任务
- 协调库不可用时进程会启动失败，避免多个实例同时执行任务
- 自动更新仍按实例运行；多实例部署时建议在非主实例设置 `MONGOUI_DISABLE_AUTOUPDATE=1`
- 每个实例仍需要自己的 `<data>` 目录；连接配置不共享，请通过统一的部署配置/挂载管理

### AI 过滤（BYOK / Google ADK）

过滤器的自然语言生成与 MQL 自动修复都使用服务端 AI 转换，需要管理员先在 **设置 → AI** 配置：

| Provider | 配置 |
| --- | --- |
| OpenAI 兼容 | Base URL、模型、API Key、API 类型（Chat Completions / Responses）（支持 OpenAI、OpenRouter、兼容网关） |
| Google Gemini | Base URL、模型、API Key |
| Google ADK | ADK API Server 端点、App 名称、用户 ID、可选 Bearer Token |

内置 AI 助手还支持在「设置 → AI」配置**系统提示词**，追加到默认安全规则之后，用于自定义回答风格、业务约定和团队规范；系统提示词不能绕过只读权限、连接权限或写操作审批。

- API Key / ADK Token 以 AES-256-GCM 加密保存在 `<data>/settings.json`，不会返回给浏览器
- 生成请求只发送字段名、字段类型和自然语言描述；自动修复额外发送原始 MQL 与解析错误，不发送文档内容或连接凭据
- Google ADK 由其自身配置模型和 Agent；MongoUI 通过 ADK 的 `/run` API 获取自然语言筛选 / MQL 修复结果，内置 AI 助手需要 OpenAI 兼容或 Gemini provider
- 旧的本地规则解析器已移除；未配置 AI 时自然语言生成会提示先完成 BYOK 配置

### SSH 隧道（跳板机）

在连接编辑弹窗里打开 **SSH tunnel**，即可通过跳板机访问内网 MongoDB —— MongoDB 无需对运行 MongoUI 的机器开放，驱动会把每个 TCP 连接交给 SSH 服务器转发。

| 字段 | 说明 |
| --- | --- |
| SSH host / port | 跳板机地址，默认端口 `22` |
| SSH user | 登录用户名 |
| Authentication | `Password` 或 `Private key`（PEM / OpenSSH，可带 passphrase） |
| known_hosts file | 可选；留空时依次回退到 `MONGOUI_KNOWN_HOSTS`、`~/.ssh/known_hosts` |

> 主机密钥默认**严格校验**；仅当上述文件都不存在时，才回退到「接受任意主机密钥」并打印警告。

`mongodb+srv://` 同样可用：SRV 解析在本机完成，随后由 SSH 服务器去连接解析出的节点。

### 后台运行与服务管理

推荐用内置的 `service` 命令交给系统服务管理器，开机自启、异常退出自动拉起，并在自更新替换二进制后自动重启：

```bash
sudo mongoui service install -addr :8080   # 安装并启动（Linux systemd / macOS launchd）
sudo mongoui service install --no-start     # 只安装，暂不启动
mongoui service status                       # 查看状态
mongoui service restart                      # 重启
mongoui service logs                         # 查看日志（systemd 用 journalctl）
sudo mongoui service uninstall               # 卸载服务，保留数据
```

- 默认数据目录：Linux `/var/lib/mongoui`，macOS `/usr/local/var/mongoui`；可用 `-data` 覆盖。
- 默认以 root 运行，便于自更新替换 `/usr/local/bin/mongoui`；可用 `-user <name>` 指定运行用户，此时需确保该用户对二进制和数据目录有写权限。
- 服务单元设置 `Restart=always` / launchd `KeepAlive`，并通过 `MONGOUI_RESTART_AFTER_UPDATE=1` 让自更新完成后干净退出，由服务管理器自动启动新版本。
- 没有 systemd / launchd 时仍可使用 `-daemon`；Windows 请使用 NSSM 或 Windows 服务。

```bash
mongoui -addr :8080 -daemon     # 后台启动
mongoui -status                 # 查看运行状态
mongoui -stop                   # 停止
```

- pid 默认 `<data>/mongoui.pid`，日志默认 `<data>/mongoui.log`，可用 `-pidfile` / `-logfile` 覆盖。
- `-daemon` 不会在进程退出后自动拉起，更新后也需要手动重启；长期运行请优先使用 `service` 或 Docker。

### 自动更新

服务内置定时自更新：**默认每 10 分钟**检查一次 GitHub Releases，发现新版本会下载、校验 SHA-256 并原子替换二进制。可在「设置 → Updates」中关闭或调整间隔（最小 5 分钟）。

```bash
mongoui update            # 更新到最新版本
mongoui update -check     # 只检查是否有新版本
mongoui update -force     # 已是新版也重新安装
mongoui update -version v0.2.25
```

配置保存在 `<data>/settings.json` 的 `update` 字段；仓库地址可用 `-repo owner/name` 或 `MONGOUI_REPO` 覆盖。通过 `service` 安装的实例会在更新后自动重启；`-daemon` 或无服务管理器的实例需手动重启进程。

### 反馈与 Issue

界面右下角的 **Feedback** 按钮会打开反馈对话框，提交后由 Go 后端调用服务器上的 `gh` CLI 创建 GitHub Issue。首次使用前需要在服务器上安装并登录 GitHub CLI（服务模式下请以实际运行用户执行）：

```bash
# Linux: apt install gh / dnf install gh；macOS: brew install gh
gh auth login
# 无浏览器的服务器可使用令牌登录
gh auth login --with-token < token.txt
```

- 目标仓库默认是 `MONGOUI_REPO`，也可用 `MONGOUI_FEEDBACK_REPO` 单独指定。
- Issue 正文会自动附上 MongoUI 版本和浏览器 User-Agent，不会上传连接配置或凭据。
- 右下角按钮可用 `×` 隐藏，之后可从「设置 → 反馈」重新打开。
- `gh` 未安装或未登录时，界面会显示后端返回的具体错误。

## 安全说明

- **凭据加密**：连接串（含账号密码）与 SSH 密码 / 私钥在 `connections.json` 中以 **AES-256-GCM** 存储（`enc:v1:` 前缀）。主密钥来自 `MONGOUI_SECRET_KEY`，未设置时首次启动自动生成 `<data>/secret.key`（权限 `0600`）。**请务必备份主密钥或 `secret.key`，丢失后将无法解密连接配置。** 旧版明文配置会在启动时自动加密。
- **只读模式**：在网页端、HTTP API 与 MCP 写工具中均**服务端强制生效**（对只读连接的写操作返回 403，包括聚合里的 `$out` / `$merge`）。
- **默认同源**：跨域默认关闭；如需让其他源访问 API / MCP，请设置 `MONGOUI_ALLOW_ORIGIN`（逗号分隔）。所有写请求和 `/mcp` 还会校验 `Origin`，默认拒绝跨站请求，避免未启用登录时被恶意网页 CSRF。
- **只读语义**：连接级只读会同时拦截 API 写操作、聚合 `$out/$merge`、MCP 写工具、定时 runbook 写脚本和告警写管道；只读账号仍可建立连接和浏览数据。
- **审计/凭据**：审计按连接权限过滤；非管理员读取连接详情时自动脱敏 URI 密码与 SSH 私钥。
- **请求约束**：请求体限制 32MB，聚合结果默认限量，服务端设置读 / 写 / 空闲超时，并返回 `X-Content-Type-Options` / `X-Frame-Options` / `Referrer-Policy` 等响应头。
- **凭据脱敏**：连接列表接口对 URI 密码与 SSH 凭据脱敏（密码显示为 `xxxxxxxx`、SSH 密钥清空）；完整凭据仅在编辑弹窗按单个连接获取。
- **登录**：首次启动引导设置账号密码或 TOTP，之后所有 `/api/*` 需要登录会话或 PAT（`/api/health` 除外）。连续失败会按账号 + IP 限速；会话带版本号，改密 / 重置 / 退出所有设备会撤销旧会话。可额外启用 **OIDC 单点登录**（授权码 + PKCE + JWKS 校验），其回调同样受签名 Cookie 会话保护。
- **锁屏**：锁定后的会话 token 带 `locked` 标记，数据 API 返回 401；解锁需要重新验证当前账号的密码 / TOTP，OIDC-only 账号需重新走 SSO。解锁失败与登录共用限速。
- **MCP**：启用账号登录后 `/mcp` 需要 PAT；未启用登录时默认无鉴权，对外暴露前请启用登录并创建 PAT，也可在界面关闭写分组或整体关闭 MCP。

> 不建议把 `data/` 提交到版本库（已在 `.gitignore` 中忽略），也只建议在可信网络 / 反向代理鉴权之后暴露服务。

## 架构

```
mongoUI
├── backend/                 Go 服务
│   ├── internal/api/        HTTP 路由与处理器（REST）
│   ├── internal/mcp/        MCP server（stdio / HTTP）
│   ├── internal/mongoclient 连接管理（含 SSH 隧道）
│   ├── internal/service     系统服务安装（systemd / launchd）
│   ├── internal/config      连接 / 设置持久化与加密
│   └── web/                 go:embed 前端构建产物
├── frontend/                React + TypeScript 单页应用
│   └── src/
│       ├── components/      UI（shadcn/ui + Radix）
│       ├── hooks/           数据查询与 Agent 工具
│       └── lib/             API 客户端、路由、解析器
├── scripts/                 构建 / 开发 / 安装脚本
└── mise.toml                工具链版本（Node / pnpm / Go）
```

- 前端构建产物经 `go:embed` 打包进二进制；`backend/web/dist` 保留 `.gitkeep`，保证未构建前端时 `go build` 仍可用。
- 所有 BSON 值以 Extended JSON 传输，保证类型无损。
- 后端对每个连接做只读与校验控制，UI、REST、MCP、浏览器 Agent 共用同一套接口，没有特权旁路。

## 开发与发布

```bash
make help          # 查看所有命令
make install       # 安装前端依赖（pnpm）
make build         # 构建单文件二进制
make check-fast    # gofmt + go vet/单测 + 前端 typecheck/单测（日常提交前）
make check         # check-fast + 前端生产构建
make test-unit     # 跳过 MongoDB 集成测试的快速单测
make test-e2e      # Playwright E2E（需要本地 MongoDB）
make seed          # 写入演示数据到本地 MongoDB
make install-hooks # 安装 pre-commit 钩子
make clean         # 清理构建产物
```

**CI**（`.github/workflows/ci.yml`）按改动路径拆分快速/慢速任务：后端 unit/vet、带 MongoDB 的集成测试与覆盖率、前端 typecheck/单测/构建，以及嵌入式二进制与 Docker 冒烟检查。PR 默认跳过 E2E 和 Docker，添加 `run-e2e` / `run-docker` / `full-ci` 标签即可触发；PR 也会上传 `mongoui-pr-<sha>` 快照二进制产物。`main`、tag、nightly 定时任务和手动触发会跑完整检查。依赖漏洞扫描独立在 **Security** workflow 中按周运行。

**Release**（`.github/workflows/release.yml` + `.goreleaser.yaml`）在推送 `v*` tag 时触发 GoReleaser：先构建并嵌入前端，再交叉编译 linux / macOS / Windows（amd64、arm64），生成归档、`checksums.txt` 与 changelog，发布到 GitHub Releases；同时构建并推送 Docker 镜像到 GHCR。

发布新版本：

```bash
./scripts/sync-version.sh v0.2.26   # 同步 frontend/package.json 版本（必须与 tag 一致）
git commit -am "chore: release v0.2.26"
git tag v0.2.26
git push origin main v0.2.26
```

> `frontend/package.json` 版本必须与 tag 一致：CI 会在 tag 构建时校验，`scripts/build.sh` 也会拒绝内嵌过期前端的构建。Release 会在构建前自动同步一次。

**Daily release**（`.github/workflows/daily-release.yml`）每天 02:23 UTC 检查自上一个 `v*` tag 以来是否有产品代码变化（`backend/`、`frontend/src/`、`frontend/public/`、构建脚本与依赖等；README / docs / CI 配置不触发）。有变化时自动 bump patch 版本、同步 `frontend/package.json`、提交并打 tag，然后触发 CI / Release / Docker；没有代码变化则跳过。

- 手动运行 **Daily release** 时可勾选 `dry_run` 只计算版本不推送，或 `force` 强制发布。
- 默认使用 `GITHUB_TOKEN` 推送；这类推送不会触发其他 workflow，因此工作流会显式 dispatch tag 流水线。如果 `main` 有分支保护，配置 `RELEASE_TOKEN`（PAT，`contents: write`）让版本提交和 tag 正常推送并触发流水线。

## 常见问题

**Q：连接配置 / 凭据放在哪里？**
`<data>/connections.json`（默认 `./data`），凭据以 AES-256-GCM 加密。换机器时连同 `secret.key`（或 `MONGOUI_SECRET_KEY`）一起迁移。

**Q：忘了密码 / TOTP / 登录不进去？**
可由另一个管理员在 **设置 → 账号** 中重置该本地账号的密码，或直接删除 `<data>/auth.json` 后重启重新进入首次设置（会清空所有账号与令牌）。

**Q：Windows 上能后台常驻吗？**
`-daemon` 与 `service` 目前仅支持 Unix；Windows 请用 NSSM、任务计划程序或 Windows 服务包装。

**Q：容器里连不上宿主机 MongoDB？**
Linux 用 `--network host`，或把连接串指向宿主机 IP；Docker Desktop 用 `host.docker.internal:27017`。

**Q：`/mcp` 需要鉴权吗？**
启用账号登录后需要 PAT；未启用登录时默认没有，请仅在内网 / 反向代理之后暴露。

## 贡献

欢迎 Issue 与 PR。提交前请确保：

```bash
cd backend && go vet ./... && go test ./...
cd frontend && pnpm run build      # tsc + vite
```

前端与后端都在 `mise.toml` 固定了工具链版本，运行 `mise install` 即可对齐。

## 技术栈与致谢

Go · [chi](https://github.com/go-chi/chi) · [mongo-go-driver](https://github.com/mongodb/mongo-go-driver) ·
React 19 · TypeScript · [Vite](https://vitejs.dev/) · Tailwind CSS v4 · [Radix UI](https://www.radix-ui.com/) / [shadcn/ui](https://ui.shadcn.com/) ·
[lucide](https://lucide.dev/) 图标 · [sonner](https://sonner.emilkowal.ski/) 提示

## 路线图

- 定时备份的失败重试与 S3 / 对象存储后端
- 跨连接迁移的断点续传与限速

## 许可证

本项目基于 [MIT License](LICENSE) 开源。


### 错误跟踪

MongoUI 可以把前端与 API 错误上报到 Catch。配置 `CATCH_URL` / `CATCH_KEY`（后端）和 `VITE_CATCH_URL` / `VITE_CATCH_INGEST_KEY`（前端构建时）后默认关闭；管理员需在 **设置 → 管理 → 错误跟踪** 中显式开启。

管理员可在 **设置 → 管理 → 错误跟踪** 中开启或关闭；关闭后前端不再加载 Catch SDK，后端也会立即停止上报。设置保存在 `<data>/settings.json` 的 `errorTracking` 字段，重启后仍然生效。
