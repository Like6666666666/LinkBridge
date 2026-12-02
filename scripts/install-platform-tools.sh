#!/usr/bin/env bash
# 一键把 Google 官方 Android Platform Tools 装到 LinkBridge 的用户目录。
# 等价于 App 内「设置 → 一键安装 adb」。

set -euo pipefail

DEST="${HOME}/Library/Application Support/LinkBridge/tools"
ZIP="${DEST}/platform-tools.zip"
URL="https://dl.google.com/android/repository/platform-tools-latest-darwin.zip"

mkdir -p "${DEST}"

echo "→ 下载 platform-tools"
curl -fL --progress-bar "${URL}" -o "${ZIP}"

echo "→ 解压到 ${DEST}"
/usr/bin/unzip -q -o "${ZIP}" -d "${DEST}"
rm -f "${ZIP}"

ADB="${DEST}/platform-tools/adb"
chmod +x "${ADB}"

echo "→ 校验"
"${ADB}" version

cat <<EOF

完成。adb 路径：${ADB}
LinkBridge 会在下次启动时自动检测到它。
EOF
