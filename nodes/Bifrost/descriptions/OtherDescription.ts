import type { INodeProperties } from 'n8n-workflow';

import { bifrostOptionsField, providerOptions, show } from './common';

/** Async job kinds: request type label, path under /v1/async, and whether Submit takes a JSON body. */
export const ASYNC_JOB_TYPES: Array<{ name: string; value: string; json: boolean }> = [
	{ name: 'Audio Speech', value: 'audio/speech', json: true },
	{ name: 'Audio Transcription', value: 'audio/transcriptions', json: false },
	{ name: 'Chat Completion', value: 'chat/completions', json: true },
	{ name: 'Embedding', value: 'embeddings', json: true },
	{ name: 'Image Edit', value: 'images/edits', json: true },
	{ name: 'Image Generation', value: 'images/generations', json: true },
	{ name: 'Image Variation', value: 'images/variations', json: false },
	{ name: 'OCR', value: 'ocr', json: true },
	{ name: 'Rerank', value: 'rerank', json: true },
	{ name: 'Response', value: 'responses', json: true },
	{ name: 'Text Completion', value: 'completions', json: true },
];

export const asyncJobOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['asyncJob'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get an async job',
				description: 'Read the status and, once completed, the result of an async job',
			},
			{
				name: 'Submit',
				value: 'submit',
				action: 'Submit an async job',
				description:
					'Queue an inference request and return a job ID at once. Pair it with the Bifrost Trigger to receive the result by webhook.',
			},
		],
		default: 'submit',
	},
];

export const asyncJobFields: INodeProperties[] = [
	{
		displayName: 'Request Type',
		name: 'requestType',
		type: 'options',
		options: ASYNC_JOB_TYPES.filter((type) => type.json).map(({ name, value }) => ({
			name,
			value,
		})),
		default: 'chat/completions',
		displayOptions: show('asyncJob', 'submit'),
	},
	{
		displayName: 'Request Type',
		name: 'jobType',
		type: 'options',
		options: ASYNC_JOB_TYPES.map(({ name, value }) => ({ name, value })),
		default: 'chat/completions',
		displayOptions: show('asyncJob', 'get'),
	},
	{
		displayName: 'Request Body (JSON)',
		name: 'requestBody',
		type: 'json',
		required: true,
		default:
			'{\n  "model": "openai/gpt-4o-mini",\n  "messages": [{ "role": "user", "content": "Hello" }]\n}',
		description: 'Body of the inference request, in the same format as the synchronous route',
		displayOptions: show('asyncJob', 'submit'),
	},
	{
		displayName: 'Job ID',
		name: 'jobId',
		type: 'string',
		required: true,
		default: '',
		displayOptions: show('asyncJob', 'get'),
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('asyncJob', 'submit'),
		options: [
			{
				displayName: 'Result TTL (Seconds)',
				name: 'resultTtl',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 3600,
				description: 'How long Bifrost keeps the result once the job is done',
			},
			{
				displayName: 'Webhook Endpoint Name',
				name: 'webhook',
				type: 'string',
				default: '',
				description:
					'Name of a Bifrost webhook endpoint to notify when the job finishes (x-bf-async-webhook). The Bifrost Trigger registers one for you.',
			},
		],
	},
	bifrostOptionsField('asyncJob', 'submit'),
];

export const modelOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['model'] } },
		options: [
			{ name: 'Get', value: 'get', action: 'Get a model' },
			{ name: 'List', value: 'list', action: 'List models' },
		],
		default: 'list',
	},
];

export const modelFields: INodeProperties[] = [
	{
		displayName: 'Model ID',
		name: 'modelId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'openai/gpt-4o-mini',
		displayOptions: show('model', 'get'),
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: true,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: show('model', 'list'),
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { resource: ['model'], operation: ['list'], returnAll: [false] } },
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show('model', 'list', 'get'),
		options: [
			{
				displayName: 'Provider',
				name: 'provider',
				type: 'options',
				options: providerOptions,
				default: 'openai',
				description: 'Only list the models of this provider',
			},
		],
	},
];

