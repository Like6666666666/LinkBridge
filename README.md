# LinkBridge · 有线快传

把 Android、HarmonyOS、Windows 上的文件，用**一根 USB 数据线**直接送进 Mac。
不走 Wi‑Fi、不经云端、不需要登录账号。

![界面预览](docs/preview.png)

> 也可以直接用浏览器打开 `ui/index.html`，无需 Electron 就能看到完整界面（自动使用演示数据）。

---

## 三条通道，各管一段

| 通道 | 适用设备 | 设备端需要做什么 | 需要装 App 吗 | 典型速度 |
| --- | --- | --- | --- | --- |
| **ADB** | Android 5+、HarmonyOS 4 及更早（EMUI / MagicOS 等） | 开发者选项 → 打开「USB 调试」并授权 | 不需要 | USB 3 下 30–60 MB/s |
| **USB 直连（adb reverse）** | 已授权 USB 调试的 Android / HarmonyOS 4 | 打开「USB 调试」并授权 | 不需要 | 15–40 MB/s |
| **HDC** | HarmonyOS NEXT、开源鸿蒙开发板 | 开发者模式 → 打开 USB 调试；安装 DevEco Studio / HarmonyOS SDK | 不需要 | 15–40 MB/s |
| **UTP（USB 网络通道）** | Android、HarmonyOS、Windows | 打开「USB 网络共享」，或接入雷雳/USB4 桥接 | 不需要（浏览器打开即可） | USB 2 约 15–25 MB/s，USB 3 更快 |

- **USB 直连**：用 `adb reverse` 把手机的 `127.0.0.1:端口` 映射到 Mac，全程只走数据线。**不需要打开 USB 网络共享**，也不受 macOS 缺少 RNDIS 驱动的影响，是 Android 手机在 Mac 上最稳的零安装方式。
- **ADB**：可以浏览整机文件、按目录批量拉取、也能把 Mac 文件推回手机，功能最全。
- **HDC**：给鸿蒙开发者用；HarmonyOS NEXT 的公共存储有沙盒限制，日常传照片建议走 UTP。
- **UTP**：手机开启 USB 网络共享后，Mac 上会多出一张虚拟网卡，App 在**这张网卡上**跑一个带配对码的网页服务。手机或 Windows 用浏览器打开地址就能拖放文件，零安装、零调试。

> **为什么开了 USB 网络共享却没反应？** Android 的 USB 网络共享使用 RNDIS 协议，macOS 并不自带该驱动（Apple Silicon 上也没有可用的第三方 kext），所以 Mac 不会出现 `192.168.42.x` 网卡。这是系统限制，不是线或手机坏了。遇到这种情况直接用「手机 USB 直连」。Windows 电脑不受影响。

> 有线是硬约束：普通 USB‑A 转 USB‑A 线只能充电，无法组网。Mac ↔ Windows 请用雷雳 3/4、USB4 线，或两端各插一个 USB 网卡用网线直连。见 [docs/USB-WIRING.md](docs/USB-WIRING.md)。

---

## 快速开始（在 Mac 上）

```bash
cd LinkBridge
npm install          # 首次会下载 Electron（约 100 MB）
npm start            # 开发模式启动
```

打包成 `.dmg`（同时产出 Apple Silicon 与 Intel 两个安装包）：

```bash
npm run dist
# 产物在 dist/：LinkBridge-1.0.0-arm64.dmg、LinkBridge-1.0.0-x64.dmg
```

首次打开未签名的 App 会被 Gatekeeper 拦下，用下面任一方式放行：

```bash
# 方式一：右键点击 App → 打开 → 再点“打开”
# 方式二：移除隔离属性
xattr -dr com.apple.quarantine /Applications/LinkBridge.app
```

首次启动时 macOS 会弹「是否允许 LinkBridge 接受传入网络连接」，请点**允许**，否则 USB 通道无法被手机访问。

### 签名与公证（可选，正式分发建议做）

在 `electron-builder.yml` 里已经开启 `hardenedRuntime` 并配了 entitlements。若你有 Apple Developer ID：

```bash
export CSC_LINK=/path/to/cert.p12
export CSC_KEY_PASSWORD=***
export APPLE_ID=you@example.com
export APPLE_APP_SPECIFIC_PASSWORD=****
export APPLE_TEAM_ID=XXXXXXXXXX
npx electron-builder --mac --publish never
```

### 不想装 Node？

