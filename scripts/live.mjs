/**
 * Live tests against a real Bifrost gateway (OSS operations only).
 *
 *   BIFROST_URL, BIFROST_ADMIN_USER, BIFROST_ADMIN_PASSWORD   management access (required)
 *   BIFROST_VK                                                 virtual key for inference (optional)
 *   BIFROST_LIVE_MODEL                                         model for chat tests, e.g. openai/gpt-4o-mini
 *   BIFROST_LIVE_LOCAL=1                                       disposable local gateway only: registers an
 *       "openai" provider pointing at an in-process mock upstream, so inference, async jobs and
 *       webhooks run end to end without any real provider key, and checks the config update rule.
 *
 * Every object the tests create is named n8n-test-* and deleted at the end.
 * Values may also come from a .env.live file (never committed).
 *
 * Run with: npm run test:live (after npm run build)
 */
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';

import { check, executeContext, finish, require, run } from './lib/harness.mjs';

if (existsSync(new URL('../.env.live', import.meta.url))) {
	for (const line of readFileSync(new URL('../.env.live', import.meta.url), 'utf8').split('\n')) {
		const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
		if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
	}
}
const env = process.env;
if (!env.BIFROST_URL || !env.BIFROST_ADMIN_USER) {
	console.log('Live tests skipped: set BIFROST_URL, BIFROST_ADMIN_USER and BIFROST_ADMIN_PASSWORD');
	process.exit(0);
}
const local = env.BIFROST_LIVE_LOCAL === '1';

const { Bifrost } = require('./dist/nodes/Bifrost/Bifrost.node.js');
const { BifrostAdmin } = require('./dist/nodes/BifrostAdmin/BifrostAdmin.node.js');
const { BifrostChatModel } = require('./dist/nodes/BifrostChatModel/BifrostChatModel.node.js');
const { BifrostTrigger } = require('./dist/nodes/BifrostTrigger/BifrostTrigger.node.js');
const { BifrostPollingTrigger } = require('./dist/nodes/BifrostPollingTrigger/BifrostPollingTrigger.node.js');
const { HumanMessage } = require('@langchain/core/messages');

const suffix = Date.now().toString(36);
const management = {
	baseUrl: env.BIFROST_URL,
	authType: 'basic',
	username: env.BIFROST_ADMIN_USER,
	password: env.BIFROST_ADMIN_PASSWORD ?? '',
};
const credentials = { bifrostManagementApi: management };
const cleanup = [];

async function admin(parameters, label) {
	const result = await run(BifrostAdmin, executeContext({ parameters: { edition: 'oss', ...parameters }, credentials }));
	if (result.error) {
		check(`${label}`, false, `${result.error.message} ${result.error.description ?? ''}`);
		return undefined;
	}
	return result.items;
}

async function inference(parameters, virtualKey, label) {
	const result = await run(
		Bifrost,
		executeContext({ parameters, credentials: { bifrostApi: { baseUrl: env.BIFROST_URL, apiKey: virtualKey } } }),
	);
	if (result.error) {
		check(`${label}`, false, `${result.error.message} ${result.error.description ?? ''}`);
		return undefined;
	}
	return result.items;
}

/** Address of this machine as seen from a Docker container. */
function hostAddress() {
	if (env.BIFROST_LIVE_HOST) return env.BIFROST_LIVE_HOST;
	if (/localhost|127\.0\.0\.1/.test(env.BIFROST_URL)) return 'host.docker.internal';
	for (const addresses of Object.values(networkInterfaces())) {
		for (const address of addresses ?? []) if (address.family === 'IPv4' && !address.internal) return address.address;
	}
	return 'host.docker.internal';
}

async function listen(handler) {
	const server = createServer(handler);
	await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
	return { server, port: server.address().port };
}

