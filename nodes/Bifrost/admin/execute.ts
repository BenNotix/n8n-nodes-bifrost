import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	INodeExecutionData,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import {
	bifrostApiRequest,
	bifrostApiRequestAllItems,
	deepMerge,
	encodePathSegment,
	parseJsonParameter,
	splitList,
} from '../../shared/GenericFunctions';
import { OPERATIONS } from './generated/operations';
import type { AdminField, AdminOperation } from './types';

type JsonValue = IDataObject[string];

function convert(
	ctx: IExecuteFunctions,
	field: AdminField,
	value: unknown,
	i: number,
): JsonValue | undefined {
	if (value === undefined || value === null) return undefined;
	switch (field.kind) {
		case 'json': {
			const parsed = parseJsonParameter.call(ctx, value, field.field, i);
			return parsed as JsonValue;
		}
		case 'list': {
			const list = splitList(value);
			return list.length > 0 ? list : undefined;
		}
		case 'string':
		case 'dateTime':
		case 'options':
			return value === '' ? undefined : (value as string);
		default:
			return value as JsonValue;
	}
}

interface BuiltRequest {
	path: string;
	/** Path parameters, encoded for the URL */
	pathValues: Record<string, string>;
	/** Path parameters as typed */
	rawPathValues: Record<string, string>;
	qs: IDataObject;
	headers: Record<string, string>;
	body?: IDataObject | IDataObject[];
}

function buildRequest(ctx: IExecuteFunctions, operation: AdminOperation, i: number): BuiltRequest {
	const collection = operation.collection
		? (ctx.getNodeParameter(operation.collection, i, {}) as IDataObject)
		: {};
	let path = operation.path;
	const pathValues: Record<string, string> = {};
	const rawPathValues: Record<string, string> = {};
	const qs: IDataObject = {};
	const headers: Record<string, string> = {};
	let body: IDataObject | IDataObject[] | undefined = operation.body === 'object' ? {} : undefined;

	for (const field of operation.fields) {
		const raw = field.top
			? ctx.getNodeParameter(field.field, i, undefined)
			: collection[field.field];
		if (field.in === 'path') {
			const text = String(raw ?? '').trim();
			if (text === '') {
				throw new NodeOperationError(ctx.getNode(), `The parameter "${field.field}" is required`, {
					itemIndex: i,
				});
			}
			rawPathValues[field.api] = text;
			pathValues[field.api] = encodePathSegment(text);
			path = path.replace(`{${field.api}}`, pathValues[field.api]);
			continue;
		}
		if (field.kind === 'prefixMap') {
			const entries = (raw as { filter?: Array<{ key?: string; value?: string }> } | undefined)
				?.filter;
			for (const entry of entries ?? []) {
				const key = (entry.key ?? '').trim();
				if (key !== '') qs[`${field.api}${key}`] = entry.value ?? '';
			}
			continue;
		}
		const value = convert(ctx, field, raw, i);
		if (value === undefined) continue;
		if (field.in === 'query')
			qs[field.api] = field.csv && Array.isArray(value) ? value.join(',') : value;
		else if (field.in === 'header') headers[field.api] = String(value);
		else if (body !== undefined && !Array.isArray(body)) body[field.api] = value;
	}

	if (operation.body) {
		const extra = parseJsonParameter.call(
			ctx,
			ctx.getNodeParameter('bodyJson', i, undefined),
			'Body (JSON)',
			i,
		);
		if (operation.body === 'array') {
			if (extra !== undefined && !Array.isArray(extra)) {
				throw new NodeOperationError(ctx.getNode(), 'Body (JSON) must be an array', {
					itemIndex: i,
				});
			}
			body = (extra as IDataObject[] | undefined) ?? [];
		} else if (extra !== undefined) {
			if (typeof extra !== 'object' || Array.isArray(extra)) {
				throw new NodeOperationError(ctx.getNode(), 'Body (JSON) must be an object', {
					itemIndex: i,
				});
			}
			body = deepMerge(body as IDataObject, extra as IDataObject);
		}
	}
	return { path, pathValues, rawPathValues, qs, headers, body };
}

