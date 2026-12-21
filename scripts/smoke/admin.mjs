/**
 * Smoke tests of the Bifrost Admin node. A contract test runs every generated
 * operation against the mock gateway and checks the method, the resolved path
 * and the required query and body fields; targeted tests cover the
 * GET-merge-PUT rule, pagination, binary downloads and the Enterprise hint.
 */
import { check, executeContext, require, run } from '../lib/harness.mjs';

const {
	Bifrost: BifrostAdmin,
	ADMIN_RESOURCES,
	INFERENCE_RESOURCES,
} = require('./dist/nodes/Bifrost/Bifrost.node.js');
const { OPERATIONS } = require('./dist/nodes/Bifrost/admin/generated/operations.js');

const node = new BifrostAdmin();
const properties = node.description.properties;

function propertyFor(name, resource, operation) {
	return properties.find(
		(property) =>
			property.name === name &&
			property.displayOptions?.show?.resource?.includes(resource) &&
			property.displayOptions?.show?.operation?.includes(operation),
	);
}

function sampleValue(field, property) {
	if (field.in === 'path') return `p-${field.api}`;
	switch (field.kind) {
		case 'number':
			return 3;
		case 'boolean':
			return true;
		case 'json':
			return property?.default === '[]' ? '[{"k":1}]' : '{"k":1}';
		case 'list':
			return 'a, b';
		case 'options':
			return property?.default;
		default:
			return `v-${field.api}`;
	}
}

