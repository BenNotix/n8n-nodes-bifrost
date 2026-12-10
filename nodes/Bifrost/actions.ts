import type {
	IBinaryData,
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	INodeExecutionData,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import type { BifrostRequestHeaderOptions, MultipartField } from '../shared/GenericFunctions';
import { listAllModels } from '../shared/models';
import {
	bifrostApiRequest,
	buildBifrostHeaders,
	buildMultipart,
	encodePathSegment,
	parseJsonParameter,
	splitList,
} from '../shared/GenericFunctions';

type Ctx = IExecuteFunctions;
type JsonValue = IDataObject[string];

interface FullResponse {
	body: Buffer | IDataObject | string;
	headers: Record<string, string>;
	statusCode: number;
}

function param<T = unknown>(ctx: Ctx, name: string, i: number, fallback?: unknown): T {
	return ctx.getNodeParameter(name, i, fallback) as T;
}

function model(ctx: Ctx, i: number): string {
	return ctx.getNodeParameter('model', i, '', { extractValue: true }) as string;
}

function bifrostHeaders(ctx: Ctx, i: number): Record<string, string> {
	return buildBifrostHeaders(param<BifrostRequestHeaderOptions>(ctx, 'bifrostOptions', i, {}));
}

/** Copies scalar options into the body, turning the shared helper options into Bifrost fields. */
function applyOptions(ctx: Ctx, i: number, body: IDataObject, options: IDataObject): IDataObject {
	const { additionalBody, fallbacks, ...rest } = options;
	for (const [key, value] of Object.entries(rest)) {
		if (value !== undefined && value !== '') body[key] = value;
	}
	const fallbackList = splitList(fallbacks);
	if (fallbackList.length > 0) body.fallbacks = fallbackList;
	const extra = parseJsonParameter.call(ctx, additionalBody, 'Additional Body Fields (JSON)', i);
	if (extra !== undefined) {
		if (typeof extra !== 'object' || Array.isArray(extra)) {
			throw new NodeOperationError(
				ctx.getNode(),
				'Additional Body Fields (JSON) must be an object',
				{
					itemIndex: i,
				},
			);
		}
		Object.assign(body, extra);
	}
	return body;
}

function jsonParam(ctx: Ctx, i: number, name: string, label: string): JsonValue {
	return parseJsonParameter.call(ctx, param(ctx, name, i), label, i) as JsonValue;
}

async function binaryInput(
	ctx: Ctx,
	i: number,
	propertyName: string,
): Promise<{ data: Buffer; meta: IBinaryData }> {
	const meta = ctx.helpers.assertBinaryData(i, propertyName);
	const data = await ctx.helpers.getBinaryDataBuffer(i, propertyName);
	return { data, meta };
}

function fileField(field: string, input: { data: Buffer; meta: IBinaryData }): MultipartField {
	return {
		field,
		filename: withExtension(input.meta.fileName ?? 'file', input.meta.mimeType),
		contentType: input.meta.mimeType ?? 'application/octet-stream',
		data: input.data,
	};
}

/** Scalar form fields from an object (arrays become comma lists, objects JSON). */
function formFields(values: IDataObject): MultipartField[] {
	const fields: MultipartField[] = [];
	for (const [field, value] of Object.entries(values)) {
		if (value === undefined || value === null || value === '') continue;
		if (Array.isArray(value)) {
			for (const entry of value) fields.push({ field, value: String(entry) });
		} else if (typeof value === 'object') {
			fields.push({ field, value: JSON.stringify(value) });
		} else {
			fields.push({ field, value: String(value) });
		}
	}
	return fields;
}

async function multipartRequest(
	ctx: Ctx,
	i: number,
	endpoint: string,
	fields: MultipartField[],
	headers: Record<string, string> = {},
	qs?: IDataObject,
): Promise<IDataObject> {
	const { body, contentType } = buildMultipart(fields);
	return await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', endpoint, {
		body,
		qs,
		headers: { ...headers, 'Content-Type': contentType },
	});
}

const EXTENSIONS: Record<string, string> = {
	'application/json': 'json',
	'application/jsonl': 'jsonl',
	'application/x-ndjson': 'jsonl',
	'application/pdf': 'pdf',
	'application/zip': 'zip',
	'audio/aac': 'aac',
	'audio/flac': 'flac',
	'audio/mpeg': 'mp3',
	'audio/mp3': 'mp3',
	'audio/ogg': 'ogg',
	'audio/opus': 'opus',
	'audio/pcm': 'pcm',
	'audio/wav': 'wav',
	'audio/x-wav': 'wav',
	'audio/webm': 'webm',
	'image/jpeg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp',
	'image/gif': 'gif',
	'text/csv': 'csv',
	'text/plain': 'txt',
	'video/mp4': 'mp4',
	'video/quicktime': 'mov',
	'video/webm': 'webm',
};

