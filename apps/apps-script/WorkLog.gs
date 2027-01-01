const MAX_BACKLOG_DAYS = 14;
const HEADERS = [
	'Log ID', 'User UID', 'Display Name', 'Email', 'Work Date', 'Start Time', 'End Time',
	'Minutes', 'Description', 'Log No.', 'Supervisor', 'Pre-scheduled', 'Submitted At (UTC)',
	'Status', 'Deleted At (UTC)', 'Attachments (JSON)', 'Hour Type', 'Related To',
];
const LOG = {
	id: 0, uid: 1, displayName: 2, email: 3, workDate: 4, startTime: 5, endTime: 6,
	minutes: 7, description: 8, number: 9, supervisor: 10, preScheduled: 11, submittedAt: 12,
	status: 13, deletedAt: 14, attachments: 15, hourType: 16, related: 17,
};
// Sheets created before Hour Type and Related To were added; those columns were appended, so old rows still line up.
const LEGACY_HEADER_COUNT = 16;
const HOUR_TYPES = ['PAID', 'VOLUNTEER'];
const MAX_RELATED = 10;
const STATUS_INDEX = LOG.status;
const LAST_COLUMN = String.fromCharCode(64 + HEADERS.length);
const DELETED_ROW_FORMULA = `=$${String.fromCharCode(65 + LOG.status)}2="DELETED"`;

function workLogActions_() {
	return {
		listLogs: (request, { user, config }) => {
			const spreadsheet = SpreadsheetApp.openById(config.spreadsheetId);
			const rows = allRows_(spreadsheet);
			return {
				logs: addThumbnails_(spreadsheet, listRecent_(rows, user.localId, new Date())),
				related: relatedOptionsOrNull_(user, config),
				...(isOwner_(user, config) ? { unpaidGroups: unpaidWorkGroups_(rows) } : {}),
			};
		},
		markLogsPaid: (request, { user, config }) => {
			if (!isOwner_(user, config)) throw new UserError('Only the club account can mark work logs paid.');
			return { marked: markLogsPaid_(SpreadsheetApp.openById(config.spreadsheetId), request.uid, request.logIds) };
		},
		createLog: (request, { user, config }) => {
			const log = validateLog_(request.log);
			checkRelated_(user, config, log.related);
			const attachments = validateAttachments_(request.attachments);
			const spreadsheet = SpreadsheetApp.openById(config.spreadsheetId);
			return { log: createLog_(spreadsheet, config.folderId, user, log, attachments) };
		},
		deleteLog: (request, { user, config }) => {
			deleteLog_(SpreadsheetApp.openById(config.spreadsheetId), user.localId, request.logId);
			return {};
		},
	};
}

function validateLog_(input, now = new Date()) {
	if (!input || typeof input !== 'object') throw new UserError('Enter the work log details.');
	if (typeof input.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.id)) {
		throw new UserError('Invalid submission ID. Reload the page and try again.');
	}
	if (!validDate_(input.workDate)) throw new UserError('Enter a valid work date.');
	const today = today_(now);
	if (input.workDate > today) throw new UserError('The date can’t be in the future.');
	const earliest = new Date(Date.parse(`${today}T00:00:00Z`) - MAX_BACKLOG_DAYS * DAY_MS).toISOString().slice(0, 10);
	if (input.workDate < earliest) throw new UserError(`You can log work from the last ${MAX_BACKLOG_DAYS} days only.`);
	const start = minutes_(input.startTime);
	const end = minutes_(input.endTime);
	if (start === null || end === null) throw new UserError('Enter valid start and end times.');
	if (start % 5 !== 0 || end % 5 !== 0) {
		throw new UserError('Choose start and end times in five-minute increments.');
	}
	if (end <= start) {
		throw new UserError('End time must be after start time on the same day.');
	}
	if (input.workDate === today && end > minutes_(Utilities.formatDate(now, TIME_ZONE, 'HH:mm'))) {
		throw new UserError('End time can’t be in the future.');
	}
	if (typeof input.preScheduled !== 'boolean') throw new UserError('Invalid pre-scheduled value.');
	const hourType = input.hourType ?? 'PAID';
	if (!HOUR_TYPES.includes(hourType)) throw new UserError('Choose paid or volunteer hours.');
	const related = input.related ?? [];
	if (!Array.isArray(related) || related.some((number) => typeof number !== 'string' || !/^[A-Z]+-\d{4}-\d{5}(-\d{2})?$/.test(number))) {
		throw new UserError('Invalid related issue or task.');
	}
	if (related.length > MAX_RELATED) throw new UserError(`Choose up to ${MAX_RELATED} related issues or tasks.`);
	return {
		id: input.id,
		workDate: input.workDate,
		startTime: input.startTime,
		endTime: input.endTime,
		minutes: end - start,
		description: requiredText_(input.description, 'Description', 2000),
		supervisor: optionalText_(input.supervisor, 'Supervisor', 100),
		preScheduled: input.preScheduled,
		hourType,
		related: [...new Set(related)],
	};
}

