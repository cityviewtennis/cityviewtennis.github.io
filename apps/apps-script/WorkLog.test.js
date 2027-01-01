import assert from 'node:assert/strict';
import { loadAppsScript } from './load-apps-script.js';
import { createContext } from 'node:vm';
import test from 'node:test';

const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const user = { localId: 'user-1', displayName: 'Player', email: 'player@example.test' };

function setup() {
	let now = new Date('2027-01-03T17:00:00Z').getTime();
	class Clock extends Date {
		constructor(...args) { super(...(args.length ? args : [now])); }
		static now() { return now; }
	}
	const sheets = [];
	const files = [];
	const folders = [];
	const lookups = [];
	const cache = new Map();
	function cell(value) {
		return typeof value === 'string' && value.startsWith("'") ? value.slice(1) : value;
	}
	class Sheet {
		constructor(name) { this.name = name; this.rows = []; this.rules = []; }
		getName() { return this.name; }
		getDataRange() { return { getValues: () => this.rows }; }
		getRangeList(cells) {
			return { setValue: (value) => {
				for (const address of cells) {
					const [, column, row] = /^([A-Z])(\d+)$/.exec(address);
					this.getRange(Number(row), column.charCodeAt(0) - 64).setValue(value);
				}
			} };
		}
		getConditionalFormatRules() { return this.rules; }
		setConditionalFormatRules(rules) { this.rules = rules; }
		getRange(row, column, rowCount, columnCount) {
			if (typeof row === 'string') return { getA1Notation: () => row };
			const setValues = (values) => {
				while (this.rows.length < row) this.rows.push([]);
				values[0].forEach((value, i) => { this.rows[row - 1][column - 1 + i] = cell(value); });
			};
			return {
				setValues,
				setValue: (value) => setValues([[value]]),
				getValues: () => [this.rows[row - 1]?.slice(column - 1, column - 1 + columnCount) ?? []],
			};
		}
		appendRow(values) { this.rows.push(values.map(cell)); }
		getLastRow() { return this.rows.length; }
		setFrozenRows() {}
	}
	const spreadsheet = {
		getSheets: () => sheets,
		getSheetByName: (name) => sheets.find((sheet) => sheet.name === name),
		insertSheet: (name) => { const sheet = new Sheet(name); sheets.push(sheet); return sheet; },
	};
	const context = createContext({
		Date: Clock,
		console: { error() {} },
		Utilities: {
			formatDate(date, timeZone, format) {
				if (format === 'yyyy-MM-dd_HHmmss') {
					const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
						timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
						hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
					}).formatToParts(date).map(({ type, value }) => [type, value]));
					return `${parts.year}-${parts.month}-${parts.day}_${parts.hour}${parts.minute}${parts.second}`;
				}
				if (format === 'HH:mm') {
					return new Intl.DateTimeFormat('en-GB', {
						timeZone: 'America/Toronto', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
					}).format(date);
				}
				return new Intl.DateTimeFormat('en-CA', {
					timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
				}).format(date);
			},
			base64Decode: (data) => [...Buffer.from(data, 'base64')],
			newBlob: (bytes, type, name) => ({ bytes, type, name }),
		},
		CacheService: { getScriptCache: () => ({ get: (key) => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }) },
		LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
		SpreadsheetApp: {
			openById: () => spreadsheet,
			flush() {},
			BooleanCriteria: { CUSTOM_FORMULA: 'formula' },
			newConditionalFormatRule() {
				let formula, background, ranges;
				return {
					whenFormulaSatisfied(value) { formula = value; return this; },
					setBackground(value) { background = value; return this; },
					setRanges(value) { ranges = value; return this; },
					build: () => ({
						getBooleanCondition: () => ({
							getCriteriaType: () => 'formula',
							getCriteriaValues: () => [formula],
							getBackground: () => background,
						}),
						getRanges: () => ranges,
					}),
				};
			},
		},
		DriveApp: {
			getFolderById: (folderId) => folder(folderId === 'folder' ? '' : folderId),
			getFileById: (fileId) => ({ setTrashed: (value) => { files.find((file) => file.id === fileId).trashed = value; } }),
		},
	});
	function folder(path) {
		const child = (name) => (path ? `${path}/${name}` : name);
		return {
			getId: () => path,
			isTrashed: () => false,
			getFoldersByName: (name) => {
				lookups.push(child(name));
				const matches = folders.filter((existing) => existing === child(name));
				return { hasNext: () => matches.length > 0, next: () => folder(matches.shift()) };
			},
			createFolder: (name) => {
				folders.push(child(name));
				return folder(child(name));
			},
			createFile: (blob) => {
				const file = { id: String(files.length + 1), blob, folder: path, trashed: false };
				files.push(file);
				return { getId: () => file.id };
			},
		};
	}
	loadAppsScript(context);
	function log(number, overrides = {}) {
		return context.validateLog_({
			id: id(number), workDate: '2027-01-03', startTime: '09:15', endTime: '10:45',
			description: 'Clean courts', supervisor: 'Coach', preScheduled: false, ...overrides,
		});
	}
	function create(number, overrides = {}, actor = user, attachments = []) {
		return context.createLog_(spreadsheet, 'folder', actor, log(number, overrides), attachments);
	}
	return {
		context, spreadsheet, files, folders, sheets, log, create, lookups,
		recent: (uid, at = new Date(now)) => context.listRecent_(context.allRows_(spreadsheet), uid, at),
		setTime: (value) => { now = new Date(value).getTime(); },
	};
}