/** File name with an extension matching the MIME type when the given name has none. */
function withExtension(name: string, mimeType: string | undefined): string {
	if (/\.[A-Za-z0-9]{1,5}$/.test(name)) return name;
	const extension = mimeType ? EXTENSIONS[mimeType.split(';')[0].trim().toLowerCase()] : undefined;
	return extension ? `${name}.${extension}` : name;
}

function fileNameFromDisposition(disposition: string): string | undefined {
	const encoded = /filename\*=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1];
	if (encoded) {
		try {
			return decodeURIComponent(encoded);
		} catch {
			return encoded;
		}
	}
	return /filename="?([^";]+)"?/i.exec(disposition)?.[1];
}

async function downloadBinary(
	ctx: Ctx,
	endpoint: string,
	qs: IDataObject,
	fileName: string,
	outputProperty: string,
	headers: Record<string, string> = {},
	method: IHttpRequestMethods = 'GET',
	body?: IDataObject,
	speech = false,
): Promise<INodeExecutionData> {
	const response = (await bifrostApiRequest.call(ctx, 'bifrostApi', method, endpoint, {
		qs,
		headers,
		body,
		encoding: 'arraybuffer',
		returnFullResponse: true,
	})) as unknown as FullResponse;
	const buffer = Buffer.isBuffer(response.body)
		? response.body
		: Buffer.from(response.body as unknown as ArrayBuffer);
	const contentType = String(response.headers?.['content-type'] ?? 'application/octet-stream');
	const mimeType = contentType.split(';')[0].trim();
	if (speech && mimeType === 'application/json') {
		// Some speech providers answer with JSON: base64 audio plus alignments
		const json = JSON.parse(buffer.toString('utf8')) as IDataObject;
		const base64 = (json.audio_base64 ?? json.audio) as string | undefined;
		const rest = { ...json };
		delete rest.audio_base64;
		delete rest.audio;
		if (typeof base64 === 'string' && base64 !== '') {
			const binary = await ctx.helpers.prepareBinaryData(Buffer.from(base64, 'base64'), fileName);
			return { json: rest, binary: { [outputProperty]: binary } };
		}
		return { json };
	}
	const named = fileNameFromDisposition(String(response.headers?.['content-disposition'] ?? ''));
	const binary = await ctx.helpers.prepareBinaryData(
		buffer,
		withExtension(named ?? fileName, mimeType),
		mimeType,
	);
	return {
		json: { fileName: binary.fileName, mimeType: binary.mimeType, fileSize: binary.fileSize },
		binary: { [outputProperty]: binary },
	};
}

/** Turns b64_json images into binary properties, keeping the rest of the response as JSON. */
async function imagesToBinary(
	ctx: Ctx,
	response: IDataObject,
	outputProperty: string,
	format: string,
): Promise<INodeExecutionData> {
	const data = (response.data as IDataObject[] | undefined) ?? [];
	const binary: Record<string, IBinaryData> = {};
	const images: IDataObject[] = [];
	let index = 0;
	for (const image of data) {
		const { b64_json: b64, ...rest } = image;
		if (typeof b64 === 'string' && b64 !== '') {
			const key = index === 0 ? outputProperty : `${outputProperty}_${index}`;
			binary[key] = await ctx.helpers.prepareBinaryData(
				Buffer.from(b64, 'base64'),
				`image_${index}.${format}`,
				`image/${format === 'jpg' ? 'jpeg' : format}`,
			);
			rest.binaryProperty = key;
			index++;
		}
		images.push(rest);
	}
	const json: IDataObject = { ...response, data: images };
	return Object.keys(binary).length > 0 ? { json, binary } : { json };
}

function providerQs(provider: string | undefined): IDataObject {
	return provider ? { provider } : {};
}

function providerHeaders(provider: string | undefined): Record<string, string> {
	return provider ? { 'x-model-provider': provider } : {};
}

