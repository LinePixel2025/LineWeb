#!/usr/bin/env node
// npm 安装入口（npm link / npm install -g）：优先用打包好的 exe，否则用 Node 运行打包产物。
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const exe = join(root, 'dist', process.platform === 'win32' ? 'LineWebCLI.exe' : 'LineWebCLI')
const bundle = join(root, 'dist', 'cli.cjs')
const args = process.argv.slice(2)

if (existsSync(exe)) {
  const result = spawnSync(exe, args, { stdio: 'inherit' })
  if (result.error) {
    console.error('无法启动 ' + exe + '：' + result.error.message)
    process.exit(1)
  }
  process.exit(result.status ?? 1)
}

if (!existsSync(bundle)) {
  console.error('未找到构建产物，请先在 cli/ 目录执行 npm run build（或 npm run build:bundle）')
  process.exit(1)
}

const result = spawnSync(process.execPath, [bundle, ...args], { stdio: 'inherit' })
if (result.error) {
  console.error('无法启动 ' + bundle + '：' + result.error.message)
  process.exit(1)
}
process.exit(result.status ?? 1)
