/**
 * relay-server 配置
 *
 * 复制本文件为 config.js 并修改为你的实际值：
 *   cp config.example.js config.js
 */

module.exports = {
  // 监听端口（Nginx 反代到这个端口）
  port: 17530,

  // Token 有效期（毫秒），默认 90 天
  tokenTTL: 90 * 24 * 60 * 60 * 1000,

  // 消息缓冲：每会话保留条数
  bufferSize: 100,

  // 消息缓冲过期时间（毫秒），默认 10 分钟
  bufferTTL: 10 * 60 * 1000,

  // 心跳超时（毫秒），默认 60 秒无响应判定断开
  heartbeatTimeout: 60 * 1000,

  // 日志级别：debug / info / warn / error
  logLevel: 'info',
}
