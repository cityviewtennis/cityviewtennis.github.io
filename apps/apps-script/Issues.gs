const ISSUE_HEADERS = [
	'Issue No.', 'Issue ID', 'Status', 'Reported On', 'Description',
	'Reporter Name', 'Reporter Email', 'Reporter UID', 'Assignee Email', 'Resolved On',
	'Submitted At (UTC)', 'Assigned At (UTC)', 'Resolved At (UTC)', 'Completed At (UTC)', 'Closed At (UTC)',
	'Attachments (JSON)',
];
const ISSUE = {
	number: 0, id: 1, status: 2, reportedOn: 3, description: 4,
	reporterName: 5, reporterEmail: 6, reporterUid: 7, assignee: 8, resolvedOn: 9,
	submittedAt: 10, assignedAt: 11, resolvedAt: 12, completedAt: 13, closedAt: 14, attachments: 15,
};
const ISSUE_DAILY_LIMIT = 5;
const ISSUE_ROLLING_LIMIT = 10;
const ISSUE_ROLLING_DAYS = 28;
const ISSUE_BACKLOG_DAYS = 14;
const ASSIGNABLE_STATUSES = ['OPEN', 'ASSIGNED', 'RESOLVED'];
const ASSIGNEES_SHEET = 'Assignees';
const ASSIGNEE_HEADERS = ['Email', 'Last Assigned (UTC)'];

function issueActions_() {
	return {
		listIssues: (request, { user, config }) => listIssues_(issuesSpreadsheet_(config), user, config),
		createIssue: (request, { user, config }) => {
			const issue = validateIssue_(request.issue);
			const attachments = validateAttachments_(request.attachments);
			return { issue: createIssue_(issuesSpreadsheet_(config), config.folderId, user, config, issue, attachments) };
		},
		assignIssue: (request, { user, config }) => assignIssue_(
			issuesSpreadsheet_(config), user, config, request.issueNumber, request.assigneeEmail,
		),
		resolveIssue: (request, { user, config }) => resolveIssue_(
			issuesSpreadsheet_(config), user, config, request.issueNumber, request.resolvedDate, request.resolvedTime,
		),
		completeIssue: (request, { user, config }) => completeIssue_(issuesSpreadsheet_(config), user, config, request.issueNumber),
		closeIssue: (request, { user, config }) => closeIssue_(issuesSpreadsheet_(config), user, config, request.issueNumber),
	};
}

function issuesSpreadsheet_(config) {
	if (!config.issuesSpreadsheetId) throw new UserError('The Issue Tracker is not set up yet.');
	return SpreadsheetApp.openById(config.issuesSpreadsheetId);
}

// Returns "yyyy-MM-dd HH:mm" in Toronto time; label is "reported" or "resolved".
function pastDateTime_(date, time, now, label) {
	if (!validDate_(date) || minutes_(time) === null) throw new UserError(`Enter a valid ${label} date and time.`);
	const value = `${date} ${time}`;
	if (value > `${today_(now)} ${Utilities.formatDate(now, TIME_ZONE, 'HH:mm')}`) {
		throw new UserError(`The ${label} date and time can’t be in the future.`);
	}
	return value;
}

function validateIssue_(input, now = new Date()) {
	if (!input || typeof input !== 'object') throw new UserError('Enter the issue details.');
	if (!validUuid_(input.id)) throw new UserError('Invalid submission ID. Reload the page and try again.');
	const reportedOn = pastDateTime_(input.reportedDate, input.reportedTime, now, 'reported');
	const earliest = new Date(Date.parse(`${today_(now)}T00:00:00Z`) - ISSUE_BACKLOG_DAYS * DAY_MS).toISOString().slice(0, 10);
	if (input.reportedDate < earliest) throw new UserError(`You can report issues from the last ${ISSUE_BACKLOG_DAYS} days only.`);
	return { id: input.id, reportedOn, description: requiredText_(input.description, 'Description', 4000) };
}

// Open issues live in a tab per year ("2027"); closed ones move to "2027 Closed".
function issueRows_(spreadsheet) {
	const rows = [];
	for (const sheet of spreadsheet.getSheets()) {
		const match = /^(\d{4})( Closed)?$/.exec(sheet.getName());
		if (!match) continue;
		const values = timed_('read sheets', () => sheet.getDataRange().getValues());
		if (ISSUE_HEADERS.some((header, i) => values[0]?.[i] !== header)) {
			throw new UserError('An issue worksheet has unexpected headers. Contact the coordinator.');
		}
		for (let i = 1; i < values.length; i++) {
			if (values[i][ISSUE.number]) {
				rows.push({ sheet, rowNumber: i + 1, year: match[1], closed: Boolean(match[2]), values: values[i] });
			}
		}
	}
	return rows;
}

