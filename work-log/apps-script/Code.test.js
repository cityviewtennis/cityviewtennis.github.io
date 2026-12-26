import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('./Code.gs', import.meta.url), 'utf8');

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
	const context = createContext({
		console: { error() {} },
		PropertiesService: { getScriptProperties: () => ({ getProperty: (key) => config[key] }) },
		UrlFetchApp: {
			fetch: () => ({
				getResponseCode: () => status,
				getContentText: () => JSON.stringify({ users: [{ localId: 'user-1', ...user }] }),
			}),
		},
		Utilities: {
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
	runInContext(source, context);

	function request(overrides = {}, action = 'checkConnection') {
		const token = `header.${Buffer.from(JSON.stringify({ ...claims, ...overrides })).toString('base64url')}.signature`;
		return JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ action, idToken: token }) } }));
	}

	return { request, getReads: () => reads };
}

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
