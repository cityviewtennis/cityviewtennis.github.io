const FIREBASE_AUTH_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=';
const TIME_ZONE = 'America/Toronto';
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BYTES = 22 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BACKLOG_DAYS = 14;
const HEADERS = [
	'Log ID', 'User UID', 'Display Name', 'Work Date', 'Start Time', 'End Time',
	'Minutes', 'Description', 'Supervisor', 'Pre-scheduled', 'Submitted At (UTC)',
	'Status', 'Deleted At (UTC)', 'Attachments (JSON)',
	'Email',
];
const STATUS_INDEX = HEADERS.indexOf('Status');
const EMAIL_INDEX = HEADERS.indexOf('Email');
const DELETED_ROW_FORMULA = '=$L2="DELETED"';

function doPost(event) {
	try {
		if (!event?.postData || event.postData.length > MAX_REQUEST_BYTES) {
			throw new UserError('Request is too large or invalid.');
		}
		const request = JSON.parse(event.postData.contents);
		if (!request || typeof request.idToken !== 'string') throw new UserError('Invalid request.');
		if (!['checkConnection', 'listLogs', 'createLog', 'deleteLog'].includes(request.action)) {
			throw new UserError('Invalid request.');
		}
		const properties = PropertiesService.getScriptProperties();
		const config = {
			apiKey: properties.getProperty('FIREBASE_API_KEY'),
			projectId: properties.getProperty('FIREBASE_PROJECT_ID'),
			spreadsheetId: properties.getProperty('SPREADSHEET_ID'),
			folderId: properties.getProperty('DRIVE_FOLDER_ID'),
		};
		if (Object.values(config).some((value) => !value)) {
			throw new UserError('The server is not configured.');
		}
		const user = authenticate_(request.idToken, config);
		const spreadsheet = SpreadsheetApp.openById(config.spreadsheetId);
		if (request.action === 'checkConnection') {
			spreadsheet.getName();
			DriveApp.getFolderById(config.folderId).getName();
			return jsonResponse_({ ok: true, action: 'checkConnection', verified: true });
		}
		if (request.action === 'listLogs') {
			return jsonResponse_({ ok: true, action: 'listLogs', logs: listRecent_(spreadsheet, user.localId, new Date()) });
		}
		if (request.action === 'createLog') {
			const log = validateLog_(request.log);
			const attachments = validateAttachments_(request.attachments);
			return jsonResponse_({ ok: true, action: 'createLog', log: createLog_(spreadsheet, config.folderId, user, log, attachments) });
		}
		if (request.action === 'deleteLog') {
			deleteLog_(spreadsheet, user.localId, request.logId);
			return jsonResponse_({ ok: true, action: 'deleteLog' });
		}
		throw new UserError('Invalid request.');
	} catch (error) {
		if (error instanceof UserError) return jsonResponse_({ ok: false, error: error.message });
		console.error('Work log request failed.', error?.stack || String(error));
		return jsonResponse_({ ok: false, error: 'Request failed. Check Apps Script settings and permissions.' });
	}
}

class UserError extends Error {}

function authenticate_(idToken, config) {
	const response = UrlFetchApp.fetch(FIREBASE_AUTH_URL + encodeURIComponent(config.apiKey), {
		method: 'post',
		contentType: 'application/json',
		payload: JSON.stringify({ idToken }),
		muteHttpExceptions: true,
	});
	if (response.getResponseCode() !== 200) throw new UserError('Unable to verify your sign-in. Please sign in again.');
	const user = JSON.parse(response.getContentText()).users?.[0];
	if (!user || user.disabled || !validTokenClaims_(idToken, user, config.projectId)) {
		throw new UserError('Unable to verify your sign-in. Please sign in again.');
	}
	return user;
}

function validTokenClaims_(token, user, projectId) {
	try {
		const parts = token.split('.');
		if (parts.length !== 3) return false;
		const payload = parts[1] + '='.repeat((4 - parts[1].length % 4) % 4);
		const claims = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(payload)).getDataAsString());
		const now = Math.floor(Date.now() / 1000);
		const validSince = Number(user.validSince || 0);
		return claims.aud === projectId
			&& claims.iss === `https://securetoken.google.com/${projectId}`
			&& claims.sub === user.localId
			&& typeof claims.exp === 'number' && claims.exp > now
			&& typeof claims.auth_time === 'number' && claims.auth_time <= now
			&& Number.isFinite(validSince) && claims.auth_time >= validSince;
	} catch (error) {
		return false;
	}
}

function requiredText_(value, name, maxLength) {
	if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
		throw new UserError(`${name} is required and must be at most ${maxLength} characters.`);
	}
	return value.trim();
}

