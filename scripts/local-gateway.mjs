/**
 * Starts a disposable Bifrost gateway (official Docker image) for the live
 * tests, creates its admin account and writes .env.live.
 *
 *   node scripts/local-gateway.mjs          start (port 18080)
 *   node scripts/local-gateway.mjs stop     remove the container
 *
 * Then: BIFROST_LIVE_LOCAL=1 npm run test:live
 *
 * The container uses the default bridge network and a published port, so it
 * needs no new Docker network (useful when the default address pools are
 * exhausted, as on some OrbStack setups).
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const NAME = 'n8n-bifrost-live';
const IMAGE = 'maximhq/bifrost:v2.7.0';
const PORT = Number(process.env.BIFROST_LOCAL_PORT ?? 18080);
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

try {
	docker('rm', '-f', NAME);
} catch {
	// not running
}
if (process.argv[2] === 'stop') {
	console.log(`removed ${NAME}`);
	process.exit(0);
}

const setupToken = randomBytes(16).toString('hex');
const user = 'n8n-test-admin';
const password = `N8n-test-${randomBytes(8).toString('hex')}!`;
docker(
	'run', '-d', '--name', NAME, '--network', 'bridge', '-p', `${PORT}:8080`,
	'-e', `BIFROST_SETUP_TOKEN=${setupToken}`, '--add-host', 'host.docker.internal:host-gateway', IMAGE,
);
const url = `http://localhost:${PORT}`;
for (let i = 0; i < 60; i++) {
	try {
		if ((await fetch(`${url}/health`)).ok) break;
	} catch {
		// starting
	}
	await new Promise((resolve) => setTimeout(resolve, 1000));
}

// Creating the admin is a whole-config PUT: client_config must be sent back
// complete, with a valid log retention, or its fields are reset.
const headers = { 'content-type': 'application/json', 'X-Bifrost-Setup-Token': setupToken };
const current = await (await fetch(`${url}/api/config`, { headers })).json();
const clientConfig = { ...current.client_config, log_retention_days: current.client_config?.log_retention_days || 30 };
const response = await fetch(`${url}/api/config`, {
	method: 'PUT',
	headers,
	body: JSON.stringify({
		client_config: clientConfig,
		auth_config: { is_enabled: true, admin_username: user, admin_password: password, setup_token: setupToken },
	}),
});
if (!response.ok) {
	console.error(`admin setup failed: ${response.status} ${await response.text()}`);
	process.exit(1);
}
writeFileSync(
	new URL('../.env.live', import.meta.url),
	`BIFROST_URL=${url}\nBIFROST_ADMIN_USER=${user}\nBIFROST_ADMIN_PASSWORD=${password}\n`,
);
console.log(`Bifrost ${IMAGE} ready on ${url}, credentials written to .env.live`);
