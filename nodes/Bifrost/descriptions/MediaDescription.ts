import type { INodeProperties } from 'n8n-workflow';

import {
	additionalBodyOption,
	bifrostOptionsField,
	binaryPropertyField,
	fallbacksOption,
	modelField,
	outputBinaryField,
	show,
} from './common';

function singleOperation(
	resource: string,
	name: string,
	value: string,
	action: string,
	description: string,
): INodeProperties {
	return {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [resource] } },
		options: [{ name, value, action, description }],
		default: value,
	};
}

const imageSize: INodeProperties = {
	displayName: 'Size',
	name: 'size',
	type: 'options',
	options: [
		{ name: '1024x1024', value: '1024x1024' },
		{ name: '1024x1536', value: '1024x1536' },
		{ name: '1024x1792', value: '1024x1792' },
		{ name: '1536x1024', value: '1536x1024' },
		{ name: '1792x1024', value: '1792x1024' },
		{ name: '256x256', value: '256x256' },
		{ name: '512x512', value: '512x512' },
		{ name: 'Auto', value: 'auto' },
	],
	default: '1024x1024',
};

const imageCount: INodeProperties = {
	displayName: 'Number of Images',
	name: 'n',
	type: 'number',
	typeOptions: { minValue: 1, maxValue: 10 },
	default: 1,
};

const imageResponseFormat: INodeProperties = {
	displayName: 'Return As',
	name: 'response_format',
	type: 'options',
	options: [
		{ name: 'Binary File', value: 'b64_json', description: 'Download the images as binary data' },
		{ name: 'URL', value: 'url', description: 'Return provider-hosted URLs' },
	],
	default: 'b64_json',
};

// ---------------------------------------------------------------------------
// Embedding
// ---------------------------------------------------------------------------
export const embeddingOperations: INodeProperties[] = [
	singleOperation(
		'embedding',
		'Create',
		'create',
		'Create embeddings',
		'Embed text (POST /v1/embeddings)',
	),
];

export const embeddingFields: INodeProperties[] = [
	modelField('embedding', 'create'),
	{
		displayName: 'Input Type',
		name: 'inputType',
		type: 'options',
		options: [
			{ name: 'Single Text', value: 'text' },
			{ name: 'One Text per Line', value: 'lines' },
			{
				name: 'JSON',
				value: 'json',
				description: 'String array, token arrays or multimodal inputs',
			},
		],
		default: 'text',
		displayOptions: show('embedding', 'create'),
	},
	{
		displayName: 'Input',
		name: 'input',
		type: 'string',
		typeOptions: { rows: 4 },
		required: true,
		default: '',
		displayOptions: {
			show: { resource: ['embedding'], operation: ['create'], inputType: ['text', 'lines'] },
		},
	},
	{
		displayName: 'Input (JSON)',
		name: 'inputJson',
		type: 'json',
		default: '["first text", "second text"]',
		displayOptions: {
			show: { resource: ['embedding'], operation: ['create'], inputType: ['json'] },
		},
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('embedding', 'create'),
		options: [
			additionalBodyOption,
			fallbacksOption,
			{
				displayName: 'Dimensions',
				name: 'dimensions',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1536,
				description: 'Size of the output vectors, for models that support it',
			},
			{
				displayName: 'Encoding Format',
				name: 'encoding_format',
				type: 'options',
				options: [
					{ name: 'Base64', value: 'base64' },
					{ name: 'Float', value: 'float' },
				],
				default: 'float',
			},
		],
	},
	bifrostOptionsField('embedding', 'create'),
];

// ---------------------------------------------------------------------------
// Rerank
// ---------------------------------------------------------------------------
export const rerankOperations: INodeProperties[] = [
	singleOperation(
		'rerank',
		'Rerank',
		'rerank',
		'Rerank documents',
		'Order documents by relevance to a query (POST /v1/rerank)',
	),
];