test('validates same-day work and calculates minutes server-side', () => {
	const app = setup();
	assert.equal(app.log(1).minutes, 90);
	assert.throws(() => app.log(2, { endTime: '09:15' }), /End time/);
	assert.throws(() => app.log(2, { workDate: '2027-02-29' }), /valid work date/);
	assert.throws(() => app.log(2, { description: '   ' }), /Description/);
});

test('new logs must start and end on five-minute boundaries', () => {
	const app = setup();
	assert.equal(app.log(1, { startTime: '09:55', endTime: '10:00' }).minutes, 5);
	assert.throws(() => app.log(2, { startTime: '09:16' }), /five-minute increments/);
	assert.throws(() => app.log(3, { endTime: '10:44' }), /five-minute increments/);
});

test('allows today and up to 14 days back, but no future dates or times', () => {
	const app = setup();
	assert.equal(app.log(1, { workDate: '2026-12-20' }).workDate, '2026-12-20');
	assert.throws(() => app.log(2, { workDate: '2026-12-19' }), /last 14 days/);
	assert.throws(() => app.log(3, { workDate: '2027-01-04' }), /future/);
	assert.equal(app.log(4, { startTime: '11:00', endTime: '12:00' }).minutes, 60);
	assert.throws(() => app.log(5, { startTime: '11:00', endTime: '12:05' }), /future/);
	assert.equal(app.log(6, { workDate: '2027-01-02', startTime: '22:00', endTime: '23:55' }).minutes, 115);
});

test('creates yearly tabs and keeps deletion and visibility restricted to the owner', () => {
	const app = setup();
	const attachment = app.context.validateAttachments_([
		{ name: 'image.jpg', type: 'image/jpeg', data: 'YWJj' },
		{ name: 'image.jpg', type: 'image/jpeg', data: 'ZGVm' },
	]);
	const log = app.create(1, { workDate: '2026-12-31', description: '=1+1' }, user, attachment);
	assert.deepEqual(app.files.map((file) => file.blob.name), [
		'WL-2026-00001_2027-01-03_120000_1_image.jpg',
		'WL-2026-00001_2027-01-03_120000_2_image.jpg',
	]);
	assert.deepEqual(Array.from(log.attachments, (file) => file.name), app.files.map((file) => file.blob.name));
	assert.equal(log.number, 'WL-2026-00001');
	assert.equal(app.sheets[0].name, '2026');
	assert.equal(app.sheets[0].rows[1][8], '=1+1');
	assert.equal(app.sheets[0].rows[1][13], '');
	assert.equal(app.sheets[0].rows[1][3], user.email);
	assert.equal(app.sheets[0].rows[1][9], 'WL-2026-00001');
	assert.equal(app.sheets[0].rows[1][15], JSON.stringify([
		{ name: 'WL-2026-00001_2027-01-03_120000_1_image.jpg', id: '1' },
		{ name: 'WL-2026-00001_2027-01-03_120000_2_image.jpg', id: '2' },
	]));
	assert.equal(Object.hasOwn(log, 'email'), false);
	assert.equal(app.files.length, 2);
	assert.throws(() => app.context.deleteLog_(app.spreadsheet, 'other-user', id(1)), /not found/);
	assert.equal(app.recent('other-user').length, 0);
	app.context.deleteLog_(app.spreadsheet, user.localId, id(1));
	assert.equal(app.sheets[0].rows[1][13], 'DELETED');
	assert.equal(app.files[0].trashed, false);
	assert.equal(app.recent(user.localId).length, 0);
});

