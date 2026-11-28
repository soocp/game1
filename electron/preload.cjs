/**
 * preload —— 唯一把「真实系统用户名」交给游戏的地方（meta 破墙落点）
 */
const { contextBridge } = require('electron');
const os = require('os');

let user = 'UNKNOWN';
try {
  user = os.userInfo().username || 'UNKNOWN';
} catch {
  user = 'UNKNOWN';
}

contextBridge.exposeInMainWorld('__ECHO_OS_USER', user);
