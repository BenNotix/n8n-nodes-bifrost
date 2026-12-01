import type { INodeProperties } from 'n8n-workflow';

import {
	additionalBodyOption,
	binaryPropertyField,
	cursorListFields,
	idField,
	modelField,
	outputBinaryField,
	providerField,
	show,
} from './common';

const orderOption: INodeProperties = {
	displayName: 'Order',
	name: 'order',
	type: 'options',
	options: [
		{ name: 'Ascending', value: 'asc' },
		{ name: 'Descending', value: 'desc' },
	],
	default: 'desc',
	description: 'Sort order by creation time',
};

// ---------------------------------------------------------------------------
// Video
// ---------------------------------------------------------------------------
export const videoOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['video'] } },
		options: [
			{ name: 'Delete', value: 'delete', action: 'Delete a video job' },
			{ name: 'Download', value: 'download', action: 'Download a video' },
			{ name: 'Edit', value: 'edit', action: 'Edit a video' },
			{ name: 'Generate', value: 'generate', action: 'Generate a video' },
			{ name: 'Get', value: 'get', action: 'Get a video job' },
			{ name: 'List', value: 'list', action: 'List video jobs' },
			{ name: 'Remix', value: 'remix', action: 'Remix a video' },
		],
		default: 'generate',
	},
];

export const videoFields: INodeProperties[] = [
	modelField('video', 'generate', 'edit'),
	{
		displayName: 'Prompt',
		name: 'prompt',
		type: 'string',
		typeOptions: { rows: 4 },
		required: true,
		default: '',
		displayOptions: show('video', 'generate', 'remix'),
	},
	{
		displayName: 'Prompt',
		name: 'editPrompt',
		type: 'string',
		typeOptions: { rows: 4 },
		default: '',
		displayOptions: show('video', 'edit'),
	},
	idField(
		'video',
		['get', 'delete', 'download', 'remix'],
		'Video ID',
		'videoId',
		'Video ID in id:provider format, as returned by Generate (for example video_abc123:openai)',
	),
	{
		displayName: 'Source Video',
		name: 'sourceVideo',
		type: 'string',
		required: true,
		default: '',
		description: 'Video to edit: its ID in ID:provider format, or a URL',
		displayOptions: show('video', 'edit'),
	},
	providerField('video', ['list'], true, 'Provider whose video jobs to list'),
	...cursorListFields('video', 'list'),
	{
		displayName: 'Variant',
		name: 'variant',
		type: 'options',
		options: [
			{ name: 'Spritesheet', value: 'spritesheet' },
			{ name: 'Thumbnail', value: 'thumbnail' },
			{ name: 'Video', value: 'video' },
		],
		default: 'video',
		displayOptions: show('video', 'download'),
	},
	outputBinaryField('video', 'download'),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('video', 'generate', 'edit'),
		options: [
			additionalBodyOption,
			{
				displayName: 'Audio',
				name: 'audio',
				displayOptions: { show: { '/operation': ['generate'] } },
				type: 'boolean',
				default: true,
				description: 'Whether to generate an audio track, for models that support it',
			},
			{
				displayName: 'Edit Type',
				name: 'type',
				displayOptions: { show: { '/operation': ['edit'] } },
				type: 'string',
				default: '',
				placeholder: 'upscale',
				description: 'Edit task for Edit (upscale, background_removal and so on)',
			},
			{
				displayName: 'Input Reference',
				name: 'input_reference',
				displayOptions: { show: { '/operation': ['generate'] } },
				type: 'string',
				default: '',
				description: 'Image URL or data URI used as the first frame, for Generate',
			},
			{
				displayName: 'Negative Prompt',
				name: 'negative_prompt',
				displayOptions: { show: { '/operation': ['generate'] } },
				type: 'string',
				default: '',
			},
			{
				displayName: 'Output Format',
				name: 'output_format',
				type: 'options',
				options: [
					{ name: 'MOV', value: 'mov' },
					{ name: 'MP4', value: 'mp4' },
					{ name: 'WebM', value: 'webm' },
				],
				default: 'mp4',
			},
			{
				displayName: 'Seconds',
				name: 'seconds',
				displayOptions: { show: { '/operation': ['generate'] } },
				type: 'string',
				default: '',
				placeholder: '8',
				description: 'Clip duration in seconds',
			},
			{
				displayName: 'Seed',
				name: 'seed',
				type: 'number',
				default: 0,
			},
			{
				displayName: 'Size',
				name: 'size',
				displayOptions: { show: { '/operation': ['generate'] } },
				type: 'string',
				default: '',
				placeholder: '1280x720',
			},
		],
	},
	{
		displayName: 'Options',
		name: 'listOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('video', 'list'),
		options: [orderOption],
	},
];

// ---------------------------------------------------------------------------
// File
// ---------------------------------------------------------------------------
export const fileOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['file'] } },
		options: [
			{ name: 'Delete', value: 'delete', action: 'Delete a file' },
			{ name: 'Download', value: 'download', action: 'Download a file' },
			{ name: 'Get', value: 'get', action: 'Get file metadata' },
			{ name: 'List', value: 'list', action: 'List files' },
			{ name: 'Upload', value: 'upload', action: 'Upload a file' },
		],
		default: 'upload',
	},
];

const purposeOptions = [
	{ name: 'Assistants', value: 'assistants' },
	{ name: 'Batch', value: 'batch' },
	{ name: 'Batch Output', value: 'batch_output' },
	{ name: 'Evals', value: 'evals' },
	{ name: 'Fine-Tune', value: 'fine-tune' },
	{ name: 'Responses', value: 'responses' },
	{ name: 'User Data', value: 'user_data' },
	{ name: 'Vision', value: 'vision' },
];

