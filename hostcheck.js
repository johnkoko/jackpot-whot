// Who may be the host screen: only a browser on the machine running the game.
// (Before the game goes online this needs a host PIN instead.)
const os = require('os');

function isThisMachine(remote, interfaces = os.networkInterfaces()) {
  const addr = String(remote || '').replace(/^::ffff:/, '');
  if (addr === '127.0.0.1' || addr === '::1') return true;
  return Object.values(interfaces).some((list) => (list || []).some((a) => a.address === addr));
}

module.exports = { isThisMachine };
