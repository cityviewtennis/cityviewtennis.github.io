import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const admin = { localId: 'admin-1', displayName: 'Admin', email: 'cityviewtennis@gmail.com', emailVerified: true };
const helper = { localId: 'helper-1', displayName: 'Helper', email: 'Helper@Example.test', emailVerified: true };
const stranger = { localId: 'stranger-1', displayName: 'Stranger', email: 'stranger@example.test', emailVerified: true };
const config = {
	adminEmails: ['cityviewtennis@gmail.com'], folderId: 'folder', issuesSpreadsheetId: 'issues', tasksSpreadsheetId: 'tasks',
};

function torontoParts(date) {
	return Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
		timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
		hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
	}).formatToParts(date).map(({ type, value }) => [type, value]));
}

function setup() {
	const now = new Date('2027-01-03T17:00:00Z').getTime();
	class Clock extends Date {
		constructor(...args) { super(...(args.length ? args : [now])); }
		static now() { return now; }
	}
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
	const cache = new Map();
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
	const task = (overrides = {}) => ({
		id: id(overrides.n ?? 1), title: 'Fix the net', details: 'Court 3 net is torn near the post.',
		estStartDate: '2027-01-05', estStartTime: '', estCompleteDate: '2027-01-06', ...overrides,
	});
	return {
		c, books, files, folders, emails,
		report: (n, description) => c.createIssue_(books.issues, 'folder', stranger, config,
			c.validateIssue_({ id: id(100 + n), reportedDate: '2027-01-03', reportedTime: '09:00', description }), []),
		taskRows: () => plain(books.tasks.getSheetByName('2027')?.rows ?? []),
		list: (actor = admin) => plain(c.listTasks_(actor, config)),
		createResult: (overrides = {}, actor = admin) => plain(c.createTask_(actor, config, task(overrides), [])),
		create: (overrides = {}, actor = admin, attachments = []) => plain(c.createTask_(actor, config, task(overrides), attachments).task),
		updateResult: (number, overrides = {}, actor = admin) => plain(c.updateTask_(actor, config, number, task(overrides))),
		update: (number, overrides = {}, actor = admin) => plain(c.updateTask_(actor, config, number, task(overrides)).task),
		start: (number, actor = helper) => plain(c.startTask_(actor, config, number).task),
		complete: (number, internal = 'Replaced the net.', publicNotes = '', actor = helper) => plain(
			c.completeTask_(actor, config, number, internal, publicNotes).task,
		),
		issues: (actor = stranger) => plain(c.listIssues_(books.issues, actor, config)).issues,
		cancel: (number, actor = admin) => plain(c.cancelTask_(actor, config, number)),
	};
}

test('numbers main tasks per year and subtasks under them, saving uploads under Task Tracker', () => {
	const app = setup();
	const photo = { name: 'net.jpg', type: 'image/jpeg', data: 'dGVzdA==' };
	const first = app.create({ n: 1 }, admin, app.c.validateAttachments_([photo]));
	assert.equal(first.number, 'TT-2027-00001-00');
	assert.equal(first.parent, '');
	assert.equal(app.create({ n: 2 }).number, 'TT-2027-00002-00');
	assert.equal(app.create({ n: 3, parentNumber: 'TT-2027-00001-00' }).number, 'TT-2027-00001-01');
	const second = app.create({ n: 4, parentNumber: 'TT-2027-00001-00' });
	assert.equal(second.number, 'TT-2027-00001-02');
	assert.equal(second.parent, 'TT-2027-00001-00');
	assert.equal(app.create({ n: 1 }).number, 'TT-2027-00001-00', 'a retried submission returns the same task');

	assert.equal(app.files[0].folder, 'Task Tracker/2027/Photos');
	assert.match(app.files[0].blob.name, /^TT-2027-00001-00_2027-01-03_120000_net\.jpg$/);
	const rows = app.taskRows();
	assert.equal(rows[0][0], 'Task No.');
	assert.equal(rows.length, 5);
	assert.equal(rows[1][2], '', 'new tasks are pending (blank status)');

	assert.throws(() => app.create({ n: 5, parentNumber: 'TT-2027-00001-01' }), /Choose a main task/);
	assert.throws(() => app.create({ n: 6, parentNumber: 'TT-2027-00009-00' }), /Choose a main task/);
});

