import type {
	IDataObject,
	ILoadOptionsFunctions,
	INodeProperties,
	INodePropertyOptions,
} from 'n8n-workflow';

import { bifrostApiRequest, bifrostApiRequestAllItems } from '../../shared/GenericFunctions';

function sortOptions(options: INodePropertyOptions[]): INodePropertyOptions[] {
	return options.sort((a, b) => a.name.localeCompare(b.name));
}

/** Custom call on any management route, with the management credential. */
export const adminCustomCallProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['customApiCall'] } },
		options: [
			{
				name: 'Request',
				value: 'request',
				action: 'Make a custom management API call',
				description: 'Call any Bifrost management route with the management credential',
			},
		],
		default: 'request',
	},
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
		default: 'GET',
		displayOptions: { show: { resource: ['customApiCall'] } },
	},
	{
		displayName: 'Path',
		name: 'path',
		type: 'string',
		required: true,
		default: '/api/version',
		description: 'Route path, appended to the credential base URL',
		displayOptions: { show: { resource: ['customApiCall'] } },
	},
	{
		displayName: 'Query Parameters (JSON)',
		name: 'query',
		type: 'json',
		default: '{}',
		displayOptions: { show: { resource: ['customApiCall'] } },
	},
	{
		displayName: 'Body (JSON)',
		name: 'body',
		type: 'json',
		default: '{}',
		displayOptions: {
			show: { resource: ['customApiCall'], method: ['DELETE', 'PATCH', 'POST', 'PUT'] },
		},
	},
];

export const adminLoadOptions = {
	async getProviders(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const response = await bifrostApiRequest.call(
			this,
			'bifrostManagementApi',
			'GET',
			'/api/providers',
		);
		return sortOptions(
			((response.providers as IDataObject[] | undefined) ?? []).map((provider) => ({
				name: String(provider.name),
				value: String(provider.name),
			})),
		);
	},
	async getVirtualKeys(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const keys = await bifrostApiRequestAllItems.call(
			this,
			'bifrostManagementApi',
			'/api/governance/virtual-keys',
			'virtual_keys',
		);
		return sortOptions(
			keys.map((key) => ({ name: String(key.name ?? key.id), value: String(key.id) })),
		);
	},
	async getTeams(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const teams = await bifrostApiRequestAllItems.call(
			this,
			'bifrostManagementApi',
			'/api/governance/teams',
			'teams',
		);
		return sortOptions(
			teams.map((team) => ({ name: String(team.name ?? team.id), value: String(team.id) })),
		);
	},
	async getCustomers(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const customers = await bifrostApiRequestAllItems.call(
			this,
			'bifrostManagementApi',
			'/api/governance/customers',
			'customers',
		);
		return sortOptions(
			customers.map((customer) => ({
				name: String(customer.name ?? customer.id),
				value: String(customer.id),
			})),
		);
	},
	async getMcpClients(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const clients = await bifrostApiRequestAllItems.call(
			this,
			'bifrostManagementApi',
			'/api/mcp/clients',
			'clients',
		);
		return sortOptions(
			clients.map((client) => {
				const config = (client.config as IDataObject | undefined) ?? {};
				return {
					name: String(config.name ?? config.client_id),
					value: String(config.client_id ?? config.id),
				};
			}),
		);
	},
	async getWebhookEndpoints(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
		const endpoints = await bifrostApiRequestAllItems.call(
			this,
			'bifrostManagementApi',
			'/api/webhooks',
			'endpoints',
		);
		return sortOptions(
			endpoints.map((endpoint) => ({
				name: String(endpoint.name ?? endpoint.id),
				value: String(endpoint.id),
			})),
		);
	},
};