function asItems(response: IDataObject, key: string): INodeExecutionData[] {
	const list = response[key];
	if (Array.isArray(list)) {
		return (list as IDataObject[]).map((entry) => ({ json: entry }));
	}
	return [{ json: response }];
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

async function chat(ctx: Ctx, i: number): Promise<INodeExecutionData[]> {
	let messages: JsonValue;
	if (param(ctx, 'messagesInput', i) === 'json') {
		messages = jsonParam(ctx, i, 'messagesJson', 'Messages (JSON)');
	} else {
		messages = (param<{ message?: IDataObject[] }>(ctx, 'messages', i, {}).message ?? []).map(
			(message) => ({ role: message.role, content: message.content }),
		);
	}
	if (!Array.isArray(messages) || messages.length === 0) {
		throw new NodeOperationError(ctx.getNode(), 'At least one message is required', {
			itemIndex: i,
		});
	}
	const { responseFormat, jsonSchema, reasoningEffort, tools, stop, ...options } =
		param<IDataObject>(ctx, 'options', i, {});
	const body: IDataObject = { model: model(ctx, i), messages, stream: false };
	applyOptions(ctx, i, body, options);
	if (reasoningEffort !== undefined) body.reasoning = { effort: reasoningEffort };
	if (responseFormat === 'json_object') {
		body.response_format = { type: 'json_object' };
	} else if (responseFormat === 'json_schema') {
		const schema = parseJsonParameter.call(ctx, jsonSchema, 'JSON Schema', i) as JsonValue;
		body.response_format = {
			type: 'json_schema',
			json_schema: { name: 'response', strict: true, schema },
		};
	}
	const toolList = parseJsonParameter.call(ctx, tools, 'Tools (JSON)', i);
	if (Array.isArray(toolList) && toolList.length > 0) body.tools = toolList;
	else {
		delete body.tool_choice;
		delete body.parallel_tool_calls;
	}
	const stopList = splitList(stop);
	if (stopList.length > 0) body.stop = stopList;
	const response = await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/chat/completions', {
		body,
		headers: bifrostHeaders(ctx, i),
	});
	return [{ json: response }];
}

function responsesInput(ctx: Ctx, i: number): JsonValue {
	return param(ctx, 'inputType', i) === 'json'
		? jsonParam(ctx, i, 'inputJson', 'Input (JSON)')
		: param<string>(ctx, 'input', i);
}

async function response(ctx: Ctx, i: number, operation: string): Promise<INodeExecutionData[]> {
	if (['create', 'compact', 'countTokens'].includes(operation)) {
		const { reasoningEffort, tools, ...options } = param<IDataObject>(ctx, 'options', i, {});
		const input = responsesInput(ctx, i);
		const body: IDataObject = { model: model(ctx, i) };
		if (operation === 'countTokens') {
			body.messages =
				typeof input === 'string' ? [{ type: 'message', role: 'user', content: input }] : input;
		} else {
			body.input = input;
		}
		if (operation === 'create') body.stream = false;
		applyOptions(ctx, i, body, options);
		if (reasoningEffort !== undefined) body.reasoning = { effort: reasoningEffort };
		const toolList = parseJsonParameter.call(ctx, tools, 'Tools (JSON)', i);
		if (Array.isArray(toolList) && toolList.length > 0) body.tools = toolList;
		let path = '/v1/responses';
		if (operation === 'compact') path = '/v1/responses/compact';
		else if (operation === 'countTokens') path = '/v1/responses/input_tokens';
		const result = await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', path, {
			body,
			headers: bifrostHeaders(ctx, i),
		});
		return [{ json: result }];
	}
	const id = encodePathSegment(param<string>(ctx, 'responseId', i));
	const qs = providerQs(param<string>(ctx, 'providerFilter', i, ''));
	switch (operation) {
		case 'get':
			return [
				{
					json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'GET', `/v1/responses/${id}`, {
						qs,
					}),
				},
			];
		case 'delete':
			return [
				{
					json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'DELETE', `/v1/responses/${id}`, {
						qs,
					}),
				},
			];
		case 'cancel':
			return [
				{
					json: await bifrostApiRequest.call(
						ctx,
						'bifrostApi',
						'POST',
						`/v1/responses/${id}/cancel`,
						{ qs },
					),
				},
			];
		case 'listInputItems': {
			const result = await bifrostApiRequest.call(
				ctx,
				'bifrostApi',
				'GET',
				`/v1/responses/${id}/input_items`,
				{
					qs: { ...qs, limit: param<number>(ctx, 'limit', i, 50) },
				},
			);
			return asItems(result, 'data');
		}
	}
	return unsupported(ctx, i, 'response', operation);
}

async function text(ctx: Ctx, i: number): Promise<INodeExecutionData[]> {
	const { stop, ...options } = param<IDataObject>(ctx, 'options', i, {});
	const body: IDataObject = {
		model: model(ctx, i),
		prompt: param<string>(ctx, 'prompt', i),
		stream: false,
	};
	applyOptions(ctx, i, body, options);
	const stopList = splitList(stop);
	if (stopList.length > 0) body.stop = stopList;
	return [
		{
			json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/completions', {
				body,
				headers: bifrostHeaders(ctx, i),
			}),
		},
	];
}