export const fileFields: INodeProperties[] = [
	providerField('file', ['upload', 'list', 'get', 'download', 'delete']),
	binaryPropertyField('file', ['upload']),
	{
		displayName: 'Purpose',
		name: 'purpose',
		type: 'options',
		options: purposeOptions,
		default: 'batch',
		displayOptions: show('file', 'upload'),
	},
	idField('file', ['get', 'download', 'delete'], 'File ID', 'fileId'),
	outputBinaryField('file', 'download'),
	...cursorListFields('file', 'list'),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show('file', 'list'),
		options: [
			orderOption,
			{
				displayName: 'Purpose',
				name: 'purpose',
				type: 'options',
				options: purposeOptions,
				default: 'batch',
			},
		],
	},
];

// ---------------------------------------------------------------------------
// Batch
// ---------------------------------------------------------------------------
export const batchOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['batch'] } },
		options: [
			{ name: 'Cancel', value: 'cancel', action: 'Cancel a batch' },
			{ name: 'Create', value: 'create', action: 'Create a batch' },
			{ name: 'Get', value: 'get', action: 'Get a batch' },
			{ name: 'Get Results', value: 'getResults', action: 'Get the results of a batch' },
			{ name: 'List', value: 'list', action: 'List batches' },
		],
		default: 'create',
	},
];

export const batchFields: INodeProperties[] = [
	modelField('batch', 'create'),
	{
		displayName: 'Requests Source',
		name: 'requestsSource',
		type: 'options',
		options: [
			{
				name: 'Uploaded File',
				value: 'file',
				description: 'A JSONL file uploaded with File > Upload',
			},
			{ name: 'Inline Requests (JSON)', value: 'inline' },
		],
		default: 'file',
		displayOptions: show('batch', 'create'),
	},
	{
		displayName: 'Input File ID',
		name: 'inputFileId',
		type: 'string',
		required: true,
		default: '',
		displayOptions: {
			show: { resource: ['batch'], operation: ['create'], requestsSource: ['file'] },
		},
	},
	{
		displayName: 'Requests (JSON)',
		name: 'requestsJson',
		type: 'json',
		default:
			'[\n  {\n    "custom_id": "request-1",\n    "body": {\n      "messages": [{ "role": "user", "content": "Hello" }]\n    }\n  }\n]',
		description: 'Array of {custom_id, method, URL, body} requests',
		displayOptions: {
			show: { resource: ['batch'], operation: ['create'], requestsSource: ['inline'] },
		},
	},
	{
		displayName: 'Endpoint',
		name: 'endpoint',
		type: 'options',
		options: [
			{ name: 'Anthropic Messages', value: '/v1/messages' },
			{ name: 'Chat Completions', value: '/v1/chat/completions' },
			{ name: 'Embeddings', value: '/v1/embeddings' },
			{ name: 'Responses', value: '/v1/responses' },
			{ name: 'Text Completions', value: '/v1/completions' },
		],
		default: '/v1/chat/completions',
		displayOptions: show('batch', 'create'),
	},
	providerField('batch', ['list', 'get', 'cancel', 'getResults']),
	idField('batch', ['get', 'cancel', 'getResults'], 'Batch ID', 'batchId'),
	...cursorListFields('batch', 'list'),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('batch', 'create'),
		options: [
			additionalBodyOption,
			{
				displayName: 'Completion Window',
				name: 'completion_window',
				type: 'string',
				default: '24h',
			},
			{
				displayName: 'Metadata (JSON)',
				name: 'metadata',
				type: 'json',
				default: '{}',
			},
		],
	},
];

// ---------------------------------------------------------------------------
// Container
// ---------------------------------------------------------------------------
export const containerOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['container'] } },
		options: [
			{ name: 'Create', value: 'create', action: 'Create a container' },
			{ name: 'Create File', value: 'createFile', action: 'Add a file to a container' },
			{ name: 'Delete', value: 'delete', action: 'Delete a container' },
			{ name: 'Delete File', value: 'deleteFile', action: 'Delete a file from a container' },
			{ name: 'Download File', value: 'downloadFile', action: 'Download a file from a container' },
			{ name: 'Get', value: 'get', action: 'Get a container' },
			{ name: 'Get File', value: 'getFile', action: 'Get a container file' },
			{ name: 'List', value: 'list', action: 'List containers' },
			{ name: 'List Files', value: 'listFiles', action: 'List the files of a container' },
		],
		default: 'create',
	},
];

const containerAll = [
	'create',
	'createFile',
	'delete',
	'deleteFile',
	'downloadFile',
	'get',
	'getFile',
	'list',
	'listFiles',
];

export const containerFields: INodeProperties[] = [
	providerField('container', containerAll),
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		required: true,
		default: '',
		displayOptions: show('container', 'create'),
	},
	idField(
		'container',
		['createFile', 'delete', 'deleteFile', 'downloadFile', 'get', 'getFile', 'listFiles'],
		'Container ID',
		'containerId',
	),
	idField('container', ['deleteFile', 'downloadFile', 'getFile'], 'File ID', 'fileId'),
	binaryPropertyField('container', ['createFile']),
	outputBinaryField('container', 'downloadFile'),
	...cursorListFields('container', 'list'),
	...cursorListFields('container', 'listFiles'),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('container', 'create'),
		options: [
			additionalBodyOption,
			{
				displayName: 'Expires After (Minutes)',
				name: 'expiresAfterMinutes',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 20,
				description: 'Idle time after which the container expires',
			},
			{
				displayName: 'File IDs',
				name: 'file_ids',
				type: 'string',
				default: '',
				description: 'Comma-separated IDs of files to copy into the container',
			},
			{
				displayName: 'Memory Limit',
				name: 'memory_limit',
				type: 'string',
				default: '',
				placeholder: '4g',
			},
		],
	},
];
