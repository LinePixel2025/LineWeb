const { chromium } = require('playwright-core');
const URL = 'file:///D:/AICOP/Projects/LineWeb/lloyds-3d/lloyds-building-3d.html';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--allow-file-access-from-files']
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => console.log('[pageerror] ' + e.message));
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__LLOYDS__ && window.__LLOYDS__.ready, null, { timeout: 120000 });
  await page.click('[data-view="facade"]');
  await page.waitForFunction(() => !window.__LLOYDS__.isFlying(), null, { timeout: 60000 });
  await sleep(800);
  const out = await page.evaluate(() => {
    const t = window.__LLOYDS__.fitTrace('facade');
    const a = window.__LLOYDS__.audit();
    return { trace: t, auditSubject: a.subject, auditModel: a.model, dock: a.dock, cam: a.camera };
  });
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
