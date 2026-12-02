/**
 * Test harness: an in-process mock Bifrost gateway plus fake n8n execution
 * contexts that run the built nodes from dist/ for real, HTTP included.
 */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

export const require = createRequire(new URL('../..', import.meta.url));
const { BifrostApi } = require('./dist/credentials/BifrostApi.credentials.js');
const { BifrostManagementApi } = require('./dist/credentials/BifrostManagementApi.credentials.js');

const { NodeApiError } = require('n8n-workflow');
const testNode = { name: 'Test Node', type: 'test', typeVersion: 1, parameters: {} };

const credentialClasses = { bifrostApi: new BifrostApi(), bifrostManagementApi: new BifrostManagementApi() };

let failures = 0;
export function check(label, condition, detail) {
	if (condition) {
		console.log(`  ok   ${label}`);
	} else {
		failures++;
		console.error(`  FAIL ${label}${detail !== undefined ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`);
	}
}
export function finish(name) {
	if (failures > 0) {
		console.error(`\n${failures} ${name} check(s) failed`);
		process.exit(1);
	}
	console.log(`\nAll ${name} checks passed`);
}

/** Mock gateway: records every request, answers with queued or routed replies. */
export async function startMockServer() {
	const requests = [];
	const queue = [];
	let fallback = () => ({ status: 200, body: { ok: true } });
	const server = createServer((req, res) => {
		const chunks = [];
		req.on('data', (chunk) => chunks.push(chunk));
		req.on('end', () => {
			const raw = Buffer.concat(chunks);
			const url = new URL(req.url, 'http://mock');
			let body;
			const type = req.headers['content-type'] ?? '';
			if (raw.length > 0 && type.includes('application/json')) body = JSON.parse(raw.toString('utf8'));
			else if (raw.length > 0) body = raw;
			const record = {
				method: req.method,
				path: url.pathname,
				query: Object.fromEntries([...url.searchParams.keys()].map((key) => {
					const values = url.searchParams.getAll(key);
					return [key, values.length > 1 ? values : values[0]];
				})),
				headers: req.headers,
				body,
				raw,
			};
			requests.push(record);
			const reply = queue.length > 0 ? queue.shift() : fallback(record);
			const resolved = typeof reply === 'function' ? reply(record) : reply;
			const status = resolved.status ?? 200;
			if (Buffer.isBuffer(resolved.body)) {
				res.writeHead(status, { 'content-type': resolved.contentType ?? 'application/octet-stream', ...(resolved.headers ?? {}) });
				res.end(resolved.body);
			} else if (typeof resolved.body === 'string') {
				res.writeHead(status, { 'content-type': resolved.contentType ?? 'text/plain', ...(resolved.headers ?? {}) });
				res.end(resolved.body);
			} else {
				res.writeHead(status, { 'content-type': 'application/json', ...(resolved.headers ?? {}) });
				res.end(resolved.body === undefined ? '' : JSON.stringify(resolved.body));
			}
		});
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	return {
		url: `http://127.0.0.1:${server.address().port}`,
		requests,
		reply: (...replies) => queue.push(...replies),
		setFallback: (handler) => (fallback = handler),
		last: () => requests.at(-1),
		reset: () => {
			requests.length = 0;
			queue.length = 0;
		},
		close: () => new Promise((resolve) => server.close(resolve)),
	};
}

function serializeQuery(qs) {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(qs ?? {})) {
		if (value === undefined || value === null) continue;
		if (Array.isArray(value)) for (const entry of value) params.append(key, String(entry));
		else if (typeof value === 'object') params.append(key, JSON.stringify(value));
		else params.append(key, String(value));
	}
	const text = params.toString();
	return text ? `?${text}` : '';
}

/** Minimal stand-in for n8n's httpRequest helper, close to its observable behavior. */
export { NodeApiError };

export async function httpRequest(options) {
	const url = `${options.baseURL ?? ''}${options.url}${serializeQuery(options.qs)}`;
	const headers = { ...(options.headers ?? {}) };
	let body = options.body;
	if (body !== undefined && !Buffer.isBuffer(body) && typeof body !== 'string') {
		body = JSON.stringify(body);
		headers['Content-Type'] ??= 'application/json';
	}
	const response = await fetch(url, { method: options.method ?? 'GET', headers, body });
	const buffer = Buffer.from(await response.arrayBuffer());
	const responseHeaders = Object.fromEntries(response.headers.entries());
	let parsed;
	if (options.encoding === 'arraybuffer') parsed = buffer;
	else if (options.encoding === 'text') parsed = buffer.toString('utf8');
	else if ((responseHeaders['content-type'] ?? '').includes('application/json') && buffer.length > 0)
		parsed = JSON.parse(buffer.toString('utf8'));
	else parsed = buffer.toString('utf8');
	if (response.status >= 400) {
		const error = new Error(`Request failed with status code ${response.status}`);
		const data = (responseHeaders['content-type'] ?? '').includes('application/json')
			? JSON.parse(buffer.toString('utf8') || '{}')
			: buffer.toString('utf8');
		error.response = { status: response.status, data, headers: responseHeaders };
		error.httpCode = String(response.status);
		throw error;
	}
	if (options.returnFullResponse) return { body: parsed, headers: responseHeaders, statusCode: response.status };
	return parsed;
}

function makeHelpers(credentials, items) {
	return {
		httpRequest,
		// Like n8n, the helper throws a NodeApiError wrapping the HTTP error
		httpRequestWithAuthentication: async function (credentialType, options) {
			const authenticated = await credentialClasses[credentialType].authenticate(credentials[credentialType], { ...options });
			try {
				return await httpRequest(authenticated);
			} catch (error) {
				throw new NodeApiError(testNode, error);
			}
		},
		assertBinaryData: (itemIndex, property) => {
			const binary = items[itemIndex]?.binary?.[property];
			if (!binary) throw new Error(`No binary data in property "${property}"`);
			return binary;
		},
		getBinaryDataBuffer: async (itemIndex, property) => Buffer.from(items[itemIndex].binary[property].data, 'base64'),
		prepareBinaryData: async (buffer, fileName, mimeType) => ({
			data: buffer.toString('base64'),
			fileName,
			mimeType: mimeType ?? 'application/octet-stream',
			fileSize: String(buffer.length),
		}),
		returnJsonArray: (data) => (Array.isArray(data) ? data : [data]).map((json) => ({ json })),
	};
}

function getParameter(parameters, name, fallback, options) {
	let value = name.split('.').reduce((current, key) => (current === undefined ? undefined : current[key]), parameters);
	if (value === undefined) value = fallback;
	if (options?.extractValue && value && typeof value === 'object' && 'value' in value) return value.value;
	return value;
}

/** Fake IExecuteFunctions for one node run. */
export function executeContext({ parameters, credentials, items = [{ json: {} }], node = {} }) {
	const perItem = Array.isArray(parameters) ? parameters : null;
	return {
		getInputData: () => items,
		getNodeParameter: (name, itemIndex, fallback, options) =>
			getParameter(perItem ? perItem[itemIndex] : parameters, name, fallback, options),
		getCredentials: async (type) => credentials[type],
		getNode: () => ({ name: 'Test Node', type: 'test', typeVersion: 1, parameters: {}, ...node }),
		continueOnFail: () => false,
		getWorkflow: () => ({ id: 'wf-smoke', name: 'Smoke Workflow', active: false }),
		getExecutionId: () => 'exec-smoke',
		helpers: makeHelpers(credentials, items),
		logger: { debug() {}, info() {}, warn() {}, error() {} },
	};
}

/** Runs a node's execute() and returns its first output, or the thrown error. */
export async function run(NodeClass, context) {
	const node = new NodeClass();
	try {
		const output = await node.execute.call(context);
		return { items: output[0], error: undefined };
	} catch (error) {
		return { items: [], error };
	}
}
