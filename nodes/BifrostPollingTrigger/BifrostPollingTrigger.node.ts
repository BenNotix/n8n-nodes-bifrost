import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import {
	bifrostApiRequest,
	bifrostApiRequestAllItems,
	splitList,
} from '../shared/GenericFunctions';

type EventName =
	'newLog' | 'newMcpToolCall' | 'newAuditEvent' | 'webhookDeliveryFailed' | 'budgetThreshold';

/** A time-ordered Bifrost list polled with a timestamp cursor. */
interface Stream {
	path: string;
	itemsKey: string;
	timeField: string;
	/** Query parameter carrying the lower time bound */
	sinceParam: string;
	/** Fixed query parameters for oldest-first order, or undefined when the route only lists newest first */
	ascending?: IDataObject;
	descending: IDataObject;
	pagination: 'offset' | 'page';
	enterprise?: boolean;
	filters: (filters: IDataObject) => IDataObject;
}

function commaFilters(filters: IDataObject, names: string[]): IDataObject {
	const qs: IDataObject = {};
	for (const name of names) {
		const list = splitList(filters[name]);
		if (list.length > 0) qs[name] = list.join(',');
	}
	return qs;
}

function numberFilters(filters: IDataObject, names: string[]): IDataObject {
	const qs: IDataObject = {};
	for (const name of names) {
		if (typeof filters[name] === 'number' && (filters[name] as number) > 0)
			qs[name] = filters[name];
	}
	return qs;
}

const STREAMS: Record<Exclude<EventName, 'budgetThreshold'>, Stream> = {
	newLog: {
		path: '/api/logs',
		itemsKey: 'logs',
		timeField: 'timestamp',
		sinceParam: 'start_time',
		ascending: { sort_by: 'timestamp', order: 'asc' },
		descending: { sort_by: 'timestamp', order: 'desc' },
		pagination: 'offset',
		filters: (filters) => ({
			...commaFilters(filters, [
				'status',
				'providers',
				'models',
				'virtual_key_ids',
				'team_ids',
				'customer_ids',
			]),
			...numberFilters(filters, ['min_cost', 'min_latency']),
		}),
	},
	newMcpToolCall: {
		path: '/api/mcp-logs',
		itemsKey: 'logs',
		timeField: 'timestamp',
		sinceParam: 'start_time',
		ascending: { sort_by: 'timestamp', order: 'asc' },
		descending: { sort_by: 'timestamp', order: 'desc' },
		pagination: 'offset',
		filters: (filters) => ({
			...commaFilters(filters, ['tool_names', 'server_labels', 'status', 'virtual_key_ids']),
			...numberFilters(filters, ['min_latency']),
		}),
	},
	newAuditEvent: {
		path: '/api/governance/audit-logs',
		itemsKey: 'audit_logs',
		timeField: 'eventTime',
		sinceParam: 'start_date',
		ascending: { sort_by: 'event_time', sort_order: 'asc' },
		descending: { sort_by: 'event_time', sort_order: 'desc' },
		pagination: 'page',
		enterprise: true,
		filters: (filters) => {
			const qs: IDataObject = {};
			for (const name of ['action', 'outcome', 'severity', 'event_name', 'target_type']) {
				if (typeof filters[name] === 'string' && filters[name] !== '') qs[name] = filters[name];
			}
			return qs;
		},
	},
	webhookDeliveryFailed: {
		path: '/api/webhooks/deliveries',
		itemsKey: 'deliveries',
		timeField: 'created_at',
		sinceParam: 'start_time',
		descending: {},
		pagination: 'offset',
		filters: (filters) => ({
			outcomes: splitList(filters.outcomes ?? 'retryable_failure,permanent_failure,exhausted').join(
				',',
			),
			...commaFilters(filters, ['endpoint_ids', 'events']),
		}),
	},
};

function timeOf(item: IDataObject, field: string): number {
	const value = item[field];
	const time = typeof value === 'number' ? value : Date.parse(String(value ?? ''));
	return Number.isFinite(time) ? time : 0;
}