test('only admins create main tasks; the main task assignee may add subtasks', () => {
	const app = setup();
	app.create({ n: 1, assigneeEmail: ' Helper@Example.test ' });
	assert.throws(() => app.create({ n: 2 }, helper), /Only an admin can create main tasks/);
	assert.throws(() => app.create({ n: 3, parentNumber: 'TT-2027-00001-00' }, stranger), /main task’s assignee/);
	const sub = app.create({ n: 4, parentNumber: 'TT-2027-00001-00' }, helper);
	assert.equal(sub.number, 'TT-2027-00001-01');
	assert.equal(sub.assigneeEmail, 'helper@example.test', 'the assignee takes on their own subtask by default');
	assert.equal(sub.canEdit, false);
});

test('validates the title, details, assignee and estimated dates', () => {
	const app = setup();
	assert.throws(() => app.create({ title: ' ' }), /Title is required/);
	assert.throws(() => app.create({ details: '' }), /Task details is required/);
	assert.throws(() => app.create({ assigneeEmail: 'nope' }), /valid assignee/);
	assert.throws(() => app.create({ estStartDate: '2027-02-30' }), /valid estimated start date/);
	assert.throws(() => app.create({ estStartTime: '25:00' }), /valid estimated start time/);
	assert.throws(() => app.create({ estCompleteDate: '2027-01-04' }), /can’t be before/);
	const task = app.create({ estStartTime: '09:30', estCompleteDate: '2027-01-05' });
	assert.equal(`${task.estStartDate} ${task.estStartTime} ${task.estCompleteDate}`, '2027-01-05 09:30 2027-01-05');
});

test('links pending issues only, listed with the first 30 characters', () => {
	const app = setup();
	app.report(1, 'Net on court 3 is torn near the post and sagging');
	app.report(2, 'Gate lock sticks');
	app.report(3, 'Light out');
	app.c.assignIssue_(app.books.issues, admin, config, 'ISS-2027-00002', 'helper@example.test');
	app.c.resolveIssue_(app.books.issues, helper, config, 'ISS-2027-00002', '2027-01-03', '11:00');

	const { issues } = app.list();
	assert.deepEqual(issues.map((issue) => `${issue.number}|${issue.pending}|${issue.summary}`), [
		'ISS-2027-00003|true|Light out',
		'ISS-2027-00002|false|Gate lock sticks',
		'ISS-2027-00001|true|Net on court 3 is torn near th…',
	]);
	assert.throws(() => app.create({ linkedIssues: ['ISS-2027-00002'] }), /ISS-2027-00002 is not a pending issue/);
	assert.throws(() => app.create({ linkedIssues: ['ISS-2027-00099'] }), /not a pending issue/);
	const task = app.create({ linkedIssues: ['ISS-2027-00001', 'ISS-2027-00003', 'ISS-2027-00001'] });
	assert.deepEqual(task.linkedIssues, ['ISS-2027-00001', 'ISS-2027-00003']);
	assert.equal(app.taskRows()[1][5], 'ISS-2027-00001, ISS-2027-00003');
	assert.throws(() => app.create({ n: 2, parentNumber: task.number, linkedIssues: ['ISS-2027-00001'] }, helper),
		/Only an admin can link issues|main task’s assignee/);
});

test('admins see all tasks grouped, newest first; assignees see theirs; others see none', () => {
	const app = setup();
	app.create({ n: 1, assigneeEmail: 'helper@example.test' });
	app.create({ n: 2 });
	app.create({ n: 3, parentNumber: 'TT-2027-00001-00' });
	app.create({ n: 4, parentNumber: 'TT-2027-00002-00', assigneeEmail: 'helper@example.test' });
	app.c.CacheService.getScriptCache().put('team', JSON.stringify([{ email: 'sam@example.test', role: 'HELPER' }]));

	const all = app.list();
	assert.equal(all.isAdmin, true);
	assert.deepEqual(all.tasks.map((task) => task.number),
		['TT-2027-00002-00', 'TT-2027-00002-01', 'TT-2027-00001-00', 'TT-2027-00001-01']);
	assert.deepEqual(all.assignees, ['sam@example.test', 'helper@example.test']);

	const mine = app.list(helper);
	assert.equal(mine.isAdmin, false);
	assert.deepEqual(mine.tasks.map((task) => task.number), ['TT-2027-00002-01', 'TT-2027-00001-00', 'TT-2027-00001-01']);
	assert.equal(mine.tasks[1].canAddSubtask, true);
	assert.equal(mine.issues, undefined);
	assert.deepEqual(app.list(stranger).tasks, []);
});

