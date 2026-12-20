/* 构建：把 three.js 内联进单文件 HTML，产出可直接双击打开的成品 */
const fs = require('fs');
const path = require('path');

const root = __dirname;
const src = fs.readFileSync(path.join(root, 'src', 'app.html'), 'utf8');
let lib = fs.readFileSync(path.join(root, 'vendor', 'three.min.js'), 'utf8');

// 去掉 UMD 构建的弃用警告
lib = lib.replace(/^console\.warn\([\s\S]*?Installation'\s*\);?\s*/, '');
// 防止提前结束 <script>
lib = lib.replace(/<\/script/gi, '<\\/script');

if (!src.includes('/*__THREE_LIB__*/')) {
  console.error('缺少占位符 /*__THREE_LIB__*/');
  process.exit(1);
}

const out = src.replace('/*__THREE_LIB__*/', () => lib);   // 用函数替换，避免库代码里的 $& 被当作替换模式
const dest = path.join(root, 'lloyds-building-3d.html');
fs.writeFileSync(dest, out, 'utf8');
console.log('built:', dest, (Buffer.byteLength(out) / 1024).toFixed(0) + ' KB');
