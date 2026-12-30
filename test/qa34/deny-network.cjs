'use strict';
// Loaded in the disposable Node backend only. No external process or outgoing connection
// is required for the settings, metadata, or read-only decision paths tested in this suite.
const fail = () => {
  process.stderr.write('QA34_BLOCKED_SIDE_EFFECT\n');
  throw new Error('QA34 blocked a network or child-process request');
};
require('node:net').Socket.prototype.connect = fail;
globalThis.fetch = fail;
globalThis.WebSocket = class { constructor() { fail(); } };
for (const name of ['exec', 'execFile', 'execSync', 'execFileSync', 'fork', 'spawn', 'spawnSync']) {
  require('node:child_process')[name] = fail;
}