async function fetchPage(
	context: IPollFunctions,
	stream: Stream,
	qs: IDataObject,
	limit: number,
	position: number,
): Promise<IDataObject[]> {
	const pageQs: IDataObject = { ...qs, limit };
	if (stream.pagination === 'offset') pageQs.offset = position;
	else pageQs.page = Math.floor(position / limit) + 1;
	const response = await bifrostApiRequest.call(
		context,
		'bifrostManagementApi',
		'GET',
		stream.path,
		{
			qs: pageQs,
			enterprise: stream.enterprise,
		},
	);
	return (response[stream.itemsKey] as IDataObject[] | null | undefined) ?? [];
}

/** New items of a stream since the cursor, oldest first, at most maxItems. */
async function pollStream(
	context: IPollFunctions,
	stream: Stream,
	filters: IDataObject,
	maxItems: number,
	staticData: IDataObject,
): Promise<IDataObject[] | null> {
	const base = stream.filters(filters);
	const pageSize = 100;

	if (context.getMode() === 'manual') {
		const latest = await fetchPage(context, stream, { ...base, ...stream.descending }, 1, 0);
		return latest.length > 0 ? latest : null;
	}

	const cursor = staticData.cursor as number | undefined;
	const seen = new Set((staticData.seen as string[] | undefined) ?? []);
	if (cursor === undefined) {
		// First poll after activation: start from the newest existing item
		const latest = await fetchPage(context, stream, { ...base, ...stream.descending }, 1, 0);
		staticData.cursor = latest.length > 0 ? timeOf(latest[0], stream.timeField) : Date.now();
		staticData.seen = latest.map((item) => String(item.id));
		return null;
	}

	const qs = { ...base, [stream.sinceParam]: new Date(cursor).toISOString() };
	const collected: IDataObject[] = [];
	if (stream.ascending) {
		for (let position = 0; collected.length < maxItems; position += pageSize) {
			const page = await fetchPage(
				context,
				stream,
				{ ...qs, ...stream.ascending },
				pageSize,
				position,
			);
			collected.push(...page);
			if (page.length < pageSize) break;
		}
	} else {
		// Newest-first route: read the whole window since the cursor, then reverse it
		for (let position = 0; position < 10 * pageSize; position += pageSize) {
			const page = await fetchPage(context, stream, qs, pageSize, position);
			collected.push(...page);
			if (page.length < pageSize) break;
		}
		collected.reverse();
	}

	const fresh = collected
		.filter((item) => {
			const time = timeOf(item, stream.timeField);
			return time > cursor || (time === cursor && !seen.has(String(item.id)));
		})
		.sort((a, b) => timeOf(a, stream.timeField) - timeOf(b, stream.timeField))
		.slice(0, maxItems);
	if (fresh.length === 0) return null;

	const newest = timeOf(fresh[fresh.length - 1], stream.timeField);
	const atNewest = fresh
		.filter((item) => timeOf(item, stream.timeField) === newest)
		.map((item) => String(item.id));
	staticData.cursor = newest;
	staticData.seen = newest === cursor ? [...seen, ...atNewest] : atNewest;
	return fresh;
}

