# 架构说明

## 进程模型

```
┌───────────────────────────── Electron Main ─────────────────────────────┐
│  main.js  ──  窗口 / 菜单 / 通知 / 生命周期                               │
│  services.js  ── 能力装配（唯一的状态持有者）                              │
│      ├─ core/adb.js   →  spawn  adb                                      │
│      ├─ core/hdc.js   →  spawn  hdc                                      │
│      ├─ core/usbnet.js →  networksetup / ifconfig                        │
│      ├─ core/netmon.js →  ifconfig / netstat / lsof / arp / ping         │
│      ├─ core/usbreverse.js → adb reverse（USB 直连）                      │
│      ├─ core/utp.js   →  http.server（USB 网卡 / 127.0.0.1）              │
│      ├─ core/queue.js →  统一任务队列                                     │
│      └─ core/paths.js / settings.js / logger.js                          │
│  ipc.js  ──  白名单 handler，全部通过 invoke/handle                       │
└──────────────────────────────────────────────────────────────────────────┘
                                  ▲ IPC
                                  │ contextBridge（preload.js）
┌─────────────────────────────────┴────────────────────────────────────────┐
│  Renderer（ui/）：原生 JS，无框架、无打包器                                 │
│  UI 只做渲染与交互，不直接碰文件系统、不直接 spawn                          │
└──────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────── USB 上的另一端 ───────────────────────────────┐
│  手机 / Windows 浏览器  ←── web/ 静态页 + REST ──  utp.js                  │
└──────────────────────────────────────────────────────────────────────────┘
```

选择“主进程持有全部状态”而不是“渲染进程持有”，有三个直接好处：

1. 窗口关闭/重建时传输任务不中断（macOS 上关窗不等于退出 App）。
2. 网页通道的传输天然发生在主进程，可以和 adb 任务并进同一个队列。
3. 渲染层崩溃不会影响正在写入磁盘的数据。

## 数据流

### ADB 拉取（设备 → Mac）

```
renderer: 勾选 entries
   → ipc 'lb:pull' {channel, target, items, destDir}
   → services.queuePull(): 为每个 entry 创建 task
   → queue 调度（并发 2）
   → runner:  mkdir dest/.linkbridge-tmp-xxxx
              adb pull <remote> <tmp>
              rename(tmp/<name>, uniquePath(dest, name))
   → report(bytes/percent) → queue.snapshot() → 'lb:event queue:update'
```

先落到临时目录再改名，是为了避免同名文件被 adb 直接覆盖，也避免半截文件出现在用户目录里。

### 网页上传（手机 → Mac）

```
Web: file.slice(offset, offset+4MB)
   → PUT /api/upload?name=&offset=&size=
   → fs.createWriteStream(<root>/.incoming/<name>.part, {flags:'r+'|'w', start:offset})
   → finish: 若 offset+written === size → rename 到 <root>/<唯一名>
               否则返回 {nextOffset}
   → server.emit('transfer') → queue.upsertExternal() → 同一个队列面板
```

中断不会删除 `.part`：下次 `GET /api/upload/stat?name=` 会返回已有字节数，客户端从断点继续。

### 下载（Mac → 设备）

`GET /api/download?path=&offset=`，标准 `Range` 语义，浏览器可直接用 `<a download>` 或断点续传工具。

### USB 直连（adb reverse）

```
services.startBridge()
   → adb devices -l 过滤 state=device
   → server.start([127.0.0.1, ...USB 网卡地址])      # 端口占用时自动顺延
   → adb -s <serial> reverse tcp:<port> tcp:<port>
   → 手机浏览器打开 http://127.0.0.1:<port>
```

手机侧的 `127.0.0.1` 由 adb 守护进程转发到 Mac 的回环端口，数据仍然只经 USB 线。
这条通道不改变手机网络配置，因此不受 macOS 缺少 RNDIS 驱动的影响。

## 网络监控（netmon.js）

`NetMonitor` 是只读采样器，不参与传输链路：