/**
 * GET-merge-PUT: routes that replace a whole object reset every field the
 * request leaves out, so the current object is read and the changes merged in.
 */
async function mergedBody(
	ctx: IExecuteFunctions,
	operation: AdminOperation,
	request: BuiltRequest,
): Promise<IDataObject> {
	const merge = operation.merge!;
	const getPath = merge.get.path.replace(
		/\{([^}]+)\}/g,
		(_match, name: string) => request.pathValues[name] ?? '',
	);
	let current: IDataObject;
	if (merge.find) {
		// No single-object route: read the list and take the matching item
		const wanted = request.rawPathValues[merge.find.param];
		const items =
			merge.find.pagination === 'offset'
				? await bifrostApiRequestAllItems.call(
						ctx,
						'bifrostManagementApi',
						getPath,
						merge.find.itemsKey,
						{},
						undefined,
						{
							enterprise: operation.enterprise,
						},
					)
				: (((
						await bifrostApiRequest.call(ctx, 'bifrostManagementApi', 'GET', getPath, {
							enterprise: operation.enterprise,
						})
					)[merge.find.itemsKey] as IDataObject[] | undefined) ?? []);
		const found = items.find((item) => String(item[merge.find!.key]) === wanted);
		if (!found) {
			throw new NodeOperationError(
				ctx.getNode(),
				`No ${merge.find.key} "${wanted}" found to update`,
			);
		}
		current = found;
	} else {
		current = await bifrostApiRequest.call(
			ctx,
			'bifrostManagementApi',
			merge.get.method as IHttpRequestMethods,
			getPath,
			{ enterprise: operation.enterprise },
		);
	}
	if (merge.unwrap && current[merge.unwrap] && typeof current[merge.unwrap] === 'object') {
		current = current[merge.unwrap] as IDataObject;
	}
	const base: IDataObject = {};
	for (const key of merge.pick)
		if (current[key] !== undefined && current[key] !== null) base[key] = current[key];
	return deepMerge(base, (request.body as IDataObject | undefined) ?? {});
}