export const customOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['custom'] } },
		options: [
			{
				name: 'Request',
				value: 'request',
				action: 'Make a custom API call',
				description:
					'Call any Bifrost route with the inference credential, native provider routes (/anthropic, /genai, /bedrock and so on) included',
			},
		],
		default: 'request',
	},
];

export const customFields: INodeProperties[] = [
	{
		displayName: 'Method',
		name: 'method',
		type: 'options',
		options: [
			{ name: 'DELETE', value: 'DELETE' },
			{ name: 'GET', value: 'GET' },
			{ name: 'PATCH', value: 'PATCH' },
			{ name: 'POST', value: 'POST' },
			{ name: 'PUT', value: 'PUT' },
		],
		default: 'POST',
		displayOptions: show('custom', 'request'),
	},
	{
		displayName: 'Path',
		name: 'path',
		type: 'string',
		required: true,
		default: '/v1/chat/completions',
		placeholder: '/anthropic/v1/messages',
		description: 'Route path, appended to the credential base URL',
		displayOptions: show('custom', 'request'),
	},
	{
		displayName: 'Query Parameters (JSON)',
		name: 'query',
		type: 'json',
		default: '{}',
		displayOptions: show('custom', 'request'),
	},
	{
		displayName: 'Headers (JSON)',
		name: 'headers',
		type: 'json',
		default: '{}',
		displayOptions: show('custom', 'request'),
	},
	{
		displayName: 'Body (JSON)',
		name: 'body',
		type: 'json',
		default: '{}',
		displayOptions: {
			show: {
				resource: ['custom'],
				operation: ['request'],
				method: ['PATCH', 'POST', 'PUT', 'DELETE'],
			},
		},
	},
	{
		displayName: 'Response Format',
		name: 'responseFormat',
		type: 'options',
		options: [
			{ name: 'File', value: 'file' },
			{ name: 'JSON', value: 'json' },
			{ name: 'Text', value: 'text' },
		],
		default: 'json',
		displayOptions: show('custom', 'request'),
	},
	{
		displayName: 'Put Output File in Field',
		name: 'outputBinaryPropertyName',
		type: 'string',
		default: 'data',
		required: true,
		hint: 'The name of the output binary field to put the file in',
		displayOptions: {
			show: { resource: ['custom'], operation: ['request'], responseFormat: ['file'] },
		},
	},
];

export const mcpToolOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['mcpTool'] } },
		options: [
			{
				name: 'Execute',
				value: 'execute',
				action: 'Execute an MCP tool',
				description: 'Run a tool of an MCP client connected to Bifrost (POST /v1/mcp/tool/execute)',
			},
		],
		default: 'execute',
	},
];

export const mcpToolFields: INodeProperties[] = [
	{
		displayName: 'Format',
		name: 'format',
		type: 'options',
		options: [
			{
				name: 'Chat Completions',
				value: 'chat',
				description: 'Tool call and result in the chat completions format',
			},
			{
				name: 'Responses',
				value: 'responses',
				description: 'Function call and output in the Responses API format',
			},
		],
		default: 'chat',
		displayOptions: show('mcpTool', 'execute'),
	},
	{
		displayName: 'Tool Name',
		name: 'toolName',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'github-create_issue',
		description: 'Tool to run, as listed by the MCP client (clientName-toolName)',
		displayOptions: show('mcpTool', 'execute'),
	},
	{
		displayName: 'Arguments (JSON)',
		name: 'arguments',
		type: 'json',
		default: '{}',
		displayOptions: show('mcpTool', 'execute'),
	},
	{
		displayName: 'Call ID',
		name: 'callId',
		type: 'string',
		default: '',
		description: 'Tool call ID to echo in the result; generated when empty',
		displayOptions: show('mcpTool', 'execute'),
	},
];