async function embedding(ctx: Ctx, i: number): Promise<INodeExecutionData[]> {
	const inputType = param<string>(ctx, 'inputType', i);
	let input: JsonValue;
	if (inputType === 'json') input = jsonParam(ctx, i, 'inputJson', 'Input (JSON)');
	else if (inputType === 'lines')
		input = param<string>(ctx, 'input', i)
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean);
	else input = param<string>(ctx, 'input', i);
	const body: IDataObject = { model: model(ctx, i), input };
	applyOptions(ctx, i, body, param<IDataObject>(ctx, 'options', i, {}));
	return [
		{
			json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/embeddings', {
				body,
				headers: bifrostHeaders(ctx, i),
			}),
		},
	];
}

async function rerank(ctx: Ctx, i: number): Promise<INodeExecutionData[]> {
	let documents: JsonValue;
	if (param(ctx, 'documentsInput', i) === 'json') {
		documents = jsonParam(ctx, i, 'documentsJson', 'Documents (JSON)');
	} else {
		documents = param<string>(ctx, 'documents', i)
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean);
	}
	if (Array.isArray(documents)) {
		documents = (documents as JsonValue[]).map((document) =>
			typeof document === 'string' ? { text: document } : document,
		) as IDataObject[];
	}
	const body: IDataObject = {
		model: model(ctx, i),
		query: param<string>(ctx, 'query', i),
		documents,
	};
	applyOptions(ctx, i, body, param<IDataObject>(ctx, 'options', i, {}));
	return [
		{
			json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/rerank', {
				body,
				headers: bifrostHeaders(ctx, i),
			}),
		},
	];
}

async function image(ctx: Ctx, i: number, operation: string): Promise<INodeExecutionData[]> {
	const { maskBinaryPropertyName, additionalBody, ...options } = param<IDataObject>(
		ctx,
		'options',
		i,
		{},
	);
	const output = param<string>(ctx, 'outputBinaryPropertyName', i, 'data');
	const format = (options.output_format as string | undefined) ?? 'png';
	const headers = bifrostHeaders(ctx, i);
	let result: IDataObject;
	if (operation === 'generate') {
		const body: IDataObject = { model: model(ctx, i), prompt: param<string>(ctx, 'prompt', i) };
		applyOptions(ctx, i, body, { ...options, additionalBody });
		result = await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/images/generations', {
			body,
			headers,
		});
	} else {
		const imageInput = await binaryInput(ctx, i, param<string>(ctx, 'binaryPropertyName', i));
		const fields: MultipartField[] = [{ field: 'model', value: model(ctx, i) }];
		if (operation === 'edit')
			fields.push({ field: 'prompt', value: param<string>(ctx, 'prompt', i) });
		fields.push(fileField('image', imageInput));
		if (operation === 'edit' && maskBinaryPropertyName) {
			fields.push(fileField('mask', await binaryInput(ctx, i, maskBinaryPropertyName as string)));
		}
		const extra = (parseJsonParameter.call(
			ctx,
			additionalBody,
			'Additional Body Fields (JSON)',
			i,
		) ?? {}) as IDataObject;
		fields.push(...formFields({ ...options, ...extra }));
		result = await multipartRequest(
			ctx,
			i,
			operation === 'edit' ? '/v1/images/edits' : '/v1/images/variations',
			fields,
			headers,
		);
	}
	return [await imagesToBinary(ctx, result, output, format)];
}

async function audio(ctx: Ctx, i: number, operation: string): Promise<INodeExecutionData[]> {
	const headers = bifrostHeaders(ctx, i);
	if (operation === 'speech') {
		const options = param<IDataObject>(ctx, 'options', i, {});
		const body: IDataObject = {
			model: model(ctx, i),
			input: param<string>(ctx, 'input', i),
			voice: param<string>(ctx, 'voice', i),
		};
		applyOptions(ctx, i, body, options);
		const format = (body.response_format as string | undefined) ?? 'mp3';
		return [
			await downloadBinary(
				ctx,
				'/v1/audio/speech',
				{},
				`speech.${format}`,
				param<string>(ctx, 'outputBinaryPropertyName', i, 'data'),
				headers,
				'POST',
				body,
				true,
			),
		];
	}
	const { additionalBody, fallbacks, ...options } = param<IDataObject>(
		ctx,
		'transcribeOptions',
		i,
		{},
	);
	const input = await binaryInput(ctx, i, param<string>(ctx, 'binaryPropertyName', i));
	const extra = (parseJsonParameter.call(ctx, additionalBody, 'Additional Body Fields (JSON)', i) ??
		{}) as IDataObject;
	const fields: MultipartField[] = [
		{ field: 'model', value: model(ctx, i) },
		fileField('file', input),
		...formFields({ ...options, fallbacks: splitList(fallbacks), ...extra }),
	];
	const result = await multipartRequest(ctx, i, '/v1/audio/transcriptions', fields, headers);
	return [{ json: result }];
}

