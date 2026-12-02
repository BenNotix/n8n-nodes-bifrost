/**
 * End-to-end test of the Bifrost Chat Model sub-node: the built node supplies a
 * real LangChain ChatOpenAI model through @n8n/ai-node-sdk, which then calls an
 * in-process mock of the Bifrost /v1/chat/completions route.
 *
 * Checks what type-checking cannot: the URL actually called, the Bearer
 * virtual key, the x-bf-* headers, the Bifrost body extensions (fallbacks,
 * reasoning) and that a tool call comes back as AIMessage.tool_calls.
 *
 * Run with: npm test (requires a prior npm run build)
 */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(new URL('..', import.meta.url));
const { BifrostChatModel } = require('./dist/nodes/BifrostChatModel/BifrostChatModel.node.js');
const { HumanMessage, ToolMessage } = require('@langchain/core/messages');

let failures = 0;
function check(label, condition, detail) {
	if (condition) {
		console.log(`  ok   ${label}`);
	} else {
		failures++;
		console.error(`  FAIL ${label}${detail !== undefined ? ` (${detail})` : ''}`);
	}
}

// ---------------------------------------------------------------------------
// Mock Bifrost gateway
// ---------------------------------------------------------------------------
const requests = [];
const replies = [];
const server = createServer((req, res) => {
	let raw = '';
	req.on('data', (chunk) => (raw += chunk));
	req.on('end', () => {
		requests.push({ method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : undefined });
		const reply = replies.shift();
		if (reply === undefined) {
			res.writeHead(500, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ error: { message: 'no canned reply left' } }));
			return;
		}
		res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
		res.end(JSON.stringify(reply.body));
	});
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

function completion(message, finishReason = 'stop') {
	return {
		id: 'chatcmpl-1',
		object: 'chat.completion',
		created: 1700000000,
		model: 'openai/gpt-4o-mini',
		choices: [{ index: 0, finish_reason: finishReason, message: { role: 'assistant', ...message } }],
		usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
		extra_fields: { provider: 'openai', latency: 42 },
	};
}

/** Fake ISupplyDataFunctions: enough for supplyData and the n8n LLM tracing callbacks. */
function makeContext(parameters, credentials) {
	const noop = () => ({ index: 0 });
	return {
		getCredentials: async () => credentials,
		getNodeParameter: (name, _itemIndex, fallback, options) => {
			const value = parameters[name] ?? fallback;
			if (options?.extractValue && value && typeof value === 'object' && 'value' in value) {
				return value.value;
			}
			return value;
		},
		getNode: () => ({ name: 'Bifrost Chat Model', type: 'n8n-nodes-bifrost.bifrostChatModel', typeVersion: 1 }),
		getWorkflow: () => ({ id: 'wf-123', name: 'Support Agent', active: true }),
		getExecutionId: () => 'exec-42',
		getNextRunIndex: () => 0,
		addInputData: noop,
		addOutputData: noop,
		setMetadata: () => {},
		logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
	};
}

const node = new BifrostChatModel();
const credentials = {
	baseUrl: `${baseUrl}/`,
	apiKey: 'sk-bf-test-key',
	customHeaders: { header: [{ name: 'CF-Access-Client-Id', value: 'cf-client' }] },
};

