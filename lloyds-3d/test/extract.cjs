const fs = require('fs');
const p = 'D:/AICOP/Projects/LineWeb/lloyds-3d/lloyds-building-3d.html';
const t = fs.readFileSync(p, 'utf8');
const parts = t.split(/<script>/).slice(1).map(s => s.split('</script>')[0]);
console.log('parts:', parts.length, 'sizes:', parts.map(s => s.length).join(','));
parts.forEach((s, i) => fs.writeFileSync(__dirname + '/part' + i + '.js', s, 'utf8'));