`.github/workflows/build-macos.yml` 已配好：推到 GitHub 后 Actions 会自动在 macOS 机器上跑测试、打包 dmg 并上传为构建产物（tag 推送时还会创建 Release）。本地没有 Xcode 也能拿到安装包。

---

## 各端怎么用

### Android

1. 设置 → 关于手机 → 连点「版本号」7 次，打开开发者选项。
2. 开发者选项 → 打开「USB 调试」。
3. 数据线连 Mac，手机上弹「允许 USB 调试吗？」→ 勾选“始终允许”→ 允许。
4. LinkBridge 左侧出现机型，点进去即可浏览 `/sdcard`；勾选文件 → 「下载选中」。
5. 想反向发送：把 Mac 文件拖进窗口，或点「发送文件」选择。

不想开调试？打开「设置 → 连接与共享 → USB 网络共享」，然后走下面的 UTP 通道。

**推荐：手机 USB 直连。** 插好线并允许 USB 调试后，Mac 上点「一键直连手机」，手机会被映射到 `http://127.0.0.1:52180`，用手机浏览器打开、输入配对码即可上传下载。这条路径不需要开网络共享，也不要求手机和 Mac 在同一网段。

### 连不上手机？先看这几条

1. **数据线只能充电**：很多随机附赠的 A‑to‑C 线没有数据针脚，换一根能传文件的线。
2. **USB 模式是“仅充电”**：下拉通知栏把 USB 用途改成「传输文件 / MTP」或「USB 调试」。
3. **手机没授权**：解锁屏幕，在「允许 USB 调试吗？」弹窗里勾选“始终允许”；没弹窗就去开发者选项里撤销授权再插线。
4. **Mac 上没有 adb**：设置页点「一键安装 adb」，或把 Android Studio 的 `platform-tools` 加进 PATH。
5. **开了 USB 网络共享但 Mac 没有网卡**：这是 macOS 缺少 RNDIS 驱动的正常表现，改用「USB 直连」即可。
6. 仍然不行：点 USB 页面右上角「连接诊断」，会逐项列出 adb 是否就绪、设备状态、授权情况与网卡情况。

### HarmonyOS

- **HarmonyOS 4 / EMUI**：与 Android 完全一致，走 ADB。
- **HarmonyOS NEXT**：安装 DevEco Studio（自带 hdc），设置 → 系统 → 开发者选项 → 打开 USB 调试。App 会自动在 SDK 目录里找到 `hdc`。
- 受沙盒限制，hdc 只能稳定访问调试目录；**传照片/文档请用 UTP**：打开 USB 网络共享 → 手机浏览器输入 Mac 上的地址 → 输入 6 位配对码。

### Windows

1. 用雷雳 3/4 或 USB4 线连接 Mac 与 Windows 笔记本；macOS 会自动建立「雷雳桥接」，Windows 端在「设备管理器 → 网络适配器」启用 Thunderbolt Networking。
   - 或者：两台机器各插一个 USB 千兆网卡，用网线直连。
2. Mac 上打开 LinkBridge → 侧栏「USB 网络通道」→ 开启。
3. Windows 浏览器（Edge/Chrome）打开界面显示的 `http://169.254.x.x:52180`，输入配对码。
4. 直接把文件拖进网页，或点「选择文件」。传输支持 4 MB 分片与断点续传。

### 手机 ↔ Mac 双向

- 手机 → Mac：ADB 勾选下载；或浏览器上传。
- Mac → 手机：ADB「发送文件」到当前目录；或浏览器里下载 Mac 收件箱中的文件。
- 网页端只能看到收件箱（默认 `~/Downloads/LinkBridge`），不会暴露整块磁盘。

---

## 目录结构

```
LinkBridge/
├── app/
│   ├── main.js               # 主进程：窗口、生命周期
│   ├── preload.js            # contextBridge 白名单
│   ├── ipc.js                # 全部 IPC handler
│   ├── services.js           # 能力装配（设备 / 队列 / 服务 / 设置）
│   ├── menu.js               # 原生菜单与快捷键
│   └── core/
│       ├── adb.js            # adb 发现、列目录、pull/push、进度解析
│       ├── hdc.js            # 鸿蒙 hdc 通道
│       ├── usbnet.js         # macOS 网卡枚举（USB / 雷雳桥接）
│       ├── usbreverse.js     # USB 直连：adb reverse 端口映射
│       ├── utp.js            # USB 网络通道 HTTP 服务（配对、分片上传、Range）
│       ├── queue.js          # 统一传输队列（并发 2、可取消）
│       ├── paths.js          # 路径越界校验、安全文件名
│       ├── settings.js       # JSON 配置
│       ├── logger.js         # 滚动日志
│       └── platformTools.js  # 一键下载 Google 官方 adb
├── ui/                       # 渲染进程（原生 JS，无打包器）
│   ├── index.html / styles.css / app.js
│   └── mock.js               # 浏览器里直接打开 index.html 时的演示数据
├── web/                      # 发给手机 / Windows 的网页客户端
├── tests/                    # node:test 单元与集成测试
├── build/                    # 图标、entitlements
└── docs/
    ├── ARCHITECTURE.md
    └── USB-WIRING.md
```