async function ocr(ctx: Ctx, i: number): Promise<INodeExecutionData[]> {
	const type = param<string>(ctx, 'documentType', i);
	let url: string;
	if (param(ctx, 'source', i) === 'url') {
		url = param<string>(ctx, 'url', i);
	} else {
		const input = await binaryInput(ctx, i, param<string>(ctx, 'binaryPropertyName', i));
		url = `data:${input.meta.mimeType ?? 'application/pdf'};base64,${input.data.toString('base64')}`;
	}
	const { pages, ...options } = param<IDataObject>(ctx, 'options', i, {});
	const body: IDataObject = { model: model(ctx, i), document: { type, [type]: url } };
	applyOptions(ctx, i, body, options);
	const pageList = splitList(pages)
		.map(Number)
		.filter((page) => Number.isInteger(page));
	if (pageList.length > 0) body.pages = pageList;
	return [
		{
			json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/ocr', {
				body,
				headers: bifrostHeaders(ctx, i),
			}),
		},
	];
}

async function video(ctx: Ctx, i: number, operation: string): Promise<INodeExecutionData[]> {
	const videoId = () => encodePathSegment(param<string>(ctx, 'videoId', i));
	switch (operation) {
		case 'generate': {
			const body: IDataObject = { model: model(ctx, i), prompt: param<string>(ctx, 'prompt', i) };
			applyOptions(ctx, i, body, param<IDataObject>(ctx, 'options', i, {}));
			return [
				{ json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/videos', { body }) },
			];
		}
		case 'edit': {
			const source = param<string>(ctx, 'sourceVideo', i).trim();
			const body: IDataObject = {
				model: model(ctx, i),
				video: /^https?:\/\//i.test(source) ? { url: source } : { id: source },
			};
			const prompt = param<string>(ctx, 'editPrompt', i, '');
			if (prompt) body.prompt = prompt;
			applyOptions(ctx, i, body, param<IDataObject>(ctx, 'options', i, {}));
			return [
				{
					json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/videos/edits', {
						body,
					}),
				},
			];
		}
		case 'remix':
			return [
				{
					json: await bifrostApiRequest.call(
						ctx,
						'bifrostApi',
						'POST',
						`/v1/videos/${videoId()}/remix`,
						{
							body: { prompt: param<string>(ctx, 'prompt', i) },
						},
					),
				},
			];
		case 'get':
			return [
				{ json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'GET', `/v1/videos/${videoId()}`) },
			];
		case 'delete':
			return [
				{
					json: await bifrostApiRequest.call(
						ctx,
						'bifrostApi',
						'DELETE',
						`/v1/videos/${videoId()}`,
					),
				},
			];
		case 'download': {
			const variant = param<string>(ctx, 'variant', i, 'video');
			return [
				await downloadBinary(
					ctx,
					`/v1/videos/${videoId()}/content`,
					{ variant },
					variant,
					param<string>(ctx, 'outputBinaryPropertyName', i, 'data'),
				),
			];
		}
		case 'list': {
			const qs: IDataObject = {
				provider: param<string>(ctx, 'provider', i),
				...param<IDataObject>(ctx, 'listOptions', i, {}),
			};
			return await cursorList(ctx, i, '/v1/videos', qs);
		}
	}
	return unsupported(ctx, i, 'video', operation);
}

const CURSOR_PAGE_SIZE = 100;

/**
 * Provider lists (files, batches, containers, videos) page with an `after`
 * cursor: follow it until Return All is satisfied or the limit is reached.
 */