/** Virtual key budgets that crossed the threshold since the last poll, once per crossing. */
async function pollBudgets(
	context: IPollFunctions,
	threshold: number,
	filters: IDataObject,
	staticData: IDataObject,
): Promise<IDataObject[] | null> {
	const qs: IDataObject = {};
	if (typeof filters.team_id === 'string' && filters.team_id !== '') qs.team_id = filters.team_id;
	if (typeof filters.customer_id === 'string' && filters.customer_id !== '')
		qs.customer_id = filters.customer_id;
	const keys = await bifrostApiRequestAllItems.call(
		context,
		'bifrostManagementApi',
		'/api/governance/virtual-keys',
		'virtual_keys',
		qs,
	);
	const crossings: IDataObject[] = [];
	const previous = (staticData.crossed as IDataObject | undefined) ?? {};
	const crossed: IDataObject = {};
	for (const key of keys) {
		for (const budget of (key.budgets as IDataObject[] | null | undefined) ?? []) {
			const limit = Number(budget.max_limit ?? 0) + Number(budget.override_amount ?? 0);
			if (!(limit > 0)) continue;
			const usage = Number(budget.current_usage ?? 0);
			const percent = (usage / limit) * 100;
			if (percent < threshold) continue;
			const budgetId = String(budget.id);
			// The marker changes when the budget resets, so the next crossing fires again
			const marker = String(budget.last_reset ?? '');
			crossed[budgetId] = marker;
			if (previous[budgetId] === marker && context.getMode() !== 'manual') continue;
			crossings.push({
				virtual_key_id: key.id,
				virtual_key_name: key.name,
				team_id: key.team_id,
				customer_id: key.customer_id,
				budget_id: budget.id,
				max_limit: budget.max_limit,
				override_amount: budget.override_amount,
				effective_limit: limit,
				current_usage: usage,
				percent_used: Math.round(percent * 100) / 100,
				threshold,
				reset_duration: budget.reset_duration,
				last_reset: budget.last_reset,
			});
		}
	}
	if (context.getMode() !== 'manual') {
		const firstRun = staticData.crossed === undefined;
		staticData.crossed = crossed;
		// Budgets already over the threshold at activation do not fire
		if (firstRun) return null;
	}
	return crossings.length > 0 ? crossings : null;
}