技术选型刻意保守：Electron + 原生 JS，没有 React、没有 Vite、没有原生模块。
`npm install` 只会装 Electron 和 electron-builder，构建链极短，出问题容易定位。

---

## 安全模型

1. **只绑 USB 通道**：网络共享模式对每个 USB 接口 IP 单独 `listen`；USB 直连模式只绑 `127.0.0.1`，再由 adb reverse 映射给手机。两者都不会监听 `0.0.0.0`，Wi‑Fi / 公网无法访问。
2. **配对码**：6 位数字，App 内显示；10 分钟内同一 IP 最多尝试 12 次；换码即吊销全部会话。
3. **Cookie 会话**：`HttpOnly` + `SameSite=Lax`，只存在内存，App 退出即失效。
4. **路径沙盒**：网页端所有路径都经 `resolveInside()` 校验，`..`、绝对路径、符号链接逃逸都会被拒。
5. **文件名净化**：非法字符替换、长度截断、重名自动加 `(1)`。
6. **不做的事**：不写系统目录、不申请 root、不上传遥测、不联网（除了你主动点“一键安装 adb”时访问 Google 官方地址）。

---

## 已知限制

- **adb pull 不能断点续传**：这是 adb 自身机制，取消后需要重传；网页通道（UTP / USB 直连）支持分片续传。
- **macOS 不支持 Android 的 RNDIS**：USB 网络共享在 macOS 上通常不会生成网卡，请改用 USB 直连；Windows 电脑不受影响。
- **USB 直连依赖 adb**：需要手机已授权 USB 调试；HarmonyOS NEXT 暂无等价的 `rport` 实现，请走 UTP。
- **HarmonyOS NEXT** 公共存储受沙盒限制，hdc 只适合调试目录；日常文件请走 UTP。
- **Windows 直连**必须有雷雳/USB4 线或双端网卡，普通 USB 线不行。
- **目录传输的进度**按“当前文件百分比”展示，总大小用 `du` 估算；单文件是精确字节进度。
- App 未签名时首次启动需要手动放行；正式分发建议做 Developer ID 签名 + 公证。
- 端口默认 `52180`，被占用会自动顺延；如公司网络策略严格，可能需要在防火墙里放行。

---

## 开发与测试

```bash
npm test                 # node:test：解析器 + adb reverse + UTP 服务集成测试
node --check app/main.js # 单文件语法检查
```

`ui/index.html` 可以直接用浏览器打开：没有 `window.linkbridge` 时会自动加载 `ui/mock.js`，用假数据演示完整界面（设备列表、文件浏览、传输队列、USB 面板）。适合改 UI 时快速看效果。

调试主进程：

```bash
LB_DEV=1 npm start       # 自动打开 DevTools
tail -f ~/Library/Logs/LinkBridge/linkbridge.log
```

### 扩展点

- 想加「iPhone」通道：iOS 需要 `pymobiledevice3` / `libimobiledevice`，可在 `app/core/` 下新增 `ios.js`，复用 `queue.js` 的任务模型。
- 想加「剪贴板同步」：`services.js` 里已有 `clipboard` 能力，加一个轮询 `adb shell` 的定时器即可。
- 想换 UI 框架：`preload.js` 的 API 是稳定的，直接换成 React/Svelte 不影响主进程。

---

## Roadmap

- [x] 手机 USB 直连（adb reverse）：免开 USB 网络共享，绕开 macOS 的 RNDIS 限制
- [ ] Android 端可选 APK：常驻前台服务 + mDNS 发现，免开 USB 网络共享
- [ ] 传输内容端到端加密（配对时交换 X25519 公钥）
- [ ] 手机相册 HEIC → JPEG 自动转换
- [ ] 断点续传任务持久化，App 重启后继续
- [ ] 菜单栏常驻模式（LSUIElement）+ 全局快捷键

## License

MIT
