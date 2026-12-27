import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const reporter = { localId: 'reporter-1', displayName: 'Reporter', email: 'reporter@example.test', emailVerified: true };
const other = { localId: 'reporter-2', displayName: 'Other', email: 'other@example.test', emailVerified: true };
const admin = { localId: 'admin-1', displayName: 'Admin', email: 'cityviewtennis@gmail.com', emailVerified: true };
const fixer = { localId: 'fixer-1', displayName: 'Fixer', email: 'Fixer@Example.test', emailVerified: true };
const config = { adminEmails: ['cityviewtennis@gmail.com'], folderId: 'folder', issuesSpreadsheetId: 'issues' };

function torontoParts(date) {
	return Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
		timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
		hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
	}).formatToParts(date).map(({ type, value }) => [type, value]));
}

function setup() {
	let now = new Date('2027-01-03T17:00:00Z').getTime();
	class Clock extends Date {
		constructor(...args) { super(...(args.length ? args : [now])); }
		static now() { return now; }
	}
	const sheets = [];
	const files = [];
	const folders = [];
	const emails = [];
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
	const spreadsheet = {
		getSheets: () => sheets,
		getSheetByName: (name) => sheets.find((sheet) => sheet.name === name),
		insertSheet: (name) => { const sheet = new Sheet(name); sheets.push(sheet); return sheet; },
	};
	function folder(path) {
		const child = (name) => (path ? `${path}/${name}` : name);
		return {
			getFoldersByName: (name) => {
				const matches = folders.filter((existing) => existing === child(name));
				return { hasNext: () => matches.length > 0, next: () => folder(matches.shift()) };
			},
			createFolder: (name) => { folders.push(child(name)); return folder(child(name)); },
			createFile: (blob) => {
				files.push({ id: String(files.length + 1), blob, folder: path });
				return { getId: () => String(files.length) };
			},
		};
	}
	const context = createContext({
		Date: Clock,
		console: { error() {} },
		Utilities: {
			formatDate(date, timeZone, format) {
				const p = torontoParts(date);
				if (format === 'yyyy-MM-dd_HHmmss') return `${p.year}-${p.month}-${p.day}_${p.hour}${p.minute}${p.second}`;
				if (format === 'HH:mm') return `${p.hour}:${p.minute}`;
				return `${p.year}-${p.month}-${p.day}`;
			},
			base64Decode: (data) => [...Buffer.from(data, 'base64')],
			newBlob: (bytes, type, name) => ({ bytes, type, name }),
		},
		LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
		SpreadsheetApp: { flush() {} },
		DriveApp: { getFolderById: () => folder('') },
		MailApp: { sendEmail: (message) => emails.push(message) },
	});
	loadAppsScript(context);
	const c = context;
	function issue(number, overrides = {}) {
		return c.validateIssue_({
			id: id(number), reportedDate: '2027-01-03', reportedTime: '09:30', description: 'Net is torn', ...overrides,
		});
	}
	return {
		context: c, spreadsheet, sheets, files, folders, emails, issue,
		setTime: (value) => { now = new Date(value).getTime(); },
		create: (number, overrides = {}, actor = reporter, attachments = []) => c.createIssue_(
			spreadsheet, 'folder', actor, config, issue(number, overrides), attachments,
		),
		list: (actor) => JSON.parse(JSON.stringify(c.listIssues_(spreadsheet, actor, config))),
		assign: (number, email, actor = admin) => c.assignIssue_(spreadsheet, actor, config, number, email),
		resolve: (number, actor = fixer, date = '2027-01-03', time = '11:00') => c.resolveIssue_(
			spreadsheet, actor, config, number, date, time,
		),
		complete: (number, actor = admin) => c.completeIssue_(spreadsheet, actor, config, number),
		close: (number, actor = admin) => c.closeIssue_(spreadsheet, actor, config, number),
	};
}

