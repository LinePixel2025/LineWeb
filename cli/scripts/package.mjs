// 组装安装包：dist/lineweb-setup/（lineweb.exe + install.ps1 + install.bat + uninstall.bat + README.txt）
// → dist/lineweb-setup-<version>.zip
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const cliDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(path.join(cliDir, 'package.json'), 'utf-8'))
const exe = path.join(cliDir, 'dist', 'LineWebCLI.exe')
const outDir = path.join(cliDir, 'dist', 'lineweb-setup')
const zip = path.join(cliDir, 'dist', `lineweb-setup-${pkg.version}.zip`)

if (!existsSync(exe)) {
  console.error('未找到 dist/LineWebCLI.exe，请先执行 npm run build')
  process.exit(1)
}

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })
copyFileSync(exe, path.join(outDir, 'lineweb.exe'))
copyFileSync(path.join(cliDir, 'scripts', 'install.ps1'), path.join(outDir, 'install.ps1'))
for (const name of ['install.bat', 'uninstall.bat', 'README.txt']) {
  copyFileSync(path.join(cliDir, 'scripts', 'package', name), path.join(outDir, name))
}

rmSync(zip, { force: true })
execFileSync('powershell', [
  '-NoProfile', '-Command',
  `Compress-Archive -Path '${outDir}\\*' -DestinationPath '${zip}' -Force`,
], { stdio: 'inherit' })

console.log(`\n安装包目录：${outDir}`)
console.log(`安装包：${zip}`)
