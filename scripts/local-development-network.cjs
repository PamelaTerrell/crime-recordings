/* eslint-disable @typescript-eslint/no-require-imports -- Node starts this CommonJS preload before application modules. */
// Development-only preload. Production builds and application payment code do not import it.
const local = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
function verify(input, second) {
  if (Array.isArray(input)) return verify(input[0], input[1]);
  if (typeof input === 'number') return verify({host: typeof second === 'string' ? second : 'localhost'});
  if (typeof input === 'string' && !input.includes('://')) {
    if (input.startsWith('/')) return;
    throw Error('LOCAL_DEVELOPMENT_EXTERNAL_NETWORK_DENIED');
  }
  let host;
  if (typeof input === 'string' || input instanceof URL) host = new URL(input).hostname;
  else {
    if (input?.path && !input.host && !input.hostname) return;
    host = input?.hostname || input?.host || 'localhost';
  }
  if (!local.has(host)) throw Error('LOCAL_DEVELOPMENT_EXTERNAL_NETWORK_DENIED');
}
const originalFetch = globalThis.fetch;
globalThis.fetch = function(input, ...args) {
  verify(input instanceof Request ? input.url : input);
  return originalFetch.call(this, input, ...args);
};
for (const name of ['http', 'https']) {
  const transport = require('node:' + name);
  for (const method of ['request', 'get']) {
    const original = transport[method];
    transport[method] = function(...args) { verify(args[0]); return original.apply(this, args); };
  }
}
const net = require('node:net');
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) { verify(args[0], args[1]); return originalConnect.apply(this, args); };
require('node:module').syncBuiltinESMExports();
