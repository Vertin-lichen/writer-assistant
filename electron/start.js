// 启动脚本 - 通过 Node.js 无窗口启动 Electron
const { spawn } = require('child_process')
const path = require('path')

const electronPath = require('electron')

const child = spawn(electronPath, ['.'], {
  cwd: __dirname,
  stdio: 'ignore',
  detached: false,
  windowsHide: true,
})

child.on('close', (code) => {
  process.exit(code)
})
