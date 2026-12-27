const MAX_BACKLOG_DAYS = 14;
const HEADERS = [
	'Log ID', 'User UID', 'Display Name', 'Work Date', 'Start Time', 'End Time',
	'Minutes', 'Description', 'Supervisor', 'Pre-scheduled', 'Submitted At (UTC)',
	'Status', 'Deleted At (UTC)', 'Attachments (JSON)',
	'Email', 'Log No.',
];
const STATUS_INDEX = HEADERS.indexOf('Status');
const EMAIL_INDEX = HEADERS.indexOf('Email');
const LOG_NUMBER_INDEX = HEADERS.indexOf('Log No.');
const LAST_COLUMN = String.fromCharCode(64 + HEADERS.length);
const DELETED_ROW_FORMULA = '=$L2="DELETED"';

function workLogActions_() {
	return {
		listLogs: (request, { user, config }) => ({
			logs: listRecent_(SpreadsheetApp.openById(config.spreadsheetId), user.localId, new Date()),
		}),
		createLog: (request, { user, config }) => {
			const log = validateLog_(request.log);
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
	return {
		id: input.id,
		workDate: input.workDate,
		startTime: input.startTime,
		endTime: input.endTime,
		minutes: end - start,
		description: requiredText_(input.description, 'Description', 2000),
		supervisor: optionalText_(input.supervisor, 'Supervisor', 100),
		preScheduled: input.preScheduled,
	};
}

function allRows_(spreadsheet) {
	const rows = [];
	for (const sheet of spreadsheet.getSheets()) {
		if (!/^\d{4}$/.test(sheet.getName())) continue;
		const values = sheet.getDataRange().getValues();
		validateHeaders_(values[0]);
		for (let i = 1; i < values.length; i++) {
			if (values[i][0]) rows.push({ sheet, rowNumber: i + 1, values: values[i] });
		}
	}
	return rows;
}

// Columns from Email on were added later and may still be blank in older sheets.
function validateHeaders_(headers) {
	if (HEADERS.some((header, i) => headers?.[i] !== header && (i < EMAIL_INDEX || headers?.[i]))) {
		throw new UserError('A year worksheet has unexpected headers. Contact the coordinator.');
	}
}

function status_(values) {
	const status = String(values[STATUS_INDEX] ?? '').trim().toUpperCase();
	return status === 'ACTIVE' ? '' : status;
}

function publicLog_(row) {
	const value = row.values;
	return {
		id: String(value[0]),
		displayName: String(value[2]),
		workDate: String(value[3]),
		startTime: String(value[4]),
		endTime: String(value[5]),
		minutes: Number(value[6]),
		description: String(value[7]),
		supervisor: String(value[8]),
		preScheduled: value[9] === true,
		submittedAt: String(value[10]),
		paid: status_(value) === 'PAID',
		attachments: JSON.parse(value[13] || '[]').map((file) => ({ name: file.name })),
		number: String(value[LOG_NUMBER_INDEX] ?? ''),
	};
}

function listRecent_(spreadsheet, uid, now) {
	const today = today_(now);
	const earliest = new Date(Date.parse(`${today}T00:00:00Z`) - 27 * DAY_MS).toISOString().slice(0, 10);
	const visible = allRows_(spreadsheet)
		.filter(({ values }) => values[1] === uid && ['', 'PAID'].includes(status_(values)))
		.sort((a, b) => String(b.values[10]).localeCompare(String(a.values[10])));
	const recent = new Set(visible
		.filter(({ values }) => String(values[3]) >= earliest && String(values[3]) <= today)
		.slice(0, 4));
	return visible
		.filter((row) => status_(row.values) === '' || recent.has(row))
		.map(publicLog_);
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

function configureYearSheet_(sheet) {
	const headers = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
	validateHeaders_(headers);
	HEADERS.forEach((header, i) => {
		if (!headers[i]) sheet.getRange(1, i + 1).setValue(header);
	});
	const rules = sheet.getConditionalFormatRules();
	const deletedRows = sheet.getRange(`A2:${LAST_COLUMN}`);
	const hasRule = rules.some((rule) => {
		const condition = rule.getBooleanCondition();
		return condition?.getCriteriaType() === SpreadsheetApp.BooleanCriteria.CUSTOM_FORMULA
			&& condition.getCriteriaValues()[0] === DELETED_ROW_FORMULA
			&& rule.getRanges().some((range) => range.getA1Notation() === deletedRows.getA1Notation());
	});
	if (!hasRule) {
		const rule = SpreadsheetApp.newConditionalFormatRule()
			.whenFormulaSatisfied(DELETED_ROW_FORMULA)
			.setBackground('#eeeeee')
			.setRanges([deletedRows])
			.build();
		sheet.setConditionalFormatRules([rule, ...rules]);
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
		const duplicate = rows.find(({ values }) => values[0] === log.id && values[1] === user.localId);
		if (duplicate) {
			if (!['', 'PAID'].includes(status_(duplicate.values))) throw new UserError('This submission is no longer available.');
			return publicLog_(duplicate);
		}
		if (rows.some(({ values }) => values[0] === log.id)) throw new UserError('Invalid submission ID.');

		const now = new Date();
		const today = today_(now);
		const submissions = rows.filter(({ values }) => values[1] === user.localId)
			.map(({ values }) => new Date(String(values[10])))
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
			.map(({ values }) => values[LOG_NUMBER_INDEX]));
		let created = [];
		let writeAttempted = false;
		try {
			created = saveAttachments_(folderId, 'Work Log', year, number, attachments, now);
			const values = [
				log.id, textCell_(user.localId), textCell_(String(user.displayName || '')),
				textCell_(log.workDate), textCell_(log.startTime), textCell_(log.endTime),
				log.minutes, textCell_(log.description), textCell_(log.supervisor), log.preScheduled,
				textCell_(now.toISOString()), '', '', JSON.stringify(created), textCell_(String(user.email || '')),
				textCell_(number),
			];
			writeAttempted = true;
			sheet.appendRow(values);
			SpreadsheetApp.flush();
			return publicLog_({ values: [
				log.id, user.localId, String(user.displayName || ''), log.workDate, log.startTime,
				log.endTime, log.minutes, log.description, log.supervisor, log.preScheduled,
				now.toISOString(), '', '', JSON.stringify(created), '', number,
			] });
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
		const row = allRows_(spreadsheet).find(({ values }) => values[0] === logId && values[1] === uid);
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