export class BifrostPollingTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bifrost Polling Trigger',
		name: 'bifrostPollingTrigger',
		icon: { light: 'file:../../icons/bifrost.svg', dark: 'file:../../icons/bifrost.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description:
			'Starts the workflow on new Bifrost logs, MCP tool calls, audit events, failed webhook deliveries or budget thresholds',
		defaults: {
			name: 'Bifrost Polling Trigger',
		},
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'bifrostManagementApi', required: true }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Budget Threshold Reached',
						value: 'budgetThreshold',
						description: 'A virtual key budget passes a usage percentage, once per budget period',
					},
					{
						name: 'New Audit Event (Enterprise)',
						value: 'newAuditEvent',
						description: 'A new entry in the Bifrost Enterprise audit log',
					},
					{
						name: 'New Log Entry',
						value: 'newLog',
						description: 'A new inference request in the Bifrost logs',
					},
					{
						name: 'New MCP Tool Call',
						value: 'newMcpToolCall',
						description: 'A new MCP tool execution in the Bifrost logs',
					},
					{
						name: 'Webhook Delivery Failed',
						value: 'webhookDeliveryFailed',
						description: 'A webhook delivery attempt that did not succeed',
					},
				],
				default: 'newLog',
			},
			{
				displayName: 'Threshold (%)',
				name: 'threshold',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 1000 },
				default: 80,
				description:
					'Percentage of the effective budget limit (limit plus any override) that fires the trigger',
				displayOptions: { show: { event: ['budgetThreshold'] } },
			},
			{
				displayName: 'Filters',
				name: 'logFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { event: ['newLog'] } },
				options: [
					{
						displayName: 'Customer IDs',
						name: 'customer_ids',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Minimum Cost',
						name: 'min_cost',
						type: 'number',
						typeOptions: { numberPrecision: 4 },
						default: 0,
						description: 'Minimum request cost in dollars',
					},
					{ displayName: 'Minimum Latency (Ms)', name: 'min_latency', type: 'number', default: 0 },
					{
						displayName: 'Models',
						name: 'models',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Providers',
						name: 'providers',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Status',
						name: 'status',
						type: 'string',
						default: '',
						placeholder: 'error',
						hint: 'Comma-separated list, for example success or error',
					},
					{
						displayName: 'Team IDs',
						name: 'team_ids',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Virtual Key IDs',
						name: 'virtual_key_ids',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
				],
			},
			{
				displayName: 'Filters',
				name: 'mcpFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { event: ['newMcpToolCall'] } },
				options: [
					{ displayName: 'Minimum Latency (Ms)', name: 'min_latency', type: 'number', default: 0 },
					{
						displayName: 'Server Labels',
						name: 'server_labels',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Status',
						name: 'status',
						type: 'string',
						default: '',
						placeholder: 'error',
						hint: 'Comma-separated list: processing, success, error, cancelled',
					},
					{
						displayName: 'Tool Names',
						name: 'tool_names',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Virtual Key IDs',
						name: 'virtual_key_ids',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
				],
			},
			{
				displayName: 'Filters',
				name: 'auditFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { event: ['newAuditEvent'] } },
				options: [
					{
						displayName: 'Action',
						name: 'action',
						type: 'string',
						default: '',
						placeholder: 'update',
					},
					{
						displayName: 'Event Name',
						name: 'event_name',
						type: 'string',
						default: '',
						placeholder: 'virtual_key.updated',
					},
					{
						displayName: 'Outcome',
						name: 'outcome',
						type: 'string',
						default: '',
						placeholder: 'failure',
					},
					{
						displayName: 'Severity',
						name: 'severity',
						type: 'string',
						default: '',
						placeholder: 'high',
					},
					{
						displayName: 'Target Type',
						name: 'target_type',
						type: 'string',
						default: '',
						placeholder: 'virtual_key',
					},
				],
			},
			{
				displayName: 'Filters',
				name: 'deliveryFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { event: ['webhookDeliveryFailed'] } },
				options: [
					{
						displayName: 'Endpoint IDs',
						name: 'endpoint_ids',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Events',
						name: 'events',
						type: 'string',
						default: '',
						placeholder: 'async_job.failed',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Outcomes',
						name: 'outcomes',
						type: 'string',
						default: 'retryable_failure,permanent_failure,exhausted',
						hint: 'Comma-separated list of delivered, retryable_failure, permanent_failure, exhausted',
					},
				],
			},
			{
				displayName: 'Filters',
				name: 'budgetFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { event: ['budgetThreshold'] } },
				options: [
					{ displayName: 'Customer ID', name: 'customer_id', type: 'string', default: '' },
					{ displayName: 'Team ID', name: 'team_id', type: 'string', default: '' },
				],
			},
			{
				displayName: 'Max Items per Poll',
				name: 'maxItems',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 100,
				description:
					'Upper bound of items emitted by one poll; the rest are emitted by the next polls',
				displayOptions: { hide: { event: ['budgetThreshold'] } },
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const event = this.getNodeParameter('event') as EventName;
		const staticData = this.getWorkflowStaticData('node');
		// Changing the event or its filters restarts the cursor
		const stateKey = JSON.stringify([
			event,
			this.getNodeParameter('logFilters', {}),
			this.getNodeParameter('mcpFilters', {}),
			this.getNodeParameter('auditFilters', {}),
			this.getNodeParameter('deliveryFilters', {}),
			this.getNodeParameter('budgetFilters', {}),
			event === 'budgetThreshold' ? this.getNodeParameter('threshold', 80) : null,
		]);
		if (staticData.stateKey !== stateKey) {
			for (const key of Object.keys(staticData)) delete staticData[key];
			staticData.stateKey = stateKey;
		}

		let items: IDataObject[] | null;
		if (event === 'budgetThreshold') {
			items = await pollBudgets(
				this,
				this.getNodeParameter('threshold', 80) as number,
				this.getNodeParameter('budgetFilters', {}) as IDataObject,
				staticData,
			);
		} else {
			const filterParameter = {
				newLog: 'logFilters',
				newMcpToolCall: 'mcpFilters',
				newAuditEvent: 'auditFilters',
				webhookDeliveryFailed: 'deliveryFilters',
			}[event];
			items = await pollStream(
				this,
				STREAMS[event],
				this.getNodeParameter(filterParameter, {}) as IDataObject,
				this.getNodeParameter('maxItems', 100) as number,
				staticData,
			);
		}
		if (!items || items.length === 0) return null;
		return [this.helpers.returnJsonArray(items)];
	}
}