export async function adminSmoke(mock) {
	const credentials = {
		bifrostManagementApi: {
			baseUrl: mock.url,
			authType: 'basic',
			username: 'admin',
			password: 'secret',
			customHeaders: { header: [{ name: 'CF-Access-Client-Id', value: 'cf' }] },
		},
	};
	const exec = (parameters) => run(BifrostAdmin, executeContext({ parameters, credentials }));

	console.log('Bifrost Admin: description');
	check('every operation has an operation option', Object.keys(OPERATIONS).every((key) => {
		const [resource, operation] = key.split(':');
		return properties.some((p) => p.name === 'operation' && p.displayOptions?.show?.resource?.includes(resource) && p.options?.some((o) => o.value === operation));
	}));
	check('one resource selector, so the node creator lists each action once', properties.filter((p) => p.name === 'resource').length === 1);
	check('Enterprise-only resources and operations are labelled', (() => {
		const resource = properties.find((p) => p.name === 'resource');
		const team = properties.find((p) => p.name === 'operation' && p.displayOptions?.show?.resource?.[0] === 'team');
		const listMembers = team.options.find((o) => o.value === 'listMembers');
		return resource.options.some((o) => o.value === 'user' && o.name.endsWith('(Enterprise)')) && listMembers.name.endsWith('(Enterprise)');
	})());

	console.log('Bifrost: credentials');
	const credentialResources = (name) =>
		node.description.credentials.find((credential) => credential.name === name)?.displayOptions?.show
			?.resource ?? [];
	const listDiff = (actual, expected) => ({
		missing: expected.filter((value) => !actual.includes(value)),
		extra: actual.filter((value) => !expected.includes(value)),
		duplicates: actual.filter((value, index) => actual.indexOf(value) !== index),
	});
	const sameList = (diff) => Object.values(diff).every((values) => values.length === 0);
	const inferenceDiff = listDiff(credentialResources('bifrostApi'), INFERENCE_RESOURCES);
	check('the Bifrost API credential shows for INFERENCE_RESOURCES', sameList(inferenceDiff), inferenceDiff);
	const adminDiff = listDiff(credentialResources('bifrostManagementApi'), ADMIN_RESOURCES);
	check('the Bifrost Management API credential shows for ADMIN_RESOURCES', sameList(adminDiff), adminDiff);
	const resourceValues = properties.find((p) => p.name === 'resource').options.map((o) => o.value);
	const notOneCredential = resourceValues.filter(
		(value) => node.description.credentials.filter((c) => credentialResources(c.name).includes(value)).length !== 1,
	);
	check('every resource shows exactly one credential', notOneCredential.length === 0, notOneCredential);

	console.log(`Bifrost Admin: contract test of ${Object.keys(OPERATIONS).length} operations`);
	let passed = 0;
	const failed = [];
	for (const [key, operation] of Object.entries(OPERATIONS)) {
		const [resource, value] = key.split(':');
		const parameters = { resource, operation: value, returnAll: false, limit: 2 };
		const collection = {};
		let expectedPath = operation.path;
		const expectedQuery = {};
		const expectedBody = {};
		for (const field of operation.fields) {
			const property = field.top ? propertyFor(field.field, resource, value) : undefined;
			const sample = sampleValue(field, property);
			if (field.top) parameters[field.field] = sample;
			else if (field.kind === 'string' || field.kind === 'number') collection[field.field] = sample;
			else continue;
			if (field.in === 'path') expectedPath = expectedPath.replace(`{${field.api}}`, sample);
			else if (field.in === 'query') expectedQuery[field.api] = sample;
			else if (field.in === 'body') expectedBody[field.api] = field.kind === 'json' ? JSON.parse(sample) : field.kind === 'list' ? ['a', 'b'] : sample;
		}
		if (operation.collection) parameters[operation.collection] = collection;
		if (operation.body) parameters.bodyJson = operation.body === 'array' ? '[{"extra":1}]' : '{"extra":1}';

		mock.reset();
		mock.setFallback((request) => {
			if (operation.response === 'binary') return { body: Buffer.from('zip'), contentType: 'application/zip' };
			if (operation.response === 'text') return { body: 'metric 1', contentType: 'text/plain' };
			if (operation.list) return { body: { [operation.list.itemsKey]: [{ id: 1 }, { id: 2 }, { id: 3 }], total_count: 3 } };
			if (request.method === 'GET' && operation.merge?.find) {
				const { itemsKey, key, param } = operation.merge.find;
				return { body: { [itemsKey]: [{ [key]: 'other' }, { [key]: `p-${param}`, kept: true }] } };
			}
			if (request.method === 'GET') return { body: { current: true, network_config: { base_url: 'x' } } };
			return { body: { ok: true } };
		});
		const result = await exec(parameters);
		const calls = mock.requests;
		const main = calls.at(-1);
		const problems = [];
		if (result.error) problems.push(`error ${result.error.message} ${result.error.description ?? ''}`);
		else {
			if (main.method !== operation.method) problems.push(`method ${main.method}`);
			if (main.path !== expectedPath.replace(/:/g, ':')) problems.push(`path ${main.path} != ${expectedPath}`);
			if (main.headers.authorization !== `Basic ${Buffer.from('admin:secret').toString('base64')}`) problems.push('auth');
			if (main.headers['cf-access-client-id'] !== 'cf') problems.push('custom header');
			for (const [name, sample] of Object.entries(expectedQuery)) {
				const got = main.query[name];
				if (String(got) !== String(sample) && !(Array.isArray(got))) problems.push(`query ${name}=${got}`);
			}
			if (operation.body === 'object') {
				for (const [name, sample] of Object.entries(expectedBody)) {
					if (JSON.stringify(main.body?.[name]) !== JSON.stringify(sample)) problems.push(`body ${name}=${JSON.stringify(main.body?.[name])}`);
				}
				if (main.body?.extra !== 1) problems.push('Body (JSON) not merged');
			}
			if (operation.merge && calls.length !== 2) problems.push(`merge expected GET then ${operation.method}, got ${calls.length} calls`);
			if (operation.list && !operation.list.pagination && result.items.length !== 2) problems.push(`limit not applied (${result.items.length})`);
			if (operation.list?.pagination === 'offset' && main.query.limit !== '2') problems.push(`page size ${main.query.limit}`);
			if (operation.response === 'binary' && !result.items[0]?.binary?.data) problems.push('binary output');
		}
		if (problems.length === 0) passed++;
		else failed.push(`${key}: ${problems.join('; ')}`);
	}
	check(`${passed}/${Object.keys(OPERATIONS).length} operations call the right route`, failed.length === 0, failed.slice(0, 15).join('\n       '));
	mock.setFallback(() => ({ status: 200, body: { ok: true } }));

	console.log('Bifrost Admin: GET-merge-PUT');
	{
		mock.reset();
		const stored = {
			client_config: { enforce_auth_on_inference: true, drop_excess_requests: false, log_retention_days: 30, allowed_origins: ['https://a'] },
			framework_config: { pricing_sync_interval: 3600 },
			auth_config: { is_enabled: true, admin_username: 'admin' },
			is_db_connected: true,
		};
		mock.reply({ body: stored }, { body: { status: 'success' } });
		const result = await exec({ resource: 'config', operation: 'update', additionalFields: {}, bodyJson: '{"client_config":{"drop_excess_requests":true}}' });
		const [read, write] = mock.requests;
		check('config: no error', !result.error, result.error?.message);
		check('config: GET /api/config first', read?.method === 'GET' && read?.path === '/api/config');
		check('config: then PUT /api/config', write?.method === 'PUT' && write?.path === '/api/config');
		check('config: changed field applied', write?.body?.client_config?.drop_excess_requests === true);
		check('config: field not provided is kept (enforce_auth_on_inference)', write?.body?.client_config?.enforce_auth_on_inference === true);
		check('config: other client fields kept', write?.body?.client_config?.log_retention_days === 30 && write?.body?.client_config?.allowed_origins?.[0] === 'https://a');
		check('config: auth_config not resent', write?.body?.auth_config === undefined && write?.body?.is_db_connected === undefined);
	}
	{
		mock.reset();
		mock.reply(
			{ body: { name: 'openai', network_config: { base_url: 'https://api.openai.com', default_request_timeout_in_seconds: 30, max_retries: 2 }, concurrency_and_buffer_size: { concurrency: 10, buffer_size: 100 }, provider_status: 'active', config_hash: 'h' } },
			{ body: { name: 'openai' } },
		);
		const result = await exec({ resource: 'provider', operation: 'update', provider: 'openai', additionalFields: {}, bodyJson: '{"network_config":{"max_retries":5}}' });
		const [read, write] = mock.requests;
		check('provider: no error', !result.error, result.error?.message);
		check('provider: GET then PUT /api/providers/openai', read?.method === 'GET' && write?.method === 'PUT' && write?.path === '/api/providers/openai');
		check('provider: changed network field', write?.body?.network_config?.max_retries === 5);
		check('provider: network fields not provided are kept', write?.body?.network_config?.default_request_timeout_in_seconds === 30 && write?.body?.network_config?.base_url === 'https://api.openai.com');
		check('provider: concurrency block kept', write?.body?.concurrency_and_buffer_size?.buffer_size === 100);
		check('provider: read-only fields dropped', write?.body?.provider_status === undefined && write?.body?.config_hash === undefined);
	}

	console.log('Bifrost Admin: review regressions');
	{
		mock.reset();
		mock.reply(
			{ body: { id: 'ep1', name: 'hook', url: 'https://h', events: ['async_job.completed'], headers: { Authorization: { value: '<redacted>', type: 'plain_text' } }, include_response: true, disabled: false, config_hash: 'x', created_at: 'y' } },
			{ body: { id: 'ep1' } },
		);
		await exec({ resource: 'webhookEndpoint', operation: 'update', id: 'ep1', additionalFields: {}, bodyJson: '{"name":"renamed"}' });
		const put = mock.last();
		check('webhook update keeps headers and flags', put.method === 'PUT' && put.body.name === 'renamed' && put.body.headers?.Authorization?.value === '<redacted>' && put.body.include_response === true && put.body.events?.[0] === 'async_job.completed', put.body);
		check('webhook update drops read-only fields', put.body.config_hash === undefined && put.body.created_at === undefined && put.body.id === undefined);
	}
	{
		mock.reset();
		mock.reply({ body: { policies: [{ name: 'a', enabled: true, default_cooldown: 5 }, { name: 'cb-1', enabled: true, primary_key_ids: ['k1'], default_cooldown: 30, created_at: 'z' }] } }, { body: { name: 'cb-1' } });
		await exec({ resource: 'circuitBreaker', operation: 'updatePolicy', name: 'cb-1', additionalFields: {}, bodyJson: '{"default_cooldown":60}' });
		const [list, put] = mock.requests;
		check('policy update reads the list and finds the item', list.path === '/api/circuit-breaker/policies' && put.path === '/api/circuit-breaker/policies/cb-1');
		check('policy update keeps enabled and key IDs', put.body.enabled === true && put.body.primary_key_ids?.[0] === 'k1' && put.body.default_cooldown === 60 && put.body.created_at === undefined, put.body);
	}
	{
		mock.reset();
		mock.reply({ body: { audit_logs: Array.from({ length: 100 }, (_, i) => ({ id: i })), total_pages: 2 } }, { body: { audit_logs: [{ id: 100 }, { id: 101 }], total_pages: 2 } });
		const result = await exec({ resource: 'auditLog', operation: 'list', returnAll: true, filters: {} });
		check('page pagination walks every page', result.items.length === 102 && mock.requests[1]?.query.page === '2' && mock.requests[0]?.query.limit === '100', `${result.items.length} items`);
	}
	{
		mock.reset();
		mock.reply({ body: { models: [{ id: 'a' }] } });
		await exec({ resource: 'modelCatalog', operation: 'newest', returnAll: true, filters: {} });
		check('server limit sent at its maximum for Return All', mock.last().query.limit === '50');
		mock.reply({ body: { models: [] } });
		await exec({ resource: 'modelCatalog', operation: 'list', returnAll: true, filters: { keys: 'a, b' } });
		check('explode=false array query sent comma-separated', mock.last().query.keys === 'a,b', mock.last().query.keys);
	}

	{
		mock.reset();
		mock.reply({ body: { logs: [], pagination: { total_count: 0 } } });
		await exec({ resource: 'log', operation: 'list', returnAll: false, limit: 5, filters: { metadata: { filter: [{ key: 'workflow', value: 'Orders' }, { key: 'team', value: 'ops' }] } } });
		check('metadata filters sent as metadata_KEY', mock.last().query.metadata_workflow === 'Orders' && mock.last().query.metadata_team === 'ops', mock.last().query);
		mock.reply({ body: { total_requests: 1 } });
		await exec({ resource: 'log', operation: 'stats', filters: { metadata: { filter: [{ key: 'workflow', value: 'Orders' }] } } });
		check('metadata filter on log stats (cost per workflow)', mock.last().path === '/api/logs/stats' && mock.last().query.metadata_workflow === 'Orders');
	}

	console.log('Bifrost Admin: pagination, Enterprise hint, custom call');
	{
		mock.reset();
		const page = (from, count) => Array.from({ length: count }, (_, i) => ({ id: `vk-${from + i}`, name: `key ${from + i}` }));
		mock.reply({ body: { virtual_keys: page(0, 100), total_count: 150 } }, { body: { virtual_keys: page(100, 50), total_count: 150 } });
		const result = await exec({ resource: 'virtualKey', operation: 'list', returnAll: true, filters: { search: 'key' } });
		check('return all walks every page', result.items.length === 150 && mock.requests.length === 2, `${result.items.length} items, ${mock.requests.length} calls`);
		check('offset advances', mock.requests[1]?.query.offset === '100' && mock.requests[1]?.query.search === 'key');
	}
	{
		mock.reset();
		mock.reply({ status: 404, body: { error: { message: 'route not found' } } });
		const result = await exec({ resource: 'user', operation: 'list', returnAll: false, limit: 5, filters: {} });
		check('Enterprise route on OSS: clear message', result.error?.message?.includes('This operation requires Bifrost Enterprise'), result.error?.message);
		mock.reply({ status: 404, body: { error: { message: 'virtual key not found' } } });
		const oss = await exec({ resource: 'virtualKey', operation: 'get', vkId: 'missing', filters: {} });
		check('OSS 404 keeps the Bifrost message', oss.error?.message === 'virtual key not found', oss.error?.message);
	}
	{
		mock.reset();
		mock.reply({ body: { version: 'v2.7.0' } });
		const result = await exec({ resource: 'customApiCall', operation: 'request', method: 'GET', path: 'api/version', query: '{"x":"1"}' });
		check('custom API call', mock.last()?.path === '/api/version' && mock.last()?.query.x === '1' && result.items[0]?.json.version === 'v2.7.0');
	}
	{
		mock.reset();
		mock.reply({ body: { virtual_keys: [{ id: 'b', name: 'Beta' }, { id: 'a', name: 'Alpha' }], total_count: 2 } });
		const options = await node.methods.loadOptions.getVirtualKeys.call(executeContext({ parameters: {}, credentials }));
		check('virtual key dropdown, sorted by name', options.length === 2 && options[0].name === 'Alpha' && options[0].value === 'a');
	}
	{
		const apiKeyCredentials = { bifrostManagementApi: { baseUrl: mock.url, authType: 'apiKey', apiKey: 'mgmt-key' } };
		mock.reset();
		mock.reply({ body: { status: 'ok' } });
		await run(BifrostAdmin, executeContext({ parameters: { resource: 'system', operation: 'health' }, credentials: apiKeyCredentials }));
		mock.reset();
		mock.reply({ body: { status: 'ok' } });
		await run(BifrostAdmin, executeContext({ parameters: { resource: 'system', operation: 'health' }, credentials: { bifrostManagementApi: { baseUrl: mock.url, authType: 'setupToken', setupToken: 'tok' } } }));
		check('setup token sent as X-Bifrost-Setup-Token', mock.last()?.headers['x-bifrost-setup-token'] === 'tok' && mock.last()?.headers.authorization === undefined);
		mock.reset();
		mock.reply({ body: { status: 'ok' } });
		await run(BifrostAdmin, executeContext({ parameters: { resource: 'system', operation: 'health' }, credentials: apiKeyCredentials }));
		check('management API key sent as Bearer', mock.last()?.headers.authorization === 'Bearer mgmt-key' && mock.last()?.path === '/health');
	}
}
