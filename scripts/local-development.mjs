import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { spawn } from 'node:child_process';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = resolve(root, '.env.development.local');
function stop(message) { console.error(message); process.exit(1); }
if (!existsSync(file)) stop('Local development configuration is missing. Refusing to fall back to .env.local.');
const config = parseEnv(readFileSync(file, 'utf8'));
const isLocal = value => {
  try { return ['localhost','127.0.0.1','::1','[::1]'].includes(new URL(value).hostname); } catch { return false; }
};
if (config.CR_LOCAL_DEVELOPMENT !== 'synthetic-only' || !isLocal(config.NEXT_PUBLIC_SUPABASE_URL) || !isLocal(config.NEXT_PUBLIC_SITE_URL) || !isLocal(config.R2_ENDPOINT) || config.CASE_PURCHASE_STRIPE_MODE !== 'test' || config.STRIPE_SECRET_KEY !== 'sk_test_LOCAL_DEVELOPMENT_NO_FINANCIAL_OPERATIONS') stop('Unsafe development configuration. Refusing to start.');
const guard = resolve(root, 'scripts/local-development-network.cjs');
const env = {...process.env, ...config, NODE_ENV:'development', NEXT_TELEMETRY_DISABLED:'1', NODE_OPTIONS:'--require=' + guard};
const args = process.argv.slice(2);
const portIndex = args.findIndex(arg => arg === '--port' || arg === '-p');
const inlinePort = args.find(arg => arg.startsWith('--port='))?.split('=')[1];
const localPort = inlinePort ?? (portIndex >= 0 ? args[portIndex + 1] : process.env.PORT ?? '3000');
if (!/^\d+$/.test(localPort) || Number(localPort) < 1 || Number(localPort) > 65535) stop('Invalid local development port.');
env.NEXT_PUBLIC_SITE_URL = 'http://localhost:' + localPort;
// Validate local Auth availability before Next can read the production fallback file.
try {
  const response = await fetch(config.NEXT_PUBLIC_SUPABASE_URL + '/auth/v1/health', {signal:AbortSignal.timeout(5000)});
  if (!response.ok) throw Error();
} catch { stop('Disposable local Auth is unavailable. Start the approved local services; production fallback is disabled.'); }
console.log('Local development: synthetic database only; external server networking and financial operations blocked.');
const child = spawn(process.execPath, [resolve(root,'node_modules/next/dist/bin/next'),'dev','--hostname','127.0.0.1',...process.argv.slice(2)], {cwd:root, env, stdio:'inherit'});
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', code => process.exit(code ?? 1));