function validDate_(value) {
	if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function minutes_(value) {
	if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
	return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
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

function optionalText_(value, name, maxLength) {
	if (typeof value !== 'string' || value.trim().length > maxLength) {
		throw new UserError(`${name} must be at most ${maxLength} characters.`);
	}
	return value.trim();
}

function validateAttachments_(input) {
	if (!Array.isArray(input) || input.length > 3) throw new UserError('Attach at most 3 files.');
	return input.map((file) => {
		const name = requiredText_(file?.name, 'File name', 255);
		if (typeof file.data !== 'string' || file.data.length > Math.ceil(MAX_FILE_BYTES / 3) * 4
			|| !validBase64_(file.data)) {
			throw new UserError('A file is invalid or exceeds 5 MB.');
		}
		const bytes = Utilities.base64Decode(file.data);
		if (bytes.length > MAX_FILE_BYTES) throw new UserError('Each file must be at most 5 MB.');
		const type = typeof file.type === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(file.type)
			? file.type : 'application/octet-stream';
		return { name, type, bytes };
	});
}

// A repeated-group regex overflows the V8 stack on multi-megabyte uploads.
function validBase64_(data) {
	if (data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(data)) return false;
	const padding = data.indexOf('=');
	return padding === -1 || (padding >= data.length - 2 && /^=+$/.test(data.slice(padding)));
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

function validateHeaders_(headers) {
	if (HEADERS.slice(0, EMAIL_INDEX).some((header, i) => headers?.[i] !== header)
		|| (headers[EMAIL_INDEX] && headers[EMAIL_INDEX] !== HEADERS[EMAIL_INDEX])) {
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
	};
}

function today_(now) {
	return Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd');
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
	if (!headers[EMAIL_INDEX]) {
		sheet.getRange(1, EMAIL_INDEX + 1).setValue(HEADERS[EMAIL_INDEX]);
	}
	const rules = sheet.getConditionalFormatRules();
	const deletedRows = sheet.getRange('A2:O');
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

// Run from the editor to check Drive write access; creates and trashes a tiny file.
function testAttachmentUpload() {
	const id = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID');
	if (!id) throw new Error('Set DRIVE_FOLDER_ID in Script Properties.');
	const [attachment] = validateAttachments_([{ name: 'upload-test.txt', type: 'text/plain', data: 'dGVzdA==' }]);
	const file = DriveApp.getFolderById(id).createFile(
		Utilities.newBlob(attachment.bytes, attachment.type, attachment.name),
	);
	file.setTrashed(true);
	console.log('Attachment upload test succeeded.');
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

function textCell_(value) {
	return `'${value}`;
}

function yearFolder_(folderId, year) {
	const parent = DriveApp.getFolderById(folderId);
	const existing = parent.getFoldersByName(year);
	return existing.hasNext() ? existing.next() : parent.createFolder(year);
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
		const sheet = sheetForYear_(spreadsheet, log.workDate.slice(0, 4));
		const folder = attachments.length ? yearFolder_(folderId, log.workDate.slice(0, 4)) : null;
		const created = [];
		let writeAttempted = false;
		try {
			const stamp = Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd_HHmmss');
			for (const [index, attachment] of attachments.entries()) {
				const name = `${stamp}_${log.id.slice(0, 8)}_${index + 1}_${attachment.name}`;
				const file = folder.createFile(Utilities.newBlob(attachment.bytes, attachment.type, name));
				created.push({ id: file.getId(), name });
			}
			const values = [
				log.id, textCell_(user.localId), textCell_(String(user.displayName || '')),
				textCell_(log.workDate), textCell_(log.startTime), textCell_(log.endTime),
				log.minutes, textCell_(log.description), textCell_(log.supervisor), log.preScheduled,
				textCell_(now.toISOString()), '', '', JSON.stringify(created), textCell_(String(user.email || '')),
			];
			writeAttempted = true;
			sheet.appendRow(values);
			SpreadsheetApp.flush();
			return publicLog_({ values: [
				log.id, user.localId, String(user.displayName || ''), log.workDate, log.startTime,
				log.endTime, log.minutes, log.description, log.supervisor, log.preScheduled,
				now.toISOString(), '', '', JSON.stringify(created),
			] });
		} catch (error) {
			if (!writeAttempted) {
				for (const file of created) {
					try {
						DriveApp.getFileById(file.id).setTrashed(true);
					} catch (cleanupError) {
						console.error('Could not clean up an attachment after a failed submission.');
					}
				}
			}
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

function jsonResponse_(body) {
	return ContentService.createTextOutput(JSON.stringify(body))
		.setMimeType(ContentService.MimeType.JSON);
}
