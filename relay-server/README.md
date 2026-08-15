# relay-server 部署指南

> 模型说明（2026-08-15 校正）：relay **只做消息转发，不存业务数据**；Token 采用
> **单权威模型**——配对时由**电脑端**（不是服务器）签发 Token，服务器只登记并比对
> 电脑端上报的 Token，绝不在服务器侧自签。这与早期"服务器自签 token"的设想不同，
> 请勿在服务器上生成/修改 Token。API Key 仅存在于电脑主进程，不下发手机、不经服务器。

## 前置条件

- 一台公网服务器（1 核 1G 即可，relay 纯转发常驻内存 < 100MB）
- 域名 `relay.luolichen.top` 已解析到服务器 IP
- Node.js 18+ 已安装
- Nginx（或宝塔面板）已安装

## 部署步骤

### 1. DNS 解析

在域名注册商后台添加 A 记录：
```
类型: A
主机记录: relay
记录值: <服务器公网IP>
```

### 2. 上传代码

将 `relay-server/` 整个目录上传到服务器：
```bash
scp -r relay-server/ user@服务器IP:/opt/writer-relay/
```

### 3. 安装依赖

```bash
cd /opt/writer-relay
npm install --production
```

### 4. 创建配置文件（可复现，切勿删除线上 config.js）

```bash
cp config.example.js config.js
# config.js 默认配置即可，无需修改
```

> ⚠️ **可复现性提醒**：`config.js` 是运行期文件，**未纳入 git**（仓库只有
> `config.example.js`）。服务器上现有的 `config.js` **不要删除**——它可能是
> 你在线调整过的值（如 `heartbeatTimeout`）。如需版本化，可把 `config.js` 加进
> git（在 `.gitignore` 中加例外）；但**默认不删、不覆盖线上现有 config**。
>
> 关键项 `heartbeatTimeout` 默认 `60000`（60s），心跳 30s < 60s，正常不会误杀连接；
> 确认服务器上 `config.js` 此项未被改成 < 30s（否则会周期性误杀 PC↔relay 长连接）。
> 若改过 config.js，需 `pm2 restart writer-relay` 生效。

### 5. 安装 PM2

```bash
npm install -g pm2
```

### 6. 启动服务

```bash
pm2 start ecosystem.config.js
pm2 save
pm2 startup    # 开机自启
```

### 7. 配置 Nginx

```bash
cp nginx.conf.example /etc/nginx/sites-available/relay.luolichen.top
ln -s /etc/nginx/sites-available/relay.luolichen.top /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

### 8. 申请 TLS 证书

```bash
certbot --nginx -d relay.luolichen.top
```

certbot 会自动修改 Nginx 配置添加证书路径，并配置自动续期。

### 9. 验证

```bash
# 健康检查
curl https://relay.luolichen.top/api/health
# 应返回 {"ok":true,"service":"writer-assistant-relay",...}

# PM2 状态
pm2 status
# 应显示 writer-relay online

# 日志
pm2 logs writer-relay
```

## 电脑端配置

在作家助手「设置 → 远程访问」中：
1. 配置服务器地址为 `wss://relay.luolichen.top`
2. 生成配对码
3. 手机浏览器访问 `https://relay.luolichen.top/test`
4. 输入配对码完成配对

## 常见问题

### 端口被占用
```bash
lsof -i :17530
# 杀掉占用进程或修改 config.js 的 port
```

### WS 连接失败
- 检查 Nginx 是否正确配置 WebSocket upgrade
- 检查 `proxy_read_timeout` 是否足够长（建议 86400）
- 检查防火墙是否放行 443 端口

### 证书续期
certbot 自动续期已配置，无需手动操作。如需检查：
```bash
certbot renew --dry-run
```

### 查看日志
```bash
pm2 logs writer-relay --lines 100
```

### 重启服务
```bash
pm2 restart writer-relay
```

## 架构说明

```
手机浏览器                    服务器                         电脑端作家助手
    │                          │                              │
    ├── HTTPS /api/health ──→ │                              │
    ├── HTTPS /api/pair ────→ │（配对码校验+Token下发）        │
    │                          │                              │
    ├── WSS /connect ───────→ │ ←── WSS /connect ──────────┤
    │   (role=mobile)          │     (role=pc, 主动出站)       │
    │                          │                              │
    ├── WS 消息 ─────────────→ │ ──→ WS 消息 ──────────────→ │
    │   (chat_start/writing)   │     (路由到 pc)              │
    │                          │                              │
    ←── WS 消息 ────────────── │ ←── WS 消息 ──────────────── │
        (chat_chunk/done)       │     (pc 处理后推回)          │
```

服务器只做消息转发，不存储业务数据（小说/章节/卡片留电脑本地）。

## 宝塔面板实际配置（替代手写 Nginx）

若服务器用宝塔面板，按 `nginx.conf.example` 的语义在「网站 → relay.luolichen.top →
设置 → 配置文件」中核对，关键三点：

1. **反向代理**：目标 URL `http://127.0.0.1:17530`，发送域名 `$host`。
2. **WebSocket 升级**：在反代 location 内补两行（宝塔默认反代可能缺）：
   ```nginx
   proxy_set_header Upgrade $http_upgrade;
   proxy_set_header Connection "upgrade";
   ```
3. **长连接超时**：`proxy_read_timeout 86400;`（否则 WS 长连接被 nginx 30s/60s 截断，
   表现为手机"绿但空白"或周期断连）。

证书用宝塔「SSL」一键申请 Let's Encrypt 即可，与 certbot 效果一致。

## 服务器资源清理（可选，非阻断）

relay 纯转发常驻内存 < 100MB，磁盘/内存紧张时清理即可：

```bash
# 清理历史压缩包
rm -f /www/wwwroot/relay-webroot/*.tar.gz /opt/*.tar.gz
# 查看磁盘
df -h
# 查看内存
free -m
```

若长期内存占用 > 70% 或磁盘 > 90%，可考虑升级配置（relay 本身压力极低，瓶颈通常在
同机其他站点）。

## 双连接漫游（2026-08-15 新增能力）

- 手机端配对时，`/api/pair` 会额外下发电脑**内网 IPv4**（`lanIp`）。
- 手机端逻辑：`lanIp` 可达（200ms 探测）→ 走**局域网直连**（低延迟）；不可达 → 自动
  回落**中继（relay）**。每 30s 重算一次，环境切换（在家⇄离家）无需重新配对。
- 旧配对（无 `lanIp`）自动向后兼容：按"配对地址是否为私网"判定，行为不变。
- 此能力随电脑端新安装包（含 `server.js` 下发 lanIp）与手机端新 PWA 一同生效；部署
  后手机端需**硬刷新（Ctrl+F5）**清除旧 PWA 缓存。
