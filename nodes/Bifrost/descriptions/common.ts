import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';

import { BIFROST_PROVIDERS } from '../../shared/generated/providers';
import { modelLocator } from '../../shared/models';
import { bifrostRequestOptions } from '../../shared/RequestOptionsDescription';

export type Show = { resource: string[]; operation: string[] };

export function show(resource: string, ...operations: string[]): { show: Show } {
	return { show: { resource: [resource], operation: operations } };
}

export const providerOptions: INodePropertyOptions[] = [...BIFROST_PROVIDERS]
	.sort((a, b) => a.localeCompare(b))
	.map((provider) => ({ name: provider, value: provider }));

export function modelField(resource: string, ...operations: string[]): INodeProperties {
	return modelLocator({ displayOptions: show(resource, ...operations) });
}

export function providerField(
	resource: string,
	operations: string[],
	required = true,
	description = 'Provider that owns the object. Files, batches and containers live at the provider.',
): INodeProperties {
	return {
		displayName: 'Provider',
		name: 'provider',
		type: 'options',
		options: providerOptions,
		default: 'openai',
		required,
		description,
		displayOptions: show(resource, ...operations),
	};
}

export function idField(
	resource: string,
	operations: string[],
	displayName: string,
	name: string,
	description?: string,
): INodeProperties {
	return {
		displayName,
		name,
		type: 'string',
		required: true,
		default: '',
		description,
		displayOptions: show(resource, ...operations),
	};
}

export function bifrostOptionsField(resource: string, ...operations: string[]): INodeProperties {
	return {
		displayName: 'Bifrost Options',
		name: 'bifrostOptions',
		type: 'collection',
		placeholder: 'Add Bifrost Option',
		default: {},
		description: 'Gateway features controlled per request with x-bf-* headers',
		displayOptions: show(resource, ...operations),
		options: bifrostRequestOptions,
	};
}

export function binaryPropertyField(
	resource: string,
	operations: string[],
	overrides: Partial<INodeProperties> = {},
): INodeProperties {
	return {
		displayName: 'Input Binary Field',
		name: 'binaryPropertyName',
		type: 'string',
		default: 'data',
		required: true,
		hint: 'The name of the input binary field containing the file to send',
		displayOptions: show(resource, ...operations),
		...overrides,
	};
}

export function outputBinaryField(resource: string, ...operations: string[]): INodeProperties {
	return {
		displayName: 'Put Output File in Field',
		name: 'outputBinaryPropertyName',
		type: 'string',
		default: 'data',
		required: true,
		hint: 'The name of the output binary field to put the file in',
		displayOptions: show(resource, ...operations),
	};
}

/** Cursor-based provider lists (files, batches, containers, videos): the node follows the cursor. */
export function cursorListFields(resource: string, operation: string): INodeProperties[] {
	return [
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			default: false,
			description: 'Whether to return all results or only up to a given limit',
			displayOptions: show(resource, operation),
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			typeOptions: { minValue: 1 },
			default: 50,
			description: 'Max number of results to return',
			displayOptions: { show: { ...show(resource, operation).show, returnAll: [false] } },
		},
	];
}

export const fallbacksOption: INodeProperties = {
	displayName: 'Fallback Models',
	name: 'fallbacks',
	type: 'string',
	default: '',
	placeholder: 'anthropic/claude-sonnet-4-6, gemini/gemini-2.5-flash',
	description:
		'Comma-separated provider/model list that Bifrost tries in order when the primary model fails',
};

export const additionalBodyOption: INodeProperties = {
	displayName: 'Additional Body Fields (JSON)',
	name: 'additionalBody',
	type: 'json',
	default: '{}',
	description:
		'Object merged into the request body last, for any parameter without a dedicated field (provider-specific parameters included)',
};