/** OpenAI-compatible upstream standing in for a real provider. */
async function startMockUpstream() {
	return await listen((req, res) => {
		let raw = '';
		req.on('data', (chunk) => (raw += chunk));
		req.on('end', () => {
			const body = raw ? JSON.parse(raw) : {};
			res.setHeader('content-type', 'application/json');
			if (req.url.startsWith('/v1/chat/completions')) {
				const wantsTool = Array.isArray(body.tools) && body.tools.length > 0 && !body.messages.some((m) => m.role === 'tool');
				const message = wantsTool
					? { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: body.tools[0].function.name, arguments: '{"query":"n8n"}' } }] }
					: { role: 'assistant', content: 'PONG from mock upstream' };
				res.end(JSON.stringify({ id: 'chatcmpl-mock', object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model, choices: [{ index: 0, message, finish_reason: wantsTool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 } }));
			} else if (req.url.startsWith('/v1/embeddings')) {
				const inputs = Array.isArray(body.input) ? body.input : [body.input];
				res.end(JSON.stringify({ object: 'list', model: body.model, data: inputs.map((_, index) => ({ object: 'embedding', index, embedding: [0.1, 0.2, 0.3] })), usage: { prompt_tokens: 3, total_tokens: 3 } }));
			} else if (req.url.startsWith('/v1/models')) {
				res.end(JSON.stringify({ object: 'list', data: [{ id: 'gpt-4o-mini', object: 'model', owned_by: 'mock' }, { id: 'text-embedding-3-small', object: 'model', owned_by: 'mock' }] }));
			} else {
				res.statusCode = 404;
				res.end(JSON.stringify({ error: { message: `mock upstream has no ${req.url}` } }));
			}
		});
	});
}