test('reported date and time can be up to 14 days back but not in the future', () => {
	const app = setup();
	assert.equal(app.issue(1).reportedOn, '2027-01-03 09:30');
	assert.equal(app.issue(2, { reportedDate: '2026-12-20', reportedTime: '23:59' }).reportedOn, '2026-12-20 23:59');
	assert.throws(() => app.issue(3, { reportedDate: '2026-12-19' }), /last 14 days/);
	assert.throws(() => app.issue(4, { reportedTime: '12:01' }), /future/);
	assert.throws(() => app.issue(5, { reportedTime: '9:30' }), /valid reported/);
	assert.throws(() => app.issue(6, { description: '  ' }), /Description/);
	assert.throws(() => app.context.issuesSpreadsheet_({ issuesSpreadsheetId: '' }), /not set up/);
});

test('numbers issues per reported year and stores uploads in Issue Tracker/<year>/Photos or Files', () => {
	const app = setup();
	const photo = app.context.validateAttachments_([{ name: 'net.jpg', type: 'image/jpeg', data: 'YWJj' }]);
	const first = app.create(1, {}, reporter, photo);
	assert.equal(first.number, 'ISS-2027-00001');
	assert.equal(first.status, 'OPEN');
	assert.equal(app.create(1).number, 'ISS-2027-00001');
	const pdf = app.context.validateAttachments_([{ name: 'quote.pdf', type: 'application/pdf', data: 'YWJj' }]);
	assert.equal(app.create(2, { reportedDate: '2026-12-31' }, reporter, pdf).number, 'ISS-2026-00001');
	assert.equal(app.create(3).number, 'ISS-2027-00002');
	assert.deepEqual(app.files.map((file) => `${file.folder}/${file.blob.name}`), [
		'Issue Tracker/2027/Photos/ISS-2027-00001_2027-01-03_120000_net.jpg',
		'Issue Tracker/2026/Files/ISS-2026-00001_2027-01-03_120000_quote.pdf',
	]);
	const row = app.spreadsheet.getSheetByName('2027').rows[1];
	assert.equal(row[0], 'ISS-2027-00001');
	assert.equal(row[3], '2027-01-03 09:30');
	assert.equal(row[6], 'reporter@example.test');
	app.create(4, {}, { ...other, emailVerified: false });
	assert.equal(app.spreadsheet.getSheetByName('2027').rows[3][6], '');
});

test('limits each reporter to 5 issues per day and 10 per rolling 28 days, closed ones included', () => {
	const app = setup();
	for (let i = 1; i <= 5; i++) app.create(i);
	assert.throws(() => app.create(6), /5 issues today/);
	assert.equal(app.create(6, {}, other).number, 'ISS-2027-00006');
	app.close('ISS-2027-00001');
	app.setTime('2027-01-04T17:00:00Z');
	for (let i = 7; i <= 11; i++) app.create(i, { reportedDate: '2027-01-04' });
	app.setTime('2027-01-05T17:00:00Z');
	assert.throws(() => app.create(12, { reportedDate: '2027-01-05' }), /10 issues in the last 28 days/);
	app.setTime('2027-01-31T17:00:01Z');
	assert.equal(app.create(13, { reportedDate: '2027-01-31' }).number, 'ISS-2027-00012');
});

test('reporters see their own issues, assignees their assigned ones, admins all, newest first', () => {
	const app = setup();
	app.create(1);
	app.create(2, {}, other);
	app.create(3);
	app.assign('ISS-2027-00002', 'fixer@example.test');
	assert.deepEqual(app.list(reporter).issues.map((issue) => issue.number), ['ISS-2027-00003', 'ISS-2027-00001']);
	assert.deepEqual(app.list(fixer).issues.map((issue) => issue.number), ['ISS-2027-00002']);
	const asAdmin = app.list(admin);
	assert.equal(asAdmin.isAdmin, true);
	assert.deepEqual(asAdmin.issues.map((issue) => issue.number), ['ISS-2027-00003', 'ISS-2027-00002', 'ISS-2027-00001']);
	assert.equal(asAdmin.issues[0].reporterEmail, 'reporter@example.test');
	assert.equal(Object.hasOwn(app.list(reporter).issues[0], 'reporterEmail'), false);
	const unverified = { ...admin, localId: 'fake', emailVerified: false };
	assert.equal(app.list(unverified).isAdmin, false);
	assert.deepEqual(app.list(unverified).issues, []);
	assert.throws(() => app.assign('ISS-2027-00001', 'fixer@example.test', unverified), /Only an admin/);
});