test('daily limits include deleted entries and retries do not duplicate them', () => {
	const app = setup();
	app.create(1);
	app.context.deleteLog_(app.spreadsheet, user.localId, id(1));
	app.create(2);
	assert.throws(() => app.create(3), /limit of 2 submissions today/);
	assert.equal(app.sheets[0].rows.length, 3);
	assert.equal(app.create(2).id, id(2));
	assert.equal(app.sheets[0].rows.length, 3);
});

test('the rolling seven-day limit spans year sheets and includes deleted logs', () => {
	const app = setup();
	for (let i = 0; i < 7; i++) {
		const time = new Date(Date.parse('2026-12-28T17:00:00Z') + i * 86400000).toISOString();
		app.setTime(time);
		app.create(i + 1, { workDate: time.slice(0, 10) });
	}
	app.context.deleteLog_(app.spreadsheet, user.localId, id(1));
	app.setTime('2027-01-04T16:59:59Z');
	assert.throws(() => app.create(8), /limit of 7 submissions/);
	app.setTime('2027-01-04T17:00:00Z');
	assert.equal(app.create(8).id, id(8));
});

test('history combines four recent logs with all unpaid logs, excluding spam and deleted logs', () => {
	const app = setup();
	const entries = [
		['2026-12-06', 'PAID'], ['2026-12-06', 'ACTIVE'], ['2026-12-07', 'PAID'],
		['2026-12-25', 'PAID'], ['2026-12-31', ''], ['2027-01-01', 'PAID'],
		['2027-01-02', 'PAID'], ['2027-01-03', 'SPAM'], ['2027-01-03', 'DELETED'],
	];
	for (let i = 0; i < entries.length; i++) {
		const [workDate, status] = entries[i];
		app.setTime(new Date(Date.parse(`${workDate}T17:00:00Z`) + i * 60000).toISOString());
		app.create(i + 1, { workDate });
		app.spreadsheet.getSheetByName(workDate.slice(0, 4)).rows.at(-1)[13] = status;
	}
	const logs = app.recent(user.localId);
	assert.deepEqual(Array.from(logs, (log) => [log.id, log.paid]), [
		[id(7), true], [id(6), true], [id(5), false], [id(4), true], [id(2), false],
	]);
	assert.throws(() => app.context.deleteLog_(app.spreadsheet, user.localId, id(7)), /Paid logs cannot be deleted/);
	assert.equal(app.spreadsheet.getSheetByName('2027').rows[2][13], 'PAID');
});

