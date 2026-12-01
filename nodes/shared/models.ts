import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeListSearchResult,
	INodeProperties,
} from 'n8n-workflow';

import { bifrostApiRequest } from './GenericFunctions';

/** Model picker: searchable list from GET /v1/models, or a free provider/model id. */
export function modelLocator(overrides: Partial<INodeProperties> = {}): INodeProperties {
	return {
		displayName: 'Model',
		name: 'model',
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required: true,
		description: 'Model in provider/model format, as listed by the gateway',
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				placeholder: 'Select a model...',
				typeOptions: { searchListMethod: 'searchModels', searchable: true },
			},
			{
				displayName: 'ID',
				name: 'id',
				type: 'string',
				placeholder: 'openai/gpt-4o-mini',
			},
		],
		...overrides,
	};
}

/** Every model of GET /v1/models, following next_page_token when the gateway pages. */
export async function listAllModels(
	this: ILoadOptionsFunctions | IExecuteFunctions,
	qs: IDataObject = {},
): Promise<IDataObject[]> {
	const models: IDataObject[] = [];
	let pageToken: string | undefined;
	for (let page = 0; page < 100; page++) {
		const response = await bifrostApiRequest.call(this, 'bifrostApi', 'GET', '/v1/models', {
			qs: pageToken ? { ...qs, page_token: pageToken } : qs,
		});
		models.push(...((response.data as IDataObject[] | undefined) ?? []));
		pageToken = response.next_page_token as string | undefined;
		if (!pageToken) break;
	}
	return models;
}

export async function searchModels(
	this: ILoadOptionsFunctions,
	filter?: string,
): Promise<INodeListSearchResult> {
	const needle = (filter ?? '').toLowerCase();
	const results = (await listAllModels.call(this))
		.map((model) => String(model.id ?? ''))
		.filter((id) => id !== '' && (needle === '' || id.toLowerCase().includes(needle)))
		.sort((a, b) => a.localeCompare(b))
		.map((id) => ({ name: id, value: id }));
	return { results };
}