// The user's pending issues (reported or assigned) and open tasks assigned to them, which a work log can be related to.
function relatedOptions_(user, config) {
	const viewer = { uid: user.localId, email: verifiedEmail_(user) };
	const newestFirst = (a, b) => b.number.localeCompare(a.number);
	const tasks = config.tasksSpreadsheetId ? taskRows_(tasksSpreadsheet_(config))
		.filter(({ values }) => !TASK_FINAL_STATUSES.includes(String(values[TASK.status] ?? '')) && isTaskAssignee_(values, viewer))
		.map(({ values }) => ({ kind: 'task', number: String(values[TASK.number]), summary: summaryText_(values[TASK.title]) }))
		.sort(newestFirst) : [];
	const issues = config.issuesSpreadsheetId ? issueRows_(issuesSpreadsheet_(config))
		.filter(({ closed, values }) => !closed && LINKABLE_ISSUE_STATUSES.includes(String(values[ISSUE.status]))
			&& (values[ISSUE.reporterUid] === viewer.uid || isAssignee_(values, viewer)))
		.map(({ values }) => ({ kind: 'issue', number: String(values[ISSUE.number]), summary: summaryText_(values[ISSUE.description]) }))
		.sort(newestFirst) : [];
	return [...tasks, ...issues];
}

// The work log form still works when the issue or task sheets can't be read; it just offers no related items.
function relatedOptionsOrNull_(user, config) {
	try {
		return relatedOptions_(user, config);
	} catch (error) {
		console.error('Work log: could not list related issues and tasks.', error?.stack || String(error));
		return null;
	}
}

function checkRelated_(user, config, related) {
	if (!related.length) return;
	const open = new Set(relatedOptions_(user, config).map(({ number }) => number));
	const closed = related.find((number) => !open.has(number));
	if (closed) throw new UserError(`${closed} is no longer one of your open issues or tasks. Reload the page and try again.`);
}

function isVolunteer_(values) {
	return String(values[LOG.hourType] ?? '').trim().toUpperCase() === 'VOLUNTEER';
}

// Logs still waiting for payment: active paid-hour logs.
function awaitingPayment_(values) {
	return status_(values) === '' && !isVolunteer_(values);
}

function allRows_(spreadsheet) {
	const rows = [];
	for (const sheet of spreadsheet.getSheets()) {
		if (!/^\d{4}$/.test(sheet.getName())) continue;
		const values = timed_('read sheets', () => sheet.getDataRange().getValues());
		// A sheet with only a header row is reformatted on its next use.
		if (values.length < 2) continue;
		validateHeaders_(values[0]);
		for (let i = 1; i < values.length; i++) {
			if (values[i][LOG.id]) rows.push({ sheet, rowNumber: i + 1, values: values[i] });
		}
	}
	return rows;
}

function validateHeaders_(headers) {
	if (HEADERS.some((header, i) => headers?.[i] !== header && (i < LEGACY_HEADER_COUNT || headers?.[i]))) {
		throw new UserError('A year worksheet has unexpected headers. Contact the coordinator.');
	}
}

function status_(values) {
	const status = String(values[LOG.status] ?? '').trim().toUpperCase();
	return status === 'ACTIVE' ? '' : status;
}

function publicLog_(row) {
	const value = row.values;
	return {
		id: String(value[LOG.id]),
		displayName: String(value[LOG.displayName]),
		workDate: String(value[LOG.workDate]),
		startTime: String(value[LOG.startTime]),
		endTime: String(value[LOG.endTime]),
		minutes: Number(value[LOG.minutes]),
		description: String(value[LOG.description]),
		supervisor: String(value[LOG.supervisor]),
		preScheduled: value[LOG.preScheduled] === true,
		submittedAt: String(value[LOG.submittedAt]),
		paid: status_(value) === 'PAID',
		attachments: JSON.parse(value[LOG.attachments] || '[]').map((file) => ({ name: file.name })),
		number: String(value[LOG.number] ?? ''),
		hourType: isVolunteer_(value) ? 'VOLUNTEER' : 'PAID',
		related: String(value[LOG.related] ?? '').split(',').map((number) => number.trim()).filter(Boolean),
	};
}

