# LinkBridge · Mac 有线快传

把 Android、HarmonyOS、Windows 上的文件，用**一根 USB 数据线**直接送进 Mac；同时提供一块本机网络观测面板，实时看速率、IP、Wi‑Fi 规格、连接数与安全体检。

传输不走云端、不需要登录账号，也没有任何遥测。

![界面预览](docs/preview.png)

---

## 1. 它解决什么问题

Mac 和手机之间传文件，常见的办法各有短板：

- 微信 / QQ 传文件：压画质、限大小、要联网、留记录。
- 隔空投送：只认 Apple 设备。
- Android File Transfer：早已停止维护，Apple Silicon 上经常连不上。
- 云盘：先上传再下载，大文件等到天黑。

LinkBridge 只做一件事：**把 USB 线当成一条私有通道**。插上线，选一种方式，文件就落在 Mac 的收件箱里。

---

## 2. 四种连接方式，对号入座

| 方式 | 适用设备 | 手机端要做什么 | 要装 App 吗 | 适合传什么 |
| --- | --- | --- | --- | --- |
| **手机 USB 直连**（推荐） | Android 5+、HarmonyOS 4 及更早 | 打开「USB 调试」并授权 | 不用 | 照片、视频、文档，浏览器拖放 |
| **ADB 文件浏览** | 同上 | 打开「USB 调试」并授权 | 不用 | 整机目录浏览、批量拉取 / 回传 |
| **USB 网络共享（UTP）** | Android、HarmonyOS、Windows | 打开「USB 网络共享」，或接雷雳 / USB4 | 不用 | 零安装，手机 / Windows 浏览器直接传 |
| **HDC** | HarmonyOS NEXT、鸿蒙开发板 | 装 DevEco Studio，打开 USB 调试 | 不用 | 调试目录，开发者使用 |

### 手机 USB 直连是什么

Android 的「USB 网络共享」用的是 RNDIS 协议，**macOS 不自带这个驱动**，Apple Silicon 上也没有可用的第三方 kext。所以很多人开了共享，Mac 却什么网卡都看不到——这不是线坏了，是系统限制。

LinkBridge 的 USB 直连换了一条路：用 `adb reverse` 把手机的 `127.0.0.1:52180` 映射到 Mac 上的服务。

```
手机浏览器  →  http://127.0.0.1:52180
                     │  adb reverse（只走 USB 线）
                     ▼
Mac 上的 LinkBridge 服务（只监听 127.0.0.1）
```

- 不需要打开 USB 网络共享；
- 不需要手机和 Mac 在同一网段；
- 不受 Wi‑Fi、防火墙、路由器影响；
- 手机上仍然是浏览器打开、输入 6 位配对码，零安装。

> Windows 电脑不受 RNDIS 问题影响，USB 网络共享 / 雷雳桥接可以正常用。

---

## 3. 安装

### 直接下载安装包

当前版本 **v1.3.0**（2026-12-05）。直接点下面的链接下载，不用翻 Releases 列表：

