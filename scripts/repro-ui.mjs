import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.waitForTimeout(600);

const before = await p.evaluate(() => {
  const cls = (id) => document.getElementById(id)?.className ?? 'MISSING';
  const rect = (id) => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; };
  return {
    title: cls('titleScreen'), hud: cls('hud'), pause: cls('pauseScreen'),
    settings: cls('settingsScreen'), calib: cls('calibScreen'), end: cls('endScreen'),
    titleRect: rect('titleScreen'),
    topAtCenter: (() => { const e = document.elementFromPoint(innerWidth/2, innerHeight/2); return e ? `${e.tagName}#${e.id}` : 'none'; })(),
  };
});
console.log('BEFORE', JSON.stringify(before));

await p.click('#startBtn');
await p.waitForTimeout(1500);
const after = await p.evaluate(() => {
  const cls = (id) => document.getElementById(id)?.className ?? 'MISSING';
  const r = document.getElementById('titleScreen').getBoundingClientRect();
  const el = document.elementFromPoint(innerWidth/2, innerHeight/2);
  return {
    state: window.__ECHO__.state,
    title: cls('titleScreen'), hud: cls('hud'), settings: cls('settingsScreen'), calib: cls('calibScreen'),
    titlePointer: getComputedStyle(document.getElementById('titleScreen')).pointerEvents,
    titleDisplay: getComputedStyle(document.getElementById('titleScreen')).display,
    titleRect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
    topAtCenter: el ? `${el.tagName}#${el.id}` : 'none',
    topAt400: (() => { const e2 = document.elementFromPoint(720, 400); return e2 ? `${e2.tagName}#${e2.id}` : 'none'; })(),
    locked: Boolean(document.pointerLockElement),
  };
});
console.log('AFTER', JSON.stringify(after));
await p.screenshot({ path: '_verify/repro-after-start.png' });
console.log('errors:', errs.length ? errs.join(' | ') : 'none');
await b.close();