async function cursorList(
	ctx: Ctx,
	i: number,
	endpoint: string,
	qs: IDataObject,
	headers?: Record<string, string>,
): Promise<INodeExecutionData[]> {
	const returnAll = param<boolean>(ctx, 'returnAll', i, false);
	const wanted = returnAll ? Number.POSITIVE_INFINITY : param<number>(ctx, 'limit', i, 50);
	const collected: IDataObject[] = [];
	let after: string | undefined;
	for (;;) {
		const pageQs: IDataObject = {
			...qs,
			limit: Math.min(CURSOR_PAGE_SIZE, wanted - collected.length),
		};
		if (after !== undefined) pageQs.after = after;
		const response = await bifrostApiRequest.call(ctx, 'bifrostApi', 'GET', endpoint, {
			qs: pageQs,
			...(headers ? { headers } : {}),
		});
		const page = response.data;
		if (!Array.isArray(page)) return [{ json: response }];
		collected.push(...(page as IDataObject[]));
		const last = page[page.length - 1] as IDataObject | undefined;
		const next = (response.last_id as string | undefined) ?? (last?.id as string | undefined);
		if (
			collected.length >= wanted ||
			page.length === 0 ||
			response.has_more !== true ||
			next === undefined ||
			next === after
		) {
			break;
		}
		after = next;
	}
	return collected.slice(0, wanted).map((entry) => ({ json: entry }));
}

async function file(ctx: Ctx, i: number, operation: string): Promise<INodeExecutionData[]> {
	const provider = param<string>(ctx, 'provider', i);
	const headers = providerHeaders(provider);
	const fileId = () => encodePathSegment(param<string>(ctx, 'fileId', i));
	switch (operation) {
		case 'upload': {
			const input = await binaryInput(ctx, i, param<string>(ctx, 'binaryPropertyName', i));
			const result = await multipartRequest(
				ctx,
				i,
				'/v1/files',
				[
					{ field: 'purpose', value: param<string>(ctx, 'purpose', i) },
					{ field: 'provider', value: provider },
					fileField('file', input),
				],
				headers,
				providerQs(provider),
			);
			return [{ json: result }];
		}
		case 'list': {
			const qs: IDataObject = {
				provider,
				'x-model-provider': provider,
				...param<IDataObject>(ctx, 'filters', i, {}),
			};
			return await cursorList(ctx, i, '/v1/files', qs, headers);
		}
		case 'get':
			return [
				{
					json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'GET', `/v1/files/${fileId()}`, {
						qs: providerQs(provider),
						headers,
					}),
				},
			];
		case 'delete':
			return [
				{
					json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'DELETE', `/v1/files/${fileId()}`, {
						qs: providerQs(provider),
						headers,
					}),
				},
			];
		case 'download':
			return [
				await downloadBinary(
					ctx,
					`/v1/files/${fileId()}/content`,
					providerQs(provider),
					param<string>(ctx, 'fileId', i),
					param<string>(ctx, 'outputBinaryPropertyName', i, 'data'),
					headers,
				),
			];
	}
	return unsupported(ctx, i, 'file', operation);
}

async function batch(ctx: Ctx, i: number, operation: string): Promise<INodeExecutionData[]> {
	if (operation === 'create') {
		const { metadata, ...options } = param<IDataObject>(ctx, 'options', i, {});
		const body: IDataObject = { model: model(ctx, i), endpoint: param<string>(ctx, 'endpoint', i) };
		if (param(ctx, 'requestsSource', i) === 'file') {
			body.input_file_id = param<string>(ctx, 'inputFileId', i);
		} else {
			body.requests = jsonParam(ctx, i, 'requestsJson', 'Requests (JSON)');
		}
		const metadataObject = parseJsonParameter.call(ctx, metadata, 'Metadata (JSON)', i);
		if (metadataObject && Object.keys(metadataObject as IDataObject).length > 0)
			body.metadata = metadataObject as IDataObject;
		applyOptions(ctx, i, body, options);
		return [
			{ json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/batches', { body }) },
		];
	}
	const provider = param<string>(ctx, 'provider', i);
	const qs = providerQs(provider);
	const headers = providerHeaders(provider);
	if (operation === 'list') {
		return await cursorList(ctx, i, '/v1/batches', qs, headers);
	}
	const id = encodePathSegment(param<string>(ctx, 'batchId', i));
	switch (operation) {
		case 'get':
			return [
				{
					json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'GET', `/v1/batches/${id}`, {
						qs,
						headers,
					}),
				},
			];
		case 'cancel':
			return [
				{
					json: await bifrostApiRequest.call(
						ctx,
						'bifrostApi',
						'POST',
						`/v1/batches/${id}/cancel`,
						{ qs, headers },
					),
				},
			];
		case 'getResults': {
			const result = await bifrostApiRequest.call(
				ctx,
				'bifrostApi',
				'GET',
				`/v1/batches/${id}/results`,
				{ qs, headers },
			);
			return asItems(result, 'results');
		}
	}
	return unsupported(ctx, i, 'batch', operation);
}

