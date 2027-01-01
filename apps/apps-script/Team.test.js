import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

const owner = { localId: 'owner', email: 'cityviewtennis@gmail.com', emailVerified: true };
const pat = { localId: 'pat', email: 'Pat@Example.test', emailVerified: true };
const stranger = { localId: 'stranger', email: 'stranger@example.test', emailVerified: true };

function setup() {
	const cell = (value) => (typeof value === 'string' && value.startsWith("'") ? value.slice(1) : value);
	class Sheet {
		constructor(name) { this.name = name; this.rows = []; }
		getName() { return this.name; }
		getDataRange() { return { getValues: () => this.rows.map((row) => Array.from(row)) }; }
		setFrozenRows() {}
		getRange(row, column) {
			return {
				setValues: (values) => {
					while (this.rows.length < row) this.rows.push([]);
					values[0].forEach((value, i) => { this.rows[row - 1][column - 1 + i] = cell(value); });
				},
			};
		}
		appendRow(values) { this.rows.push(values.map(cell)); }
		deleteRow(row) { this.rows.splice(row - 1, 1); }
	}
	function spreadsheet() {
		const sheets = [];
		return {
			sheets,
			getSheets: () => sheets,
			getSheetByName: (name) => sheets.find((sheet) => sheet.name === name),
			insertSheet: (name) => { const sheet = new Sheet(name); sheets.push(sheet); return sheet; },
		};
	}
	const books = { tasks: spreadsheet(), issues: spreadsheet() };
	const cache = new Map();
	const context = createContext({
		console: { error() {} },
		LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
		SpreadsheetApp: { openById: (id) => books[id], flush() {} },
		CacheService: {
			getScriptCache: () => ({
				get: (key) => cache.get(key) ?? null,
				put: (key, value) => cache.set(key, value),
				remove: (key) => cache.delete(key),
			}),
		},
	});
	loadAppsScript(context);
	const c = context;
	// A fresh config per call, like a new web request.
	const config = (properties = {}) => c.loadConfig_({
		getProperty: (key) => ({
			FIREBASE_API_KEY: 'key', FIREBASE_PROJECT_ID: 'project', SPREADSHEET_ID: 'log', DRIVE_FOLDER_ID: 'folder',
			ISSUES_SPREADSHEET_ID: 'issues', TASKS_SPREADSHEET_ID: 'tasks', ...properties,
		})[key] ?? null,
	});
	const plain = (value) => JSON.parse(JSON.stringify(value));
	return {
		c, books, config, cache,
		teamRows: () => plain(books.tasks.getSheetByName('Team')?.rows ?? []),
		list: (actor, cfg = config()) => plain(c.listTeam_(actor, cfg)),
		add: (actor, member, cfg = config()) => plain(c.addTeamMember_(actor, cfg, member)),
		remove: (actor, email, role, cfg = config()) => plain(c.removeTeamMember_(actor, cfg, email, role)),
	};
}

test('the owner manages admins, and team admins manage frequent helpers', () => {
	const app = setup();
	app.add(owner, { email: 'Pat@Example.test', role: 'ADMIN', name: 'Pat' });
	app.add(owner, { email: 'sam@example.test', role: 'HELPER', name: '=Sam' });
	const rows = app.teamRows();
	assert.deepEqual(rows[0], ['Email', 'Role', 'Name', 'Added By', 'Added At (UTC)']);
	assert.deepEqual(rows[1].slice(0, 4), ['pat@example.test', 'ADMIN', 'Pat', 'cityviewtennis@gmail.com']);
	assert.equal(rows[2][2], '=Sam');

	assert.equal(app.c.isAdmin_(pat, app.config()), true);
	const view = app.list(pat);
	assert.equal(view.isOwner, false);
	assert.equal(view.ownerEmail, 'cityviewtennis@gmail.com');
	assert.deepEqual(view.admins.map((member) => member.email), ['pat@example.test']);
	assert.deepEqual(view.helpers.map((member) => member.name), ['=Sam']);

	assert.throws(() => app.add(pat, { email: 'new@example.test', role: 'ADMIN' }), /Only the club account/);
	app.add(pat, { email: 'lee@example.test', role: 'HELPER' });
	app.add(pat, { email: 'LEE@example.test', role: 'HELPER', name: 'Lee' });
	assert.deepEqual(app.list(owner).helpers.map((member) => `${member.email}:${member.name}`),
		['sam@example.test:=Sam', 'lee@example.test:Lee']);

	assert.equal(app.list(stranger).isAdmin, false);
	assert.deepEqual(app.list(stranger).helpers, []);
	assert.throws(() => app.add(stranger, { email: 'x@example.test', role: 'HELPER' }), /Only an admin/);
	assert.throws(() => app.add(owner, { email: 'x@example.test', role: 'BOSS' }), /admin or frequent helper/);
	assert.throws(() => app.add(owner, { email: 'not-an-email', role: 'HELPER' }), /valid helper email/);
});