function issueSheet_(spreadsheet, name) {
	let sheet = spreadsheet.getSheetByName(name);
	if (!sheet) {
		sheet = spreadsheet.insertSheet(name);
		sheet.getRange(1, 1, 1, ISSUE_HEADERS.length).setValues([ISSUE_HEADERS]);
		sheet.setFrozenRows(1);
	}
	return sheet;
}

function sheetValues_(values) {
	return values.map((value) => (typeof value === 'string' && value ? textCell_(value) : value));
}

function viewer_(user, config) {
	return { uid: user.localId, email: verifiedEmail_(user), admin: isAdmin_(user, config) };
}

function isAssignee_(values, viewer) {
	return Boolean(viewer.email) && String(values[ISSUE.assignee] ?? '').trim().toLowerCase() === viewer.email;
}

function publicIssue_(values, viewer, taskNotes = new Map()) {
	const status = String(values[ISSUE.status]);
	const issue = {
		number: String(values[ISSUE.number]),
		id: String(values[ISSUE.id]),
		status,
		reportedOn: String(values[ISSUE.reportedOn]),
		description: String(values[ISSUE.description]),
		reporterName: String(values[ISSUE.reporterName] ?? ''),
		assigneeEmail: String(values[ISSUE.assignee] ?? ''),
		resolvedOn: String(values[ISSUE.resolvedOn] ?? ''),
		submittedAt: String(values[ISSUE.submittedAt]),
		attachments: JSON.parse(values[ISSUE.attachments] || '[]').map((file) => ({ name: file.name })),
		taskNotes: taskNotes.get(String(values[ISSUE.number])) ?? [],
		mine: values[ISSUE.reporterUid] === viewer.uid,
		canAssign: viewer.admin && ASSIGNABLE_STATUSES.includes(status),
		canResolve: status === 'ASSIGNED' && (viewer.admin || isAssignee_(values, viewer)),
		canComplete: viewer.admin && status === 'RESOLVED',
		canClose: viewer.admin && status !== 'CLOSED',
	};
	if (viewer.admin) issue.reporterEmail = String(values[ISSUE.reporterEmail] ?? '');
	return issue;
}

// Reporters see their own issues, assignees see issues assigned to them, admins see all; newest first.
function listIssues_(spreadsheet, user, config) {
	const viewer = viewer_(user, config);
	const taskNotes = issueTaskNotes_(spreadsheet);
	const issues = issueRows_(spreadsheet)
		.filter(({ closed, values }) => !closed
			&& (viewer.admin || values[ISSUE.reporterUid] === viewer.uid || isAssignee_(values, viewer)))
		.sort((a, b) => String(b.values[ISSUE.number]).localeCompare(String(a.values[ISSUE.number])))
		.map(({ values }) => publicIssue_(values, viewer, taskNotes));
	addThumbnails_(spreadsheet, issues);
	const assignees = viewer.admin
		? emailList_([...teamEmails_(config, 'HELPER'), ...assigneeEmails_(spreadsheet)].join(',')) : [];
	return { issues, isAdmin: viewer.admin, assignees };
}