test('the hub dashboard counts pending issues, open tasks and unpaid work logs for each viewer', () => {
	const app = setup();
	app.report(1, 'Court 3 net is torn near the post.');
	app.report(2, 'Gate latch is loose.');
	app.create({ n: 1, assigneeEmail: 'helper@example.test' });
	app.create({ n: 2, assigneeEmail: 'helper@example.test' });
	app.complete('TT-2027-00002-00');
	app.create({ n: 3 });
	const { HEADERS, LOG } = runInContext('({ HEADERS, LOG })', app.c);
	const log = (uid, status, minutes) => Object.assign(new Array(HEADERS.length).fill(''), {
		[LOG.id]: `log-${uid}-${minutes}`, [LOG.uid]: uid, [LOG.status]: status, [LOG.minutes]: minutes,
	});
	const rows = [
		HEADERS, log('helper-1', '', 90), log('helper-1', 'ACTIVE', 30), log('helper-1', 'PAID', 60), log('admin-1', '', 45),
		Object.assign(log('helper-1', '', 15), { [LOG.hourType]: 'VOLUNTEER' }),
	];
	app.books.worklog = { getSheets: () => [{ getName: () => '2027', getDataRange: () => ({ getValues: () => rows }) }] };
	const dashboard = (actor, extra = {}) => JSON.parse(JSON.stringify(app.c.dashboard_(actor, { ...config, ...extra })));

	assert.deepEqual(dashboard(admin), {
		isAdmin: true, emailVerified: true, issues: 2, tasks: 2, unpaidLogs: null, unpaidMinutes: null,
	});
	assert.deepEqual(dashboard(helper, { spreadsheetId: 'worklog' }), {
		isAdmin: false, emailVerified: true, issues: 0, tasks: 1, unpaidLogs: 2, unpaidMinutes: 120,
	});
	assert.equal(dashboard(stranger).issues, 2, 'reporters count their own pending issues');
	assert.equal(dashboard({ ...helper, emailVerified: false }).tasks, 0, 'unverified emails match no tasks');
	assert.equal(dashboard(admin, { tasksSpreadsheetId: 'missing' }).tasks, null, 'an unreadable sheet gives no count');
});

test('a work log can relate only to the user\u2019s pending issues and open tasks', () => {
	const app = setup();
	app.report(1, 'Court 3 net is torn near the post again.');
	app.report(2, 'Gate latch');
	app.create({ n: 1, title: 'Replace the court 3 net and the posts', assigneeEmail: 'helper@example.test' });
	app.create({ n: 2, assigneeEmail: 'helper@example.test' });
	app.complete('TT-2027-00002-00');
	app.create({ n: 3 });
	const options = (actor, extra = {}) => JSON.parse(JSON.stringify(app.c.relatedOptions_(actor, { ...config, ...extra })));

	assert.deepEqual(options(helper), [{ kind: 'task', number: 'TT-2027-00001-00', summary: 'Replace the court 3 net and th\u2026' }]);
	assert.deepEqual(options(stranger), [
		{ kind: 'issue', number: 'ISS-2027-00002', summary: 'Gate latch' },
		{ kind: 'issue', number: 'ISS-2027-00001', summary: 'Court 3 net is torn near the p\u2026' },
	]);
	assert.deepEqual(options({ ...helper, emailVerified: false }), []);
	assert.equal(app.c.relatedOptionsOrNull_(helper, { ...config, tasksSpreadsheetId: 'missing' }), null);

	app.c.checkRelated_(helper, config, ['TT-2027-00001-00']);
	assert.throws(() => app.c.checkRelated_(helper, config, ['TT-2027-00002-00']), /no longer one of your open/);
	assert.throws(() => app.c.checkRelated_(helper, config, ['ISS-2027-00001']), /no longer one of your open/);
});

