import type { INodeProperties } from 'n8n-workflow';

import {
	additionalBodyOption,
	bifrostOptionsField,
	fallbacksOption,
	modelField,
	show,
} from './common';

const reasoningEffort: INodeProperties = {
	displayName: 'Reasoning Effort',
	name: 'reasoningEffort',
	type: 'options',
	options: [
		{ name: 'High', value: 'high' },
		{ name: 'Low', value: 'low' },
		{ name: 'Medium', value: 'medium' },
		{ name: 'Minimal', value: 'minimal' },
		{ name: 'None', value: 'none' },
		{ name: 'Xhigh', value: 'xhigh' },
	],
	default: 'medium',
	description: 'Reasoning effort for reasoning models; Bifrost translates it per provider',
};

export const chatOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['chat'] } },
		options: [
			{
				name: 'Complete',
				value: 'complete',
				action: 'Create a chat completion',
				description: 'Send messages to a model through Bifrost (POST /v1/chat/completions)',
			},
		],
		default: 'complete',
	},
];

export const chatFields: INodeProperties[] = [
	modelField('chat', 'complete'),
	{
		displayName: 'Messages Input',
		name: 'messagesInput',
		type: 'options',
		options: [
			{ name: 'Define Below', value: 'fields' },
			{ name: 'JSON', value: 'json', description: 'Full OpenAI-format messages array' },
		],
		default: 'fields',
		displayOptions: show('chat', 'complete'),
	},
	{
		displayName: 'Messages',
		name: 'messages',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true, sortable: true },
		default: { message: [{ role: 'user', content: '' }] },
		placeholder: 'Add Message',
		displayOptions: {
			show: { resource: ['chat'], operation: ['complete'], messagesInput: ['fields'] },
		},
		options: [
			{
				displayName: 'Message',
				name: 'message',
				values: [
					{
						displayName: 'Role',
						name: 'role',
						type: 'options',
						options: [
							{ name: 'Assistant', value: 'assistant' },
							{ name: 'Developer', value: 'developer' },
							{ name: 'System', value: 'system' },
							{ name: 'User', value: 'user' },
						],
						default: 'user',
					},
					{
						displayName: 'Content',
						name: 'content',
						type: 'string',
						typeOptions: { rows: 4 },
						default: '',
					},
				],
			},
		],
	},
	{
		displayName: 'Messages (JSON)',
		name: 'messagesJson',
		type: 'json',
		default: '[\n  {\n    "role": "user",\n    "content": "Hello"\n  }\n]',
		displayOptions: {
			show: { resource: ['chat'], operation: ['complete'], messagesInput: ['json'] },
		},
		description: 'Array of messages in the OpenAI chat format (images, tool results and so on)',
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('chat', 'complete'),
		options: [
			additionalBodyOption,
			fallbacksOption,
			{
				displayName: 'Frequency Penalty',
				name: 'frequency_penalty',
				type: 'number',
				typeOptions: { minValue: -2, maxValue: 2, numberPrecision: 1 },
				default: 0,
			},
			{
				displayName: 'JSON Schema',
				name: 'jsonSchema',
				type: 'json',
				default: '{\n  "type": "object",\n  "properties": {},\n  "additionalProperties": false\n}',
				description: 'Schema of the answer when Response Format is JSON Schema',
			},
			{
				displayName: 'Max Tokens',
				name: 'max_completion_tokens',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1024,
				description: 'Maximum number of tokens to generate',
			},
			{
				displayName: 'Parallel Tool Calls',
				name: 'parallel_tool_calls',
				type: 'boolean',
				default: true,
				description: 'Whether the model may call several tools in one turn',
			},
			{
				displayName: 'Presence Penalty',
				name: 'presence_penalty',
				type: 'number',
				typeOptions: { minValue: -2, maxValue: 2, numberPrecision: 1 },
				default: 0,
			},
			reasoningEffort,
			{
				displayName: 'Response Format',
				name: 'responseFormat',
				type: 'options',
				options: [
					{ name: 'JSON Object', value: 'json_object' },
					{
						name: 'JSON Schema',
						value: 'json_schema',
						description: 'Structured output following JSON Schema',
					},
					{ name: 'Text', value: 'text' },
				],
				default: 'text',
			},
			{
				displayName: 'Seed',
				name: 'seed',
				type: 'number',
				default: 0,
				description: 'Seed for best-effort deterministic sampling',
			},
			{
				displayName: 'Stop Sequences',
				name: 'stop',
				type: 'string',
				default: '',
				description: 'Comma-separated sequences where the model stops generating',
			},
			{
				displayName: 'Temperature',
				name: 'temperature',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 2, numberPrecision: 1 },
				default: 1,
			},
			{
				displayName: 'Tool Choice',
				name: 'tool_choice',
				type: 'options',
				options: [
					{ name: 'Auto', value: 'auto' },
					{ name: 'None', value: 'none' },
					{ name: 'Required', value: 'required' },
				],
				default: 'auto',
			},
			{
				displayName: 'Tools (JSON)',
				name: 'tools',
				type: 'json',
				default: '[]',
				description: 'Array of tool definitions in the OpenAI function format',
			},
			{
				displayName: 'Top P',
				name: 'top_p',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 2 },
				default: 1,
			},
			{
				displayName: 'User',
				name: 'user',
				type: 'string',
				default: '',
				description: 'End-user identifier passed to the provider',
			},
		],
	},
	bifrostOptionsField('chat', 'complete'),
];