try {
	console.log(`Live tests against ${env.BIFROST_URL}${local ? ' (local disposable gateway)' : ''}`);

	console.log('System');
	{
		const health = await admin({ resource: 'system', operation: 'health' }, 'health');
		check('health ok', health?.[0]?.json.status === 'ok', health?.[0]?.json);
		const version = await admin({ resource: 'system', operation: 'version' }, 'version');
		check('version read', version?.[0] !== undefined, version?.[0]?.json);
		const me = await admin({ resource: 'system', operation: 'whoAmI' }, 'who am I');
		check('management credential accepted', me?.[0]?.json.unrestricted !== undefined, me?.[0]?.json);
	}

	console.log('Team CRUD');
	let teamId;
	{
		const created = await admin({ resource: 'team', operation: 'create', name: `n8n-test-team-${suffix}`, additionalFields: {} }, 'team create');
		teamId = created?.[0]?.json.id;
		check('team created', typeof teamId === 'string', created?.[0]?.json);
		if (teamId) cleanup.push(() => admin({ resource: 'team', operation: 'delete', teamId }, 'team delete'));
		const got = await admin({ resource: 'team', operation: 'get', teamId }, 'team get');
		check('team read back', got?.[0]?.json.name === `n8n-test-team-${suffix}`, got?.[0]?.json);
		const updated = await admin({ resource: 'team', operation: 'update', teamId, additionalFields: { name: `n8n-test-team-${suffix}-renamed` } }, 'team update');
		check('team renamed', updated?.[0]?.json.name === `n8n-test-team-${suffix}-renamed`, updated?.[0]?.json);
		const listed = await admin({ resource: 'team', operation: 'list', returnAll: true, filters: { search: `n8n-test-team-${suffix}` } }, 'team list');
		check('team listed', listed?.some((item) => item.json.id === teamId));
	}

	console.log('Virtual key CRUD');
	let vkId;
	let vkValue = env.BIFROST_VK;
	{
		const created = await admin(
			{
				resource: 'virtualKey',
				operation: 'create',
				name: `n8n-test-vk-${suffix}`,
				additionalFields: { description: 'created by n8n-nodes-bifrost live tests', teamId: teamId ?? '', allowAllProviders: local },
				bodyJson: '{}',
			},
			'virtual key create',
		);
		vkId = created?.[0]?.json.id;
		check('virtual key created', typeof vkId === 'string' && String(created?.[0]?.json.value ?? '').startsWith('sk-bf-'), created?.[0]?.json);
		if (vkId) cleanup.unshift(() => admin({ resource: 'virtualKey', operation: 'delete', vkId }, 'virtual key delete'));
		const got = await admin({ resource: 'virtualKey', operation: 'get', vkId, filters: {} }, 'virtual key get');
		check('virtual key attached to the team', got?.[0]?.json.team_id === teamId, got?.[0]?.json.team_id);
		const updated = await admin({ resource: 'virtualKey', operation: 'update', vkId, additionalFields: { description: 'updated' } }, 'virtual key update');
		check('virtual key updated', updated?.[0]?.json.description === 'updated', updated?.[0]?.json.description);
		const rotated = await admin({ resource: 'virtualKey', operation: 'rotate', vkId, additionalFields: {} }, 'virtual key rotate');
		const newValue = rotated?.[0]?.json.value;
		check('virtual key rotated', typeof newValue === 'string' && newValue !== created?.[0]?.json.value, rotated?.[0]?.json);
		const listed = await admin({ resource: 'virtualKey', operation: 'list', returnAll: true, filters: { search: `n8n-test-vk-${suffix}` } }, 'virtual key list');
		check('virtual key listed', listed?.some((item) => item.json.id === vkId));
		if (local) vkValue = newValue;
	}

	let upstream;
	if (local) {
		console.log('Local gateway: config update keeps the fields it was not given');
		{
			const before = (await admin({ resource: 'config', operation: 'get' }, 'config get'))?.[0]?.json.client_config ?? {};
			const flipped = !before.drop_excess_requests;
			await admin({ resource: 'config', operation: 'update', additionalFields: {}, bodyJson: JSON.stringify({ client_config: { drop_excess_requests: flipped } }) }, 'config update');
			const after = (await admin({ resource: 'config', operation: 'get' }, 'config get'))?.[0]?.json.client_config ?? {};
			check('changed field applied', after.drop_excess_requests === flipped);
			check('enforce_auth_on_inference kept', after.enforce_auth_on_inference === before.enforce_auth_on_inference, `${before.enforce_auth_on_inference} -> ${after.enforce_auth_on_inference}`);
			check('log_retention_days kept', after.log_retention_days === before.log_retention_days);
			await admin({ resource: 'config', operation: 'update', additionalFields: {}, bodyJson: JSON.stringify({ client_config: { drop_excess_requests: !flipped } }) }, 'config restore');
		}

		console.log('Local gateway: mock provider');
		upstream = await startMockUpstream();
		const baseUrl = `http://${hostAddress()}:${upstream.port}`;
		const existing = await run(BifrostAdmin, executeContext({ parameters: { edition: 'oss', resource: 'provider', operation: 'get', provider: 'openai' }, credentials }));
		if (existing.error) {
			const created = await admin(
				{ resource: 'provider', operation: 'create', additionalFields: {}, bodyJson: JSON.stringify({ provider: 'openai', network_config: { base_url: baseUrl, allow_private_network: true, default_request_timeout_in_seconds: 30 }, concurrency_and_buffer_size: { concurrency: 4, buffer_size: 16 } }) },
				'provider create',
			);
			check('provider created', created !== undefined);
			cleanup.push(() => admin({ resource: 'provider', operation: 'delete', provider: 'openai' }, 'provider delete'));
		} else {
			await admin({ resource: 'provider', operation: 'update', provider: 'openai', additionalFields: {}, bodyJson: JSON.stringify({ network_config: { base_url: baseUrl, allow_private_network: true } }) }, 'provider update');
		}
		const providerAfter = await admin({ resource: 'provider', operation: 'get', provider: 'openai' }, 'provider get');
		check('provider update kept concurrency settings', providerAfter?.[0]?.json.concurrency_and_buffer_size?.buffer_size > 0, providerAfter?.[0]?.json.concurrency_and_buffer_size);
		const key = await admin({ resource: 'providerKey', operation: 'create', provider: 'openai', additionalFields: {}, bodyJson: JSON.stringify({ name: `n8n-test-key-${suffix}`, value: 'sk-mock-upstream', models: ['*'], weight: 1 }) }, 'provider key create');
		const keyId = key?.[0]?.json.id;
		check('provider key created', typeof keyId === 'string', key?.[0]?.json);
		if (keyId) cleanup.unshift(() => admin({ resource: 'providerKey', operation: 'delete', provider: 'openai', keyId }, 'provider key delete'));
		await new Promise((resolve) => setTimeout(resolve, 1500));
	}

	const model = env.BIFROST_LIVE_MODEL ?? (local ? 'openai/gpt-4o-mini' : undefined);
	if (vkValue && model) {
		console.log(`Inference with ${model}`);
		const models = await inference({ resource: 'model', operation: 'list', returnAll: true, filters: {} }, vkValue, 'model list');
		check('models listed', (models?.length ?? 0) > 0, models?.length);
		const chat = await inference(
			{ resource: 'chat', operation: 'complete', model: { mode: 'id', value: model }, messagesInput: 'fields', messages: { message: [{ role: 'user', content: 'Reply PONG' }] }, options: { max_completion_tokens: 20 }, bifrostOptions: { logTags: { tag: [{ key: 'suite', value: `n8n-live-${suffix}` }] } } },
			vkValue,
			'chat complete',
		);
		check('chat answered', typeof chat?.[0]?.json.choices?.[0]?.message?.content === 'string', chat?.[0]?.json);
		check('extra_fields kept', chat?.[0]?.json.extra_fields?.provider !== undefined, chat?.[0]?.json.extra_fields);
		const embeddingModel = env.BIFROST_LIVE_EMBEDDING_MODEL ?? (local ? 'openai/text-embedding-3-small' : undefined);
		if (embeddingModel) {
			const embedding = await inference({ resource: 'embedding', operation: 'create', model: { mode: 'id', value: embeddingModel }, inputType: 'lines', input: 'one\ntwo', options: {} }, vkValue, 'embedding');
			check('embeddings returned', embedding?.[0]?.json.data?.length === 2, embedding?.[0]?.json);
		}

		console.log('Chat Model through the gateway');
		{
			const node = new BifrostChatModel();
			const context = {
				getCredentials: async () => ({ baseUrl: env.BIFROST_URL, apiKey: vkValue }),
				getNodeParameter: (name, _i, fallback, options) => {
					const values = { model: { mode: 'id', value: model }, options: { maxTokens: 50, maxRetries: 0 }, bifrostOptions: {} };
					const value = values[name] ?? fallback;
					return options?.extractValue && value?.value !== undefined ? value.value : value;
				},
				getNode: () => ({ name: 'Bifrost Chat Model', type: 'bifrostChatModel', typeVersion: 1 }),
				getWorkflow: () => ({ id: `wf-${suffix}`, name: 'n8n live test' }),
				getExecutionId: () => `exec-${suffix}`,
				getNextRunIndex: () => 0,
				addInputData: () => ({ index: 0 }),
				addOutputData: () => {},
				setMetadata: () => {},
				logger: { debug() {}, info() {}, warn() {}, error() {} },
			};
			const { response: chatModel } = await node.supplyData.call(context, 0);
			const answer = await chatModel.invoke([new HumanMessage('Reply PONG')]);
			check('Chat Model answered through Bifrost', typeof answer.content === 'string' && answer.content.length > 0, answer.content);
			const tools = chatModel.bindTools([{ type: 'function', function: { name: 'search', description: 'search', parameters: { type: 'object', properties: { query: { type: 'string' } } } } }]);
			const toolCall = await tools.invoke([new HumanMessage('Search n8n')]);
			if (local) check('tool call parsed through Bifrost', toolCall.tool_calls?.[0]?.name === 'search', JSON.stringify(toolCall.tool_calls));
			// Bifrost writes logs asynchronously
			let logs;
			let tagged;
			for (let attempt = 0; attempt < 20 && !tagged; attempt++) {
				await new Promise((resolve) => setTimeout(resolve, 500));
				logs = await admin({ resource: 'log', operation: 'list', returnAll: false, limit: 50, filters: { sortBy: 'timestamp', order: 'desc' } }, 'log list');
				tagged = logs?.find((item) => JSON.stringify(item.json.metadata ?? {}).includes(`exec-${suffix}`));
			}
			check('Bifrost log carries the workflow and execution tags', tagged !== undefined, logs?.slice(0, 2).map((item) => item.json.metadata));
			check('workflow dimensions stored in the log metadata', tagged?.json.metadata?.workflow === 'n8n live test' && tagged?.json.metadata?.['workflow-id'] === `wf-${suffix}`, tagged?.json.metadata);
			const byWorkflow = await admin({ resource: 'log', operation: 'list', returnAll: true, filters: { metadata: { filter: [{ key: 'workflow-id', value: `wf-${suffix}` }] } } }, 'log list by workflow');
			check('logs filtered by workflow metadata', (byWorkflow?.length ?? 0) >= 1 && byWorkflow.every((item) => item.json.metadata?.['workflow-id'] === `wf-${suffix}`), byWorkflow?.length);
		}
	} else {
		console.log('Inference skipped: set BIFROST_VK and BIFROST_LIVE_MODEL');
	}

	if (local && vkValue) {
		console.log('Async job delivered to the Bifrost Trigger');
		const deliveries = [];
		const receiver = await listen((req, res) => {
			const chunks = [];
			req.on('data', (chunk) => chunks.push(chunk));
			req.on('end', () => {
				deliveries.push({ headers: req.headers, raw: Buffer.concat(chunks) });
				res.end('ok');
			});
		});
		const trigger = new BifrostTrigger();
		const staticData = {};
		const webhookUrl = `http://${hostAddress()}:${receiver.port}/webhook/live/webhook`;
		const parameters = { endpointName: `n8n-test-hook-${suffix}`, events: ['async_job.completed', 'async_job.failed'], options: {} };
		const { httpRequest } = await import('./lib/harness.mjs');
		const { BifrostManagementApi } = require('./dist/credentials/BifrostManagementApi.credentials.js');
		const credentialClass = new BifrostManagementApi();
		const helpers = {
			httpRequestWithAuthentication: async (_type, options) => httpRequest(await credentialClass.authenticate(management, { ...options })),
			returnJsonArray: (data) => (Array.isArray(data) ? data : [data]).map((json) => ({ json })),
		};
		const hook = {
			getMode: () => 'trigger',
			getNodeParameter: (name, fallback) => parameters[name] ?? fallback,
			getNodeWebhookUrl: () => webhookUrl,
			getWorkflowStaticData: () => staticData,
			getCredentials: async () => management,
			getNode: () => ({ name: 'Bifrost Trigger', type: 'bifrostTrigger', typeVersion: 1 }),
			helpers,
		};
		await trigger.webhookMethods.default.create.call(hook);
		check('webhook endpoint registered', typeof staticData.endpointId === 'string' && String(staticData.secret).startsWith('whsec_'), staticData.endpointId);
		cleanup.unshift(() => trigger.webhookMethods.default.delete.call(hook));
		check('registration found again', await trigger.webhookMethods.default.checkExists.call(hook));

		const submitted = await inference(
			{ resource: 'asyncJob', operation: 'submit', requestType: 'chat/completions', requestBody: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply PONG' }] }), options: { webhook: parameters.endpointName, resultTtl: 600 } },
			vkValue,
			'async submit',
		);
		const jobId = submitted?.[0]?.json.id;
		check('async job accepted', typeof jobId === 'string', submitted?.[0]?.json);
		for (let i = 0; i < 40 && deliveries.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 500));
		check('delivery received', deliveries.length > 0);
		if (deliveries.length > 0) {
			const delivery = deliveries[0];
			const response = { statusCode: 200 };
			response.status = (code) => ((response.statusCode = code), response);
			response.json = () => response;
			const result = await trigger.webhook.call({
				getRequestObject: () => ({ rawBody: delivery.raw }),
				getResponseObject: () => response,
				getHeaderData: () => delivery.headers,
				getBodyData: () => JSON.parse(delivery.raw.toString('utf8')),
				getNodeParameter: (name, fallback) => parameters[name] ?? fallback,
				getWorkflowStaticData: () => staticData,
				helpers,
			});
			const item = result.workflowData?.[0]?.[0]?.json;
			check('real Bifrost signature verified, workflow started', item?.data?.job_id === jobId && response.statusCode === 200, item ?? response.statusCode);
		}
		const job = await inference({ resource: 'asyncJob', operation: 'get', jobType: 'chat/completions', jobId }, vkValue, 'async get');
		check('async job result readable', job?.[0]?.json.status === 'completed', job?.[0]?.json.status);
		receiver.server.close();

		console.log('Polling trigger on new logs');
		{
			const poller = new BifrostPollingTrigger();
			const data = {};
			const params = { event: 'newLog', logFilters: {}, maxItems: 100 };
			const pollContext = {
				getNodeParameter: (name, fallback) => params[name] ?? fallback,
				getWorkflowStaticData: () => data,
				getMode: () => 'trigger',
				getCredentials: async () => management,
				getNode: () => ({ name: 'poll', type: 'bifrostPollingTrigger', typeVersion: 1 }),
				helpers,
			};
			check('first poll sets the cursor', (await poller.poll.call(pollContext)) === null);
			await inference({ resource: 'chat', operation: 'complete', model: { mode: 'id', value: model }, messagesInput: 'fields', messages: { message: [{ role: 'user', content: 'poll me' }] }, options: {} }, vkValue, 'chat for polling');
			let fresh = null;
			for (let attempt = 0; attempt < 20 && !fresh; attempt++) {
				await new Promise((resolve) => setTimeout(resolve, 500));
				fresh = await poller.poll.call(pollContext);
			}
			check('new log emitted', (fresh?.[0]?.length ?? 0) >= 1, fresh?.[0]?.length);
			check('nothing emitted twice', (await poller.poll.call(pollContext)) === null);
		}
	}
} finally {
	for (const step of cleanup) {
		try {
			await step();
		} catch {
			// best effort
		}
	}
}
finish('live');
process.exit(0);
