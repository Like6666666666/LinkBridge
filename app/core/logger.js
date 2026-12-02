'use strict';

const fs = require('fs');
const path = require('path');

/**
 * 极简文件日志：滚动写入，避免把用户磁盘写满。
 * 日志路径：~/Library/Logs/LinkBridge/linkbridge.log
 */
function createLogger(logDir) {
  const file = path.join(logDir, 'linkbridge.log');
  try {
    fs.mkdirSync(logDir, { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > 2 * 1024 * 1024) {
      fs.renameSync(file, file + '.1');
    }
  } catch (_) {
    /* 日志失败不影响主流程 */
  }

  let stream = null;
  try {
    stream = fs.createWriteStream(file, { flags: 'a' });
  } catch (_) {
    stream = null;
  }

  function write(level, args) {
    const line =
      `[${new Date().toISOString()}] ${level} ` +
      args
        .map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : JSON.stringify(a)))
        .join(' ');
    if (level === 'ERROR') console.error(line);
    else console.log(line);
    if (stream) {
      try {
        stream.write(line + '\n');
      } catch (_) {}
    }
  }

  return {
    file,
    info: (...a) => write('INFO', a),
    warn: (...a) => write('WARN', a),
    error: (...a) => write('ERROR', a),
    close: () => stream && stream.end(),
  };
}

module.exports = { createLogger };
