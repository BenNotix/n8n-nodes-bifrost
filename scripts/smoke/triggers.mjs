/**
 * Smoke tests of the Bifrost Trigger (webhook registration and signature
 * verification) and of the Bifrost Polling Trigger (cursor, deduplication).
 */
import { createHmac } from 'node:crypto';

import { NodeApiError, check, httpRequest, require } from '../lib/harness.mjs';

const { BifrostTrigger } = require('./dist/nodes/BifrostTrigger/BifrostTrigger.node.js');
const { BifrostPollingTrigger } = require('./dist/nodes/BifrostPollingTrigger/BifrostPollingTrigger.node.js');
const { verifyWebhookSignature, decodeWebhookSecret } = require('./dist/nodes/shared/webhookSignature.js');
const { BifrostManagementApi } = require('./dist/credentials/BifrostManagementApi.credentials.js');

const credentialClass = new BifrostManagementApi();

function helpers(credentials) {
	return {
		httpRequestWithAuthentication: async (_type, options) => {
			try {
				return await httpRequest(await credentialClass.authenticate(credentials, { ...options }));
			} catch (error) {
				throw new NodeApiError({ name: 'test', type: 'test', typeVersion: 1, parameters: {} }, error);
			}
		},
		returnJsonArray: (data) => (Array.isArray(data) ? data : [data]).map((json) => ({ json })),
	};
}