test('only the verified owner can see grouped unpaid logs or mark them paid', () => {
	const app = setup();
	const other = { ...user, localId: 'user-2', email: 'other@example.test' };
	const owner = { email: 'owner@example.test', emailVerified: true, localId: 'owner' };
	const config = { ownerEmail: owner.email, adminEmails: [owner.email, other.email] };
	const actions = app.context.workLogActions_();
	app.setTime('2026-12-01T17:00:00Z');
	app.create(1, { workDate: '2026-12-01' });
	app.sheets[0].rows[1][13] = 'ACTIVE';
	app.setTime('2027-01-03T17:00:00Z');
	const preview = `${'a'.repeat(59)}🎾`;
	app.create(2, { endTime: '10:00', description: `${preview} not shown in the preview` });
	app.create(3, { hourType: 'VOLUNTEER' });
	app.create(4, {}, other);
	app.create(5, {}, other);
	app.sheets[1].rows.at(-1)[13] = 'PAID';
	app.setTime('2027-01-04T17:00:00Z');
	app.create(6, { workDate: '2027-01-04' }, other);
	app.sheets[1].rows.at(-1)[13] = 'SPAM';
	app.create(7, { workDate: '2027-01-04' }, other);
	app.context.deleteLog_(app.spreadsheet, other.localId, id(7));

	const request = { uid: user.localId, logIds: [id(1), id(2)] };
	for (const actor of [{ ...other, emailVerified: true }, { ...owner, emailVerified: false }]) {
		assert.equal(Object.hasOwn(actions.listLogs({}, { user: actor, config }), 'unpaidGroups'), false);
		assert.throws(() => actions.markLogsPaid(request, { user: actor, config }), /Only the club account/);
	}
	const ctx = { user: owner, config };
	const groups = actions.listLogs({}, ctx).unpaidGroups;
	assert.deepEqual(Array.from(groups, (group) => [group.uid, group.minutes, Array.from(group.logs, (log) => log.id)]), [
		[user.localId, 135, [id(2), id(1)]], [other.localId, 90, [id(4)]],
	]);
	const { date, startTime, minutes, description } = groups[0].logs[0];
	assert.deepEqual({ date, startTime, minutes, description }, {
		date: '2027-01-03', startTime: '09:15', minutes: 45, description: preview,
	});
	assert.equal(groups[0].logs[1].description, 'Clean courts');
	assert.throws(() => actions.markLogsPaid({ ...request, logIds: [id(1)] }, ctx), /unpaid logs changed/);
	assert.throws(() => actions.markLogsPaid({ ...request, logIds: [id(1), id(4)] }, ctx), /unpaid logs changed/);
	assert.equal(app.sheets[0].rows[1][13], 'ACTIVE');
	assert.equal(actions.markLogsPaid(request, ctx).marked, 2);
	assert.equal(app.sheets[0].rows[1][13], 'PAID');
	const paidLog = app.recent(user.localId).find((log) => log.id === id(2));
	assert.equal(paidLog.paid, true);
	assert.equal(paidLog.description, `${preview} not shown in the preview`);
	assert.deepEqual(app.sheets[1].rows.slice(1).map((row) => row[13]), ['PAID', '', '', 'PAID', 'SPAM', 'DELETED']);
	assert.deepEqual(Array.from(actions.listLogs({}, ctx).unpaidGroups, (group) => group.uid), [other.localId]);
});

test('an empty sheet with the old column layout gets the new headers and one gray DELETED rule', () => {
	const app = setup();
	const sheet = app.spreadsheet.insertSheet('2027');
	sheet.rows = [[
		'Log ID', 'User UID', 'Display Name', 'Work Date', 'Start Time', 'End Time', 'Minutes', 'Description',
		'Supervisor', 'Pre-scheduled', 'Submitted At (UTC)', 'Status', 'Deleted At (UTC)', 'Attachments (JSON)', 'Email',
	]];
	const otherRule = { getBooleanCondition: () => null };
	const oldRule = app.context.SpreadsheetApp.newConditionalFormatRule()
		.whenFormulaSatisfied('=$L2="DELETED"').setRanges([sheet.getRange('A2:O')]).build();
	sheet.rules = [oldRule, otherRule];
	assert.equal(app.recent(user.localId).length, 0);
	app.context.configureYearSheet_(sheet);
	app.context.configureYearSheet_(sheet);
	assert.deepEqual(sheet.rows[0].slice(0, 5), ['Log ID', 'User UID', 'Display Name', 'Email', 'Work Date']);
	assert.equal(sheet.rows[0][9], 'Log No.');
	assert.equal(sheet.rules.length, 2);
	assert.equal(sheet.rules[1], otherRule);
	assert.equal(sheet.rules[0].getBooleanCondition().getCriteriaValues()[0], '=$N2="DELETED"');
	assert.equal(sheet.rules[0].getBooleanCondition().getBackground(), '#eeeeee');
	assert.equal(sheet.rules[0].getRanges()[0].getA1Notation(), 'A2:R');
	assert.equal(app.create(1).number, 'WL-2027-00001');
});

