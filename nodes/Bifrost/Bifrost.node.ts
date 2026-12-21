import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { executionTagHeaders, setRequestTags } from '../shared/GenericFunctions';
import { searchModels } from '../shared/models';
import { runOperation } from './actions';
import { executeAdminOperation, executeCustomCall } from './admin/execute';
import { adminProperties, adminResourceOptions } from './admin/generated/properties';
import { adminCustomCallProperties, adminLoadOptions } from './admin/options';
import {
	chatFields,
	chatOperations,
	responseFields,
	responseOperations,
	textFields,
	textOperations,
} from './descriptions/ChatDescription';
import {
	audioFields,
	audioOperations,
	embeddingFields,
	embeddingOperations,
	imageFields,
	imageOperations,
	ocrFields,
	ocrOperations,
	rerankFields,
	rerankOperations,
} from './descriptions/MediaDescription';
import {
	asyncJobFields,
	asyncJobOperations,
	customFields,
	customOperations,
	mcpToolFields,
	mcpToolOperations,
	modelFields,
	modelOperations,
} from './descriptions/OtherDescription';
import {
	batchFields,
	batchOperations,
	containerFields,
	containerOperations,
	fileFields,
	fileOperations,
	videoFields,
	videoOperations,
} from './descriptions/StorageDescription';

const inferenceResourceOptions: INodePropertyOptions[] = [
	{ name: 'Async Job', value: 'asyncJob' },
	{ name: 'Audio', value: 'audio' },
	{ name: 'Batch', value: 'batch' },
	{ name: 'Chat', value: 'chat' },
	{ name: 'Container', value: 'container' },
	{ name: 'Custom API Call', value: 'custom' },
	{ name: 'Embedding', value: 'embedding' },
	{ name: 'File', value: 'file' },
	{ name: 'Image', value: 'image' },
	{ name: 'MCP Tool', value: 'mcpTool' },
	{ name: 'Model', value: 'model' },
	{ name: 'OCR', value: 'ocr' },
	{ name: 'Rerank', value: 'rerank' },
	{ name: 'Response', value: 'response' },
	{ name: 'Text', value: 'text' },
	{ name: 'Video', value: 'video' },
];

/** Inference resources use the Bifrost API credential, the others the management credential. */
export const INFERENCE_RESOURCES = inferenceResourceOptions.map((option) => option.value as string);
export const ADMIN_RESOURCES = adminResourceOptions.map((option) => option.value as string);

export class Bifrost implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bifrost',
		name: 'bifrost',
		icon: {
			light: 'file:../../icons/bifrost-symbol.svg',
			dark: 'file:../../icons/bifrost-symbol.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Run inference through a Bifrost LLM gateway (chat, responses, embeddings, images, audio, OCR, files, batches, async jobs) and administer it (providers, virtual keys, governance, routing, MCP, logs)',
		defaults: {
			name: 'Bifrost',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		// The resource lists are literals so the lint can tell that the two credentials never
		// show together. The smoke tests check that they match INFERENCE_RESOURCES and ADMIN_RESOURCES.
		credentials: [
			{
				name: 'bifrostApi',
				required: true,
				displayOptions: {
					show: {
						resource: [
							'asyncJob',
							'audio',
							'batch',
							'chat',
							'container',
							'custom',
							'embedding',
							'file',
							'image',
							'mcpTool',
							'model',
							'ocr',
							'rerank',
							'response',
							'text',
							'video',
						],
					},
				},
			},
			{
				name: 'bifrostManagementApi',
				required: true,
				displayOptions: {
					show: {
						resource: [
							'accessProfile',
							'adaptiveRouting',
							'agent',
							'apiKey',
							'auditLog',
							'governance',
							'businessUnit',
							'cache',
							'circuitBreaker',
							'complexityAnalyzer',
							'config',
							'customApiCall',
							'customer',
							'featureFlag',
							'log',
							'mcpClient',
							'mcpLibrary',
							'mcpLog',
							'modelCatalog',
							'modelConfig',
							'modelRouter',
							'newsFeed',
							'oauth',
							'plugin',
							'pricingOverride',
							'project',
							'prompt',
							'promptFolder',
							'provider',
							'providerKey',
							'relay',
							'relayLog',
							'role',
							'routingRule',
							'skill',
							'system',
							'team',
							'user',
							'userAgentMapping',
							'vault',
							'virtualKey',
							'virtualMcp',
							'warp',
							'webhookEndpoint',
						],
					},
				},
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [...inferenceResourceOptions, ...adminResourceOptions].sort((a, b) =>
					a.name.localeCompare(b.name),
				),
				default: 'chat',
			},
			...asyncJobOperations,
			...audioOperations,
			...batchOperations,
			...chatOperations,
			...containerOperations,
			...customOperations,
			...embeddingOperations,
			...fileOperations,
			...imageOperations,
			...mcpToolOperations,
			...modelOperations,
			...ocrOperations,
			...rerankOperations,
			...responseOperations,
			...textOperations,
			...videoOperations,
			...asyncJobFields,
			...audioFields,
			...batchFields,
			...chatFields,
			...containerFields,
			...customFields,
			...embeddingFields,
			...fileFields,
			...imageFields,
			...mcpToolFields,
			...modelFields,
			...ocrFields,
			...rerankFields,
			...responseFields,
			...textFields,
			...videoFields,
			...adminProperties,
			...adminCustomCallProperties,
		],
	};

	methods = {
		listSearch: { searchModels },
		loadOptions: adminLoadOptions,
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				if (ADMIN_RESOURCES.includes(resource)) {
					const results =
						resource === 'customApiCall'
							? await executeCustomCall(this, i)
							: await executeAdminOperation(this, i, resource, operation);
					for (const result of results) {
						returnData.push({ ...result, pairedItem: { item: i } });
					}
					continue;
				}
				const bifrostOptions = this.getNodeParameter('bifrostOptions', i, {}) as {
					tagExecution?: boolean;
				};
				setRequestTags(
					this,
					bifrostOptions.tagExecution === false ? undefined : executionTagHeaders(this),
				);
				const results = await runOperation(this, i, resource, operation);
				for (const result of results) {
					returnData.push({ ...result, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				if (error instanceof NodeApiError || error instanceof NodeOperationError) {
					const alreadyWrapped = error;
					throw alreadyWrapped;
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		setRequestTags(this, undefined);
		return [returnData];
	}
}