function listRecent_(rows, uid, now) {
	const today = today_(now);
	const earliest = new Date(Date.parse(`${today}T00:00:00Z`) - 27 * DAY_MS).toISOString().slice(0, 10);
	const visible = rows
		.filter(({ values }) => values[LOG.uid] === uid && ['', 'PAID'].includes(status_(values)))
		.sort((a, b) => String(b.values[LOG.submittedAt]).localeCompare(String(a.values[LOG.submittedAt])));
	const recent = new Set(visible
		.filter(({ values }) => String(values[LOG.workDate]) >= earliest && String(values[LOG.workDate]) <= today)
		.slice(0, 4));
	return visible
		.filter((row) => awaitingPayment_(row.values) || recent.has(row))
		.map(publicLog_);
}

function unpaidWorkGroups_(rows) {
	const groups = new Map();
	const unpaid = rows.filter(({ values }) => values[LOG.uid] && awaitingPayment_(values))
		.sort((a, b) => String(b.values[LOG.submittedAt]).localeCompare(String(a.values[LOG.submittedAt])));
	for (const { values } of unpaid) {
		const uid = String(values[LOG.uid]);
		if (!groups.has(uid)) {
			groups.set(uid, {
				uid, name: String(values[LOG.displayName] || ''), email: String(values[LOG.email] || ''),
				minutes: 0, logs: [],
			});
		}
		const group = groups.get(uid);
		const minutes = Number(values[LOG.minutes]);
		group.minutes += minutes;
		group.logs.push({
			id: String(values[LOG.id]), number: String(values[LOG.number] || ''),
			date: String(values[LOG.workDate]), startTime: String(values[LOG.startTime]), minutes,
			description: [...String(values[LOG.description] ?? '')].slice(0, 60).join(''),
		});
	}
	return [...groups.values()].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
}

function markLogsPaid_(spreadsheet, uid, logIds) {
	if (typeof uid !== 'string' || !uid || !Array.isArray(logIds) || !logIds.length
		|| logIds.some((id) => typeof id !== 'string' || !id)) {
		throw new UserError('Choose a user and their unpaid logs.');
	}
	const selected = new Set(logIds);
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		const rows = allRows_(spreadsheet)
			.filter(({ values }) => String(values[LOG.uid]) === uid && awaitingPayment_(values));
		if (rows.length !== selected.size || rows.some(({ values }) => !selected.delete(String(values[LOG.id])))) {
			throw new UserError('The unpaid logs changed. Review the current list before marking them paid.');
		}
		const ranges = new Map();
		const column = String.fromCharCode(65 + LOG.status);
		for (const { sheet, rowNumber } of rows) {
			if (!ranges.has(sheet)) ranges.set(sheet, []);
			ranges.get(sheet).push(`${column}${rowNumber}`);
		}
		for (const [sheet, cells] of ranges) sheet.getRangeList(cells).setValue('PAID');
		SpreadsheetApp.flush();
		return rows.length;
	} finally {
		lock.releaseLock();
	}
}

function sheetForYear_(spreadsheet, year) {
	let sheet = spreadsheet.getSheetByName(year);
	if (!sheet) {
		sheet = spreadsheet.insertSheet(year);
		sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
	}
	configureYearSheet_(sheet);
	return sheet;
}

function isDeletedRowRule_(rule) {
	const condition = rule.getBooleanCondition();
	return condition?.getCriteriaType() === SpreadsheetApp.BooleanCriteria.CUSTOM_FORMULA
		&& /^=\$[A-Z]+2="DELETED"$/.test(String(condition.getCriteriaValues()[0]));
}

// Writes the current header row when the sheet has no logs yet (including an older
// column layout) and keeps exactly one gray formatting rule for DELETED rows.
function configureYearSheet_(sheet) {
	const headers = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
	if (HEADERS.some((header, i) => headers[i] !== header)) {
		if (sheet.getLastRow() > 1) validateHeaders_(headers);
		sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
	}
	const rules = sheet.getConditionalFormatRules();
	const deletedRows = sheet.getRange(`A2:${LAST_COLUMN}`);
	const deletedRules = rules.filter(isDeletedRowRule_);
	const current = deletedRules.length === 1
		&& deletedRules[0].getBooleanCondition().getCriteriaValues()[0] === DELETED_ROW_FORMULA
		&& deletedRules[0].getRanges().some((range) => range.getA1Notation() === deletedRows.getA1Notation());
	if (!current) {
		const rule = SpreadsheetApp.newConditionalFormatRule()
			.whenFormulaSatisfied(DELETED_ROW_FORMULA)
			.setBackground('#eeeeee')
			.setRanges([deletedRows])
			.build();
		sheet.setConditionalFormatRules([rule, ...rules.filter((existing) => !isDeletedRowRule_(existing))]);
	}
}

