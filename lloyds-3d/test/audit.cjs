/* 自动巡检：宽/窄窗口下切换全部视角与构件，检查取景遮挡、闪烁、报错 */
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const URL = 'file:///D:/AICOP/Projects/LineWeb/lloyds-3d/lloyds-building-3d.html';
const OUT = path.join(__dirname, 'shots');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { tag: 'wide', width: 1440, height: 900 },
  { tag: 'narrow', width: 390, height: 844 }
];
const VIEWS = ['overview', 'facade', 'atrium', 'towers', 'plan'];
const COMPS = ['all', 'towers', 'stairs', 'lifts', 'ducts'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--allow-file-access-from-files', '--disable-gpu-sandbox']
  });
  const report = { generated: new Date().toISOString(), viewports: [], consoleErrors: [], pageErrors: [] };

  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.setDefaultTimeout(180000);
    page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(vp.tag + ': ' + m.text()); });
    page.on('pageerror', (e) => report.pageErrors.push(vp.tag + ': ' + e.message));

    const t0 = Date.now();
    await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => window.__LLOYDS__ && window.__LLOYDS__.ready, null, { timeout: 180000, polling: 500 });
    const loadMs = Date.now() - t0;

    const base = await page.evaluate(() => ({
      programs: window.__LLOYDS__.audit().programs,
      calls: window.__LLOYDS__.audit().calls,
      tris: window.__LLOYDS__.audit().triangles,
      ready: window.__LLOYDS__.ready
    }));

    const vpReport = { tag: vp.tag, viewport: vp, loadMs, base, states: [] };
    await page.evaluate(() => window.__LLOYDS__.enableMonitor(true));

    async function capture(kind, name) {
      try {
        await page.waitForFunction(() => !window.__LLOYDS__.isFlying(), null, { timeout: 60000, polling: 200 });
      } catch (e) { }
      await sleep(1200);
      const a = await page.evaluate(() => window.__LLOYDS__.audit());
      const f = await page.evaluate(() => window.__LLOYDS__.flicker());
      const labels = await page.evaluate(() => {
        const out = [];
        document.querySelectorAll('.lbl').forEach((el) => {
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          if (st.opacity > 0.05 && r.width > 0) out.push({ t: el.querySelector('.txt').textContent, x: Math.round(r.x), y: Math.round(r.y), bottom: Math.round(r.bottom) });
        });
        const dock = document.getElementById('dock').getBoundingClientRect();
        return { visible: out, dockTop: Math.round(dock.top), overlapDock: out.filter((l) => l.bottom > dock.top).map((l) => l.t) };
      });
      const file = path.join(OUT, vp.tag + '-' + kind + '-' + name + '.png');
      await page.screenshot({ path: file });
      vpReport.states.push({ kind, name, audit: a, flicker: f, labels });
    }

    for (const v of VIEWS) {
      await page.click('[data-view="' + v + '"]');
      await capture('view', v);
    }
    for (const c of COMPS) {
      await page.click('[data-comp="' + c + '"]');
      await capture('comp', c);
    }
    await page.click('[data-toggle="cut"]');
    await capture('toggle', 'cut');
    await page.click('[data-toggle="cut"]');
    await page.click('[data-toggle="grime"]');
    await capture('toggle', 'nogrime');
    await page.click('[data-toggle="grime"]');

    const final = await page.evaluate(() => ({
      programs: window.__LLOYDS__.audit().programs,
      flicker: window.__LLOYDS__.flicker()
    }));
    vpReport.finalPrograms = final.programs;
    vpReport.flickerTotal = final.flicker;
    report.viewports.push(vpReport);
    await ctx.close();
  }

  await browser.close();
  fs.writeFileSync(path.join(__dirname, 'report.json'), JSON.stringify(report, null, 2));
  // 控制台摘要
  for (const v of report.viewports) {
    console.log('\n=== ' + v.tag + ' ' + v.viewport.width + 'x' + v.viewport.height + ' (load ' + v.loadMs + 'ms) ===');
    console.log('shaders: ' + v.base.programs + ' -> ' + v.finalPrograms + ' | draw calls ' + v.base.calls + ' | tris ' + v.base.tris);
    console.log('flicker: ' + JSON.stringify(v.flickerTotal));
    for (const s of v.states) {
      const a = s.audit;
      const f = s.flicker;
      console.log(
        (s.kind + ':' + s.name).padEnd(16) +
        ' prog=' + a.programs +
        ' cam=[' + a.camera.pos.join(',') + '] r=' + a.camera.radius +
        ' modelX[' + Math.round(a.model.minX) + '..' + Math.round(a.model.maxX) + '] Y[' + Math.round(a.model.minY) + '..' + Math.round(a.model.maxY) + ']' +
        ' focusY=' + (a.focus ? '[' + Math.round(a.focus.minY) + '..' + Math.round(a.focus.maxY) + ']' : '-') +
        ' ovlAll=' + Math.round(a.overlapAreaAll) + ' ovlSubj=' + Math.round(a.overlapSubject) +
        ' anchorDock=' + Object.keys(a.anchors).filter(function (k) { return a.anchors[k].onScreen && a.anchors[k].y > a.dock.top; }).join('/') +
        ' lblDock=' + (s.labels.overlapDock.length ? s.labels.overlapDock.join('/') : 'none') +
        ' blk=' + f.blackFrames + ' unif=' + f.uniformFrames + ' samples=' + f.samples
      );
    }
  }
  console.log('\nconsoleErrors: ' + report.consoleErrors.length + ' pageErrors: ' + report.pageErrors.length);
  report.consoleErrors.slice(0, 10).forEach((e) => console.log('  ' + e));
  report.pageErrors.slice(0, 10).forEach((e) => console.log('  ' + e));
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