function sign(secret, id, timestamp, body) {
	const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
	return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`;
}

export async function triggerSmoke(mock) {
	const credentials = { baseUrl: mock.url, authType: 'basic', username: 'admin', password: 'pw' };

	console.log('Bifrost Trigger: signature verification');
	{
		const reference = verifyWebhookSignature(
			'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
			{ id: 'msg_p5jXN8AQM9LWM0D4loKWxJek', timestamp: '1614265330', signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=' },
			'{"test": 2432232314}',
			1614265330,
		);
		check('Standard Webhooks reference vector', reference.valid === true, reference);
		const secret = `whsec_${Buffer.alloc(32, 7).toString('base64')}`;
		const now = Math.floor(Date.now() / 1000);
		const body = '{"event":"async_job.completed"}';
		const good = sign(secret, 'wh_1', String(now), body);
		check('valid signature', verifyWebhookSignature(secret, { id: 'wh_1', timestamp: String(now), signature: good }, body, now).valid);
		check('wrong signature', verifyWebhookSignature(secret, { id: 'wh_1', timestamp: String(now), signature: 'v1,AAAA' }, body, now).reason === 'bad-signature');
		check('tampered body', verifyWebhookSignature(secret, { id: 'wh_1', timestamp: String(now), signature: good }, body + ' ', now).reason === 'bad-signature');
		check('stale timestamp (over 5 min)', verifyWebhookSignature(secret, { id: 'wh_1', timestamp: String(now - 301), signature: sign(secret, 'wh_1', String(now - 301), body) }, body, now).reason === 'stale-timestamp');
		check('future timestamp (over 5 min)', verifyWebhookSignature(secret, { id: 'wh_1', timestamp: String(now + 400), signature: sign(secret, 'wh_1', String(now + 400), body) }, body, now).reason === 'stale-timestamp');
		check('secret without whsec_ prefix', verifyWebhookSignature(secret.slice(6), { id: 'wh_1', timestamp: String(now), signature: good }, body, now).valid);
		check('rotation: any listed signature matches', verifyWebhookSignature(secret, { id: 'wh_1', timestamp: String(now), signature: `v1,Zm9v ${good}` }, body, now).valid);
		check('missing headers', verifyWebhookSignature(secret, { id: 'wh_1' }, body, now).reason === 'missing-headers');
		check('secret too short refused', decodeWebhookSecret(`whsec_${Buffer.alloc(10).toString('base64')}`) === undefined);
	}

	console.log('Bifrost Trigger: endpoint registration');
	const trigger = new BifrostTrigger();
	const staticData = {};
	let webhookUrl = 'http://localhost:5678/webhook/abc/webhook';
	const parameters = { endpointName: 'n8n-results', events: ['async_job.completed', 'async_job.failed'], options: {} };
	const hookContext = () => ({
		getNodeParameter: (name, fallback) => parameters[name] ?? fallback,
		getNodeWebhookUrl: () => webhookUrl,
		getWorkflowStaticData: () => staticData,
		getCredentials: async () => credentials,
		getNode: () => ({ name: 'Bifrost Trigger', type: 'bifrostTrigger', typeVersion: 1 }),
		helpers: helpers(credentials),
	});
	const methods = trigger.webhookMethods.default;
	const secret = `whsec_${Buffer.alloc(32, 9).toString('base64')}`;
	{
		mock.reset();
		check('not registered yet', (await methods.checkExists.call(hookContext())) === false && mock.requests.length === 0);
		mock.reply({ status: 201, body: { endpoint: { id: 'ep_1', name: 'n8n-results', url: webhookUrl }, secret } });
		await methods.create.call(hookContext());
		const created = mock.last();
		check('POST /api/webhooks', created.method === 'POST' && created.path === '/api/webhooks');
		check('endpoint name, URL and events', created.body.name === 'n8n-results' && created.body.url === webhookUrl && created.body.events.length === 2);
		check('private network allowed for a local http URL', created.body.allow_private_network === true);
		check('response included by default', created.body.include_response === true);
		check('id and secret kept in static data', staticData.endpointId === 'ep_1' && staticData.secret === secret);
		mock.reply({ body: { endpoint: { id: 'ep_1', name: 'n8n-results', url: webhookUrl } } });
		check('registered endpoint found', (await methods.checkExists.call(hookContext())) === true && mock.last().path === '/api/webhooks/ep_1');
	}
	{
		webhookUrl = 'https://n8n.example.com/webhook-test/abc/webhook';
		mock.reply({ body: { endpoint: { id: 'ep_1', name: 'n8n-results', url: 'http://localhost:5678/webhook/abc/webhook' } } });
		check('URL change is detected', (await methods.checkExists.call(hookContext())) === false && staticData.endpointId === undefined);
		mock.reply(
			{ status: 400, body: { error: { message: 'webhook name already exists' } } },
			{ body: { endpoints: [{ id: 'ep_old', name: 'n8n-results-test', url: 'https://old', events: ['async_job.completed'] }], total_count: 1 } },
			{ body: { endpoint: { id: 'ep_old' } } },
			{ body: { secret } },
		);
		await methods.create.call(hookContext());
		const [post, list, put, rotate] = mock.requests.slice(-4);
		check('test URL registers the -test endpoint', post.body.name === 'n8n-results-test' && post.body.allow_private_network === false);
		check('existing endpoint taken over', list.path === '/api/webhooks' && put.method === 'PUT' && put.path === '/api/webhooks/ep_old' && put.body.url === webhookUrl);
		check('secret rotated to get a fresh one', rotate.path === '/api/webhooks/ep_old/rotate-secret' && staticData.secret === secret && staticData.endpointId === 'ep_old');
		mock.reply({ status: 204 });
		await methods.delete.call(hookContext());
		check('DELETE /api/webhooks/{id} on deactivation', mock.last().method === 'DELETE' && mock.last().path === '/api/webhooks/ep_old' && staticData.endpointId === undefined);
	}

	console.log('Bifrost Trigger: deliveries');
	{
		staticData.secret = secret;
		const payload = { event: 'async_job.completed', created_at: '2026-12-01T10:00:00Z', data: { job_id: 'job_1', status: 'completed', response: { id: 'c' } } };
		const raw = JSON.stringify(payload);
		const deliver = async (headers, body = payload, rawBody = raw, events = parameters.events) => {
			const response = { statusCode: 200, body: undefined };
			response.status = (code) => ((response.statusCode = code), response);
			response.json = (data) => ((response.body = data), response);
			const context = {
				getRequestObject: () => ({ rawBody: Buffer.from(rawBody) }),
				getResponseObject: () => response,
				getHeaderData: () => headers,
				getBodyData: () => body,
				getNodeParameter: (name, fallback) => (name === 'events' ? events : parameters[name] ?? fallback),
				getWorkflowStaticData: () => staticData,
				helpers: helpers(credentials),
			};
			const result = await trigger.webhook.call(context);
			return { result, response };
		};
		const now = String(Math.floor(Date.now() / 1000));
		const headers = { 'webhook-id': 'wh_9', 'webhook-timestamp': now, 'webhook-signature': sign(secret, 'wh_9', now, raw) };
		let { result, response } = await deliver(headers);
		check('valid delivery starts the workflow', result.workflowData?.[0]?.[0]?.json.data.job_id === 'job_1' && result.workflowData[0][0].json.webhook_id === 'wh_9');
		({ result, response } = await deliver({ ...headers, 'webhook-signature': 'v1,bad' }));
		check('bad signature answers 401 without running', response.statusCode === 401 && result.noWebhookResponse === true && !result.workflowData);
		const old = String(Math.floor(Date.now() / 1000) - 600);
		({ result, response } = await deliver({ 'webhook-id': 'wh_9', 'webhook-timestamp': old, 'webhook-signature': sign(secret, 'wh_9', old, raw) }));
		check('stale delivery answers 401', response.statusCode === 401 && !result.workflowData);
		({ result, response } = await deliver(headers, payload, raw, ['async_job.failed']));
		check('unselected event acknowledged but ignored', response.statusCode === 200 && !result.workflowData);
	}

	console.log('Bifrost Polling Trigger');
	const poller = new BifrostPollingTrigger();
	const pollContext = (params, data, mode = 'trigger') => ({
		getNodeParameter: (name, fallback) => params[name] ?? fallback,
		getWorkflowStaticData: () => data,
		getMode: () => mode,
		getCredentials: async () => credentials,
		getNode: () => ({ name: 'Bifrost Polling Trigger', type: 'bifrostPollingTrigger', typeVersion: 1 }),
		helpers: helpers(credentials),
	});
	{
		const data = {};
		const params = { event: 'newLog', logFilters: { status: 'error', min_cost: 0.5 }, maxItems: 100 };
		const log = (id, ts) => ({ id, timestamp: ts, status: 'error' });
		mock.reset();
		mock.reply({ body: { logs: [log('l1', '2026-12-01T10:00:00.000Z')], pagination: { total_count: 1 } } });
		check('first poll only sets the cursor', (await poller.poll.call(pollContext(params, data))) === null);
		const first = mock.last();
		check('filters and newest-first query on GET /api/logs', first.path === '/api/logs' && first.query.status === 'error' && first.query.min_cost === '0.5' && first.query.order === 'desc');
		mock.reply({ body: { logs: [log('l1', '2026-12-01T10:00:00.000Z'), log('l2', '2026-12-01T10:00:01.000Z'), log('l3', '2026-12-01T10:00:01.000Z')] } });
		const second = await poller.poll.call(pollContext(params, data));
		check('new entries emitted once, oldest first', second?.[0]?.map((i) => i.json.id).join() === 'l2,l3', JSON.stringify(second));
		check('query from the cursor in ascending order', mock.last().query.start_time === '2026-12-01T10:00:00.000Z' && mock.last().query.order === 'asc');
		mock.reply({ body: { logs: [log('l2', '2026-12-01T10:00:01.000Z'), log('l3', '2026-12-01T10:00:01.000Z')] } });
		check('same entries are not emitted twice', (await poller.poll.call(pollContext(params, data))) === null);
		mock.reply({ body: { logs: [log('l3', '2026-12-01T10:00:01.000Z'), log('l4', '2026-12-01T10:00:01.000Z')] } });
		const fourth = await poller.poll.call(pollContext(params, data));
		check('entry with the same timestamp but new ID emitted', fourth?.[0]?.map((i) => i.json.id).join() === 'l4');
		mock.reply({ body: { logs: [log('l9', '2026-12-01T09:00:00.000Z')] } });
		const manual = await poller.poll.call(pollContext(params, {}, 'manual'));
		check('manual run returns the latest entry', manual?.[0]?.[0]?.json.id === 'l9');
	}
	{
		const data = {};
		const params = { event: 'webhookDeliveryFailed', deliveryFilters: {}, maxItems: 100 };
		const delivery = (id, ts) => ({ id, created_at: ts, outcome: 'permanent_failure' });
		mock.reset();
		mock.reply({ body: { deliveries: [delivery('d1', '2026-12-01T10:00:00Z')], pagination: { total_count: 1 } } });
		await poller.poll.call(pollContext(params, data));
		check('deliveries filtered on failed outcomes', mock.last().path === '/api/webhooks/deliveries' && mock.last().query.outcomes === 'retryable_failure,permanent_failure,exhausted');
		mock.reply({ body: { deliveries: [delivery('d3', '2026-12-01T10:02:00Z'), delivery('d2', '2026-12-01T10:01:00Z'), delivery('d1', '2026-12-01T10:00:00Z')] } });
		const result = await poller.poll.call(pollContext(params, data));
		check('newest-first deliveries emitted oldest first', result?.[0]?.map((i) => i.json.id).join() === 'd2,d3');
	}
	{
		const data = {};
		const params = { event: 'newAuditEvent', auditFilters: { severity: 'high' }, maxItems: 100 };
		mock.reset();
		mock.reply({ status: 404, body: { error: { message: 'not found' } } });
		let error;
		try {
			await poller.poll.call(pollContext(params, data));
		} catch (caught) {
			error = caught;
		}
		check('audit events on an OSS gateway: Enterprise message', error?.message?.includes('requires Bifrost Enterprise'), error?.message);
	}
	{
		const data = {};
		const params = { event: 'budgetThreshold', threshold: 80, budgetFilters: {} };
		const keys = (usage, reset) => ({
			body: {
				virtual_keys: [
					{ id: 'vk1', name: 'Prod', budgets: [{ id: 'b1', max_limit: 100, current_usage: usage, last_reset: reset }] },
					{ id: 'vk2', name: 'Dev', budgets: [{ id: 'b2', max_limit: 10, override_amount: 10, current_usage: 12, last_reset: 'r0' }] },
				],
				total_count: 2,
			},
		});
		mock.reset();
		mock.reply(keys(50, 'r1'));
		check('first budget poll records state only', (await poller.poll.call(pollContext(params, data))) === null);
		mock.reply(keys(85, 'r1'));
		const crossed = await poller.poll.call(pollContext(params, data));
		check('crossing fires once with the percentage', crossed?.[0]?.length === 1 && crossed[0][0].json.budget_id === 'b1' && crossed[0][0].json.percent_used === 85);
		check('override counts in the effective limit (vk2 at 60%)', !crossed?.[0]?.some((i) => i.json.budget_id === 'b2'));
		mock.reply(keys(95, 'r1'));
		check('no second alert in the same period', (await poller.poll.call(pollContext(params, data))) === null);
		mock.reply(keys(90, 'r2'));
		const next = await poller.poll.call(pollContext(params, data));
		check('fires again after the budget resets', next?.[0]?.[0]?.json.budget_id === 'b1' && next[0][0].json.last_reset === 'r2');
	}
}