export const rerankFields: INodeProperties[] = [
	modelField('rerank', 'rerank'),
	{
		displayName: 'Query',
		name: 'query',
		type: 'string',
		required: true,
		default: '',
		displayOptions: show('rerank', 'rerank'),
	},
	{
		displayName: 'Documents Input',
		name: 'documentsInput',
		type: 'options',
		options: [
			{ name: 'One Document per Line', value: 'lines' },
			{
				name: 'JSON',
				value: 'json',
				description: 'Array of strings or of {text, ID, meta} objects',
			},
		],
		default: 'lines',
		displayOptions: show('rerank', 'rerank'),
	},
	{
		displayName: 'Documents',
		name: 'documents',
		type: 'string',
		typeOptions: { rows: 6 },
		required: true,
		default: '',
		displayOptions: {
			show: { resource: ['rerank'], operation: ['rerank'], documentsInput: ['lines'] },
		},
	},
	{
		displayName: 'Documents (JSON)',
		name: 'documentsJson',
		type: 'json',
		default: '[{"text": "first document"}, {"text": "second document"}]',
		displayOptions: {
			show: { resource: ['rerank'], operation: ['rerank'], documentsInput: ['json'] },
		},
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('rerank', 'rerank'),
		options: [
			additionalBodyOption,
			fallbacksOption,
			{
				displayName: 'Max Tokens per Document',
				name: 'max_tokens_per_doc',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 512,
			},
			{
				displayName: 'Return Documents',
				name: 'return_documents',
				type: 'boolean',
				default: true,
				description: 'Whether to include the document text in each result',
			},
			{
				displayName: 'Top N',
				name: 'top_n',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 5,
				description: 'Number of most relevant documents to return',
			},
		],
	},
	bifrostOptionsField('rerank', 'rerank'),
];

// ---------------------------------------------------------------------------
// Image
// ---------------------------------------------------------------------------
export const imageOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['image'] } },
		options: [
			{
				name: 'Edit',
				value: 'edit',
				action: 'Edit an image',
				description: 'Edit an input image from a prompt',
			},
			{
				name: 'Generate',
				value: 'generate',
				action: 'Generate an image',
				description: 'Create images from a prompt',
			},
			{
				name: 'Variation',
				value: 'variation',
				action: 'Create an image variation',
				description: 'Create variations of an input image',
			},
		],
		default: 'generate',
	},
];

export const imageFields: INodeProperties[] = [
	modelField('image', 'generate', 'edit', 'variation'),
	{
		displayName: 'Prompt',
		name: 'prompt',
		type: 'string',
		typeOptions: { rows: 4 },
		required: true,
		default: '',
		displayOptions: show('image', 'generate', 'edit'),
	},
	binaryPropertyField('image', ['edit', 'variation'], {
		displayName: 'Image Binary Field',
		hint: 'The name of the input binary field containing the image',
	}),
	outputBinaryField('image', 'generate', 'edit', 'variation'),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('image', 'generate', 'edit', 'variation'),
		options: [
			{
				...additionalBodyOption,
				description:
					'Object merged into the request body last. For Edit and Variation, its values are sent as extra form fields.',
			},
			{
				displayName: 'Background',
				name: 'background',
				type: 'options',
				options: [
					{ name: 'Auto', value: 'auto' },
					{ name: 'Opaque', value: 'opaque' },
					{ name: 'Transparent', value: 'transparent' },
				],
				default: 'auto',
			},
			{
				displayName: 'Mask Binary Field',
				name: 'maskBinaryPropertyName',
				type: 'string',
				default: '',
				description: 'Input binary field holding a mask image, for Edit',
			},
			imageCount,
			{
				displayName: 'Output Format',
				name: 'output_format',
				type: 'options',
				options: [
					{ name: 'JPEG', value: 'jpeg' },
					{ name: 'PNG', value: 'png' },
					{ name: 'WebP', value: 'webp' },
				],
				default: 'png',
			},
			{
				displayName: 'Quality',
				name: 'quality',
				type: 'options',
				options: [
					{ name: 'Auto', value: 'auto' },
					{ name: 'HD', value: 'hd' },
					{ name: 'High', value: 'high' },
					{ name: 'Low', value: 'low' },
					{ name: 'Medium', value: 'medium' },
					{ name: 'Standard', value: 'standard' },
				],
				default: 'auto',
			},
			imageResponseFormat,
			{
				displayName: 'Seed',
				name: 'seed',
				type: 'number',
				default: 0,
			},
			imageSize,
			{
				displayName: 'Style',
				name: 'style',
				type: 'options',
				options: [
					{ name: 'Natural', value: 'natural' },
					{ name: 'Vivid', value: 'vivid' },
				],
				default: 'vivid',
			},
		],
	},
	bifrostOptionsField('image', 'generate', 'edit', 'variation'),
];

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------
export const audioOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['audio'] } },
		options: [
			{
				name: 'Speech',
				value: 'speech',
				action: 'Generate speech from text',
				description: 'Text to speech, returned as a binary file',
			},
			{
				name: 'Transcribe',
				value: 'transcribe',
				action: 'Transcribe audio',
				description: 'Speech to text from a binary audio file',
			},
		],
		default: 'speech',
	},
];