test('hour type and related items are saved, and volunteer logs never wait for payment', () => {
	const app = setup();
	assert.equal(app.log(1).hourType, 'PAID');
	assert.throws(() => app.log(1, { hourType: 'FREE' }), /paid or volunteer/);
	assert.throws(() => app.log(1, { related: ['=HYPERLINK()'] }), /Invalid related/);
	assert.deepEqual(Array.from(app.log(1, { related: ['TT-2027-00001-00', 'TT-2027-00001-00'] }).related), ['TT-2027-00001-00']);

	const days = ['2026-12-28', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];
	days.forEach((workDate, i) => {
		app.setTime(new Date(Date.parse(`${workDate}T17:00:00Z`) + i * 60000).toISOString());
		const overrides = i === 0 ? { hourType: 'VOLUNTEER', related: ['TT-2027-00001-00', 'ISS-2027-00002'] } : {};
		const log = app.create(i + 1, { workDate, ...overrides });
		if (i === 0) assert.deepEqual([log.hourType, Array.from(log.related)], ['VOLUNTEER', ['TT-2027-00001-00', 'ISS-2027-00002']]);
		if (i >= 2) app.spreadsheet.getSheetByName(workDate.slice(0, 4)).rows.at(-1)[13] = 'PAID';
	});
	const row = app.spreadsheet.getSheetByName('2026').rows[1];
	assert.deepEqual(Array.from(row.slice(16)), ['VOLUNTEER', 'TT-2027-00001-00, ISS-2027-00002']);
	const logs = app.recent(user.localId);
	assert.deepEqual(Array.from(logs, (log) => log.id), [id(6), id(5), id(4), id(3), id(2)],
		'the unpaid paid-hours log stays listed; the older volunteer log drops off like a paid one');
});

test('a sheet with rows from before Hour Type and Related To is upgraded in place', () => {
	const app = setup();
	app.create(1);
	const sheet = app.spreadsheet.getSheetByName('2027');
	sheet.rows = sheet.rows.map((values) => values.slice(0, 16));
	const [log] = app.recent(user.localId, new Date('2027-01-03T17:00:00Z'));
	assert.deepEqual([log.hourType, log.related.length], ['PAID', 0]);
	app.context.configureYearSheet_(sheet);
	assert.deepEqual(Array.from(sheet.rows[0].slice(15)), ['Attachments (JSON)', 'Hour Type', 'Related To']);
	assert.equal(sheet.rows[1][0], id(1));
	assert.equal(app.create(2, { hourType: 'VOLUNTEER' }).hourType, 'VOLUNTEER');
});

test('a sheet that still has rows in another column layout is left unchanged', () => {
	const app = setup();
	const sheet = app.spreadsheet.insertSheet('2027');
	sheet.rows = [['Log ID', 'User UID', 'Display Name', 'Work Date'], [id(9), 'user-1', 'Player', '2027-01-02']];
	assert.throws(() => app.context.configureYearSheet_(sheet), /unexpected headers/);
	assert.throws(() => app.create(1), /unexpected headers/);
	assert.equal(sheet.rows[0][3], 'Work Date');
});

test('rejects too many or oversized attachments', () => {
	const app = setup();
	assert.throws(() => app.context.validateAttachments_(Array(4).fill({ name: 'a', data: '' })), /at most 3/);
	assert.throws(() => app.context.validateAttachments_([{ name: 'a', data: 'A'.repeat(7 * 1024 * 1024) }]), /exceeds 5 MB/);
	assert.throws(() => app.context.validateAttachments_([{ name: 'a', data: 'not base64' }]), /invalid/);
	assert.throws(() => app.context.validateAttachments_([{ name: 'a', data: 'YW=j' }]), /invalid/);
});

