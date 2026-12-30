import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

function setup() {
	const now = new Date('2027-05-10T12:00:00Z').getTime();
	class Clock extends Date {
		constructor(...args) { super(...(args.length ? args : [now])); }
		static now() { return now; }
	}
	const cell = (value) => (typeof value === 'string' && value.startsWith("'") ? value.slice(1) : value);
	const sheets = [];
	const book = {
		getSheets: () => sheets,
		getSheetByName: (name) => sheets.find((sheet) => sheet.name === name),
		insertSheet: (name) => {
			const sheet = {
				name, rows: [],
				getName: () => name,
				setFrozenRows() {},
				getDataRange: () => ({ getValues: () => sheet.rows.map((row) => [...row]) }),
				getRange: () => ({ setValues: (values) => { sheet.rows[0] = values[0].map(cell); } }),
				appendRow: (values) => sheet.rows.push(values.map(cell)),
			};
			sheets.push(sheet);
			return sheet;
		},
	};
	const emails = [];
	const cache = new Map();
	const properties = {
		FIREBASE_API_KEY: 'key', FIREBASE_PROJECT_ID: 'project', SPREADSHEET_ID: 'log', DRIVE_FOLDER_ID: 'folder',
	};
	const context = createContext({
		Date: Clock,
		console: { error() {}, log() {} },
		Utilities: { formatDate: (date) => date.toISOString().slice(0, 10) },
		SpreadsheetApp: { openById: () => book, flush() {} },
		PropertiesService: { getScriptProperties: () => ({ getProperty: (name) => properties[name] ?? null }) },
		ContentService: { createTextOutput: (text) => ({ setMimeType: () => text }), MimeType: { JSON: 'json' } },
		MailApp: { sendEmail: (message) => emails.push(message) },
		CacheService: { getScriptCache: () => ({ get: (key) => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }) },
	});
	loadAppsScript(context);
	const post = (body) => JSON.parse(context.doPost({ postData: { contents: JSON.stringify(body) } }));
	return { context, post, emails, cache, rows: () => book.getSheetByName('Ask Log')?.rows ?? [] };
}

test('logs questions without sign-in, validated and capped per day', () => {
	const app = setup();
	const result = app.post({ action: 'logQuestion', question: '  Can I bring   a guest? ', answered: true, sources: ['FAQ'] });
	assert.deepEqual(result, { ok: true, logged: true });
	assert.deepEqual(JSON.parse(JSON.stringify(app.rows())), [
		['Asked At (UTC)', 'Question', 'Answered', 'Sources'],
		['2027-05-10T12:00:00.000Z', 'Can I bring a guest?', 'Yes', 'FAQ'],
	]);
	assert.equal(app.post({ action: 'logQuestion', question: '', answered: true }).ok, false);
	assert.equal(app.post({ action: 'logQuestion', question: 'Hi', answered: 'yes' }).ok, false);
	assert.equal(app.post({ action: 'logQuestion', question: 'x'.repeat(301), answered: false }).ok, false);
	assert.equal(app.post({ action: 'listTasks' }).error, 'Invalid request.', 'other actions still need sign-in');

	app.cache.set('ask-log:2027-05-10', '500');
	assert.deepEqual(app.post({ action: 'logQuestion', question: 'Spam', answered: false }), { ok: true, logged: false });
	assert.equal(app.rows().length, 2);
});

test('the weekly summary groups repeated questions and lists the unanswered ones', () => {
	const app = setup();
	const log = (question, answered, at = '2027-05-09T10:00:00Z') => app.rows().push([at, question, answered ? 'Yes' : 'No', '']);
	app.post({ action: 'logQuestion', question: 'Can I bring a guest?', answered: true, sources: [] });
	log('can i bring a guest', true);
	log('Can I bring a GUEST??', true);
	log('Is there parking?', false);
	log('Is there parking', false);
	log('How far ahead can I book?', true);
	log('Old question', false, '2027-04-01T10:00:00Z');

	app.context.sendAskSummary();
	assert.equal(app.emails.length, 1);
	const [email] = app.emails;
	assert.equal(email.to, 'cityviewtennis@gmail.com');
	assert.equal(email.subject, 'Ask the club: 6 questions this week');
	assert.match(email.body, /6 questions, 2 not answered/);
	assert.match(email.body, /Most asked:\n- Can I bring a guest\? \(×3\)\n- Is there parking\? \(×2\)\n- How far ahead can I book\?/);
	assert.match(email.body, /Not answered \(consider adding these to the FAQ\):\n- Is there parking\? \(×2\)\n\n/);
	assert.doesNotMatch(email.body, /Old question/);
});
