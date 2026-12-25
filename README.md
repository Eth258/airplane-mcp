# Airplane MCP

通过 Streamable HTTP MCP 和 USB ADB 控制一台 Android 手机。服务使用 Node.js 标准库，无需安装 npm 依赖。

## 启动

安装 Node.js 20 或更高版本和 Android Platform Tools。手机需开启 USB 调试并授权电脑。服务通过普通 ADB Shell 运行，无需 root。要使用切换工具，手机系统必须允许 ADB Shell 执行 `cmd connectivity airplane-mode enable` 和 `cmd connectivity airplane-mode disable`，并支持 `flock`。能查询状态不代表有切换权限。

```sh
adb devices
node http-server.mjs
```

MCP 客户端选择 **Streamable HTTP**，默认 URL 为 `http://127.0.0.1:8787/mcp`。

## 配置

在启动服务的进程环境中设置所需变量。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `ADB_PATH` | `adb` | ADB 可执行文件。若不在 PATH 中，请指定完整路径。 |
| `ANDROID_SERIAL` | 自动选择唯一的 USB 设备 | 多设备时可指定目标序列号。 |
| `MCP_HOST` | `127.0.0.1` | IPv4 监听地址。 |
| `MCP_PORT` | `8787` | HTTP 端口，范围 1–65535。 |
| `AIRPLANE_HOLD_SECONDS` | `5` | 飞行模式保持秒数，范围 1–300。 |
| `MCP_COOLDOWN_SECONDS` | `30` | 切换尝试结束后的冷却秒数，范围 0–3600。 |

局域网客户端需要将 `MCP_HOST` 设为宿主机的局域网 IPv4 地址或 `0.0.0.0`，然后用宿主机的实际 IPv4 地址连接。服务未配置身份认证，任何能访问端口的客户端都可以调用工具。只在受信任的网络开放端口。

## 工具

| 工具 | 功能 |
| --- | --- |
| `get_airplane_mode` | 查询飞行模式，返回 `enabled` 或 `disabled`。 |
| `cycle_airplane_mode` | 开启飞行模式，等待指定时长，再关闭并确认。 |

两个工具都不需要参数。切换期间的并发申请立即返回 `switching`。切换尝试结束后，冷却期间的申请返回 `cooldown` 和剩余秒数。申请不排队，重复申请不延长冷却。冷却保存在内存中，服务重启后清空。
