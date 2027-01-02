<div align="center">

# MongoUI

**把 MongoDB 日常操作变简单的自托管管理台**

[![Release](https://img.shields.io/github/v/release/dolphinZzv/mongoUI?sort=semver)](https://github.com/dolphinZzv/mongoUI/releases)
[![Docker](https://img.shields.io/badge/ghcr.io-mongoui-2496ED?logo=docker&logoColor=white)](https://github.com/dolphinZzv/mongoUI/pkgs/container/mongoui)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[解决什么问题](#解决什么问题) · [界面预览](#界面预览) · [快速开始](#快速开始) · [怎么用](#怎么用) · [安全](#安全与团队) · [部署文档](docs/operations.md)

</div>

---

## 解决什么问题

- **查数据不想写命令**：在文档页用 MQL 过滤、可视化构造器、右键筛选、列筛选和快捷模板，直接定位目标数据。
- **想看趋势 / 做监控**：把查询结果一键变成图表，固定到共享 Dashboard，跨连接查看关键指标。
- **SQL / 聚合 / 导入导出来回切工具**：一个界面里完成 SQL、聚合、图表、Explain、索引建议、导入导出和集合复制。
- **团队要共享看板**：共享 Dashboard、团队查询、团队别名、账号权限和审计日志开箱即用。
- **不想等大结果集和慢页面**：文档 / 查询结果渐进渲染，切页和刷新保留旧结果并预取下一页；集合 schema / 统计请求去重缓存；Dashboard 图表懒加载、旧图保留刷新并暂停屏幕外轮询。
- **想让 AI 帮忙查库和操作页面**：内置 AI 助手自动带入当前连接 / 库 / 集合 / 过滤条件，直接查数据、改筛选、开图表；写操作走审批、回滚和审计。
- **担心 AI 或成员误操作**：只读连接、连接级权限、PAT 作用域、写操作审批、危险能力默认关闭、全链路审计。
- **想接入自己的 AI 客户端**：内置 MCP server，Claude Desktop、Cursor、Cline 等可以直接查询和管理 MongoDB。

## 界面预览

> 本页截图由 `make docs-screenshots` 从真实界面自动生成；GitHub Actions 会在前端 / 后端更新后自动刷新 `docs/` 图片并提交，不需要手工维护静态截图。AI 助手截图使用真实 LongCat 模型生成。

### 内置 AI 助手（底部浮动聊天框）

![内置 AI 助手](docs/agent-dock-markdown.png)

在任意页面底部直接向 AI 提问：自动带入当前上下文，流式显示回复，通过工具调用查询数据、生成聚合并执行页面操作（应用过滤条件、运行查询、打开图表、保存视图）；写操作只生成提案，需管理员批准后执行并支持回滚与审计。

### 共享 Dashboard

![共享 Dashboard](docs/dashboard-light.png)

把常用图表固定到 Dashboard，跨连接监控关键指标：多个命名看板、1/2/3 列宽布局、全局筛选与可视化构造器、全局时间范围、自动刷新、团队共享和链接分享。

### 集合浏览

![集合浏览](docs/home-light.png)

### 列子查询渲染（悬停查看）

![列子查询渲染](docs/subquery-render.png)

在列菜单的 **渲染为** 中选择 **子查询**，配置目标数据库、集合、匹配字段与每页条数。悬停单元格即可用当前值查询并浮动展示结果表格，支持分页和 MQL 二次筛选，结果按单元格值与查询条件缓存 30 秒。

### 左表右图

![表格与可视化](docs/split-view.png)

### 单元格右键查询

![右键按此值筛选](docs/cell-context-filter.png)

右键任意单元格即可 **按此值筛选 / 仅显示此值 / 排除此值 / 按此字段筛选 / 隐藏此列**，新条件会与当前 MQL 通过 `$and` 合并；ObjectId、日期等原始 BSON 类型保持不变。

## 快速开始

### Docker

```bash
docker run -d --name mongoui -p 8080:8080 -v mongoui-data:/data \
  ghcr.io/dolphinzzv/mongoui:latest
```

打开 <http://localhost:8080>。也可以直接使用仓库内的 compose：

```bash
docker compose up -d
```

> 容器内连接宿主机 MongoDB：Linux 下用 `--network host`，或把连接串指向宿主机 IP；Docker Desktop 用 `host.docker.internal:27017`。

### 一键安装脚本

```bash
curl -fsSL https://raw.githubusercontent.com/dolphinZzv/mongoUI/main/scripts/install.sh | sh
```

指定版本、目录，或顺便安装系统服务：

```bash
curl -fsSL https://raw.githubusercontent.com/dolphinZzv/mongoUI/main/scripts/install.sh \
  | sh -s -- --version v0.2.88 --dir "$HOME/.local/bin"

sh install.sh --dir /usr/local/bin --service
```

### Homebrew（macOS / Linuxbrew）

```bash
brew tap dolphinZzv/tap
brew install mongoui
brew services start mongoui
```

### 直接运行

从 [GitHub Releases](https://github.com/dolphinZzv/mongoUI/releases) 下载对应平台的压缩包，解压后运行：

```bash
./mongoui -addr :8080 -data ./data
```

首次打开会引导创建管理员账号，然后添加 MongoDB 连接即可开始使用。

## 怎么用

### 查库、改数据与看图表

- **文档页**：MQL 过滤框支持高亮、字段和子文档路径补全、错误定位、格式化；右键单元格可按值筛选、复制字段 / JSON / `_id` / `insert` 语句；多选行可批量复制 `insertMany` 和批量更新；支持左右固定列与吸顶固定行。
- **Query 工作台**：SQL 与聚合管道切换使用，结果可切表格 / JSON / 图表；SQL 支持常见 `WHERE / IN / LIKE / GROUP BY / HAVING / ORDER BY / LIMIT / JOIN`。
- **图表**：柱状 / 条形 / 折线 / 面积 / 饼图 / 散点 / 组合图，支持聚合、分组、时间分桶、缩放、钻取、阈值告警、CSV / SVG / PNG 导出。
- **全库搜索**：按值或字段名跨集合搜索，查看每个集合的命中数与样例。
- **Explain 与索引建议**：查看执行计划，发现全表扫描时可一键创建索引。
- **导入 / 导出与集合复制**：JSON / CSV 导入导出、流式下载、跨集合 / 跨库 / 跨连接复制，支持字段映射和索引复制。
- **脚本控制台**：右侧面板带语法高亮、运行/停止、print 输出和结果导出，支持 mongosh 风格脚本（变量、if/else、for...of、while、表达式、游标链、CRUD/索引/聚合/bulkWrite 等常用方法；不支持函数/类定义）；写操作受只读连接与账号角色限制。
- **其他效率功能**：命令面板、快捷键、多标签页、命名视图、团队查询收藏、数据库 / 集合别名、列渲染（链接 / 图片 / HTML / 二维码 / 子查询等）。

### 共享 Dashboard

1. 连接 MongoDB，进入任意集合 → 文档页 → 点击 **图表**，配置图表。
2. 点击图表工具栏的 **固定到仪表盘**，或在 **图表视图** 保存时勾选 **共享给团队** + **固定到仪表盘（团队可见）**。
3. 点击左侧栏 **Dashboard** 或访问 `/dashboard`。
4. 顶部可切换 / 新建 / 重命名 / 删除看板；点击 **编辑布局** 可上下移动、设置 1/2/3 列宽、隐藏图表。
5. 顶部「筛选所有图表」可输入 MQL，或点 **可视化构造** 用字段 / 操作符 / 值拼条件；时间范围和自动刷新也在顶部设置。
6. 点击 **复制链接** 可分享当前看板、筛选、时间范围和刷新配置。

**图表没出现？** 按顺序检查：连接是否已连接 → 图表是否已固定 → 是否共享给团队 → 当前看板是否隐藏 → 全局筛选 / 时间范围是否过滤掉了数据。

### 内置 AI 助手

1. 打开 **设置 → AI / BYOK**，配置 OpenAI 兼容、Gemini 或 Anthropic Claude 模型；内置常用提供商预设（OpenCode、DeepSeek、通义千问、Kimi、智谱、豆包、腾讯混元、MiniMax、小米 MiMo、LongCat 等，含 OpenAI / Anthropic 兼容入口），可一键从提供商的 models 接口加载模型列表，也支持手动填写模型 ID。
2. 在任意页面底部聊天框直接提问，例如：
   - “找出最近 7 天金额大于 100 的订单，按地区汇总”
   - “把当前筛选改成 status=paid，并打开按天统计的折线图”
   - “给当前集合的 email 字段建一个唯一索引”（会生成待审批提案）
3. 写操作会显示审批卡片：批准 → 执行 → 需要时可回滚。
4. 上下文变长时可点击聊天框顶部的 **交接上下文**，或输入 `/handoff`；自动交接阈值和交接提示词可在「设置 → AI → 上下文交接」配置。
5. 危险能力默认关闭：允许 AI 执行浏览器 JS 或直接执行 MongoDB 脚本需要显式开启，开启前有风险确认，开启后持续警告并写入审计。
6. AI 可通过内置反馈工具创建 MongoUI GitHub Issue 提案，但必须经管理员审核并执行后才会真正提交。

### 接入外部 AI（MCP）

- MCP 支持 stdio（`mongoui mcp`）和 HTTP（`POST /mcp`），让 Claude Desktop、Cursor、Cline 等客户端浏览库 / 集合、查询、聚合、SQL、Explain、增删改和索引管理。
- 工具分读 / 写两组，MCP 默认只开读分组；写工具支持预览和审批流程。
- HTTP MCP 使用个人访问令牌（PAT），支持作用域和连接白名单；完整配置见 [docs/mcp.md](docs/mcp.md)。

### 安全与团队

- 支持管理员 / 读写 / 只读角色，以及按账号限制连接和连接级读写权限；只读连接由服务端强制拒绝写操作。
- 支持密码、TOTP 验证器和 OIDC 单点登录；支持个人访问令牌（PAT）及 `read` / `write` / `admin` 作用域。
- 写操作、账号变更、MCP 写操作、AI 提案审批 / 执行 / 回滚、AI 脚本和浏览器 JS 执行都会进入审计日志，支持导出和 Webhook 转发。
- 连接凭据加密保存，支持 SSH 跳板机；请备份 `<data>/secret.key` 或 `MONGOUI_SECRET_KEY`。

### 自动化与运维

- 支持定时备份 / 恢复、告警规则、定时 Runbook、定时报表，以及 Webhook / 邮件通知。
- 支持系统服务安装（Linux systemd / macOS launchd）、后台运行、自动更新。

## 部署与配置

常用配置：`-addr` / `MONGOUI_ADDR`、`-data` / `MONGOUI_DATA`、`MONGOUI_SECRET_KEY`、`MONGOUI_COORDINATION_URI`、`MONGOUI_AUDIT_WEBHOOK_URL`、`MONGOUI_ALLOW_PRIVATE_AI`。

完整环境变量、多实例部署、后台服务、自动更新和常见问题见 [docs/operations.md](docs/operations.md)。

## 许可证

基于 [MIT License](LICENSE) 开源。欢迎 Issue 与 PR。
