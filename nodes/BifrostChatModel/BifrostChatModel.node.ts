import { supplyModel } from '@n8n/ai-node-sdk';
import type {
	INodeType,
	INodeTypeDescription,
	ISupplyDataFunctions,
	SupplyData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import type { BifrostRequestHeaderOptions } from '../shared/GenericFunctions';
import {
	buildBifrostHeaders,
	headerValue,
	normalizeBaseUrl,
	splitList,
} from '../shared/GenericFunctions';
import { modelLocator, searchModels } from '../shared/models';
import { bifrostRequestOptions } from '../shared/RequestOptionsDescription';

/** Placeholder bearer for gateways without inference auth: not a virtual key, so Bifrost ignores it. */
const NO_VIRTUAL_KEY = 'bifrost-no-virtual-key';

interface ChatModelOptions {
	fallbacks?: string;
	frequencyPenalty?: number;
	maxRetries?: number;
	maxTokens?: number;
	presencePenalty?: number;
	reasoningEffort?: string;
	responseFormat?: 'text' | 'json_object';
	temperature?: number;
	timeout?: number;
	topP?: number;
}

interface ChatModelBifrostOptions extends BifrostRequestHeaderOptions {
	tagExecution?: boolean;
}

export class BifrostChatModel implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bifrost Chat Model',
		name: 'bifrostChatModel',
		icon: { light: 'file:../../icons/bifrost.svg', dark: 'file:../../icons/bifrost.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["model"].value}}',
		description:
			'Chat model served by a Bifrost LLM gateway, with fallbacks, caching, sessions and log tags',
		defaults: {
			name: 'Bifrost Chat Model',
		},
		codex: {
			categories: ['AI'],
			subcategories: {
				AI: ['Language Models', 'Root Nodes'],
				'Language Models': ['Chat Models (Recommended)'],
			},
			resources: {
				primaryDocumentation: [
					{ url: 'https://github.com/BenNotix/n8n-nodes-bifrost?tab=readme-ov-file#chat-model' },
				],
			},
		},
		inputs: [],
		outputs: [NodeConnectionTypes.AiLanguageModel],
		outputNames: ['Model'],
		credentials: [{ name: 'bifrostApi', required: true }],
		properties: [
			{
				displayName: 'Connect this node to the Chat Model input of an AI Agent, chain or LLM node',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			modelLocator(),
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Fallback Models',
						name: 'fallbacks',
						type: 'string',
						default: '',
						placeholder: 'anthropic/claude-sonnet-4-6, gemini/gemini-2.5-flash',
						description:
							'Comma-separated provider/model list that Bifrost tries in order when the primary model fails',
					},
					{
						displayName: 'Frequency Penalty',
						name: 'frequencyPenalty',
						type: 'number',
						typeOptions: { minValue: -2, maxValue: 2, numberPrecision: 1 },
						default: 0,
						description: 'Penalizes tokens by how often they already appeared',
					},
					{
						displayName: 'Max Retries',
						name: 'maxRetries',
						type: 'number',
						typeOptions: { minValue: 0 },
						default: 2,
						description: 'Client-side retries on transient errors, on top of Bifrost retries',
					},
					{
						displayName: 'Max Tokens',
						name: 'maxTokens',
						type: 'number',
						typeOptions: { minValue: 1 },
						default: 4096,
						description: 'Maximum number of tokens to generate per call (max_completion_tokens)',
					},
					{
						displayName: 'Presence Penalty',
						name: 'presencePenalty',
						type: 'number',
						typeOptions: { minValue: -2, maxValue: 2, numberPrecision: 1 },
						default: 0,
						description: 'Penalizes tokens that already appeared at all',
					},
					{
						displayName: 'Reasoning Effort',
						name: 'reasoningEffort',
						type: 'options',
						options: [
							{ name: 'High', value: 'high' },
							{ name: 'Low', value: 'low' },
							{ name: 'Medium', value: 'medium' },
							{ name: 'Minimal', value: 'minimal' },
							{ name: 'None', value: 'none' },
						],
						default: 'medium',
						description:
							'Reasoning effort for reasoning models; Bifrost translates it per provider',
					},
					{
						displayName: 'Response Format',
						name: 'responseFormat',
						type: 'options',
						options: [
							{ name: 'Text', value: 'text' },
							{
								name: 'JSON Object',
								value: 'json_object',
								description: 'The model answers with a JSON object; ask for JSON in the prompt',
							},
						],
						default: 'text',
					},
					{
						displayName: 'Temperature',
						name: 'temperature',
						type: 'number',
						typeOptions: { minValue: 0, maxValue: 2, numberPrecision: 1 },
						default: 0.7,
						description: 'Randomness of the response; lower is more deterministic',
					},
					{
						displayName: 'Timeout (Ms)',
						name: 'timeout',
						type: 'number',
						typeOptions: { minValue: 1000 },
						default: 300000,
						description: 'Maximum time to wait for each model call',
					},
					{
						displayName: 'Top P',
						name: 'topP',
						type: 'number',
						typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 2 },
						default: 1,
						description: 'Nucleus sampling threshold',
					},
				],
			},
			{
				displayName: 'Bifrost Options',
				name: 'bifrostOptions',
				type: 'collection',
				placeholder: 'Add Bifrost Option',
				default: {},
				description: 'Gateway features controlled per request with x-bf-* headers',
				options: [
					...bifrostRequestOptions,
					{
						displayName: 'Tag Workflow and Execution',
						name: 'tagExecution',
						type: 'boolean',
						default: true,
						description:
							'Whether to tag every request with the workflow name, workflow identifier and execution identifier, so Bifrost logs can be traced back to n8n',
					},
				],
			},
		],
	};

	methods = {
		listSearch: { searchModels },
	};

	async supplyData(this: ISupplyDataFunctions, itemIndex: number): Promise<SupplyData> {
		const credentials = await this.getCredentials('bifrostApi');
		const model = this.getNodeParameter('model', itemIndex, '', { extractValue: true }) as string;
		const options = this.getNodeParameter('options', itemIndex, {}) as ChatModelOptions;
		const bifrostOptions = this.getNodeParameter(
			'bifrostOptions',
			itemIndex,
			{},
		) as ChatModelBifrostOptions;

		const headers: Record<string, string> = {};
		const custom = (
			credentials.customHeaders as { header?: Array<{ name?: string; value?: string }> }
		)?.header;
		for (const header of custom ?? []) {
			if (header.name) headers[header.name] = header.value ?? '';
		}
		if (bifrostOptions.tagExecution !== false) {
			const workflow = this.getWorkflow();
			if (workflow.name) headers['x-bf-lh-workflow'] = headerValue(workflow.name);
			if (workflow.id) headers['x-bf-lh-workflow-id'] = headerValue(String(workflow.id));
			const executionId = this.getExecutionId();
			if (executionId) headers['x-bf-lh-execution'] = headerValue(String(executionId));
		}
		Object.assign(headers, buildBifrostHeaders(bifrostOptions));

		const additionalParams: Record<string, unknown> = {};
		const fallbacks = splitList(options.fallbacks);
		if (fallbacks.length > 0) additionalParams.fallbacks = fallbacks;
		if (options.reasoningEffort !== undefined) {
			// Bifrost's unified format: translated per provider by the gateway
			additionalParams.reasoning = { effort: options.reasoningEffort };
		}
		if (options.responseFormat === 'json_object') {
			additionalParams.response_format = { type: 'json_object' };
		}

		const virtualKey = ((credentials.apiKey as string) ?? '').trim();

		// @n8n/ai-node-sdk resolves its own n8n-workflow copy, so its
		// ISupplyDataFunctions is nominally (not structurally) different
		return supplyModel(this as unknown as Parameters<typeof supplyModel>[0], {
			type: 'openai',
			baseUrl: `${normalizeBaseUrl(credentials.baseUrl as string)}/v1`,
			apiKey: virtualKey !== '' ? virtualKey : NO_VIRTUAL_KEY,
			model,
			useResponsesApi: false,
			defaultHeaders: headers,
			temperature: options.temperature,
			topP: options.topP,
			frequencyPenalty: options.frequencyPenalty,
			presencePenalty: options.presencePenalty,
			maxCompletionTokens: options.maxTokens,
			timeout: options.timeout,
			maxRetries: options.maxRetries,
			additionalParams: Object.keys(additionalParams).length > 0 ? additionalParams : undefined,
		});
	}
}