test('removing an admin takes effect on the next request', () => {
	const app = setup();
	app.add(owner, { email: 'pat@example.test', role: 'ADMIN' });
	assert.equal(app.c.isAdmin_(pat, app.config()), true);
	assert.ok(app.cache.has('team'));

	app.remove(owner, 'pat@example.test', 'ADMIN');
	assert.equal(app.c.isAdmin_(pat, app.config()), false);
	assert.equal(app.teamRows().length, 1);
	assert.throws(() => app.remove(owner, 'pat@example.test', 'ADMIN'), /not on the team list/);
	assert.throws(() => app.add(owner, { email: 'cityviewtennis@gmail.com', role: 'ADMIN' }), /always an admin/);
});

test('admins are capped at 8 including the owner and ADMIN_EMAILS', () => {
	const app = setup();
	const cfg = () => app.config({ ADMIN_EMAILS: 'fixed@example.test' });
	for (let i = 1; i <= 6; i += 1) app.add(owner, { email: `admin${i}@example.test`, role: 'ADMIN' }, cfg());
	assert.throws(() => app.add(owner, { email: 'admin7@example.test', role: 'ADMIN' }, cfg()), /at most 8 admins/);
	app.add(owner, { email: 'admin6@example.test', role: 'ADMIN', name: 'Six' }, cfg());
	app.add(owner, { email: 'helper@example.test', role: 'HELPER' }, cfg());
	app.remove(owner, 'admin1@example.test', 'ADMIN', cfg());
	app.add(owner, { email: 'admin7@example.test', role: 'ADMIN' }, cfg());
	assert.equal(app.list(owner, cfg()).admins.length, 6);
});

test('the owner needs a verified email, and OWNER_EMAIL and ADMIN_EMAILS are honoured', () => {
	const app = setup();
	assert.equal(app.c.isOwner_({ ...owner, emailVerified: false }, app.config()), false);
	assert.equal(app.c.isAdmin_({ ...owner, emailVerified: false }, app.config()), false);

	const cfg = app.config({ OWNER_EMAIL: 'Boss@Example.test', ADMIN_EMAILS: 'Fixed@Example.test, boss@example.test' });
	assert.equal(app.c.isOwner_({ ...stranger, email: 'boss@example.test' }, cfg), true);
	assert.equal(app.c.isAdmin_(owner, cfg), false);
	assert.equal(app.list({ ...stranger, email: 'boss@example.test' }, cfg).fixedAdmins.join(), 'fixed@example.test');
});

test('a broken Team tab leaves only the owner and fixed admins as admins', () => {
	const app = setup();
	app.add(owner, { email: 'pat@example.test', role: 'ADMIN' });
	app.cache.clear();
	app.books.tasks.getSheetByName('Team').rows[0][1] = 'Kind';
	const cfg = app.config();
	assert.equal(cfg.adminEmails.join(), 'cityviewtennis@gmail.com');
	assert.throws(() => app.list(owner), /unexpected headers/);
});

test('Issue Tracker assignee suggestions list frequent helpers first', () => {
	const app = setup();
	app.add(owner, { email: 'sam@example.test', role: 'HELPER' });
	const assignees = app.books.issues.insertSheet('Assignees');
	assignees.rows.push(['Email', 'Last Assigned (UTC)'], ['old@example.test', '2027-01-01T00:00:00Z'],
		['sam@example.test', '2027-01-02T00:00:00Z']);
	const result = JSON.parse(JSON.stringify(app.c.listIssues_(app.books.issues, owner, app.config())));
	assert.deepEqual(result.assignees, ['sam@example.test', 'old@example.test']);
});
