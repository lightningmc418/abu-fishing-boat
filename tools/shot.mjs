/**
 * 无头截图 / 取 DOM 文本，用 CDP 直连，不装 playwright。
 *
 * 为什么要这个：无头浏览器的窗口有最小宽度（约 492px），`--window-size=390,844`
 * 拿不到真正的手机视口。CDP 的 `Emulation.setDeviceMetricsOverride` 是设视口本身，
 * 390×844 就是 390×844，还能顺手打开触摸模拟（`pointer: coarse` 成立）。
 *
 * 用法：
 *   node tools/shot.mjs <url> <out.png> [w] [h] [touch:0|1] [eval]
 *
 *   第 6 个参数是一段 JS，结果打到 stdout——配合 `?uidebug=1` 就能读回矩形：
 *   node tools/shot.mjs "http://localhost:5173/?uidebug=1" shots/p.png 390 844 1 \
 *     "document.getElementById('ui-dbg')?.textContent"
 *
 * 浏览器路径：默认 Windows 的 Edge，可用 BROWSER 环境变量覆盖。
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BROWSER =
  process.env.BROWSER ||
  (process.platform === 'win32'
    ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
    : 'google-chrome');

const [, , url, out = 'shot.png', w = '1600', h = '900', touch = '0', evalExpr = ''] = process.argv;
if (!url) {
  console.error('用法: node tools/shot.mjs <url> <out.png> [w] [h] [touch] [eval]');
  process.exit(1);
}

const PORT = 9333;
const proc = spawn(
  BROWSER,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${join(tmpdir(), 'abu-shot-profile')}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function wsUrl() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* 还没起来 */
    }
    await sleep(250);
  }
  throw new Error('CDP 没起来：检查 BROWSER 路径');
}

const ws = new WebSocket(await wsUrl());
await new Promise((r) => ws.addEventListener('open', r));

let id = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)(m);
    waiting.delete(m.id);
  }
});
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const i = ++id;
    waiting.set(i, (m) => (m.error ? rej(new Error(`${method} ${m.error.message}`)) : res(m.result)));
    ws.send(JSON.stringify({ id: i, method, params }));
  });

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: Number(w),
  height: Number(h),
  deviceScaleFactor: 1,
  mobile: touch === '1',
});
if (touch === '1') {
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
}
await send('Page.navigate', { url });
// 3D 首帧 + 场景搭建 + `?uidebug=1` 的 1200ms 定时器，留 6s 余量
await sleep(Number(process.env.WAIT ?? 6000));

if (evalExpr) {
  const r = await send('Runtime.evaluate', { expression: evalExpr, returnByValue: true, awaitPromise: true });
  console.log(JSON.stringify(r.result?.value ?? r.result));
}

const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log(`${out} ${w}x${h} touch=${touch}`);

ws.close();
proc.kill();
process.exit(0);