test('photo previews are saved in a Thumbnails tab and returned with the log', () => {
	const app = setup();
	const thumb = `data:image/jpeg;base64,${'A'.repeat(400)}`;
	const files = app.context.validateAttachments_([
		{ name: 'court.jpg', type: 'image/jpeg', data: 'YWJj', thumb },
		{ name: 'notes.pdf', type: 'application/pdf', data: 'YWJj' },
	]);
	const log = app.create(1, {}, user, files);
	assert.deepEqual(Array.from(log.attachments, (file) => file.thumb ?? ''), [thumb, '']);
	assert.deepEqual(Array.from(app.spreadsheet.getSheetByName('Thumbnails').rows[1]), ['WL-2027-00001', JSON.stringify([thumb, ''])]);
	assert.equal(app.create(1, {}, user, files).attachments[0].thumb, thumb, 'a retried submission keeps its preview');
	const [listed] = app.context.addThumbnails_(app.spreadsheet, app.recent(user.localId));
	assert.equal(listed.attachments[0].thumb, thumb);
	assert.equal(listed.attachments[1].thumb, undefined);

	const bad = (value) => () => app.context.validateAttachments_([{ name: 'a.jpg', data: 'YWJj', thumb: value }]);
	assert.throws(bad('data:image/svg+xml;base64,PHN2Zz4='), /preview is invalid/);
	assert.throws(bad('javascript:alert(1)'), /preview is invalid/);
	assert.throws(bad(`data:image/jpeg;base64,${'A'.repeat(14000)}`), /preview is invalid/);
});

test('stores uploads in app/year/Photos or Files folders, reusing existing folders', () => {
	const app = setup();
	const upload = (name, type) => app.context.validateAttachments_([{ name, type, data: 'YWJj' }]);
	app.create(1, { workDate: '2026-12-31' }, user, upload('image.jpg', 'image/jpeg'));
	app.create(2, { workDate: '2027-01-02' }, user, upload('receipt.pdf', 'application/pdf'));
	app.setTime('2027-01-04T17:00:00Z');
	app.create(3, { workDate: '2027-01-04' }, user, upload('image.jpg', 'image/jpeg'));
	app.create(4, { workDate: '2027-01-04' });
	assert.deepEqual(app.files.map((file) => `${file.folder}/${file.blob.name}`), [
		'Work Log/2026/Photos/WL-2026-00001_2027-01-03_120000_image.jpg',
		'Work Log/2027/Files/WL-2027-00001_2027-01-03_120000_receipt.pdf',
		'Work Log/2027/Photos/WL-2027-00002_2027-01-04_120000_image.jpg',
	]);
	assert.deepEqual(app.folders, [
		'Work Log', 'Work Log/2026', 'Work Log/2026/Photos', 'Work Log/2027', 'Work Log/2027/Files',
		'Work Log/2027/Photos',
	]);
});

test('log numbers count up per work year, continue from the highest and survive retries', () => {
	const app = setup();
	app.create(1, { workDate: '2027-01-02' });
	app.spreadsheet.getSheetByName('2027').rows[1][9] = 'WL-2027-00041';
	app.create(2, { workDate: '2027-01-03' });
	assert.equal(app.create(2, { workDate: '2027-01-03' }).number, 'WL-2027-00042');
	app.setTime('2027-01-04T17:00:00Z');
	assert.equal(app.create(3, { workDate: '2026-12-31' }).number, 'WL-2026-00001');
	assert.equal(app.create(4, { workDate: '2027-01-04' }).number, 'WL-2027-00043');
	const listed = app.recent(user.localId, new Date('2027-01-04T17:00:00Z'));
	assert.deepEqual(Array.from(listed, (log) => log.number).sort(), [
		'WL-2026-00001', 'WL-2027-00041', 'WL-2027-00042', 'WL-2027-00043',
	]);
});

test('accepts a file just under the 5 MB limit', () => {
	const app = setup();
	const data = Buffer.alloc(5 * 1024 * 1024 - 1, 7).toString('base64');
	const [file] = app.context.validateAttachments_([{ name: 'photo.jpg', type: 'image/jpeg', data }]);
	assert.equal(file.bytes.length, 5 * 1024 * 1024 - 1);
});

test('the attachment folder is found once, then remembered', () => {
	const app = setup();
	const photo = () => app.context.validateAttachments_([{ name: 'a.jpg', type: 'image/jpeg', data: 'YWJj' }]);
	app.create(1, {}, user, photo());
	assert.deepEqual(app.lookups, ['Work Log', 'Work Log/2027', 'Work Log/2027/Photos']);
	app.create(2, {}, user, photo());
	assert.equal(app.lookups.length, 3, 'the second upload reuses the cached folder');
	assert.deepEqual(app.files.map((file) => file.folder), ['Work Log/2027/Photos', 'Work Log/2027/Photos']);
});
