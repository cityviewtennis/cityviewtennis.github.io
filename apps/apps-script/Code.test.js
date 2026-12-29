import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadAppsScript } from './load-apps-script.js';
import { createContext } from 'node:vm';
import test from 'node:test';


function setup({ properties = {}, user = {}, status = 200, failFolder = false } = {}) {
	const now = Math.floor(Date.now() / 1000);
	const claims = {
		aud: 'test-project',
		iss: 'https://securetoken.google.com/test-project',
		sub: 'user-1',
		auth_time: now - 60,
		exp: now + 3600,
	};
	const config = {
		FIREBASE_API_KEY: 'test-key',
		FIREBASE_PROJECT_ID: 'test-project',
		SPREADSHEET_ID: 'test-sheet',
		DRIVE_FOLDER_ID: 'test-folder',
		...properties,
	};
	let reads = 0;
	let lookups = 0;
	const cache = new Map();
	const context = createContext({
		console: { error() {} },
		PropertiesService: { getScriptProperties: () => ({ getProperty: (key) => config[key] }) },
		UrlFetchApp: {
			fetch: () => {
				lookups++;
				return {
					getResponseCode: () => status,
					getContentText: () => JSON.stringify({ users: [{ localId: 'user-1', ...user }] }),
				};
			},
		},
		CacheService: {
			getScriptCache: () => ({ get: (key) => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }),
		},
		Utilities: {
			DigestAlgorithm: { SHA_256: 'sha256' },
			Charset: { UTF_8: 'utf8' },
			computeDigest: (algorithm, value) => [...createHash(algorithm).update(value).digest()],
			base64EncodeWebSafe: (bytes) => Buffer.from(bytes).toString('base64url'),
			base64DecodeWebSafe: (value) => Buffer.from(value, 'base64url'),
			newBlob: (buffer) => ({ getDataAsString: () => buffer.toString('utf8') }),
		},
		SpreadsheetApp: { openById: () => { reads++; return { getName() {} }; } },
		DriveApp: { getFolderById: () => {
			reads++;
			if (failFolder) throw new Error('private details');
			return { getName() {} };
		} },
		ContentService: {
			MimeType: { JSON: 'json' },
			createTextOutput: (text) => ({ setMimeType: () => text }),
		},
	});
	loadAppsScript(context);

	function request(overrides = {}, action = 'checkConnection') {
		const token = `header.${Buffer.from(JSON.stringify({ ...claims, ...overrides })).toString('base64url')}.signature`;
		return JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ action, idToken: token }) } }));
	}

	return { request, getReads: () => reads, getLookups: () => lookups, cache };
}

test('a verified sign-in is remembered for its token, so repeat requests skip the lookup', () => {
	const app = setup();
	assert.equal(app.request().ok, true);
	assert.equal(app.request().ok, true);
	assert.equal(app.getLookups(), 1);
	assert.ok([...app.cache.keys()].every((key) => key.startsWith('auth:') && !key.includes('header.')), 'the token itself is never a cache key');
	assert.equal(app.request({ auth_time: Math.floor(Date.now() / 1000) - 30 }).ok, true, 'a new token is looked up');
	assert.equal(app.getLookups(), 2);

	const rejected = setup({ status: 400 });
	rejected.request();
	rejected.request();
	assert.equal(rejected.getLookups(), 2, 'a failed sign-in is never cached');
});

test('a verified user can check both configured resources', () => {
	const app = setup();
	const result = app.request();
	assert.equal(result.ok, true);
	assert.equal(result.action, 'checkConnection');
	assert.equal(result.verified, true);
	assert.equal(app.getReads(), 2);
});

test('rejected, disabled, wrong-project and revoked identities cannot access resources', () => {
	const cases = [
		[setup({ status: 400 }), {}],
		[setup({ user: { disabled: true } }), {}],
		[setup(), { aud: 'another-project' }],
		[setup(), { sub: 'another-user' }],
		[setup(), { exp: 1 }],
		[setup({ user: { validSince: String(Math.floor(Date.now() / 1000)) } }), {}],
	];
	for (const [app, claims] of cases) {
		assert.equal(app.request(claims).ok, false);
		assert.equal(app.getReads(), 0);
	}
});

test('missing configuration and unsupported actions fail closed', () => {
	const missing = setup({ properties: { DRIVE_FOLDER_ID: '' } });
	assert.equal(missing.request().ok, false);
	assert.equal(missing.getReads(), 0);
	const app = setup();
	assert.equal(app.request({}, 'write').ok, false);
	assert.equal(app.getReads(), 0);
});

test('resource failures do not expose server details', () => {
	const app = setup({ failFolder: true });
	const result = app.request();
	assert.equal(result.ok, false);
	assert.doesNotMatch(result.error, /private details/);
});