function createIssue_(spreadsheet, folderId, user, config, issue, attachments) {
	const viewer = viewer_(user, config);
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		const rows = issueRows_(spreadsheet);
		const duplicate = rows.find(({ values }) => values[ISSUE.id] === issue.id && values[ISSUE.reporterUid] === user.localId);
		const thumbs = attachments.map((file) => file.thumb);
		if (duplicate) return withThumbnails_(publicIssue_(duplicate.values, viewer), thumbs);
		if (rows.some(({ values }) => values[ISSUE.id] === issue.id)) throw new UserError('Invalid submission ID.');

		const now = new Date();
		const today = today_(now);
		const submissions = rows.filter(({ values }) => values[ISSUE.reporterUid] === user.localId)
			.map(({ values }) => new Date(String(values[ISSUE.submittedAt])))
			.filter((date) => !Number.isNaN(date.getTime()) && date <= now);
		if (submissions.filter((date) => today_(date) === today).length >= ISSUE_DAILY_LIMIT) {
			throw new UserError(`You have reached the limit of ${ISSUE_DAILY_LIMIT} issues today.`);
		}
		if (submissions.filter((date) => date.getTime() > now.getTime() - ISSUE_ROLLING_DAYS * DAY_MS).length >= ISSUE_ROLLING_LIMIT) {
			throw new UserError(`You have reached the limit of ${ISSUE_ROLLING_LIMIT} issues in the last ${ISSUE_ROLLING_DAYS} days.`);
		}
		const year = issue.reportedOn.slice(0, 4);
		const sheet = issueSheet_(spreadsheet, year);
		const number = recordNumber_('ISS', year, rows.filter((row) => row.year === year).map(({ values }) => values[ISSUE.number]));
		let created = [];
		let writeAttempted = false;
		try {
			created = saveAttachments_(folderId, 'Issue Tracker', year, number, attachments, now);
			const values = new Array(ISSUE_HEADERS.length).fill('');
			values[ISSUE.number] = number;
			values[ISSUE.id] = issue.id;
			values[ISSUE.status] = 'OPEN';
			values[ISSUE.reportedOn] = issue.reportedOn;
			values[ISSUE.description] = issue.description;
			values[ISSUE.reporterName] = String(user.displayName || '');
			// Only a verified address is stored, so notifications can't be aimed at someone else's inbox.
			values[ISSUE.reporterEmail] = verifiedEmail_(user);
			values[ISSUE.reporterUid] = user.localId;
			values[ISSUE.submittedAt] = now.toISOString();
			values[ISSUE.attachments] = JSON.stringify(created);
			writeAttempted = true;
			sheet.appendRow(sheetValues_(values));
			timed_('write sheet', () => SpreadsheetApp.flush());
			saveThumbnails_(spreadsheet, number, attachments);
			return withThumbnails_(publicIssue_(values, viewer), thumbs);
		} catch (error) {
			if (!writeAttempted) trashFiles_(created);
			if (writeAttempted) throw new UserError('Could not confirm submission. Retry without changing the form.');
			throw error;
		}
	} finally {
		lock.releaseLock();
	}
}

// Runs update(values, row) on an open (not closed) issue while holding the script lock.
function withOpenIssue_(spreadsheet, issueNumber, update) {
	if (typeof issueNumber !== 'string' || !/^ISS-\d{4}-\d{5,}$/.test(issueNumber)) throw new UserError('Invalid issue number.');
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		const row = issueRows_(spreadsheet).find(({ closed, values }) => !closed && values[ISSUE.number] === issueNumber);
		if (!row) throw new UserError('Issue not found. It may have been closed.');
		const values = update(Array.from(row.values), row);
		SpreadsheetApp.flush();
		return values;
	} finally {
		lock.releaseLock();
	}
}

function writeIssue_(row, values) {
	row.sheet.getRange(row.rowNumber, 1, 1, ISSUE_HEADERS.length).setValues([sheetValues_(values)]);
}

function requireAdmin_(user, config) {
	if (!isAdmin_(user, config)) throw new UserError('Only an admin can do this.');
}

function assignIssue_(spreadsheet, user, config, issueNumber, assigneeEmail) {
	requireAdmin_(user, config);
	const email = validEmail_(assigneeEmail, 'assignee');
	const now = new Date();
	const values = withOpenIssue_(spreadsheet, issueNumber, (values, row) => {
		if (!ASSIGNABLE_STATUSES.includes(values[ISSUE.status])) throw new UserError('This issue can no longer be assigned.');
		values[ISSUE.status] = 'ASSIGNED';
		values[ISSUE.assignee] = email;
		values[ISSUE.assignedAt] = now.toISOString();
		values[ISSUE.resolvedOn] = '';
		values[ISSUE.resolvedAt] = '';
		writeIssue_(row, values);
		rememberAssignee_(spreadsheet, email, now);
		return values;
	});
	const emailSent = sendEmail_({
		to: email,
		subject: `Issue ${issueNumber} has been assigned to you`,
		body: issueEmailBody_(values, 'This issue has been assigned to you. When it is fixed, sign in to the Issue Tracker and mark it resolved.'),
	});
	return { issue: publicIssue_(values, viewer_(user, config)), emailSent };
}

