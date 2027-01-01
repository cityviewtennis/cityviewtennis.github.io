import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const owner = { localId: 'owner', displayName: 'Club', email: 'cityviewtennis@gmail.com', emailVerified: true };
const thomas = { localId: 'thomas', displayName: 'Thomas', email: 'Thomas.K@gmail.com', emailVerified: true };
const yibin = { localId: 'yibin', displayName: 'Yibin', email: 'yibin@example.test', emailVerified: true };
const admin = { localId: 'admin', displayName: 'Admin', email: 'admin@example.test', emailVerified: true };
const config = {
	ownerEmail: 'cityviewtennis@gmail.com', adminEmails: ['cityviewtennis@gmail.com', 'admin@example.test'],
	fixedAdminEmails: [], folderId: 'folder', boardSpreadsheetId: 'board', tasksSpreadsheetId: 'tasks',
	issuesSpreadsheetId: '', spreadsheetId: '',
};

function setup() {
	const now = new Date('2027-01-03T17:00:00Z').getTime();
	class Clock extends Date {
		constructor(...args) { super(...(args.length ? args : [now])); }
		static now() { return now; }
	}
	const files = [];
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
	const spreadsheet = () => {
		const sheets = [];
		return {
			sheets,
			getSheets: () => sheets,
			getSheetByName: (name) => sheets.find((sheet) => sheet.name === name),
			insertSheet: (name) => { const sheet = new Sheet(name); sheets.push(sheet); return sheet; },
		};
	};
	const books = { board: spreadsheet(), tasks: spreadsheet() };
	const folder = (path) => ({
		getFoldersByName: () => ({ hasNext: () => false }),
		createFolder: (name) => folder(path ? `${path}/${name}` : name),
		getId: () => path,
		createFile: (blob) => { files.push({ blob, folder: path }); return { getId: () => String(files.length) }; },
	});
	const cache = new Map();
	const context = createContext({
		Date: Clock,
		console: { error() {} },
		Utilities: {
			formatDate: () => '2027-01-03',
			base64Decode: (data) => [...Buffer.from(data, 'base64')],
			newBlob: (bytes, type, name) => ({ bytes, type, name }),
		},
		LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
		SpreadsheetApp: { openById: (key) => books[key], flush() {} },
		DriveApp: { getFolderById: () => folder('') },
		MailApp: { sendEmail: (message) => emails.push(message) },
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
	const plain = (value) => JSON.parse(JSON.stringify(value));
	const item = (overrides = {}) => ({
		id: id(overrides.n ?? 1), title: 'Spring opening', details: '', startDate: '2027-04-01', dueDate: '2027-04-15',
		status: 'NOT_STARTED', progress: 0, dependsOn: [], links: [], ...overrides,
	});
	return {
		c, books, files, emails,
		addMember: (email, name = '') => plain(c.addBoardMember_(owner, config, { email, name })),
		list: (actor = owner) => plain(c.listBoard_(actor, config)),
		create: (overrides = {}, actor = owner, attachments = []) => plain(c.createBoardItem_(actor, config, item(overrides), attachments)),
		update: (number, overrides = {}, actor = owner) => plain(c.updateBoardItem_(actor, config, number, item(overrides))),
	};
}

test('only the owner and Board tab members get in; other admins don’t', () => {
	const app = setup();
	assert.deepEqual(app.list(admin), { member: false });
	assert.deepEqual(app.list(thomas), { member: false });
	assert.throws(() => app.create({}, admin), /board members only/);

	const team = app.addMember('ThomasK@gmail.com', 'Thomas Kreiberg');
	assert.deepEqual(team.members.map((member) => `${member.email}|${member.name}`), ['thomask@gmail.com|Thomas Kreiberg']);
	assert.equal(app.emails.length, 0, 'adding a member sends no email');
	assert.equal(app.list(thomas).member, true, 'Gmail dots don’t matter');
	assert.throws(() => app.c.addBoardMember_(thomas, config, { email: 'x@example.test' }), /Only the club account/);
	assert.throws(() => app.addMember('CityViewTennis@gmail.com'), /always a board member/);

	app.c.removeBoardMember_(owner, config, 'thomask@gmail.com');
	assert.equal(app.list(thomas).member, false);
});

test('numbers projects and their tasks, saves uploads under Board, and emails new owners only', () => {
	const app = setup();
	app.addMember('thomask@gmail.com');
	const photo = { name: 'court.jpg', type: 'image/jpeg', data: 'dGVzdA==' };
	const project = app.create({ n: 1, ownerEmail: 'Thomas.K@gmail.com' }, owner, app.c.validateAttachments_([photo]));
	assert.equal(project.item.number, 'BP-2027-00001-00');
	assert.equal(project.item.ownerEmail, 'thomask@gmail.com');
	assert.equal(project.emailSent, true);
	assert.match(app.emails[0].subject, /BP-2027-00001-00 has been assigned to you/);
	assert.equal(app.files[0].folder, 'Board/2027/Photos');

	const task = app.create({ n: 2, parentNumber: 'BP-2027-00001-00', ownerEmail: 'thomask@gmail.com' }, thomas);
	assert.equal(task.item.number, 'BP-2027-00001-01');
	assert.equal(task.item.parent, 'BP-2027-00001-00');
	assert.equal(task.emailSent, undefined, 'no email when you take an item yourself');
	assert.equal(app.create({ n: 3 }).item.number, 'BP-2027-00002-00');
	assert.equal(app.create({ n: 1 }).item.number, 'BP-2027-00001-00', 'a retried submission returns the same item');
	assert.throws(() => app.create({ n: 4, ownerEmail: 'yibin@example.test' }), /must be a board member/);
	assert.throws(() => app.create({ n: 4, ownerEmail: 'cityviewtennis@gmail.com' }), /must be a board member/,
		'the IT owner account is not offered as an item owner');
	assert.deepEqual(app.list().members.map((member) => member.email), ['thomask@gmail.com']);
	assert.equal('ownerEmail' in app.list(thomas), false);

	const updated = app.update('BP-2027-00001-00', { ownerEmail: 'thomask@gmail.com', status: 'DONE', progress: 10 }, thomas);
	assert.equal(updated.item.progress, 100, 'done means 100%');
	assert.equal(updated.emailSent, undefined, 'unchanged owner: no email');
	assert.equal(app.emails.length, 1);
	assert.deepEqual(app.list().items.map((item) => item.number), ['BP-2027-00002-00', 'BP-2027-00001-00', 'BP-2027-00001-01']);
});

test('checks fields, links and dependencies', () => {
	const app = setup();
	app.create({ n: 1 });
	app.create({ n: 2 });
	assert.throws(() => app.create({ n: 3, dueDate: '2027-03-01' }), /can’t be before/);
	assert.throws(() => app.create({ n: 3, status: 'WAITING' }), /valid status/);
	assert.throws(() => app.create({ n: 3, progress: 101 }), /0 to 100/);
	assert.throws(() => app.create({ n: 3, links: ['javascript:alert(1)'] }), /https:\/\//);
	assert.throws(() => app.create({ n: 3, dependsOn: ['BP-2027-00009-00'] }), /was not found/);

	const linked = app.update('BP-2027-00002-00', {
		dependsOn: ['BP-2027-00001-00'], links: [' https://docs.google.com/document/d/abc/edit ', ''],
	});
	assert.deepEqual(linked.item.dependsOn, ['BP-2027-00001-00']);
	assert.deepEqual(linked.item.links, ['https://docs.google.com/document/d/abc/edit']);
	assert.throws(() => app.update('BP-2027-00001-00', { dependsOn: ['BP-2027-00002-00'] }), /loop/);
	assert.throws(() => app.update('BP-2027-00001-00', { dependsOn: ['BP-2027-00001-00'] }), /itself/);
});

test('members add notes to any item, listed under it', () => {
	const app = setup();
	app.create({ n: 1 });
	const result = JSON.parse(JSON.stringify(app.c.addBoardNote_(owner, config, 'BP-2027-00001-00', 'Booked the contractor.')));
	assert.deepEqual(result.notes.map((note) => `${note.text}|${note.authorName}`), ['Booked the contractor.|Club']);
	assert.throws(() => app.c.addBoardNote_(admin, config, 'BP-2027-00001-00', 'Hi'), /board members only/);
	assert.throws(() => app.c.addBoardNote_(owner, config, 'BP-2027-00009-00', 'Hi'), /Item not found/);
	assert.equal(app.list().items[0].notes.length, 1);
});

test('the dashboard tells only members about the board', () => {
	const app = setup();
	app.addMember('thomask@gmail.com');
	app.create({ n: 1, ownerEmail: 'thomask@gmail.com' });
	app.create({ n: 2, ownerEmail: 'thomask@gmail.com', status: 'DONE' });
	const forThomas = JSON.parse(JSON.stringify(app.c.dashboard_(thomas, config)));
	assert.equal(forThomas.boardMember, true);
	assert.equal(forThomas.boardItems, 1);
	const forAdmin = JSON.parse(JSON.stringify(app.c.dashboard_(admin, config)));
	assert.equal('boardMember' in forAdmin, false);
});

test('the hub reads one dashboard area at a time', () => {
	const app = setup();
	app.addMember('thomask@gmail.com');
	app.create({ n: 1, ownerEmail: 'thomask@gmail.com' });
	const dashboard = (actor, area) => JSON.parse(JSON.stringify(app.c.dashboard_(actor, config, area)));
	const board = dashboard(thomas, 'board');
	assert.deepEqual([board.boardMember, board.boardItems, 'issues' in board, 'unpaidLogs' in board], [true, 1, false, false]);
	const operations = dashboard(thomas, 'operations');
	assert.deepEqual([operations.boardMember, 'boardItems' in operations, 'issues' in operations], [true, false, true]);
	assert.equal('boardMember' in dashboard(admin, 'board'), false);
	const { dashboard: action } = app.c.dashboardActions_();
	assert.throws(() => action({ area: 'play' }, { user: thomas, config }), /Unknown dashboard area/);
});