test('admins edit open tasks and cancelling a main task cancels its open subtasks', () => {
	const app = setup();
	app.report(1, 'Net torn');
	app.create({ n: 1, linkedIssues: ['ISS-2027-00001'] });
	app.create({ n: 2, parentNumber: 'TT-2027-00001-00' });
	app.create({ n: 3, parentNumber: 'TT-2027-00001-00' });
	app.c.closeIssue_(app.books.issues, admin, config, 'ISS-2027-00001');

	assert.throws(() => app.update('TT-2027-00001-00', { title: 'New' }, helper), /Only an admin/);
	const edited = app.update('TT-2027-00001-00', {
		title: 'Replace the net', assigneeEmail: 'helper@example.test', linkedIssues: ['ISS-2027-00001'],
	});
	assert.equal(edited.title, 'Replace the net');
	assert.equal(edited.assigneeEmail, 'helper@example.test');
	assert.deepEqual(edited.linkedIssues, ['ISS-2027-00001'], 'existing links stay even after the issue closes');
	assert.ok(app.taskRows()[1][12], 'updated time is recorded');

	assert.equal(app.cancel('TT-2027-00001-02').cancelledSubtasks, 0);
	const result = app.cancel('TT-2027-00001-00');
	assert.equal(result.task.status, 'CANCELLED');
	assert.equal(result.cancelledSubtasks, 1);
	assert.deepEqual(app.taskRows().slice(1).map((row) => row[2]), ['CANCELLED', 'CANCELLED', 'CANCELLED']);
	assert.throws(() => app.update('TT-2027-00001-00'), /already completed or cancelled/);
	assert.throws(() => app.cancel('TT-2027-00001-00'), /already completed or cancelled/);
	assert.throws(() => app.create({ n: 4, parentNumber: 'TT-2027-00001-00' }), /already completed or cancelled/);
	assert.equal(app.list().tasks[0].canEdit, false);
});