// ---------------------------------------------------------------------------
console.log('1. plain completion: URL, auth, x-bf-* headers and body');
{
	replies.push({ body: completion({ content: 'PONG' }) });
	const ctx = makeContext(
		{
			model: { mode: 'list', value: 'openai/gpt-4o-mini' },
			options: {
				fallbacks: 'anthropic/claude-sonnet-4-6, gemini/gemini-2.5-flash',
				maxTokens: 256,
				temperature: 0.2,
				reasoningEffort: 'low',
				responseFormat: 'json_object',
			},
			bifrostOptions: {
				cacheKey: 'faq',
				cacheTtl: '5m',
				cacheType: 'direct',
				cacheNoStore: true,
				sessionId: 'session-1',
				sessionAffinity: 'off',
				logTags: { tag: [{ key: 'Customer', value: 'acme' }] },
				dimensions: { dimension: [{ key: 'environment', value: 'prod' }] },
				projectName: 'support',
				promptId: 'prompt-1',
				promptVersion: '3',
				mcpIncludeClients: 'github, filesystem',
				disableContentLogging: true,
			},
		},
		credentials,
	);
	const { response: model } = await node.supplyData.call(ctx, 0);
	const result = await model.invoke([new HumanMessage('Reply PONG')]);
	const request = requests.at(-1);
	check('text is returned', result.content === 'PONG', JSON.stringify(result.content));
	check('POST /v1/chat/completions', request?.method === 'POST' && request?.url === '/v1/chat/completions', request?.url);
	check('Bearer virtual key', request?.headers.authorization === 'Bearer sk-bf-test-key', request?.headers.authorization);
	check('credential custom header', request?.headers['cf-access-client-id'] === 'cf-client');
	check('workflow dimension', request?.headers['x-bf-dim-workflow'] === 'Support Agent');
	check('workflow ID dimension', request?.headers['x-bf-dim-workflow-id'] === 'wf-123');
	check('execution log label, not a dimension', request?.headers['x-bf-lh-execution'] === 'exec-42' && request?.headers['x-bf-dim-execution'] === undefined);
	check('custom log tag, label lowercased', request?.headers['x-bf-lh-customer'] === 'acme');
	check('dimension header', request?.headers['x-bf-dim-environment'] === 'prod');
	check('cache headers', request?.headers['x-bf-cache-key'] === 'faq' && request?.headers['x-bf-cache-ttl'] === '5m' && request?.headers['x-bf-cache-type'] === 'direct' && request?.headers['x-bf-cache-no-store'] === 'true');
	check('session headers', request?.headers['x-bf-session-id'] === 'session-1' && request?.headers['x-bf-session-affinity'] === 'off');
	check('project and prompt headers', request?.headers['x-bf-project-name'] === 'support' && request?.headers['x-bf-prompt-id'] === 'prompt-1' && request?.headers['x-bf-prompt-version'] === '3');
	check('MCP include header', request?.headers['x-bf-mcp-include-clients'] === 'github,filesystem');
	check('content logging header', request?.headers['x-bf-disable-content-logging'] === 'true');
	check('model id kept as provider/model', request?.body.model === 'openai/gpt-4o-mini', request?.body.model);
	check('fallbacks in body', JSON.stringify(request?.body.fallbacks) === '["anthropic/claude-sonnet-4-6","gemini/gemini-2.5-flash"]', JSON.stringify(request?.body.fallbacks));
	check('reasoning effort in Bifrost format', request?.body.reasoning?.effort === 'low', JSON.stringify(request?.body.reasoning));
	check('JSON response format', request?.body.response_format?.type === 'json_object');
	// LangChain sends max_tokens for non-reasoning models; Bifrost maps it to max_completion_tokens
	check('max tokens', (request?.body.max_completion_tokens ?? request?.body.max_tokens) === 256, JSON.stringify(request?.body));
	check('temperature', request?.body.temperature === 0.2);
	check('not streamed', request?.body.stream !== true);
}

// ---------------------------------------------------------------------------
console.log('2. tool calling round trip');
{
	replies.push({
		body: completion(
			{
				content: null,
				tool_calls: [
					{ id: 'call_1', type: 'function', function: { name: 'search_orders', arguments: '{"query":"late"}' } },
				],
			},
			'tool_calls',
		),
	});
	replies.push({ body: completion({ content: 'Two late orders.' }) });
	const ctx = makeContext(
		{ model: { mode: 'id', value: 'anthropic/claude-sonnet-4-6' }, options: {}, bifrostOptions: { tagExecution: false } },
		{ baseUrl, apiKey: '' },
	);
	const { response: model } = await node.supplyData.call(ctx, 0);
	const tool = {
		type: 'function',
		function: {
			name: 'search_orders',
			description: 'Search orders',
			parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
		},
	};
	const bound = model.bindTools([tool]);
	const first = await bound.invoke([new HumanMessage('Any late orders?')]);
	const firstRequest = requests.at(-1);
	check('tools sent to the gateway', firstRequest?.body.tools?.[0]?.function?.name === 'search_orders');
	check('one tool call parsed', first.tool_calls?.length === 1, JSON.stringify(first.tool_calls));
	check('tool args parsed', first.tool_calls?.[0]?.args?.query === 'late');
	check('no execution tags when disabled', firstRequest?.headers['x-bf-lh-execution'] === undefined);
	check('placeholder bearer without virtual key', firstRequest?.headers.authorization === 'Bearer bifrost-no-virtual-key', firstRequest?.headers.authorization);
	check('baseUrl without trailing slash', firstRequest?.url === '/v1/chat/completions');
	const second = await bound.invoke([
		new HumanMessage('Any late orders?'),
		first,
		new ToolMessage({ content: '2 results', tool_call_id: 'call_1' }),
	]);
	const secondRequest = requests.at(-1);
	check('final answer', second.content === 'Two late orders.');
	check('tool result replayed', secondRequest?.body.messages?.some((m) => m.role === 'tool' && m.tool_call_id === 'call_1'));
}

// ---------------------------------------------------------------------------
console.log('3. gateway error surfaces');
{
	replies.push({ status: 400, body: { error: { message: 'model not allowed for this virtual key' } } });
	const ctx = makeContext(
		{ model: { mode: 'id', value: 'openai/gpt-4o' }, options: { maxRetries: 0 }, bifrostOptions: {} },
		credentials,
	);
	const { response: model } = await node.supplyData.call(ctx, 0);
	let error;
	try {
		await model.invoke([new HumanMessage('hi')]);
	} catch (caught) {
		error = caught;
	}
	check('error thrown', error !== undefined);
	check('Bifrost message kept', [error?.message, error?.description, error?.cause?.message].some((text) => String(text ?? '').includes('model not allowed')), error?.message);
}

server.close();
if (failures > 0) {
	console.error(`\n${failures} check(s) failed`);
	process.exit(1);
}
console.log('\nAll Chat Model checks passed');