async function container(ctx: Ctx, i: number, operation: string): Promise<INodeExecutionData[]> {
	const provider = param<string>(ctx, 'provider', i);
	const qs = providerQs(provider);
	const headers = providerHeaders(provider);
	const containerId = () => encodePathSegment(param<string>(ctx, 'containerId', i));
	const fileId = () => encodePathSegment(param<string>(ctx, 'fileId', i));
	switch (operation) {
		case 'create': {
			const {
				expiresAfterMinutes,
				file_ids: fileIds,
				...options
			} = param<IDataObject>(ctx, 'options', i, {});
			const body: IDataObject = { provider, name: param<string>(ctx, 'name', i) };
			if (expiresAfterMinutes !== undefined)
				body.expires_after = { anchor: 'last_active_at', minutes: expiresAfterMinutes };
			const ids = splitList(fileIds);
			if (ids.length > 0) body.file_ids = ids;
			applyOptions(ctx, i, body, options);
			return [
				{
					json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/containers', {
						body,
						headers,
					}),
				},
			];
		}
		case 'list':
			return await cursorList(ctx, i, '/v1/containers', qs, headers);
		case 'get':
			return [
				{
					json: await bifrostApiRequest.call(
						ctx,
						'bifrostApi',
						'GET',
						`/v1/containers/${containerId()}`,
						{ qs, headers },
					),
				},
			];
		case 'delete':
			return [
				{
					json: await bifrostApiRequest.call(
						ctx,
						'bifrostApi',
						'DELETE',
						`/v1/containers/${containerId()}`,
						{ qs, headers },
					),
				},
			];
		case 'createFile': {
			const input = await binaryInput(ctx, i, param<string>(ctx, 'binaryPropertyName', i));
			return [
				{
					json: await multipartRequest(
						ctx,
						i,
						`/v1/containers/${containerId()}/files`,
						[fileField('file', input)],
						headers,
						qs,
					),
				},
			];
		}
		case 'listFiles':
			return await cursorList(ctx, i, `/v1/containers/${containerId()}/files`, qs, headers);
		case 'getFile':
			return [
				{
					json: await bifrostApiRequest.call(
						ctx,
						'bifrostApi',
						'GET',
						`/v1/containers/${containerId()}/files/${fileId()}`,
						{
							qs,
							headers,
						},
					),
				},
			];
		case 'deleteFile':
			return [
				{
					json: await bifrostApiRequest.call(
						ctx,
						'bifrostApi',
						'DELETE',
						`/v1/containers/${containerId()}/files/${fileId()}`,
						{
							qs,
							headers,
						},
					),
				},
			];
		case 'downloadFile':
			return [
				await downloadBinary(
					ctx,
					`/v1/containers/${containerId()}/files/${fileId()}/content`,
					qs,
					param<string>(ctx, 'fileId', i),
					param<string>(ctx, 'outputBinaryPropertyName', i, 'data'),
					headers,
				),
			];
	}
	return unsupported(ctx, i, 'container', operation);
}

async function asyncJob(ctx: Ctx, i: number, operation: string): Promise<INodeExecutionData[]> {
	if (operation === 'get') {
		const type = param<string>(ctx, 'jobType', i);
		const id = encodePathSegment(param<string>(ctx, 'jobId', i));
		return [
			{ json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'GET', `/v1/async/${type}/${id}`) },
		];
	}
	const type = param<string>(ctx, 'requestType', i);
	const body = jsonParam(ctx, i, 'requestBody', 'Request Body (JSON)');
	if (body === undefined || typeof body !== 'object' || Array.isArray(body)) {
		throw new NodeOperationError(ctx.getNode(), 'Request Body (JSON) must be an object', {
			itemIndex: i,
		});
	}
	const options = param<IDataObject>(ctx, 'options', i, {});
	const headers = bifrostHeaders(ctx, i);
	if (options.webhook) headers['x-bf-async-webhook'] = String(options.webhook);
	if (options.resultTtl !== undefined)
		headers['x-bf-async-job-result-ttl'] = String(options.resultTtl);
	return [
		{
			json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', `/v1/async/${type}`, {
				body: { ...(body as IDataObject), stream: false },
				headers,
			}),
		},
	];
}

