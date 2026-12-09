# 长连接 watchdog（自动自愈）

Feishu 长连接在 macOS 睡眠、切换网络、VPN 断开/重连后，SDK 可能一直停留在
`reconnecting`，甚至反复尝试已经失效的 IP。进程本身还活着，所以 launchd 的
`KeepAlive` 不会触发重启——bot 就这样“静默失聪”，直到手动 restart。

bridge 内置了一个 watchdog：

- 每 **30s** 读一次 SDK 的 `getConnectionStatus()`
- 只有 `reconnecting` / `failed` 计入“断开”；`idle` / `connecting`（启动/短暂过渡）
  和 `connected` 都会重置计时
- 持续断开超过 **5 分钟** → 记一条 `ws.watchdog-restart` 日志，然后走优雅停止
  （关闭会话/断开连接），进程退出后由 **launchd KeepAlive** 或 **supervisor**
  自动拉起
- 如果优雅停止 20s 还没退出，强制 `exit(1)`，保证服务能恢复

## 配置

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `FEISHU_WS_WATCHDOG_MS` | `300000`（5 分钟） | 断开超过该时长触发重启；设为 `0` 关闭 watchdog |

变量写在 service 的 launchd 环境里（或 supervisor 启动环境）后重启服务生效。
正常运行时的短暂网络抖动（几秒~几十秒）不会触发。

## 代价

触发重启会结束**当时正在跑的 agent 轮次**（codex/DSH 子进程会被优雅关闭）。
这是有意的取舍：长连接已经不可用，新消息进不来，继续等待没有意义；5 分钟窗口
已经覆盖了绝大多数正常重连。

## 排查

```bash
grep "watchdog" ~/.feishu-codex-bridge/logs/$(date +%F).log
# ws.watchdog-restart  触发（带 state / downMs / reconnectAttempts）
# run.watchdog-hard-exit  优雅停止超时后的强制退出
```

单元测试：`npx vitest run test/ws-watchdog.test.ts`。
