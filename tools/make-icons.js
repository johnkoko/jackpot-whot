// Draws the PNG icons and the link-preview picture from public/icon.svg. Run: node tools/make-icons.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const os = require('os');
const pub = path.join(__dirname, '..', 'public');
// Use a browser Playwright has already downloaded, whichever version that is.
function findBrowser() {
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(cache)) return undefined;
  for (const d of fs.readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse())
    for (const sub of fs.readdirSync(path.join(cache, d))) {
      const exe = path.join(cache, d, sub, 'chrome-headless-shell');
      if (fs.existsSync(exe)) return exe;
    }
}
const icon = fs.readFileSync(path.join(pub, 'icon.svg'), 'utf8');
const card = (shape) => `<div class="card">${shape}</div>`;
const circle = '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="34" fill="#8c1c2b"/></svg>';
const share = `<body style="margin:0;width:1200px;height:630px;background:#f3ead3;color:#3b1218;font-family:Georgia,serif;display:flex;align-items:center;gap:60px;padding:0 80px;box-sizing:border-box">
  <style>.card{width:120px;height:170px;background:#fffdf6;border:3px solid #3b1218;border-radius:12px;display:grid;place-items:center;box-shadow:0 6px 0 rgba(59,18,24,.2)}.card svg{width:108px}</style>
  <div style="flex:1"><div style="font-size:124px;font-weight:700;letter-spacing:6px;color:#8c1c2b;line-height:1">JACKPOT</div>
  <div style="font-size:33px;margin-top:26px;line-height:1.3">The Whot card game for teams of two.<br>One screen is the table. Every phone is a hand.</div></div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px">${card(circle).repeat(4)}</div></body>`;
(async () => {
  const b = await chromium.launch({ executablePath: findBrowser() });
  for (const size of [180, 192, 512]) {
    const p = await b.newPage({ viewport: { width: size, height: size } });
    await p.setContent(`<body style="margin:0">${icon.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body>`);
    await p.screenshot({ path: path.join(pub, `icon-${size}.png`), omitBackground: size !== 180 });
    await p.close();
  }
  const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
  await p.setContent(share);
  await p.screenshot({ path: path.join(pub, 'share.png') });
  await b.close();
})();