export const audioFields: INodeProperties[] = [
	modelField('audio', 'speech', 'transcribe'),
	{
		displayName: 'Text',
		name: 'input',
		type: 'string',
		typeOptions: { rows: 4 },
		required: true,
		default: '',
		displayOptions: show('audio', 'speech'),
	},
	{
		displayName: 'Voice',
		name: 'voice',
		type: 'string',
		required: true,
		default: 'alloy',
		description: 'Voice name or ID, as expected by the provider',
		displayOptions: show('audio', 'speech'),
	},
	outputBinaryField('audio', 'speech'),
	binaryPropertyField('audio', ['transcribe'], {
		displayName: 'Audio Binary Field',
		hint: 'The name of the input binary field containing the audio file',
	}),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('audio', 'speech'),
		options: [
			additionalBodyOption,
			fallbacksOption,
			{
				displayName: 'Audio Format',
				name: 'response_format',
				type: 'options',
				options: [
					{ name: 'AAC', value: 'aac' },
					{ name: 'FLAC', value: 'flac' },
					{ name: 'MP3', value: 'mp3' },
					{ name: 'Opus', value: 'opus' },
					{ name: 'PCM', value: 'pcm' },
					{ name: 'WAV', value: 'wav' },
				],
				default: 'mp3',
			},
			{
				displayName: 'Instructions',
				name: 'instructions',
				type: 'string',
				default: '',
				description: 'Tone and delivery instructions, for models that support them',
			},
			{
				displayName: 'Language Code',
				name: 'language_code',
				type: 'string',
				default: '',
				placeholder: 'en',
			},
			{
				displayName: 'Speed',
				name: 'speed',
				type: 'number',
				typeOptions: { minValue: 0.25, maxValue: 4, numberPrecision: 2 },
				default: 1,
			},
		],
	},
	{
		displayName: 'Options',
		name: 'transcribeOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('audio', 'transcribe'),
		options: [
			{
				...additionalBodyOption,
				description: 'Object whose values are sent as extra form fields',
			},
			fallbacksOption,
			{
				displayName: 'Language',
				name: 'language',
				type: 'string',
				default: '',
				placeholder: 'en',
				description: 'ISO-639-1 language of the audio, to improve accuracy',
			},
			{
				displayName: 'Prompt',
				name: 'prompt',
				type: 'string',
				default: '',
				description: 'Text to guide the style or continue a previous segment',
			},
			{
				displayName: 'Response Format',
				name: 'response_format',
				type: 'options',
				options: [
					{ name: 'JSON', value: 'json' },
					{ name: 'SRT', value: 'srt' },
					{ name: 'Text', value: 'text' },
					{ name: 'Verbose JSON', value: 'verbose_json' },
					{ name: 'VTT', value: 'vtt' },
				],
				default: 'json',
			},
		],
	},
	bifrostOptionsField('audio', 'speech', 'transcribe'),
];

// ---------------------------------------------------------------------------
// OCR
// ---------------------------------------------------------------------------
export const ocrOperations: INodeProperties[] = [
	singleOperation(
		'ocr',
		'Extract',
		'extract',
		'Extract text from a document',
		'OCR a PDF or image (POST /v1/ocr)',
	),
];

export const ocrFields: INodeProperties[] = [
	modelField('ocr', 'extract'),
	{
		displayName: 'Document Source',
		name: 'source',
		type: 'options',
		options: [
			{ name: 'Binary File', value: 'binary' },
			{ name: 'URL', value: 'url' },
		],
		default: 'binary',
		displayOptions: show('ocr', 'extract'),
	},
	{
		displayName: 'Document Type',
		name: 'documentType',
		type: 'options',
		options: [
			{ name: 'Document (PDF)', value: 'document_url' },
			{ name: 'Image', value: 'image_url' },
		],
		default: 'document_url',
		displayOptions: show('ocr', 'extract'),
	},
	{
		displayName: 'URL',
		name: 'url',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { resource: ['ocr'], operation: ['extract'], source: ['url'] } },
	},
	{
		displayName: 'Input Binary Field',
		name: 'binaryPropertyName',
		type: 'string',
		default: 'data',
		required: true,
		hint: 'The name of the input binary field containing the document',
		displayOptions: { show: { resource: ['ocr'], operation: ['extract'], source: ['binary'] } },
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: show('ocr', 'extract'),
		options: [
			additionalBodyOption,
			fallbacksOption,
			{
				displayName: 'Include Image Base64',
				name: 'include_image_base64',
				type: 'boolean',
				default: false,
				description: 'Whether to return extracted images as base64',
			},
			{
				displayName: 'Pages',
				name: 'pages',
				type: 'string',
				default: '',
				placeholder: '0, 1, 2',
				description: 'Comma-separated zero-based page numbers to process',
			},
			{
				displayName: 'Table Format',
				name: 'table_format',
				type: 'string',
				default: '',
				placeholder: 'markdown',
			},
		],
	},
	bifrostOptionsField('ocr', 'extract'),
];