function configureExistingYearSheets() {
	const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
	if (!id) throw new Error('Set SPREADSHEET_ID in Script Properties.');
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		for (const sheet of SpreadsheetApp.openById(id).getSheets()) {
			if (/^\d{4}$/.test(sheet.getName())) configureYearSheet_(sheet);
		}
		SpreadsheetApp.flush();
	} finally {
		lock.releaseLock();
	}
}

function createLog_(spreadsheet, folderId, user, log, attachments) {
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		const rows = allRows_(spreadsheet);
		const duplicate = rows.find(({ values }) => values[LOG.id] === log.id && values[LOG.uid] === user.localId);
		if (duplicate) {
			if (!['', 'PAID'].includes(status_(duplicate.values))) throw new UserError('This submission is no longer available.');
			return withThumbnails_(publicLog_(duplicate), attachments.map((file) => file.thumb));
		}
		if (rows.some(({ values }) => values[LOG.id] === log.id)) throw new UserError('Invalid submission ID.');

		const now = new Date();
		const today = today_(now);
		const submissions = rows.filter(({ values }) => values[LOG.uid] === user.localId)
			.map(({ values }) => new Date(String(values[LOG.submittedAt])))
			.filter((date) => !Number.isNaN(date.getTime()) && date <= now);
		if (submissions.filter((date) => today_(date) === today).length >= 2) {
			throw new UserError('You have reached the limit of 2 submissions today.');
		}
		if (submissions.filter((date) => date.getTime() > now.getTime() - 7 * DAY_MS).length >= 7) {
			throw new UserError('You have reached the limit of 7 submissions in the last 7 days.');
		}
		const year = log.workDate.slice(0, 4);
		const sheet = sheetForYear_(spreadsheet, year);
		const number = recordNumber_('WL', year, rows
			.filter((row) => row.sheet.getName() === year)
			.map(({ values }) => values[LOG.number]));
		let created = [];
		let writeAttempted = false;
		try {
			created = saveAttachments_(folderId, 'Work Log', year, number, attachments, now);
			const values = new Array(HEADERS.length).fill('');
			values[LOG.id] = log.id;
			values[LOG.uid] = user.localId;
			values[LOG.displayName] = String(user.displayName || '');
			values[LOG.email] = String(user.email || '');
			values[LOG.workDate] = log.workDate;
			values[LOG.startTime] = log.startTime;
			values[LOG.endTime] = log.endTime;
			values[LOG.minutes] = log.minutes;
			values[LOG.description] = log.description;
			values[LOG.supervisor] = log.supervisor;
			values[LOG.preScheduled] = log.preScheduled;
			values[LOG.hourType] = log.hourType;
			values[LOG.related] = log.related.join(', ');
			values[LOG.submittedAt] = now.toISOString();
			values[LOG.attachments] = JSON.stringify(created);
			values[LOG.number] = number;
			writeAttempted = true;
			// The Log ID and attachment JSON are generated server-side, so they stay plain values.
			sheet.appendRow(values.map((value, i) => (typeof value === 'string' && value
				&& i !== LOG.id && i !== LOG.attachments ? textCell_(value) : value)));
			timed_('write sheet', () => SpreadsheetApp.flush());
			saveThumbnails_(spreadsheet, number, attachments);
			return withThumbnails_(publicLog_({ values }), attachments.map((file) => file.thumb));
		} catch (error) {
			if (!writeAttempted) trashFiles_(created);
			if (writeAttempted) throw new UserError('Could not confirm submission. Retry without changing the form.');
			throw error;
		}
	} finally {
		lock.releaseLock();
	}
}

function deleteLog_(spreadsheet, uid, logId) {
	if (typeof logId !== 'string') throw new UserError('Invalid log ID.');
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		const row = allRows_(spreadsheet).find(({ values }) => values[LOG.id] === logId && values[LOG.uid] === uid);
		if (!row) throw new UserError('Work log not found.');
		const status = status_(row.values);
		if (status === 'PAID') throw new UserError('Paid logs cannot be deleted.');
		if (status === 'DELETED') return;
		if (status !== '') throw new UserError('Work log not found.');
		row.sheet.getRange(row.rowNumber, STATUS_INDEX + 1, 1, 2).setValues([['DELETED', textCell_(new Date().toISOString())]]);
		SpreadsheetApp.flush();
	} finally {
		lock.releaseLock();
	}
}
