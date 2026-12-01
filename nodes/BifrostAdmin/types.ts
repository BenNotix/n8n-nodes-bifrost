export type FieldKind = 'string' | 'number' | 'boolean' | 'json' | 'list' | 'dateTime' | 'options';

export interface AdminField {
	/** Name in the Bifrost API */
	api: string;
	/** n8n parameter name */
	field: string;
	in: 'path' | 'query' | 'header' | 'body';
	kind: FieldKind;
	/** Top-level parameter, or an entry of the operation's collection */
	top: boolean;
}

export interface AdminOperation {
	method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	path: string;
	summary: string;
	enterprise?: boolean;
	fields: AdminField[];
	collection?: string;
	body?: 'object' | 'array';
	list?: { itemsKey: string; pagination?: 'offset' | 'page' };
	unwrap?: string;
	response?: 'binary' | 'text';
	merge?: {
		get: { method: string; path: string };
		pick?: string[];
		unwrap?: string;
		only?: string[];
	};
}