test('assignees get an email when a task is assigned or reassigned to them', () => {
	const app = setup();
	assert.equal(app.createResult({ n: 1 }).emailSent, undefined, 'no assignee, no email');
	const assigned = app.createResult({ n: 2, assigneeEmail: 'helper@example.test', estStartTime: '09:30' });
	assert.equal(assigned.emailSent, true);
	assert.equal(app.emails.length, 1);
	assert.equal(app.emails[0].to, 'helper@example.test');
	assert.match(app.emails[0].subject, /TT-2027-00002-00 has been assigned to you/);
	assert.match(app.emails[0].body, /Planned: 2027-01-05 09:30 to 2027-01-06/);
	assert.match(app.emails[0].body, /go\.cityviewtennis\.ca\/tasks\//);

	app.createResult({ n: 2, assigneeEmail: 'helper@example.test' });
	assert.equal(app.emails.length, 1, 'a retried submission sends no second email');
	assert.equal(app.updateResult('TT-2027-00002-00', { title: 'Renamed', assigneeEmail: 'helper@example.test' }).emailSent, undefined);
	assert.equal(app.updateResult('TT-2027-00002-00', { assigneeEmail: 'sam@example.test' }).emailSent, true);
	assert.equal(app.emails.at(-1).to, 'sam@example.test');
	app.createResult({ n: 3, assigneeEmail: 'cityviewtennis@gmail.com' });
	assert.equal(app.emails.length, 2, 'admins assigning themselves get no email');
});

test('the assignee starts and completes a task; public notes reach the linked issues', () => {
	const app = setup();
	app.report(1, 'Net torn');
	app.report(2, 'Post loose');
	app.create({ n: 1, assigneeEmail: 'helper@example.test', linkedIssues: ['ISS-2027-00001', 'ISS-2027-00002'] });

	assert.throws(() => app.start('TT-2027-00001-00', stranger), /Only the assignee or an admin/);
	const started = app.start('TT-2027-00001-00');
	assert.equal(started.status, 'STARTED');
	assert.ok(started.startedAt);
	assert.equal(started.canStart, false);
	assert.throws(() => app.start('TT-2027-00001-00'), /already been started/);

	const sub = app.create({ n: 2, parentNumber: 'TT-2027-00001-00' }, helper);
	assert.throws(() => app.complete('TT-2027-00001-00'), /subtasks first/);
	assert.throws(() => app.complete(sub.number, ' '), /Internal notes is required/);
	assert.equal(app.complete(sub.number, 'Bought a new net.').status, 'COMPLETED');

	const done = app.complete('TT-2027-00001-00', 'Used spare net from shed.', 'The net on court 3 has been replaced.');
	assert.equal(done.status, 'COMPLETED');
	assert.equal(done.internalNotes, 'Used spare net from shed.');
	assert.equal(done.publicNotes, 'The net on court 3 has been replaced.');
	assert.throws(() => app.complete('TT-2027-00001-00'), /already completed or cancelled/);

	const notes = app.books.issues.getSheetByName('Task Notes').rows;
	assert.deepEqual(notes[0], ['Issue No.', 'Task No.', 'Public Notes', 'Completed By', 'Completed At (UTC)']);
	assert.equal(notes.length, 3);
	const issues = app.issues();
	assert.deepEqual(issues.map((issue) => issue.status), ['OPEN', 'OPEN'], 'issue status is unchanged');
	assert.deepEqual(issues.map((issue) => issue.taskNotes.map((note) => `${note.taskNumber}: ${note.notes}`)), [
		['TT-2027-00001-00: The net on court 3 has been replaced.'],
		['TT-2027-00001-00: The net on court 3 has been replaced.'],
	]);
});

test('completing without public notes copies nothing to the issues', () => {
	const app = setup();
	app.report(1, 'Net torn');
	app.create({ n: 1, linkedIssues: ['ISS-2027-00001'] });
	assert.equal(app.complete('TT-2027-00001-00', 'Done by admin.', '', admin).status, 'COMPLETED');
	assert.equal(app.books.issues.getSheetByName('Task Notes'), undefined);
	assert.deepEqual(app.issues()[0].taskNotes, []);
});

test('the main task assignee sees all its subtasks', () => {
	const app = setup();
	app.create({ n: 1, assigneeEmail: 'helper@example.test' });
	app.create({ n: 2, parentNumber: 'TT-2027-00001-00', assigneeEmail: 'sam@example.test' });
	app.create({ n: 3, assigneeEmail: 'sam@example.test' });
	assert.deepEqual(app.list(helper).tasks.map((task) => task.number), ['TT-2027-00001-00', 'TT-2027-00001-01']);
	assert.equal(app.list(helper).tasks[1].canComplete, false);
});

test('a hand-edited assignee cell with spaces or capitals still matches', () => {
	const app = setup();
	app.create({ n: 1 });
	app.books.tasks.getSheetByName('2027').rows[1][6] = '  HELPER@example.TEST ';
	assert.deepEqual(app.list(helper).tasks.map((task) => task.number), ['TT-2027-00001-00']);
	assert.equal(app.list({ ...helper, emailVerified: false }).tasks.length, 0, 'unverified emails never match');
});

test('Gmail addresses match with or without dots or a +tag, as Gmail delivers them', () => {
	const app = setup();
	const gmailHelper = { localId: 'gmail-1', displayName: 'Pat', email: 'Pat.Smith@gmail.com', emailVerified: true };
	app.create({ n: 1, assigneeEmail: 'patsmith@gmail.com' });
	app.create({ n: 2, assigneeEmail: 'pat.smith+club@googlemail.com' });
	app.create({ n: 3, assigneeEmail: 'pat.smith@example.test' });
	assert.deepEqual(app.list(gmailHelper).tasks.map((task) => task.number), ['TT-2027-00002-00', 'TT-2027-00001-00']);
	const dotted = { ...admin, localId: 'owner-2', email: 'city.view.tennis@gmail.com' };
	assert.equal(app.list(dotted).isAdmin, true, 'the owner matches with dots too');
	assert.equal(app.c.sameEmail_('a.b@example.test', 'ab@example.test'), false, 'other domains keep their dots');
});

test('anyone who can see a task adds notes, listed oldest first under the task', () => {
	const app = setup();
	app.create({ n: 1, assigneeEmail: 'helper@example.test' });
	const added = plainNotes(app.c.addTaskNote_(helper, config, 'TT-2027-00001-00', '  Ordered a new net. '));
	assert.deepEqual(added.notes.map((note) => `${note.text}|${note.authorEmail}|${note.authorName}`),
		['Ordered a new net.|helper@example.test|Helper']);
	app.c.addTaskNote_(admin, config, 'TT-2027-00001-00', 'Thanks!');
	assert.throws(() => app.c.addTaskNote_(stranger, config, 'TT-2027-00001-00', 'Hi'), /Task not found/);
	assert.throws(() => app.c.addTaskNote_(helper, config, 'TT-2027-00001-00', ' '), /Note is required/);
	const [task] = app.list(helper).tasks;
	assert.deepEqual(task.notes.map((note) => note.text), ['Ordered a new net.', 'Thanks!']);
	assert.equal(app.books.tasks.getSheetByName('Notes').rows[0][0], 'Record No.');
});

function plainNotes(value) {
	return JSON.parse(JSON.stringify(value));
}