test('admin assigns with an email, the assignee resolves, then the admin completes and closes', () => {
	const app = setup();
	app.create(1);
	assert.throws(() => app.assign('ISS-2027-00001', 'fixer@example.test', reporter), /Only an admin/);
	assert.throws(() => app.assign('ISS-2027-00001', 'not-an-email'), /valid assignee/);
	assert.throws(() => app.resolve('ISS-2027-00001'), /Only the assignee/);

	const assigned = app.assign('ISS-2027-00001', ' Fixer@Example.test ');
	assert.equal(assigned.issue.status, 'ASSIGNED');
	assert.equal(assigned.issue.assigneeEmail, 'fixer@example.test');
	assert.equal(assigned.emailSent, true);
	assert.equal(app.emails[0].to, 'fixer@example.test');
	assert.match(app.emails[0].subject, /ISS-2027-00001 has been assigned/);
	assert.match(app.emails[0].body, /Net is torn/);
	assert.deepEqual(app.list(admin).assignees, ['fixer@example.test']);

	assert.throws(() => app.resolve('ISS-2027-00001', other), /Only the assignee/);
	assert.throws(() => app.resolve('ISS-2027-00001', fixer, '2027-01-03', '09:00'), /before the reported/);
	assert.throws(() => app.resolve('ISS-2027-00001', fixer, '2027-01-03', '12:30'), /future/);
	assert.throws(() => app.complete('ISS-2027-00001'), /Only resolved/);
	const resolved = app.resolve('ISS-2027-00001');
	assert.equal(resolved.issue.status, 'RESOLVED');
	assert.equal(resolved.issue.resolvedOn, '2027-01-03 11:00');
	assert.equal(app.emails[1].to, 'reporter@example.test');
	assert.equal(app.emails[1].bcc, 'cityviewtennis@gmail.com');

	assert.throws(() => app.complete('ISS-2027-00001', fixer), /Only an admin/);
	assert.equal(app.complete('ISS-2027-00001').issue.status, 'COMPLETE');
	assert.throws(() => app.assign('ISS-2027-00001', 'fixer@example.test'), /can no longer be assigned/);

	const closed = app.close('ISS-2027-00001');
	assert.equal(closed.issue.status, 'CLOSED');
	assert.equal(app.emails[2].to, 'reporter@example.test');
	assert.match(app.emails[2].subject, /has been closed/);
	assert.equal(app.spreadsheet.getSheetByName('2027').rows.length, 1);
	assert.equal(app.spreadsheet.getSheetByName('2027 Closed').rows[1][2], 'CLOSED');
	assert.deepEqual(app.list(admin).issues, []);
	assert.throws(() => app.close('ISS-2027-00001'), /not found/);
	assert.equal(app.create(2).number, 'ISS-2027-00002');
});

test('admins can close an issue at any status and reassigning clears a resolution', () => {
	const app = setup();
	app.create(1);
	app.create(2);
	app.assign('ISS-2027-00002', 'fixer@example.test');
	app.resolve('ISS-2027-00002');
	app.setTime('2027-01-03T17:05:00Z');
	const reassigned = app.assign('ISS-2027-00002', 'other@example.test');
	assert.equal(reassigned.issue.status, 'ASSIGNED');
	assert.equal(reassigned.issue.resolvedOn, '');
	assert.deepEqual(app.list(admin).assignees, ['other@example.test', 'fixer@example.test']);
	assert.equal(app.close('ISS-2027-00001').issue.status, 'CLOSED');
	assert.throws(() => app.close('ISS-2027-00002', reporter), /Only an admin/);
});