export const responseOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['response'] } },
		options: [
			{ name: 'Cancel', value: 'cancel', action: 'Cancel a background response' },
			{ name: 'Compact', value: 'compact', action: 'Compact a conversation context' },
			{ name: 'Count Tokens', value: 'countTokens', action: 'Count input tokens' },
			{ name: 'Create', value: 'create', action: 'Create a response' },
			{ name: 'Delete', value: 'delete', action: 'Delete a response' },
			{ name: 'Get', value: 'get', action: 'Get a response' },
			{
				name: 'List Input Items',
				value: 'listInputItems',
				action: 'List the input items of a response',
			},
		],
		default: 'create',
	},
];

export const responseFields: INodeProperties[] = [
	modelField('response', 'create', 'compact', 'countTokens'),
	{
		displayName: 'Input Type',
		name: 'inputType',
		type: 'options',
		options: [
			{ name: 'Text', value: 'text' },
			{ name: 'JSON', value: 'json', description: 'Array of Responses API input items' },
		],
		default: 'text',
		displayOptions: show('response', 'create', 'compact', 'countTokens'),
	},
	{
		displayName: 'Input',
		name: 'input',
		type: 'string',
		typeOptions: { rows: 4 },
		default: '',
		required: true,
		displayOptions: {
			show: {
				resource: ['response'],
				operation: ['create', 'compact', 'countTokens'],
				inputType: ['text'],
			},
		},
	},
	{
		displayName: 'Input (JSON)',
		name: 'inputJson',
		type: 'json',
		default: '[\n  {\n    "role": "user",\n    "content": "Hello"\n  }\n]',
		displayOptions: {
			show: {
				resource: ['response'],
				operation: ['create', 'compact', 'countTokens'],
				inputType: ['json'],
			},
		},
	},
	{
		displayName: 'Response ID',
		name: 'responseId',
		type: 'string',
		required: true,
		default: '',
		displayOptions: show('response', 'get', 'delete', 'cancel', 'listInputItems'),
	},
	{
		displayName: 'Provider',
		name: 'providerFilter',
		type: 'string',
		default: '',
		placeholder: 'openai',
		description: 'Provider that stored the response, when Bifrost cannot infer it from the ID',
		displayOptions: show('response', 'get', 'delete', 'cancel', 'listInputItems'),
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: show('response', 'listInputItems'),
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('response', 'create', 'compact', 'countTokens'),
		options: [
			additionalBodyOption,
			fallbacksOption,
			{
				displayName: 'Background',
				name: 'background',
				type: 'boolean',
				default: false,
				description: 'Whether to run the response in the background and return immediately',
			},
			{
				displayName: 'Instructions',
				name: 'instructions',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				description: 'System instructions for the model',
			},
			{
				displayName: 'Max Output Tokens',
				name: 'max_output_tokens',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1024,
			},
			{
				displayName: 'Previous Response ID',
				name: 'previous_response_id',
				type: 'string',
				default: '',
				description: 'Continue the conversation from a stored response',
			},
			reasoningEffort,
			{
				displayName: 'Store',
				name: 'store',
				type: 'boolean',
				default: true,
				description: 'Whether the provider stores the response for later retrieval',
			},
			{
				displayName: 'Temperature',
				name: 'temperature',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 2, numberPrecision: 1 },
				default: 1,
			},
			{
				displayName: 'Tools (JSON)',
				name: 'tools',
				type: 'json',
				default: '[]',
				description: 'Array of Responses API tool definitions',
			},
			{
				displayName: 'Top P',
				name: 'top_p',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 2 },
				default: 1,
			},
		],
	},
	bifrostOptionsField('response', 'create', 'compact', 'countTokens'),
];

export const textOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['text'] } },
		options: [
			{
				name: 'Complete',
				value: 'complete',
				action: 'Create a text completion',
				description: 'Legacy prompt completion (POST /v1/completions)',
			},
		],
		default: 'complete',
	},
];

export const textFields: INodeProperties[] = [
	modelField('text', 'complete'),
	{
		displayName: 'Prompt',
		name: 'prompt',
		type: 'string',
		typeOptions: { rows: 4 },
		required: true,
		default: '',
		displayOptions: show('text', 'complete'),
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('text', 'complete'),
		options: [
			additionalBodyOption,
			fallbacksOption,
			{
				displayName: 'Max Tokens',
				name: 'max_tokens',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 256,
			},
			{
				displayName: 'Number of Completions',
				name: 'n',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1,
			},
			{
				displayName: 'Stop Sequences',
				name: 'stop',
				type: 'string',
				default: '',
				description: 'Comma-separated sequences where the model stops generating',
			},
			{
				displayName: 'Suffix',
				name: 'suffix',
				type: 'string',
				default: '',
				description: 'Text that comes after the completion',
			},
			{
				displayName: 'Temperature',
				name: 'temperature',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 2, numberPrecision: 1 },
				default: 1,
			},
			{
				displayName: 'Top P',
				name: 'top_p',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 2 },
				default: 1,
			},
		],
	},
	bifrostOptionsField('text', 'complete'),
];
