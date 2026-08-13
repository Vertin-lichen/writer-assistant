# relay-server 部署指南

## 前置条件

- 一台公网服务器（1 核 1G 即可）
- 域名 `relay.luolichen.top` 已解析到服务器 IP
- Node.js 18+ 已安装
- Nginx 已安装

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

### 4. 创建配置文件

```bash
cp config.example.js config.js
# config.js 默认配置即可，无需修改
```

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