| 你的 Mac | 安装包 | 说明 |
| --- | --- | --- |
| Apple Silicon（M1–M5） | [LinkBridge-1.3.0-arm64.dmg](https://github.com/Like6666666666/LinkBridge/releases/download/v1.3.0/LinkBridge-1.3.0-arm64.dmg) | 推荐，双击打开后把 App 拖进「应用程序」 |
| Intel Mac | [LinkBridge-1.3.0-x64.dmg](https://github.com/Like6666666666/LinkBridge/releases/download/v1.3.0/LinkBridge-1.3.0-x64.dmg) | 2019 及更早的 Intel 机型 |

不想安装也可以下载免安装包，解压后直接得到 `LinkBridge.app`：

- [LinkBridge-1.3.0-arm64.zip](https://github.com/Like6666666666/LinkBridge/releases/download/v1.3.0/LinkBridge-1.3.0-arm64.zip)
- [LinkBridge-1.3.0-x64.zip](https://github.com/Like6666666666/LinkBridge/releases/download/v1.3.0/LinkBridge-1.3.0-x64.zip)

如果 GitHub 下载慢，可以用国内 CDN 加速直链（文件完全相同，SHA256 与 Release 一致）：

- Apple Silicon：[LinkBridge-1.3.0-arm64.dmg](https://aka.doubaocdn.com/s/RSHOiUruU2)
- Intel Mac：[LinkBridge-1.3.0-x64.dmg](https://aka.doubaocdn.com/s/p0FqQV8llP)

[全部版本、SHA256 校验文件与更新日志](https://github.com/Like6666666666/LinkBridge/releases)

校验下载是否完整：

```bash
shasum -a 256 LinkBridge-1.3.0-arm64.dmg
# 与 Release 页面的 SHA256SUMS.txt 对比
```

> 安装包未做 Apple 公证，首次打开会被 Gatekeeper 拦截，按下一节放行一次即可。

### 首次打开被 Gatekeeper 拦下

项目没有 Apple Developer ID。安装包已做 ad-hoc 签名，但没有 Apple 公证，首次打开仍需要手动放行：

```bash
# 方式一：右键点击 App → 打开 → 再点“打开”
# 方式二：移除隔离属性
xattr -dr com.apple.quarantine /Applications/LinkBridge.app
```

如果仍然提示「已损坏，无法打开」，先确认下载完整，再在本机补一次 ad-hoc 签名（不需要开发者账号）：

```bash
sudo xattr -cr /Applications/LinkBridge.app
sudo codesign --force --deep --sign - /Applications/LinkBridge.app
```

首次启动如果 macOS 弹「是否允许 LinkBridge 接受传入网络连接」，请点**允许**。

### 从源码运行

```bash
git clone https://github.com/Like6666666666/LinkBridge.git
cd LinkBridge
npm install        # 首次会下载 Electron，约 100 MB
npm start
```

打包：

```bash
npm run dist       # 产物在 dist/：arm64 与 x64 的 dmg
```

国内网络如果卡在 Electron 下载，可用镜像：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
```

---

## 4. 五分钟上手

### 4.1 手机 USB 直连（最推荐）

1. 手机：设置 → 关于手机 → 连点「版本号」7 次，打开开发者选项。
2. 开发者选项 → 打开「USB 调试」。
3. 数据线连 Mac；手机弹「允许 USB 调试吗？」→ 勾选“始终允许”→ 允许。
4. Mac 打开 LinkBridge，左侧出现机型后，进入「USB 通道」页，点 **「一键直连手机」**。
5. 手机浏览器打开 `http://127.0.0.1:52180`，输入界面上显示的 6 位配对码。
6. 把文件拖进网页，或点「选择文件」；Mac 收件箱立即可见。

> **App 已内置 adb（Android Platform Tools 37.0.3，arm64 / x64 通用）**，不需要再装 Homebrew、Android Studio 或 platform-tools。首次启动时 App 会优先使用 `Resources/tools/platform-tools/adb`。

### 4.2 USB 网络共享（零安装）

1. 手机：设置 → 连接与共享 → **USB 网络共享** 打开。
2. Mac 的「USB 通道」页点 **「检测并开启」**。
3. 页面会显示 `http://192.168.42.x:52180` 与配对码；手机 / Windows 浏览器打开即可。

如果第 2 步提示「没有检测到 USB 网络接口」，且手机是 Android：这是 macOS 缺 RNDIS 驱动的正常现象，请改用 **4.1 手机 USB 直连**。

### 4.3 ADB 浏览整机文件

1. 完成 4.1 的前 3 步。
2. 左侧点进机型，默认打开 `/sdcard`。
3. 勾选文件 → 「下载选中」；或把 Mac 文件拖进窗口回传手机。

### 4.4 Windows 电脑

1. 用雷雳 3/4 或 USB4 线连接 Mac 与 Windows；macOS 会自动建立「雷雳桥接」，Windows 端在设备管理器里启用 Thunderbolt Networking。
   - 或者两台机器各插一个 USB 千兆网卡，用网线直连。
2. Mac 上「USB 通道」→「检测并开启」。
3. Windows 浏览器打开界面显示的 `http://169.254.x.x:52180`，输入配对码。
4. 直接拖放文件，支持 4 MB 分片与断点续传。

---

## 5. 连不上手机？按顺序排查

先点 USB 页面右上角的 **「连接诊断」**，它会逐项告诉你哪一步没过。下面是最常见的六种情况：

| 现象 | 原因 | 怎么解决 |
| --- | --- | --- |
| 设备列表一直为空 | 内置 adb 未随 App 解压，或被安全软件拦截 | 重新解压完整 `LinkBridge.app`；在「连接诊断」里确认 adb 路径指向 `LinkBridge.app/Contents/Resources/tools/platform-tools/adb` |
| 有设备但显示“等待手机授权” | 手机没允许 USB 调试 | 解锁手机，在弹窗里勾选“始终允许”；没弹窗就去开发者选项撤销授权再插线 |
| 手机根本没出现在 `adb devices` | 数据线只能充电 / USB 模式是“仅充电” | 换一根能传数据的线；下拉通知栏把 USB 用途改成「传输文件」或「USB 调试」 |
| 设备显示 `offline` | adb 连接卡住 | 拔插数据线；或在开发者选项里「撤销 USB 调试授权」后重试 |
| 开了 USB 网络共享，Mac 没有网卡 | macOS 缺 RNDIS 驱动 | 这是系统限制，改用「手机 USB 直连」；Windows 不受影响 |
| 手机打不开 `127.0.0.1:52180` | 直连没建立 / 端口被改 | 回 LinkBridge 看「USB 直连」是否显示已连接，按页面上的实际端口访问 |

仍然不行，把「设置 → 日志」里的 `linkbridge.log` 发到 Issues，附上手机型号与系统版本。

---

## 6. 安全说明

1. **不监听公网**：网络共享模式只绑 USB 网卡 IP；USB 直连模式只绑 `127.0.0.1`，由 adb reverse 映射给手机。两者都不会 `listen 0.0.0.0`。
2. **配对码**：6 位数字，App 内显示；10 分钟内同一 IP 最多尝试 12 次；换码立即吊销全部会话。
3. **Cookie 会话**：`HttpOnly` + `SameSite=Lax`，只存在内存，App 退出即失效。
4. **路径沙盒**：网页端只能看到收件箱，`..`、绝对路径、符号链接逃逸都会被拒。
5. **文件名净化**：非法字符替换、长度截断、重名自动加 `(1)`。
6. **不联网**：App 不发起任何网络请求（adb 已内置，不再需要联网下载）；文件只在 Mac 与手机之间通过 USB 走。

---

## 7. 常见问题

**支持 iPhone 吗？**
暂不支持。iOS 需要 `pymobiledevice3` / `libimobiledevice`，在路线图里，但优先级低于 Android。

**能传整个文件夹吗？**
ADB 通道支持目录递归拉取与推送；网页通道按文件传输，可一次选多个。

**传输中断了要重传吗？**
网页通道（USB 直连 / 网络共享）支持 4 MB 分片断点续传；`adb pull` 本身不支持续传，中断需重来。

**文件保存在哪？**
默认 `~/Downloads/LinkBridge`，可在设置页改收件箱。网页端只能看到这个目录。

**Wi‑Fi 显示“已连接 · SSID 受限”，但网络明明正常？**
macOS 把 SSID / 信道当作位置信息，未授予定位权限时不会返回。App 以接口是否拿到 IP 判断连接状态，速率和 IP 都是真实的；需要看 SSID 时去「系统设置 → 隐私与安全性 → 定位服务」授权。

**安全评分很低，是不是中毒了？**
大概率不是。最常见原因是系统防火墙关闭、开发工具监听了 `0.0.0.0`、或使用了开放 Wi‑Fi。按「安全体检」每一项的提示处理，比追求满分更有意义。

**为什么 App 没有签名？**
没有 Apple Developer ID（每年 99 美元）。未签名不影响功能，首次打开按第 3 节放行即可。正式分发建议自行签名 + 公证。

**会不会很慢？**
USB 2 线约 15–25 MB/s，USB 3 可达 30–60 MB/s。速度主要取决于线材、手机接口和存储。

---

## 8. 网络监控（1.3.0 新增）

左侧栏「网络」→ **网络监控**。它不是传输功能，而是一块只读的本机网络仪表盘，用来回答：现在网速多少、走的是哪个 IP、Wi‑Fi 是什么规格、有多少设备连着、这台 Mac 的暴露面有多大。

![网络监控界面](docs/preview-network.png)

### 8.1 实时速率

- 顶部两个 KPI：**实时下载 / 实时上传**，每秒刷新，单位自动在 B/s、KB/s、MB/s 之间切换。
- 曲线图保留最近 **90 秒**，蓝线下载、橙线上传；峰值与平均值随窗口滚动。
- 速率按网卡累计字节差计算（`netstat -ibn` 的 `<Link#>` 行），不是 App 自身流量，所以浏览器、系统更新、视频缓存都会计入。
- 下方「接口明细」按网卡拆分速率；`lo0`、`utun`、`awdl` 等虚拟接口不计入总速率，避免 VPN 回环把数字算两遍。

### 8.2 网络性能与具体 IP

| 指标 | 口径 |
| --- | --- |
| 网关延迟 | 每 8 秒对默认网关发 3 个 ICMP 包，显示平均 RTT、丢包率、抖动（stddev） |
| 主接口 | 默认路由所在网卡，例如 `en0` |
| IPv4 / IPv6 | `ifconfig` 中该接口实际分配的地址；没有 IPv6 时显示「—」 |
| 网关 / DNS | `route -n get default` 与 `scutil --dns`，DNS 会列出全部 nameserver |
| MAC | 主接口的硬件地址 |
| 全部接口 | 接口名、类型（Wi‑Fi / 有线 / 雷雳 / 桥接 / VPN）、IPv4、实时速率 |

「网络性能」不是跑分：延迟、丢包、抖动都是到**自己网关**的链路质量，能快速区分「宽带慢」和「Wi‑Fi 信号差」。

### 8.3 Wi‑Fi 型号与无线芯片

- 连接 Wi‑Fi 时，优先显示系统报告的 **PHY 模式**：`802.11be` → Wi‑Fi 7、`802.11ax` → Wi‑Fi 6 / 6E、`802.11ac` → Wi‑Fi 5、`802.11n` → Wi‑Fi 4；同时给出频段、信道、信号 dBm、协商速率、加密方式。
- macOS 不公开 Apple Silicon 的无线芯片型号，所以额外增加「无线芯片」一栏：按**机型规格**给出，例如 MacBook Air M5（Mac17,3）显示 `Apple N1（机型规格）`。这是厂商标称，不是实时测出来的。
- **SSID / 信道属于 macOS 的“位置信息”**。App 不申请定位权限，因此在部分系统版本上只能看到「已连接（macOS 未公开 SSID）」，但接口拿到 IP 就判定为已连接。想要完整 SSID，可在「系统设置 → 隐私与安全性 → 定位服务」给终端或 App 授权后再看。

### 8.4 设备连接数

- **活动 TCP**：`lsof -nP -iTCP` 中带 `->` 的 ESTABLISHED 连接数。
- **监听端口**：本机处于 LISTEN 的 TCP 端口数；单独标出监听 `*` / `0.0.0.0` 的公网端口。
- **局域网设备**：`arp -a` 的邻居表，显示 IP、MAC、接口、可解析的主机名（例如 `oppo-k13-turbo-pro-5g`）。
- **USB 直连设备**：当前通过 LinkBridge USB 通道连接的手机 / 电脑数量。

ARP 表只包含**最近有过通信**的设备，不会主动扫描全网，所以“设备数”偏少是正常的；想刷新可点右上角「刷新」。

### 8.5 网络安全体检

评分不是杀毒软件，只是一次快速暴露面检查，五项加权：

| 检查项 | 权重 | 通过条件 |
| --- | --- | --- |
| 系统防火墙 | 20 | macOS 应用防火墙已开启 |
| Wi‑Fi 加密 | 20 | 已连接且加密方式不是 Open / None；系统未公开加密方式时**不计分也不扣分** |
| 私有地址 | 15 | 主接口 IPv4 属于 10/8、172.16/12、192.168/16 等内网段 |
| 公网监听 | 20 | 没有进程监听 `*` / `0.0.0.0` / `::` |
| LinkBridge 绑定 | 15 | 服务运行时只绑定回环或 USB 网卡私有地址 |

总分 = 通过项权重 / 参与项总权重 × 100，≥90 为 A，≥75 为 B，≥60 为 C，其余 D。点击每一项可以看到具体原因和建议，例如「防火墙关闭，任何局域网设备都可尝试入站连接」。

> 评分低通常不是被入侵，而是防火墙没开、某个开发工具监听了所有网卡。按提示逐项处理即可。

### 8.6 隐私与权限

- 只调用 macOS 自带的只读命令：`ifconfig`、`netstat`、`route`、`scutil`、`arp`、`lsof`、`ping`、`system_profiler`、`networksetup`、`socketfilterfw`。
- **不抓包、不修改网络配置、不扫描网段、不访问公网**；所有数据只在本机内存中，关闭窗口即停止采样。
- `lsof` 只读取进程名、端口和连接状态，不读取文件内容。
- 首次使用若弹出「允许 LinkBridge 接受传入网络连接」，只影响传输服务，与监控无关。

### 8.7 已知限制

- Apple Silicon 的无线芯片型号不对外暴露，只能按机型规格标注；未识别机型显示「macOS 未提供芯片型号」。
- macOS 未授予定位权限时，SSID、信道、信号强度可能为空；这不影响速率、IP、连接数与安全体检。
- 网关禁 Ping 时延迟显示「不可达」，不代表网络断开；以实时速率和网页能否打开为准。
- 公司网络、VPN、虚拟机网卡较多时，虚拟接口会出现在「接口明细」，但不计入总速率。

---

## 9. 开发与测试

```bash
npm test                  # node:test：解析器、adb reverse、UTP 服务集成测试
node --check app/main.js  # 单文件语法检查
LB_DEV=1 npm start        # 打开 DevTools
```

测试覆盖：

- `adb ls` 两种时间格式解析；
- `adb reverse` 参数、端口校验、多设备容错；
- UTP 配对、分片上传、Range 下载、越权路径拦截、0 字节文件；
- 网页队列进度、同名文件跳过、`?k=` 暴力猜码限流；
- 网络监控的 `ifconfig` / `netstat` / `arp` / `lsof` / `ping` / `system_profiler` 解析；
- 接口类型识别、Wi‑Fi 协议标签、无线芯片机型表、安全评分权重。

当前共 **31 项**，全部通过。

`ui/index.html` 也可以直接用浏览器打开：没有 `window.linkbridge` 时会加载 `ui/mock.js`，用假数据演示完整界面。

日志：

```bash
tail -f ~/Library/Logs/LinkBridge/linkbridge.log
```

---

## 10. 目录结构

```
LinkBridge/
├── app/
│   ├── main.js               # 主进程：窗口、生命周期
│   ├── preload.js            # contextBridge 白名单
│   ├── ipc.js                # 全部 IPC handler
│   ├── services.js           # 能力装配（设备 / 队列 / 服务 / 设置）
│   ├── menu.js               # 原生菜单与快捷键
│   └── core/
│       ├── adb.js            # adb 发现、列目录、pull/push
│       ├── hdc.js            # 鸿蒙 hdc 通道
│       ├── usbnet.js         # macOS 网卡枚举（USB / 雷雳桥接）
│       ├── netmon.js         # 网络监控：速率 / IP / Wi‑Fi / 安全体检
│       ├── usbreverse.js     # USB 直连：adb reverse 端口映射
│       ├── utp.js            # 网页通道 HTTP 服务（配对、分片上传、Range）
│       ├── queue.js          # 统一传输队列（并发 2、可取消）
│       ├── paths.js          # 路径越界校验、安全文件名
│       ├── settings.js       # JSON 配置
│       ├── logger.js         # 滚动日志
│       └── platformTools.js  # 备用：联网下载 Google 官方 adb（App 已内置，通常不用）
├── ui/                       # 渲染进程（原生 JS，无打包器）
├── web/                      # 发给手机 / Windows 的网页客户端
├── tests/                    # node:test 单元与集成测试
├── vendor/platform-tools/    # 内置 adb（universal，arm64 + x64）与 NOTICE
├── build/                    # 图标、entitlements
└── docs/                     # 架构、接线说明、截图
```

技术选型刻意保守：Electron + 原生 JS，没有 React、没有 Vite、没有原生模块。`npm install` 只装 Electron 与 electron-builder，构建链短，出问题容易定位。

---

## 11. 已知限制

- **macOS 不支持 Android RNDIS**：USB 网络共享在 Mac 上通常不生成网卡，请用 USB 直连；Windows 正常。
- **USB 直连依赖 adb**：需要手机已授权 USB 调试。HarmonyOS NEXT 暂无等价 `rport` 实现，请走 USB 网络共享 / UTP。
- **HarmonyOS NEXT 沙盒**：hdc 只能稳定访问调试目录，公共存储受限；日常文件走 UTP。
- **Windows 直连需要硬件支持**：雷雳 3/4、USB4 或双端 USB 网卡 + 网线；普通 USB‑A 对 USB‑A 只能充电。
- **未签名**：首次启动需手动放行；正式分发建议 Developer ID 签名 + 公证。
- **端口**：默认 `52180`，被占用会自动顺延；公司网络策略严格时可能需要在防火墙放行。
- **网络监控是只读观测**：不代替防火墙、杀毒软件，也不做入侵检测；它只展示系统当前暴露出来的事实。

---

## 12. Roadmap

- [x] 手机 USB 直连（adb reverse），绕开 macOS 的 RNDIS 限制
- [ ] iPhone 通道（`pymobiledevice3`）
- [ ] 传输内容端到端加密（配对时交换 X25519 公钥）
- [ ] 手机相册 HEIC → JPEG 自动转换
- [ ] 断点续传任务持久化，App 重启后继续
- [ ] 菜单栏常驻模式（LSUIElement）+ 全局快捷键

---

## License

MIT