export async function executeAdminOperation(
	ctx: IExecuteFunctions,
	i: number,
	resource: string,
	operationValue: string,
): Promise<INodeExecutionData[]> {
	const operation = OPERATIONS[`${resource}:${operationValue}`];
	if (!operation) {
		throw new NodeOperationError(
			ctx.getNode(),
			`Unsupported operation "${operationValue}" for resource "${resource}"`,
			{
				itemIndex: i,
			},
		);
	}
	const request = buildRequest(ctx, operation, i);
	const method = operation.method as IHttpRequestMethods;
	const common = { headers: request.headers, enterprise: operation.enterprise };

	if (operation.list) {
		const returnAll = ctx.getNodeParameter('returnAll', i, false) as boolean;
		const limit = returnAll ? undefined : (ctx.getNodeParameter('limit', i, 50) as number);
		let items: IDataObject[];
		if (operation.list.pagination === 'offset') {
			items = await bifrostApiRequestAllItems.call(
				ctx,
				'bifrostManagementApi',
				request.path,
				operation.list.itemsKey,
				request.qs,
				limit,
				common,
			);
		} else if (operation.list.pagination === 'page') {
			items = [];
			const pageSize = Math.min(operation.list.limitMax ?? 100, 100);
			for (let page = 1; page <= 1000; page++) {
				// Same page size on every page, or page numbers would skip items
				const size = pageSize;
				const response = await bifrostApiRequest.call(
					ctx,
					'bifrostManagementApi',
					method,
					request.path,
					{
						...common,
						qs: { ...request.qs, page, limit: size },
					},
				);
				const pageItems =
					(response[operation.list.itemsKey] as IDataObject[] | null | undefined) ?? [];
				items.push(...pageItems);
				const totalPages = response.total_pages as number | undefined;
				if (
					pageItems.length < size ||
					response.has_more === false ||
					(totalPages !== undefined && page >= totalPages) ||
					(limit !== undefined && items.length >= limit)
				) {
					break;
				}
			}
		} else {
			const qs = { ...request.qs };
			if (operation.list.limitParam) {
				const max = operation.list.limitMax;
				if (limit !== undefined) qs.limit = max !== undefined ? Math.min(limit, max) : limit;
				else if (max !== undefined) qs.limit = max;
			}
			const response = await bifrostApiRequest.call(
				ctx,
				'bifrostManagementApi',
				method,
				request.path,
				{
					...common,
					qs,
				},
			);
			items = (response[operation.list.itemsKey] as IDataObject[] | null | undefined) ?? [];
		}
		if (limit !== undefined) items = items.slice(0, limit);
		return items.map((json) => ({ json }));
	}

	if (operation.response === 'binary') {
		const response = (await bifrostApiRequest.call(
			ctx,
			'bifrostManagementApi',
			method,
			request.path,
			{
				...common,
				qs: request.qs,
				encoding: 'arraybuffer',
				returnFullResponse: true,
			},
		)) as unknown as { body: Buffer; headers: Record<string, string> };
		const contentType = String(response.headers?.['content-type'] ?? 'application/octet-stream');
		const disposition = String(response.headers?.['content-disposition'] ?? '');
		const fileName =
			/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1] ??
			request.path.split('/').filter(Boolean).pop() ??
			'download';
		const binary = await ctx.helpers.prepareBinaryData(
			Buffer.from(response.body),
			decodeURIComponent(fileName),
			contentType.split(';')[0],
		);
		return [
			{ json: { fileName: binary.fileName, mimeType: binary.mimeType }, binary: { data: binary } },
		];
	}

	let body = request.body;
	if (operation.merge) body = await mergedBody(ctx, operation, request);

	const response = await bifrostApiRequest.call(ctx, 'bifrostManagementApi', method, request.path, {
		...common,
		qs: request.qs,
		body,
		encoding: operation.response === 'text' ? 'text' : undefined,
	});
	if (operation.response === 'text') {
		return [{ json: { data: response as unknown as string } }];
	}
	if (Array.isArray(response)) {
		return (response as IDataObject[]).map((json) => ({ json }));
	}
	if (
		operation.unwrap &&
		response[operation.unwrap] &&
		typeof response[operation.unwrap] === 'object'
	) {
		const inner = response[operation.unwrap];
		return Array.isArray(inner)
			? (inner as IDataObject[]).map((json) => ({ json }))
			: [{ json: inner as IDataObject }];
	}
	return [{ json: Object.keys(response).length > 0 ? response : { success: true } }];
}

/** Custom API call against any management route. */
export async function executeCustomCall(
	ctx: IExecuteFunctions,
	i: number,
): Promise<INodeExecutionData[]> {
	const method = ctx.getNodeParameter('method', i) as IHttpRequestMethods;
	let path = (ctx.getNodeParameter('path', i) as string).trim();
	if (!path.startsWith('/')) path = `/${path}`;
	const qs = (parseJsonParameter.call(
		ctx,
		ctx.getNodeParameter('query', i, '{}'),
		'Query Parameters (JSON)',
		i,
	) ?? {}) as IDataObject;
	const body =
		method === 'GET'
			? undefined
			: (parseJsonParameter.call(ctx, ctx.getNodeParameter('body', i, '{}'), 'Body (JSON)', i) as
					IDataObject | undefined);
	const response = await bifrostApiRequest.call(ctx, 'bifrostManagementApi', method, path, {
		qs,
		body,
	});
	return Array.isArray(response)
		? (response as IDataObject[]).map((json) => ({ json }))
		: [{ json: response }];
}