- 静态信息每 20 秒刷新一次：`ifconfig -a`、默认路由、DNS、硬件端口、`system_profiler`（Wi‑Fi / 机型）、防火墙状态、`networksetup -getairportnetwork`。
- 每秒采样：`ifconfig -a`、`netstat -ibn`、`lsof -nP -iTCP`（2 秒节流）、`arp -a`（5 秒节流）。
- 网关 Ping 每 8 秒后台执行 3 包，不阻塞 UI；`ping -i 0.5` 把测量压到约 1.5 秒。
- 速率取 `netstat -ibn` 中 `<Link#>` 行的累计字节差；每个接口独立计算，虚拟接口不计入总量。
- 历史保留 90 个采样点，直接交给渲染层画布。
- 安全评分在 `buildSecurity()` 中计算，输入是防火墙、Wi‑Fi 加密、主接口私网地址、公网监听端口、LinkBridge 绑定地址；Wi‑Fi 加密方式未知时不参与计分，避免隐私限制导致误判。
- 所有解析器独立导出，`tests/netmon.test.js` 用真实格式样本覆盖。

选择“主进程采样 + IPC 快照”而不是渲染进程直接执行命令，是为了保持 `contextIsolation`，渲染层始终拿不到 `child_process`。

## 安全边界

| 面 | 措施 |
| --- | --- |
| 网络 | 每个 USB 接口 IP 单独 `listen`，不绑 `0.0.0.0`；USB 直连只绑 `127.0.0.1`，由 adb reverse 映射 |
| 认证 | 6 位配对码 + 内存 token + HttpOnly Cookie；换码清空全部 token |
| 暴力破解 | 单 IP 10 分钟 12 次 |
| 路径 | `resolveInside()` 字符串校验 + `assertRealInside()` 真实路径校验 |
| 文件名 | `safeName()` 去掉分隔符与控制字符，重名自动编号 |
| IPC | `contextIsolation: true`，preload 只暴露固定方法，渲染层无 Node 权限 |
| 外链 | `setWindowOpenHandler` 只允许 https 交给系统浏览器 |

## 关键取舍

- **不捆绑 adb**：Google 的 platform-tools 有各自平台的签名与更新节奏，捆绑会让 App 体积 +15 MB 且版本过期。改为“探测 + 一键安装到用户目录”。
- **不捆绑 hdc**：hdc 依赖 HarmonyOS SDK 的运行时，直接复用用户已装的 DevEco Studio。
- **网页而不是两端 App**：受 HarmonyOS NEXT 的 ArkTS 签名与 Android 的安装门槛限制，浏览器是唯一“零安装”的跨端方案。
- **无打包器**：文件数少、依赖少，改一行 CSS 刷新即可看到效果，也避免了 Electron 里常见的 bundler/ESM 兼容问题。

## 目录传输的进度模型

- 单文件：`totalBytes = stat.size`，进度 = `adb pull` 输出的百分比 → 精确字节。
- 目录：先用 `du -sk` 估算总量，进度条展示“当前文件百分比”，副标题显示文件名；文件计数在每条 `[100%]` 时 +1。
- 网页通道：按分片累计的字节精确计算。

## 已知坑

1. `adb shell ls -la` 的输出格式随 toybox 版本略有差异，`parseLs()` 同时兼容 `YYYY-MM-DD HH:MM` 与 `MMM DD HH:MM` 两种时间格式。
2. `adb pull` 的进度用 `\r` 刷新，必须按 `\r` 与 `\n` 双分隔解析，否则只能拿到最后一行。
3. macOS 上“雷雳桥接”是 `bridge0`，成员是 `en5/en6`；`networksetup -listallhardwareports` 才能拿到人类可读的端口名。
4. `http.Server.close()` 不会主动断开 keep-alive 连接，`stop()` 里补了 `closeAllConnections()`，否则退出时事件循环不退出（测试里踩过）。
5. Electron 的 `webUtils.getPathForFile` 是拖拽拿到真实路径的唯一方式，`File.path` 在新版本已被移除。
