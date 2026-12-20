const { chromium } = require('playwright-core');
const path = require('path');
const URL = 'file:///D:/AICOP/Projects/LineWeb/lloyds-3d/lloyds-building-3d.html';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--allow-file-access-from-files']
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('console', m => console.log('[console:' + m.type() + '] ' + m.text().slice(0, 400)));
  page.on('pageerror', e => console.log('[pageerror] ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 6).join('\n')));
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await sleep(12000);
  const info = await page.evaluate(() => {
    const c = document.querySelector('#stage canvas');
    let gl = null, glErr = null;
    try {
      const t = document.createElement('canvas');
      gl = t.getContext('webgl2') ? 'webgl2-ok' : (t.getContext('webgl') ? 'webgl1-ok' : 'NO-WEBGL');
    } catch (e) { glErr = String(e); }
    return {
      hasCanvas: !!c,
      canvasSize: c ? c.width + 'x' + c.height : null,
      hasApi: typeof window.__LLOYDS__,
      ready: window.__LLOYDS__ ? window.__LLOYDS__.ready : null,
      fatal: document.getElementById('fatal').style.display,
      loading: document.getElementById('loading').className,
      gl: gl, glErr: glErr,
      three: typeof window.THREE
    };
  });
  console.log('INFO ' + JSON.stringify(info, null, 2));
  await page.screenshot({ path: path.join(__dirname, 'shots', 'diag.png') });
  await browser.close();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
