// Makes dist/, the folder that goes online. Run: npm run build
// SITE_URL (for example https://example.pages.dev) makes the link-preview picture address complete.
const fs = require('fs');
const path = require('path');
const pub = path.join(__dirname, 'public'), dist = path.join(__dirname, 'dist');
const site = (process.env.SITE_URL || '').replace(/\/$/, '');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist);
for (const f of fs.readdirSync(pub)) {
  const out = f === 'player.html' ? 'index.html' : f; // the phone page is the front page
  if (f.endsWith('.html')) {
    let html = fs.readFileSync(path.join(pub, f), 'utf8').replace('content="/share.png"', `content="${site}/share.png"`);
    if (site) html = html.replace('<meta property="og:type"', `<meta property="og:url" content="${site}${out === 'index.html' ? '/' : '/' + out.replace('.html', '')}">\n<meta property="og:type"`);
    fs.writeFileSync(path.join(dist, out), html);
  } else fs.copyFileSync(path.join(pub, f), path.join(dist, out));
}
for (const f of ['three.module.js', 'three.core.js']) {
  fs.copyFileSync(path.join(__dirname, 'node_modules', 'three', 'build', f), path.join(dist, f));
}
fs.writeFileSync(path.join(dist, 'config.js'), 'window.JACKPOT_ONLINE = true; // games have a code\n');
console.log('Built dist/', site ? `for ${site}` : '(no SITE_URL set)');
