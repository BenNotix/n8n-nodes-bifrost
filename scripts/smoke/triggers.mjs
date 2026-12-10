/**
 * Smoke tests of the Bifrost Trigger (webhook registration and signature
 * verification) and of the Bifrost Polling Trigger (cursor, deduplication).
 */
import { createHmac } from 'node:crypto';

import { NodeApiError, check, httpRequest, require } from '../lib/harness.mjs';

const { BifrostTrigger } = require('./dist/nodes/BifrostTrigger/BifrostTrigger.node.js');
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
	let hookMode = 'trigger';
	const hookContext = () => ({
		getMode: () => hookMode,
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
		hookMode = 'manual';
		const savedData = { ...staticData };
		mock.reply({ status: 201, body: { endpoint: { id: 'ep_t', name: 'n8n-results-test', url: webhookUrl }, secret } });
		await methods.create.call(hookContext());
		check('editor test runs use the -test endpoint name, whatever the test URL looks like', mock.last().body.name === 'n8n-results-test');
		Object.assign(staticData, savedData);
		hookMode = 'trigger';
		mock.reply({ body: { endpoint: { id: 'ep_1', name: 'n8n-results', url: webhookUrl } } });
		check('registered endpoint found', (await methods.checkExists.call(hookContext())) === true && mock.last().path === '/api/webhooks/ep_1');
	}
	{
		webhookUrl = 'https://n8n.example.com/webhook-test/abc/webhook';
		mock.reply({ body: { endpoint: { id: 'ep_1', name: 'n8n-results', url: 'http://localhost:5678/webhook/abc/webhook' } } });
		check('URL change is detected', (await methods.checkExists.call(hookContext())) === false && staticData.endpointId === undefined);
		mock.reply(
			{ status: 400, body: { error: { message: 'webhook name already exists' } } },
			{ body: { endpoints: [{ id: 'ep_other', name: 'n8n-results-test', url: 'https://someone-else.example/hook', events: ['async_job.completed'] }], total_count: 1 } },
		);
		let conflict;
		try {
			await methods.create.call(hookContext());
		} catch (error) {
			conflict = error;
		}
		check('an endpoint of the same name on another URL is never taken over', conflict?.message?.includes('already exists for another URL') && !mock.requests.some((r) => r.method === 'PUT'), conflict?.message);
		mock.reply(
			{ status: 400, body: { error: { message: 'webhook name already exists' } } },
			{ body: { endpoints: [{ id: 'ep_old', name: 'n8n-results-test', url: webhookUrl, events: ['async_job.completed'], headers: { Authorization: { value: '<redacted>' } }, config_hash: 'x', created_at: 'y' }], total_count: 1 } },
			{ body: { endpoint: { id: 'ep_old' } } },
			{ body: { secret } },
		);
		await methods.create.call(hookContext());
		const [post, list, put, rotate] = mock.requests.slice(-4);
		check('test URL registers the -test endpoint', post.body.name === 'n8n-results-test' && post.body.allow_private_network === false);
		check('own leftover endpoint taken over', list.path === '/api/webhooks' && put.method === 'PUT' && put.path === '/api/webhooks/ep_old' && put.body.url === webhookUrl);
		check('takeover sends only endpoint fields, headers kept', put.body.config_hash === undefined && put.body.created_at === undefined && put.body.headers?.Authorization !== undefined);
		check('secret rotated to get a fresh one', rotate.path === '/api/webhooks/ep_old/rotate-secret' && staticData.secret === secret && staticData.endpointId === 'ep_old');
		mock.reply({ status: 204 });
		await methods.delete.call(hookContext());
		check('DELETE /api/webhooks/{id} on deactivation', mock.last().method === 'DELETE' && mock.last().path === '/api/webhooks/ep_old' && staticData.endpointId === undefined);
	}
	{
		staticData.endpointId = 'ep_gone';
		mock.reply({ status: 404, body: { error: { message: 'not found' } } });
		check('an endpoint already gone counts as deleted', (await methods.delete.call(hookContext())) === true && staticData.endpointId === undefined);
		staticData.endpointId = 'ep_busy';
		mock.reply({ status: 500, body: { error: { message: 'database locked' } } });
		let failure;
		try {
			await methods.delete.call(hookContext());
		} catch (error) {
			failure = error;
		}
		check('a failed clean-up raises an error instead of returning false', failure !== undefined && staticData.endpointId === 'ep_busy', failure?.message);
		delete staticData.endpointId;
	}
	{
		mock.reset();
		parameters.eventSource = 'polling';
		check('polling source: nothing to register', (await methods.checkExists.call(hookContext())) === true && (await methods.create.call(hookContext())) === true && mock.requests.length === 0);
		const httpMethod = trigger.description.webhooks[0].httpMethod;
		check('polling source: the webhook method resolves to empty', httpMethod.includes('"polling" ? "" : "POST"'));
		delete parameters.eventSource;
		const idle = await trigger.poll.call({ getNodeParameter: (name, fallback) => parameters[name] ?? fallback });
		check('webhook source: polls emit nothing', idle === null && mock.requests.length === 0);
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
		({ result, response } = await deliver(headers));
		check('a retried delivery (same webhook-id) runs once', response.body?.duplicate === true && !result.workflowData);
		({ result, response } = await deliver(headers, payload, raw, ['async_job.failed']));
		check('unselected event acknowledged but ignored', response.statusCode === 200 && !result.workflowData);
	}

	console.log('Bifrost Trigger: polling source');
	const poller = new BifrostTrigger();
	const pollContext = (params, data, mode = 'trigger') => ({
		getNodeParameter: (name, fallback) => (name === 'eventSource' ? 'polling' : params[name] ?? fallback),
		getWorkflowStaticData: () => data,
		getMode: () => mode,
		getCredentials: async () => credentials,
		getNode: () => ({ name: 'Bifrost Trigger', type: 'bifrostTrigger', typeVersion: 1 }),
		helpers: helpers(credentials),
	});
	/** Serves a list route from an in-memory dataset, honoring the time bound, order and paging. */
	const serve = (path, itemsKey, timeField, sinceParam, rows, newestFirstOnly = false) =>
		mock.setFallback((request) => {
			if (request.path !== path) return { status: 404, body: { error: { message: `unexpected ${request.path}` } } };
			const since = request.query[sinceParam] ? Date.parse(request.query[sinceParam]) : -Infinity;
			const ascending = !newestFirstOnly && (request.query.order === 'asc' || request.query.sort_order === 'asc');
			let list = rows.filter((row) => Date.parse(row[timeField]) >= since);
			list = list.sort((a, b) => (Date.parse(a[timeField]) - Date.parse(b[timeField])) * (ascending ? 1 : -1));
			const limit = Number(request.query.limit ?? 100);
			const offset = request.query.offset !== undefined ? Number(request.query.offset) : (Number(request.query.page ?? 1) - 1) * limit;
			return { body: { [itemsKey]: list.slice(offset, offset + limit), total_count: list.length } };
		});
	const at = (minute, second = 0) => new Date(Date.UTC(2026, 11, 1, 10, minute, second)).toISOString();
	{
		const data = {};
		const params = { event: 'newLog', logFilters: { status: 'error', min_cost: 0.5 }, maxItems: 100 };
		const rows = [{ id: 'l1', timestamp: at(0), status: 'success' }];
		mock.reset();
		serve('/api/logs', 'logs', 'timestamp', 'start_time', rows);
		check('first poll only sets the cursor', (await poller.poll.call(pollContext(params, data))) === null);
		check('filters sent on GET /api/logs', mock.requests[0].query.status === 'error' && mock.requests[0].query.min_cost === '0.5');
		const tagged = { event: 'newLog', logFilters: { metadata: { filter: [{ key: 'workflow', value: 'Orders' }] } }, maxItems: 10 };
		await poller.poll.call(pollContext(tagged, {}, 'manual'));
		check('log trigger filters on metadata', mock.last().query.metadata_workflow === 'Orders');
		rows.push({ id: 'l2', timestamp: at(1), status: 'success' }, { id: 'l3', timestamp: at(1), status: 'success' }, { id: 'slow', timestamp: at(1, 30), status: 'processing' });
		const second = await poller.poll.call(pollContext(params, data));
		check('new entries emitted oldest first, unfinished ones held back', second?.[0]?.map((i) => i.json.id).join() === 'l2,l3', JSON.stringify(second?.[0]?.map((i) => i.json.id)));
		check('nothing emitted twice', (await poller.poll.call(pollContext(params, data))) === null);
		rows.find((row) => row.id === 'slow').status = 'error';
		rows.push({ id: 'l4', timestamp: at(2), status: 'success' });
		const third = await poller.poll.call(pollContext(params, data));
		check('a request that finished later is still emitted', third?.[0]?.map((i) => i.json.id).join() === 'slow,l4', JSON.stringify(third?.[0]?.map((i) => i.json.id)));
		check('...and only once', (await poller.poll.call(pollContext(params, data))) === null);
		const manual = await poller.poll.call(pollContext(params, {}, 'manual'));
		check('manual run returns the latest finished entry', manual?.[0]?.[0]?.json.id === 'l4');
		rows.push(...Array.from({ length: 250 }, (_, index) => ({ id: `bulk${index}`, timestamp: at(3, index % 60), status: 'success' })));
		const capped = await poller.poll.call(pollContext({ ...params, maxItems: 100 }, data));
		const rest1 = await poller.poll.call(pollContext({ ...params, maxItems: 100 }, data));
		const rest2 = await poller.poll.call(pollContext({ ...params, maxItems: 100 }, data));
		const total = new Set([...(capped?.[0] ?? []), ...(rest1?.[0] ?? []), ...(rest2?.[0] ?? [])].map((i) => i.json.id));
		check('a burst over Max Items is emitted over several polls, nothing lost', total.size === 250, total.size);
	}
	{
		const data = {};
		const params = { event: 'newLog', logFilters: {}, maxItems: 100 };
		const rows = [];
		mock.reset();
		serve('/api/logs', 'logs', 'timestamp', 'start_time', rows);
		await poller.poll.call(pollContext(params, data));
		rows.push({ id: 'first', timestamp: at(0), status: 'success' });
		const first = await poller.poll.call(pollContext(params, data));
		check('empty gateway at activation: the first entry is emitted', first?.[0]?.[0]?.json.id === 'first');
	}
	{
		const data = {};
		const params = { event: 'webhookDeliveryFailed', deliveryFilters: {}, maxItems: 100 };
		const rows = [{ id: 'd1', created_at: at(0), outcome: 'permanent_failure' }];
		mock.reset();
		serve('/api/webhooks/deliveries', 'deliveries', 'created_at', 'start_time', rows, true);
		await poller.poll.call(pollContext(params, data));
		check('deliveries filtered on failed outcomes', mock.requests[0].path === '/api/webhooks/deliveries' && mock.requests[0].query.outcomes === 'retryable_failure,permanent_failure,exhausted');
		rows.push({ id: 'd2', created_at: at(1), outcome: 'retryable_failure' }, { id: 'd2b', created_at: at(1, 30), outcome: 'delivered' }, { id: 'd3', created_at: at(2), outcome: 'exhausted' });
		const result = await poller.poll.call(pollContext(params, data));
		check('failed attempts emitted oldest first, successful attempts of the group dropped', result?.[0]?.map((i) => i.json.id).join() === 'd2,d3', JSON.stringify(result?.[0]?.map((i) => i.json.id)));
		rows.push(...Array.from({ length: 1500 }, (_, index) => ({ id: `f${index}`, created_at: new Date(Date.UTC(2026, 11, 1, 11, 0, 0) + index * 100).toISOString(), outcome: 'permanent_failure' })));
		let seen = 0;
		for (let i = 0; i < 20; i++) seen += (await poller.poll.call(pollContext({ ...params, maxItems: 500 }, data)))?.[0]?.length ?? 0;
		check('more than 1000 failures since the cursor are all emitted', seen === 1500, seen);
	}
	{
		const data = {};
		const params = { event: 'newAuditEvent', auditFilters: { severity: 'high' }, maxItems: 100 };
		mock.reset();
		mock.setFallback(() => ({ status: 404, body: { error: { message: 'not found' } } }));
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
					{ id: 'vk2', name: 'Dev', budgets: [{ id: 'b2', max_limit: 10, override_amount: 10, override_mode: 'forever', current_usage: 12, last_reset: 'r0' }] },
					{ id: 'vk3', name: 'Old', budgets: [{ id: 'b3', max_limit: 10, override_amount: 100, override_mode: 'cycles', override_cycles_remaining: 0, current_usage: 9, last_reset: 'r0' }] },
				],
				total_count: 3,
			},
		});
		mock.reset();
		mock.setFallback(() => ({ status: 200, body: {} }));
		mock.reply(keys(50, 'r1'));
		check('first budget poll records state only', (await poller.poll.call(pollContext(params, data))) === null);
		mock.reply(keys(85, 'r1'));
		const crossed = await poller.poll.call(pollContext(params, data));
		check('crossing fires once with the percentage', crossed?.[0]?.some((i) => i.json.budget_id === 'b1' && i.json.percent_used === 85));
		check('an active override counts in the effective limit (vk2 at 60%)', !crossed?.[0]?.some((i) => i.json.budget_id === 'b2'));
		mock.reply(keys(95, 'r1'));
		check('no second alert in the same period', (await poller.poll.call(pollContext(params, data))) === null);
		mock.reply(keys(90, 'r2'));
		const next = await poller.poll.call(pollContext(params, data));
		check('fires again after the budget resets', next?.[0]?.some((i) => i.json.budget_id === 'b1' && i.json.last_reset === 'r2'));
		check('an override with no cycles left is ignored (vk3 counted at 90%, not 8%)', data.crossed?.b3 !== undefined, data.crossed);
	}
	mock.setFallback(() => ({ status: 200, body: { ok: true } }));
}
