const fs = require('fs');
const vendor = fs.readFileSync('D:/AICOP/Projects/LineWeb/lloyds-3d/vendor/three.min.js', 'utf8');
const built = fs.readFileSync('D:/AICOP/Projects/LineWeb/lloyds-3d/lloyds-building-3d.html', 'utf8');
const parts = built.split(/<script>/).slice(1).map(s => s.split('</script>')[0]);
const part0 = parts[0];
console.log('vendor len', vendor.length, 'part0 len', part0.length);
let i = 0;
while (i < Math.min(vendor.length, part0.length) && vendor[i] === part0[i]) i++;
console.log('first diff at', i);
console.log('vendor ctx:', JSON.stringify(vendor.slice(Math.max(0, i - 120), i + 120)));
console.log('part0  ctx:', JSON.stringify(part0.slice(Math.max(0, i - 120), i + 120)));
console.log('vendor head:', JSON.stringify(vendor.slice(0, 120)));
console.log('part0  head:', JSON.stringify(part0.slice(0, 120)));
// 检查 part0 中可疑字符
const bad = [];
for (let k = 0; k < part0.length; k++) {
  const c = part0.charCodeAt(k);
  if (c > 126 || (c < 32 && c !== 9 && c !== 10 && c !== 13)) { bad.push([k, c, JSON.stringify(part0.slice(k - 40, k + 40))]); if (bad.length > 6) break; }
}
console.log('non-ascii/control occurrences:', bad.length);
bad.forEach(b => console.log('  at', b[0], 'code', b[1], b[2]));
