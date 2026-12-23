# 部署、配置与运维

## 配置项

通过命令行参数或环境变量配置：

| 参数 | 环境变量 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `-addr` | `MONGOUI_ADDR` | `:8080` | 监听地址 |
| `-data` | `MONGOUI_DATA` | `data` | 数据目录 |
| `-tls-cert` / `-tls-key` | `MONGOUI_TLS_CERT` / `MONGOUI_TLS_KEY` | 空 | 启用 HTTPS |
| `-mcp-readonly` | `MONGOUI_MCP_READONLY` | 关 | 等价于关闭 MCP 写分组 |
| — | `MONGOUI_SECRET_KEY` | 自动生成 | 主加密密钥；不填使用 `<data>/secret.key` |
| — | `MONGOUI_KNOWN_HOSTS` | `~/.ssh/known_hosts` | SSH 跳板机主机密钥文件 |
| — | `MONGOUI_ALLOW_ORIGIN` | 空 | 允许跨域来源（逗号分隔） |
| — | `MONGOUI_DISABLE_AUTOUPDATE` | 关 | 禁用自动更新 |
| — | `MONGOUI_COORDINATION_URI` | 空 | 多实例协调 MongoDB URI |
| — | `MONGOUI_COORDINATION_DATABASE` | `mongoui` | 协调库名 |
| — | `MONGOUI_AUDIT_WEBHOOK_URL` / `MONGOUI_AUDIT_WEBHOOK_SECRET` | 空 | 审计 Webhook 与 HMAC 签名 |
| — | `MONGOUI_ALLOW_PRIVATE_WEBHOOKS` | 关 | 允许 Webhook 指向内网 / 回环 |
| — | `MONGOUI_ALLOW_PRIVATE_AI` | 关 | 允许 AI BYOK 地址指向内网 / 回环（如本地模型） |

```bash
./mongoui -addr :9000 -data /var/lib/mongoui
```

## 多实例部署

默认是单实例模式。需要多个副本时设置协调 MongoDB：

```bash
export MONGOUI_COORDINATION_URI="mongodb://coordinator:27017"
export MONGOUI_COORDINATION_DATABASE="mongoui"
```

- 审计、AI 提案 / 会话、Dashboard / 共享图表视图、自动化数据通过协调库共享，并使用租约选主。
- **单实例限制**：`connections.json`、`settings.json`、认证 / 用户 / PAT 仍是本地文件；多实例必须挂载同一份共享 `<data>` 目录（或自行同步），且避免多实例同时写配置。启动日志会打印提醒。
- 协调库不可用时进程会启动失败，避免多个实例同时执行定时任务。
- 自动更新按实例运行；非主实例建议设置 `MONGOUI_DISABLE_AUTOUPDATE=1`。

## 后台运行与服务管理

```bash
sudo mongoui service install -addr :8080   # 安装并启动系统服务
mongoui service status
mongoui service logs
mongoui service restart
sudo mongoui service uninstall
```

也可以使用 `mongoui -addr :8080 -daemon` 后台运行；Windows 建议使用 NSSM 或 Windows 服务。

## 自动更新

服务默认每 10 分钟检查一次 GitHub Releases，发现新版本会下载、校验并替换可执行文件；可在「设置 → Updates」中关闭或调整间隔。

```bash
mongoui update            # 更新到最新版本
mongoui update -check     # 只检查是否有新版本
mongoui update -force     # 已是新版也重新安装
```

## 常见问题

**Q：连接配置 / 凭据放在哪里？**
`<data>/connections.json`，凭据加密保存。换机器时连同 `secret.key`（或 `MONGOUI_SECRET_KEY`）一起迁移。

**Q：忘了密码 / TOTP 登录不进去？**
可由另一个管理员在 **设置 → 账号** 中重置该本地账号的密码；或删除 `<data>/auth.json` 后重启重新进入首次设置（会清空所有账号与令牌）。

**Q：容器里连不上宿主机 MongoDB？**
Linux 用 `--network host`，或把连接串指向宿主机 IP；Docker Desktop 用 `host.docker.internal:27017`。

**Q：`/mcp` 需要鉴权吗？**
启用账号登录后需要 PAT；未启用登录时默认没有，请仅在内网或反向代理之后暴露。

**Q：AI 可以直接改数据吗？**
默认不行：AI 写工具只生成待审批提案，需管理员批准后执行并支持回滚；只有显式开启危险开关后，才允许直接执行浏览器 JS 或 MongoDB 脚本。

## 安全补充说明

- 连接 URI、SSH 凭据、AI Key、OIDC 密钥等使用主密钥加密保存；请务必备份 `<data>/secret.key` 或 `MONGOUI_SECRET_KEY`。
- SSH 跳板机默认按 `MONGOUI_KNOWN_HOSTS` / `~/.ssh/known_hosts` 严格校验主机密钥；只有找不到 known_hosts 时才回退为接受任意主机密钥并打印警告。
- `js.eval` 和 `mongoui_run_script` 默认关闭，开启时弹出风险确认并持续显示警告；即使开启也受只读连接、连接权限和账号权限约束。