function resolveIssue_(spreadsheet, user, config, issueNumber, resolvedDate, resolvedTime) {
	const viewer = viewer_(user, config);
	const now = new Date();
	const resolvedOn = pastDateTime_(resolvedDate, resolvedTime, now, 'resolved');
	const values = withOpenIssue_(spreadsheet, issueNumber, (values, row) => {
		if (!viewer.admin && !isAssignee_(values, viewer)) throw new UserError('Only the assignee can mark this issue resolved.');
		if (values[ISSUE.status] !== 'ASSIGNED') throw new UserError('Only assigned issues can be marked resolved.');
		if (resolvedOn < String(values[ISSUE.reportedOn])) {
			throw new UserError('The resolved date and time can’t be before the reported date and time.');
		}
		values[ISSUE.status] = 'RESOLVED';
		values[ISSUE.resolvedOn] = resolvedOn;
		values[ISSUE.resolvedAt] = now.toISOString();
		writeIssue_(row, values);
		return values;
	});
	// The reporter is told it's fixed; admins are copied so they can mark it complete.
	const reporter = String(values[ISSUE.reporterEmail] || '');
	const admins = config.adminEmails.filter((email) => email !== viewer.email);
	const message = {
		to: reporter || admins.join(','),
		subject: `Issue ${issueNumber} has been resolved`,
		body: issueEmailBody_(values, `This issue was marked resolved on ${resolvedOn}.`),
	};
	if (reporter && admins.length) message.bcc = admins.join(',');
	return { issue: publicIssue_(values, viewer), emailSent: sendEmail_(message) };
}

function completeIssue_(spreadsheet, user, config, issueNumber) {
	requireAdmin_(user, config);
	const now = new Date();
	const values = withOpenIssue_(spreadsheet, issueNumber, (values, row) => {
		if (values[ISSUE.status] !== 'RESOLVED') throw new UserError('Only resolved issues can be marked complete.');
		values[ISSUE.status] = 'COMPLETE';
		values[ISSUE.completedAt] = now.toISOString();
		writeIssue_(row, values);
		return values;
	});
	return { issue: publicIssue_(values, viewer_(user, config)) };
}

function closeIssue_(spreadsheet, user, config, issueNumber) {
	requireAdmin_(user, config);
	const now = new Date();
	const values = withOpenIssue_(spreadsheet, issueNumber, (values, row) => {
		values[ISSUE.status] = 'CLOSED';
		values[ISSUE.closedAt] = now.toISOString();
		issueSheet_(spreadsheet, `${row.year} Closed`).appendRow(sheetValues_(values));
		row.sheet.deleteRow(row.rowNumber);
		return values;
	});
	const emailSent = sendEmail_({
		to: String(values[ISSUE.reporterEmail] || ''),
		subject: `Issue ${issueNumber} has been closed`,
		body: issueEmailBody_(values, 'This issue has been closed.'),
	});
	return { issue: publicIssue_(values, viewer_(user, config)), emailSent };
}

function issueEmailBody_(values, intro) {
	return [
		intro,
		'',
		`Issue: ${values[ISSUE.number]}`,
		`Reported on: ${values[ISSUE.reportedOn]}`,
		`Reported by: ${values[ISSUE.reporterName] || 'Unknown'}`,
		'',
		String(values[ISSUE.description]),
		'',
		`Issue Tracker: ${APP_URL}/issues/`,
	].join('\n');
}

// Previously assigned emails, most recent first, for quick picking.
function assigneeEmails_(spreadsheet) {
	const sheet = spreadsheet.getSheetByName(ASSIGNEES_SHEET);
	if (!sheet) return [];
	return sheet.getDataRange().getValues().slice(1)
		.filter((row) => row[0])
		.sort((a, b) => String(b[1]).localeCompare(String(a[1])))
		.map((row) => String(row[0]))
		.slice(0, 50);
}

function rememberAssignee_(spreadsheet, email, now) {
	let sheet = spreadsheet.getSheetByName(ASSIGNEES_SHEET);
	if (!sheet) {
		sheet = spreadsheet.insertSheet(ASSIGNEES_SHEET);
		sheet.getRange(1, 1, 1, ASSIGNEE_HEADERS.length).setValues([ASSIGNEE_HEADERS]);
		sheet.setFrozenRows(1);
	}
	const rows = sheet.getDataRange().getValues();
	const index = rows.findIndex((row, i) => i > 0 && String(row[0]).toLowerCase() === email);
	const values = sheetValues_([email, now.toISOString()]);
	if (index > 0) sheet.getRange(index + 1, 1, 1, values.length).setValues([values]);
	else sheet.appendRow(values);
}
