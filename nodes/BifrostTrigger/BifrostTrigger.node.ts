import type {
	IDataObject,
	IHookFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { bifrostApiRequest, bifrostApiRequestAllItems } from '../shared/GenericFunctions';
import { DEFAULT_TOLERANCE_SECONDS, verifyWebhookSignature } from '../shared/webhookSignature';
import { pollingProperties, runPoll } from './polling';

/** Event types Bifrost delivers (transports v2.7.0). New ones only need to be added here. */
export const WEBHOOK_EVENTS = [
	{
		name: 'Async Job Completed',
		value: 'async_job.completed',
		description: 'An async inference job finished successfully',
	},
	{
		name: 'Async Job Failed',
		value: 'async_job.failed',
		description: 'An async inference job finished with an error',
	},
];

interface TriggerOptions {
	includeResponse?: boolean;
	allowPrivateNetwork?: 'auto' | 'yes' | 'no';
	toleranceSeconds?: number;
	maxRetries?: number;
}

function httpStatus(error: unknown): number | undefined {
	const code = (error as NodeApiError).httpCode;
	return code ? Number(code) : undefined;
}

/** Test and production webhook URLs register separate Bifrost endpoints, so they never step on each other. */
function endpointName(context: IHookFunctions): string {
	const name = (context.getNodeParameter('endpointName') as string).trim();
	const url = context.getNodeWebhookUrl('default') ?? '';
	const testRun = context.getMode() === 'manual' || url.includes('/webhook-test/');
	return testRun ? `${name}-test` : name;
}

/** Fields a webhook endpoint update accepts (PUT /api/webhooks/{id} replaces the endpoint). */
const ENDPOINT_FIELDS = [
	'name',
	'url',
	'events',
	'headers',
	'include_response',
	'allow_private_network',
	'disabled',
	'max_retries',
	'retry_backoff_initial_seconds',
	'retry_backoff_max_seconds',
	'attempt_timeout_seconds',
	'max_response_payload_kbs',
	'max_concurrent_deliveries',
];

/** Plain http and private hosts need allow_private_network, which Bifrost refuses unless asked. */
function isPrivateUrl(url: string): boolean {
	try {
		const { protocol, hostname } = new URL(url);
		if (protocol === 'http:') return true;
		return (
			hostname === 'localhost' ||
			hostname.endsWith('.local') ||
			hostname.endsWith('.internal') ||
			/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(
				hostname,
			) ||
			hostname === '[::1]'
		);
	} catch {
		return false;
	}
}

function endpointBody(context: IHookFunctions, name: string, url: string): IDataObject {
	const events = context.getNodeParameter('events') as string[];
	const options = context.getNodeParameter('options', {}) as TriggerOptions;
	const privateMode = options.allowPrivateNetwork ?? 'auto';
	const body: IDataObject = {
		name,
		url,
		events,
		include_response: options.includeResponse ?? true,
		allow_private_network: privateMode === 'yes' || (privateMode === 'auto' && isPrivateUrl(url)),
	};
	if (options.maxRetries !== undefined) body.max_retries = options.maxRetries;
	return body;
}

/** Shows the parameters of one event source only. */
function forSource(
	source: 'webhook' | 'polling',
	properties: INodeProperties[],
): INodeProperties[] {
	return properties.map((property) => ({
		...property,
		displayOptions: {
			...property.displayOptions,
			show: { ...property.displayOptions?.show, eventSource: [source] },
		},
	}));
}

function isPolling(context: IHookFunctions | IWebhookFunctions | IPollFunctions): boolean {
	return context.getNodeParameter('eventSource', 'webhook') === 'polling';
}

export class BifrostTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bifrost Trigger',
		name: 'bifrostTrigger',
		icon: {
			light: 'file:../../icons/bifrost-symbol.svg',
			dark: 'file:../../icons/bifrost-symbol.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle:
			'={{$parameter["eventSource"] === "polling" ? $parameter["event"] : $parameter["events"].join(", ")}}',
		description:
			'Starts the workflow when a Bifrost async job finishes, or on new logs, MCP tool calls, audit events, failed webhook deliveries and budget thresholds',
		defaults: {
			name: 'Bifrost Trigger',
		},
		// Polling events run on the Poll Times schedule; async job events arrive on the webhook
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'bifrostManagementApi', required: true }],
		webhooks: [
			{
				name: 'default',
				// An empty method registers no webhook, so the polling source has none
				httpMethod: '={{$parameter["eventSource"] === "polling" ? "" : "POST"}}',
				responseMode: 'onReceived',
				path: 'webhook',
				ndvHideUrl: '={{$parameter["eventSource"] === "polling"}}',
				ndvHideMethod: '={{$parameter["eventSource"] === "polling"}}',
			},
		],
		properties: [
			{
				displayName: 'Event Source',
				name: 'eventSource',
				type: 'options',
				noDataExpression: true,
				required: true,
				options: [
					{
						name: 'Async Job (Webhook)',
						value: 'webhook',
						description:
							'Bifrost calls this workflow when an async job completes or fails. Poll Times is not used.',
					},
					{
						name: 'Polling',
						value: 'polling',
						description:
							'Checks Bifrost on the Poll Times schedule for new logs, MCP tool calls, audit events, failed webhook deliveries or budget thresholds',
					},
				],
				default: 'webhook',
			},
			...forSource('webhook', [
				{
					displayName: 'Endpoint Name',
					name: 'endpointName',
					type: 'string',
					required: true,
					default: '',
					placeholder: 'n8n-async-results',
					description:
						'Unique name of the Bifrost webhook endpoint that this trigger registers on activation. Set it as the Webhook Endpoint Name of Bifrost > Async Job > Submit. Test runs in the editor use this name with a -test suffix.',
				},
				{
					displayName: 'Events',
					name: 'events',
					type: 'multiOptions',
					required: true,
					options: WEBHOOK_EVENTS,
					default: ['async_job.completed', 'async_job.failed'],
				},
				{
					displayName: 'Options',
					name: 'options',
					type: 'collection',
					placeholder: 'Add Option',
					default: {},
					options: [
						{
							displayName: 'Allow Private Network',
							name: 'allowPrivateNetwork',
							type: 'options',
							options: [
								{
									name: 'Auto',
									value: 'auto',
									description: 'Enabled for plain http and private or loopback hosts',
								},
								{ name: 'No', value: 'no' },
								{ name: 'Yes', value: 'yes' },
							],
							default: 'auto',
							description:
								'Whether Bifrost may deliver to a private address or over plain http. Bifrost only accepts it from an authenticated admin.',
						},
						{
							displayName: 'Include Response',
							name: 'includeResponse',
							type: 'boolean',
							default: true,
							description:
								'Whether Bifrost inlines the job response (or error) in the delivery, up to the endpoint payload size limit',
						},
						{
							displayName: 'Max Retries',
							name: 'maxRetries',
							type: 'number',
							typeOptions: { minValue: 1 },
							default: 4,
							description:
								'Delivery retries after a failed attempt (Bifrost treats 0 as its default of 4)',
						},
						{
							displayName: 'Signature Tolerance (Seconds)',
							name: 'toleranceSeconds',
							type: 'number',
							typeOptions: { minValue: 1 },
							default: DEFAULT_TOLERANCE_SECONDS,
							description: 'Maximum age of a delivery timestamp; older deliveries are rejected',
						},
					],
				},
			]),
			...forSource('polling', pollingProperties),
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				// Nothing to register for the polling source
				if (isPolling(this)) return true;
				const staticData = this.getWorkflowStaticData('node');
				const url = this.getNodeWebhookUrl('default');
				if (!staticData.endpointId || !staticData.secret) return false;
				try {
					const response = await bifrostApiRequest.call(
						this,
						'bifrostManagementApi',
						'GET',
						`/api/webhooks/${encodeURIComponent(staticData.endpointId as string)}`,
					);
					const endpoint = (response.endpoint ?? response) as IDataObject;
					if (endpoint.url === url && endpoint.name === endpointName(this)) return true;
				} catch (error) {
					if (httpStatus(error) !== 404) {
						const apiError = error as NodeApiError;
						throw apiError;
					}
				}
				delete staticData.endpointId;
				delete staticData.secret;
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				if (isPolling(this)) return true;
				const staticData = this.getWorkflowStaticData('node');
				const url = this.getNodeWebhookUrl('default') as string;
				const name = endpointName(this);
				const body = endpointBody(this, name, url);
				try {
					const response = await bifrostApiRequest.call(
						this,
						'bifrostManagementApi',
						'POST',
						'/api/webhooks',
						{
							body,
						},
					);
					staticData.endpointId = (response.endpoint as IDataObject).id;
					staticData.secret = response.secret;
					return true;
				} catch (error) {
					// An endpoint with this name already exists. Take it over only when it
					// already points at this workflow (left over from an earlier activation
					// whose secret was lost), then rotate the secret, which is only ever
					// returned on creation and rotation. Another URL means another workflow
					// or system uses the name: never steal it.
					const existing = (
						await bifrostApiRequestAllItems.call(
							this,
							'bifrostManagementApi',
							'/api/webhooks',
							'endpoints',
							{
								search: name,
							},
						)
					).find((endpoint) => endpoint.name === name);
					if (!existing) {
						const apiError = error as NodeApiError;
						throw apiError;
					}
					if (existing.url !== url) {
						throw new NodeOperationError(
							this.getNode(),
							`A Bifrost webhook endpoint named "${name}" already exists for another URL`,
							{
								description: `It delivers to ${String(existing.url)}. Choose another Endpoint Name, or delete that endpoint in Bifrost if it is no longer used.`,
							},
						);
					}
					const id = encodeURIComponent(existing.id as string);
					const kept: IDataObject = {};
					for (const field of ENDPOINT_FIELDS) {
						if (existing[field] !== undefined && existing[field] !== null)
							kept[field] = existing[field];
					}
					// Masked header values sent back are restored by Bifrost
					await bifrostApiRequest.call(this, 'bifrostManagementApi', 'PUT', `/api/webhooks/${id}`, {
						body: { ...kept, ...body, disabled: false },
					});
					const rotated = await bifrostApiRequest.call(
						this,
						'bifrostManagementApi',
						'POST',
						`/api/webhooks/${id}/rotate-secret`,
					);
					staticData.endpointId = existing.id;
					staticData.secret = rotated.secret;
					return true;
				}
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node');
				if (staticData.endpointId) {
					try {
						await bifrostApiRequest.call(
							this,
							'bifrostManagementApi',
							'DELETE',
							`/api/webhooks/${encodeURIComponent(staticData.endpointId as string)}`,
						);
					} catch (error) {
						// 404: the endpoint is already gone, which is the goal
						if (httpStatus(error) !== 404) {
							const apiError = error as NodeApiError;
							throw apiError;
						}
					}
				}
				delete staticData.endpointId;
				delete staticData.secret;
				return true;
			},
		},
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		// The webhook source receives its events on the webhook instead
		if (!isPolling(this)) return null;
		return await runPoll.call(this);
	}

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const response = this.getResponseObject();
		const headers = this.getHeaderData();
		const staticData = this.getWorkflowStaticData('node');
		const options = this.getNodeParameter('options', {}) as TriggerOptions;
		const raw =
			(request as unknown as { rawBody?: Buffer }).rawBody ??
			Buffer.from(JSON.stringify(this.getBodyData()));

		const check = verifyWebhookSignature(
			(staticData.secret as string | undefined) ?? '',
			{
				id: headers['webhook-id'] as string | undefined,
				timestamp: headers['webhook-timestamp'] as string | undefined,
				signature: headers['webhook-signature'] as string | undefined,
			},
			raw,
			Math.floor(Date.now() / 1000),
			options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS,
		);
		if (!check.valid) {
			response.status(401).json({ error: `Invalid Bifrost webhook signature (${check.reason})` });
			return { noWebhookResponse: true };
		}

		const body = this.getBodyData();
		const events = this.getNodeParameter('events', []) as string[];
		if (typeof body.event !== 'string' || !events.includes(body.event)) {
			response.status(200).json({ ignored: true });
			return { noWebhookResponse: true };
		}

		// Retries reuse the webhook-id: run the workflow once per delivery
		const webhookId = String(headers['webhook-id']);
		const recent = (staticData.recentDeliveries as string[] | undefined) ?? [];
		if (recent.includes(webhookId)) {
			response.status(200).json({ duplicate: true });
			return { noWebhookResponse: true };
		}
		staticData.recentDeliveries = [...recent, webhookId].slice(-200);

		return {
			workflowData: [
				this.helpers.returnJsonArray([{ ...body, webhook_id: headers['webhook-id'] }]),
			],
		};
	}
}
