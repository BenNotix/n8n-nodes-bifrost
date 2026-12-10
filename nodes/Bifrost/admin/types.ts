export type FieldKind =
	| 'string'
	| 'number'
	| 'boolean'
	| 'json'
	| 'list'
	| 'dateTime'
	| 'options'
	/** Name/value pairs sent as one query parameter each, `api` being the prefix */
	| 'prefixMap';

export interface AdminField {
	/** Name in the Bifrost API */
	api: string;
	/** n8n parameter name */
	field: string;
	in: 'path' | 'query' | 'header' | 'body';
	kind: FieldKind;
	/** Top-level parameter, or an entry of the operation's collection */
	top: boolean;
	/** Array query parameter sent comma-separated */
	csv?: boolean;
}

export interface AdminOperation {
	method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	path: string;
	summary: string;
	enterprise?: boolean;
	fields: AdminField[];
	collection?: string;
	body?: 'object' | 'array';
	list?: {
		itemsKey: string;
		pagination?: 'offset' | 'page';
		/** The route takes a limit query parameter, capped at limitMax */
		limitParam?: boolean;
		limitMax?: number;
	};
	unwrap?: string;
	response?: 'binary' | 'text';
	merge?: {
		get: { method: string; path: string };
		/** Keys of the current object sent back with the changes */
		pick: string[];
		unwrap?: string;
		/** The source is a list: the item whose `key` equals the path parameter `param` */
		find?: { param: string; key: string; itemsKey: string; pagination?: 'offset' | 'page' };
	};
}
