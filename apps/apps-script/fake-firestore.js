// Shared by the Apps Script tests that talk to Firestore through its REST API.
const BASE = 'https://firestore.googleapis.com/v1/projects/cvtc-apps/databases/(default)/documents';
const NAME_PREFIX = 'projects/cvtc-apps/databases/(default)/documents/';

// A small in-memory Firestore REST API: get, runQuery (EQUAL, LESS_THAN, GREATER_THAN, orderBy) and commit.
export function fakeFirestore() {
	const docs = new Map();
	let clock = 0;
	const stamp = () => `2027-01-01T00:00:00.${String(clock += 1).padStart(6, '0')}Z`;
	const plain = (value) => {
		if (!value || 'nullValue' in value) return null;
		if ('timestampValue' in value) return Date.parse(value.timestampValue);
		return value.stringValue ?? value.booleanValue ?? Number(value.integerValue ?? value.doubleValue);
	};
	const response = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
	return {
		docs,
		data: (path) => docs.get(path)?.fields,
		put: (path, fields) => docs.set(path, { name: NAME_PREFIX + path, fields, updateTime: stamp() }),
		fetch(url, options = {}) {
			if (url.endsWith(':commit')) {
				const { writes } = JSON.parse(options.payload);
				for (const write of writes) {
					const path = (write.delete ?? write.update.name).slice(NAME_PREFIX.length);
					const current = docs.get(path);
					if (write.currentDocument?.exists === false && current) return response(409, { error: { status: 'ALREADY_EXISTS' } });
					if (write.currentDocument?.exists === true && !current) return response(404, { error: { status: 'NOT_FOUND' } });
					if (write.currentDocument?.updateTime && current?.updateTime !== write.currentDocument.updateTime) {
						return response(400, { error: { status: 'FAILED_PRECONDITION' } });
					}
				}
				for (const write of writes) {
					if (write.delete) {
						docs.delete(write.delete.slice(NAME_PREFIX.length));
						continue;
					}
					const path = write.update.name.slice(NAME_PREFIX.length);
					const fields = write.updateMask ? { ...docs.get(path)?.fields, ...write.update.fields } : write.update.fields;
					docs.set(path, { name: write.update.name, fields, updateTime: stamp() });
				}
				return response(200, {});
			}
			if (url.endsWith(':runQuery')) {
				const parent = url.slice(BASE.length, -':runQuery'.length).replace(/^\//, '');
				const { structuredQuery: q } = JSON.parse(options.payload);
				const prefix = `${parent ? `${parent}/` : ''}${q.from[0].collectionId}/`;
				const filters = q.where ? (q.where.compositeFilter?.filters ?? [q.where]).map((filter) => filter.fieldFilter) : [];
				let found = [...docs.entries()].filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
					.map(([, doc]) => doc)
					.filter((doc) => filters.every(({ field, op, value }) => {
						const actual = plain(doc.fields[field.fieldPath]);
						const wanted = plain(value);
						if (actual === null || actual === undefined) return false;
						return op === 'EQUAL' ? actual === wanted : op === 'LESS_THAN' ? actual < wanted : actual > wanted;
					}));
				if (q.orderBy) found = found.sort((a, b) => plain(a.fields[q.orderBy[0].field.fieldPath]) - plain(b.fields[q.orderBy[0].field.fieldPath]));
				return response(200, found.map((document) => ({ document })));
			}
			const doc = docs.get(url.slice(BASE.length + 1));
			return doc ? response(200, doc) : response(404, {});
		},
	};
}