async function modelResource(
	ctx: Ctx,
	i: number,
	operation: string,
): Promise<INodeExecutionData[]> {
	const filters = param<IDataObject>(ctx, 'filters', i, {});
	const models = await listAllModels.call(ctx, filters);
	if (operation === 'get') {
		const id = param<string>(ctx, 'modelId', i).trim();
		const found = models.find((entry) => entry.id === id || entry.canonical_slug === id);
		if (!found) {
			throw new NodeOperationError(
				ctx.getNode(),
				`Model "${id}" is not available on this gateway`,
				{
					itemIndex: i,
					description: 'List the models to see the IDs this virtual key can use',
				},
			);
		}
		return [{ json: found }];
	}
	const limited = param<boolean>(ctx, 'returnAll', i, true)
		? models
		: models.slice(0, param<number>(ctx, 'limit', i, 50));
	return limited.map((entry) => ({ json: entry }));
}

async function mcpTool(ctx: Ctx, i: number): Promise<INodeExecutionData[]> {
	const format = param<string>(ctx, 'format', i, 'chat');
	const name = param<string>(ctx, 'toolName', i).trim();
	const args = jsonParam(ctx, i, 'arguments', 'Arguments (JSON)') ?? {};
	const argumentsText = typeof args === 'string' ? args : JSON.stringify(args);
	const callId = param<string>(ctx, 'callId', i, '') || `call_n8n_${Date.now().toString(36)}`;
	const body: IDataObject =
		format === 'responses'
			? { type: 'function_call', call_id: callId, name, arguments: argumentsText }
			: { id: callId, type: 'function', function: { name, arguments: argumentsText } };
	return [
		{
			json: await bifrostApiRequest.call(ctx, 'bifrostApi', 'POST', '/v1/mcp/tool/execute', {
				qs: { format },
				body,
			}),
		},
	];
}

async function custom(ctx: Ctx, i: number): Promise<INodeExecutionData[]> {
	const method = param<IHttpRequestMethods>(ctx, 'method', i);
	let path = param<string>(ctx, 'path', i).trim();
	if (!path.startsWith('/') && !/^https?:\/\//i.test(path)) path = `/${path}`;
	const qs = (jsonParam(ctx, i, 'query', 'Query Parameters (JSON)') ?? {}) as IDataObject;
	const headers = (jsonParam(ctx, i, 'headers', 'Headers (JSON)') ?? {}) as Record<string, string>;
	let body: IDataObject | undefined;
	if (method !== 'GET') {
		body = jsonParam(ctx, i, 'body', 'Body (JSON)') as IDataObject | undefined;
		if (body !== undefined && Object.keys(body).length === 0 && method === 'DELETE')
			body = undefined;
	}
	const format = param<string>(ctx, 'responseFormat', i);
	if (format === 'file') {
		return [
			await downloadBinary(
				ctx,
				path,
				qs,
				'response',
				param<string>(ctx, 'outputBinaryPropertyName', i, 'data'),
				headers,
				method,
				body,
			),
		];
	}
	const result = await bifrostApiRequest.call(ctx, 'bifrostApi', method, path, {
		qs,
		headers,
		body,
		encoding: format === 'text' ? 'text' : undefined,
	});
	if (format === 'text') return [{ json: { data: result as unknown as string } }];
	return Array.isArray(result)
		? (result as IDataObject[]).map((entry) => ({ json: entry }))
		: [{ json: result }];
}

function unsupported(ctx: Ctx, i: number, resource: string, operation: string): never {
	throw new NodeOperationError(
		ctx.getNode(),
		`Unsupported operation "${operation}" for resource "${resource}"`,
		{
			itemIndex: i,
		},
	);
}

export async function runOperation(
	ctx: Ctx,
	i: number,
	resource: string,
	operation: string,
): Promise<INodeExecutionData[]> {
	switch (resource) {
		case 'chat':
			return await chat(ctx, i);
		case 'response':
			return await response(ctx, i, operation);
		case 'text':
			return await text(ctx, i);
		case 'embedding':
			return await embedding(ctx, i);
		case 'rerank':
			return await rerank(ctx, i);
		case 'image':
			return await image(ctx, i, operation);
		case 'audio':
			return await audio(ctx, i, operation);
		case 'ocr':
			return await ocr(ctx, i);
		case 'video':
			return await video(ctx, i, operation);
		case 'file':
			return await file(ctx, i, operation);
		case 'batch':
			return await batch(ctx, i, operation);
		case 'container':
			return await container(ctx, i, operation);
		case 'asyncJob':
			return await asyncJob(ctx, i, operation);
		case 'model':
			return await modelResource(ctx, i, operation);
		case 'mcpTool':
			return await mcpTool(ctx, i);
		case 'custom':
			return await custom(ctx, i);
	}
	return unsupported(ctx, i, resource, operation);
}
