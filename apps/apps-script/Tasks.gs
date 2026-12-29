const TASK_HEADERS = [
	'Task No.', 'Task ID', 'Status', 'Title', 'Task Details', 'Linked Issues', 'Assignee Email',
	'Est. Start Date', 'Est. Start Time', 'Est. Complete Date', 'Created By', 'Created At (UTC)',
	'Updated At (UTC)', 'Started At (UTC)', 'Completed At (UTC)', 'Cancelled At (UTC)',
	'Internal Notes', 'Public Notes', 'Attachments (JSON)',
];
const TASK = {
	number: 0, id: 1, status: 2, title: 3, details: 4, linkedIssues: 5, assignee: 6,
	estStartDate: 7, estStartTime: 8, estCompleteDate: 9, createdBy: 10, createdAt: 11,
	updatedAt: 12, startedAt: 13, completedAt: 14, cancelledAt: 15,
	internalNotes: 16, publicNotes: 17, attachments: 18,
};
// A blank status means pending.
const TASK_FINAL_STATUSES = ['COMPLETED', 'CANCELLED'];
const LINKABLE_ISSUE_STATUSES = ['OPEN', 'ASSIGNED'];
const MAX_LINKED_ISSUES = 10;
const MAX_SUBTASKS = 99;
const ISSUE_SUMMARY_LENGTH = 30;
// Public completion notes are copied here, in the Issue Tracker sheet, for each linked issue.
const TASK_NOTES_SHEET = 'Task Notes';
const TASK_NOTE_HEADERS = ['Issue No.', 'Task No.', 'Public Notes', 'Completed By', 'Completed At (UTC)'];

function taskActions_() {
	return {
		listTasks: (request, { user, config }) => listTasks_(user, config),
		createTask: (request, { user, config }) => createTask_(
			user, config, request.task, validateAttachments_(request.attachments),
		),
		updateTask: (request, { user, config }) => updateTask_(user, config, request.taskNumber, request.task),
		cancelTask: (request, { user, config }) => cancelTask_(user, config, request.taskNumber),
		startTask: (request, { user, config }) => startTask_(user, config, request.taskNumber),
		completeTask: (request, { user, config }) => completeTask_(
			user, config, request.taskNumber, request.internalNotes, request.publicNotes,
		),
		addTaskNote: (request, { user, config }) => addTaskNote_(user, config, request.taskNumber, request.note),
	};
}

// TT-2027-00012-00 is a main task; TT-2027-00012-01 is its first subtask.
// Board Projects numbers the same way with BP.
function taskParts_(number, prefix = 'TT') {
	const match = new RegExp(`^${prefix}-(\\d{4})-(\\d{5,})-(\\d{2})$`).exec(String(number ?? ''));
	return match ? { year: match[1], base: `${prefix}-${match[1]}-${match[2]}`, sub: Number(match[3]) } : null;
}

// Tasks live in a tab per year ("2027"), next to the Team tab. Board Projects does the same.
function yearRows_(spreadsheet, headers, kind) {
	const rows = [];
	for (const sheet of spreadsheet.getSheets()) {
		const name = sheet.getName();
		if (!/^\d{4}$/.test(name)) continue;
		const values = timed_('read sheets', () => sheet.getDataRange().getValues());
		if (headers.some((header, i) => values[0]?.[i] !== header)) {
			throw new UserError(`A ${kind} worksheet has unexpected headers. Contact the coordinator.`);
		}
		for (let i = 1; i < values.length; i++) {
			if (values[i][0]) rows.push({ sheet, rowNumber: i + 1, year: name, values: values[i] });
		}
	}
	return rows;
}

function yearSheet_(spreadsheet, year, headers) {
	let sheet = spreadsheet.getSheetByName(year);
	if (!sheet) {
		sheet = spreadsheet.insertSheet(year);
		sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
		sheet.setFrozenRows(1);
	}
	return sheet;
}

function taskRows_(spreadsheet) {
	return yearRows_(spreadsheet, TASK_HEADERS, 'task');
}

function taskSheet_(spreadsheet, year) {
	return yearSheet_(spreadsheet, year, TASK_HEADERS);
}

function writeTask_(row, values) {
	row.sheet.getRange(row.rowNumber, 1, 1, TASK_HEADERS.length).setValues([sheetValues_(values)]);
}

// Hand edits in the sheet can turn text into real dates; read both.
function taskCell_(value, format) {
	return value instanceof Date ? Utilities.formatDate(value, TIME_ZONE, format) : String(value ?? '');
}

function linkedIssues_(values) {
	return String(values[TASK.linkedIssues] ?? '').split(',').map((number) => number.trim()).filter(Boolean);
}

function isTaskAssignee_(values, viewer) {
	return Boolean(viewer.email) && sameEmail_(values[TASK.assignee], viewer.email);
}

function publicTask_(values, viewer) {
	const number = String(values[TASK.number]);
	const parts = taskParts_(number);
	const status = String(values[TASK.status] ?? '');
	const open = !TASK_FINAL_STATUSES.includes(status);
	const isMain = parts?.sub === 0;
	const canWork = viewer.admin || isTaskAssignee_(values, viewer);
	return {
		number,
		id: String(values[TASK.id]),
		parent: parts && !isMain ? `${parts.base}-00` : '',
		status,
		title: String(values[TASK.title] ?? ''),
		details: String(values[TASK.details] ?? ''),
		linkedIssues: linkedIssues_(values),
		assigneeEmail: String(values[TASK.assignee] ?? ''),
		estStartDate: taskCell_(values[TASK.estStartDate], 'yyyy-MM-dd'),
		estStartTime: taskCell_(values[TASK.estStartTime], 'HH:mm'),
		estCompleteDate: taskCell_(values[TASK.estCompleteDate], 'yyyy-MM-dd'),
		createdBy: String(values[TASK.createdBy] ?? ''),
		createdAt: String(values[TASK.createdAt] ?? ''),
		startedAt: String(values[TASK.startedAt] ?? ''),
		completedAt: String(values[TASK.completedAt] ?? ''),
		internalNotes: String(values[TASK.internalNotes] ?? ''),
		publicNotes: String(values[TASK.publicNotes] ?? ''),
		attachments: JSON.parse(values[TASK.attachments] || '[]').map((file) => ({ name: file.name })),
		canEdit: viewer.admin && open,
		canCancel: viewer.admin && open,
		canAddSubtask: isMain && open && canWork,
		canStart: status === '' && canWork,
		canComplete: open && canWork,
	};
}

// Newest main task first, each followed by its subtasks in order.
function compareTasks_(a, b) {
	const first = taskParts_(a.number);
	const second = taskParts_(b.number);
	if (first.base !== second.base) return second.base.localeCompare(first.base);
	return first.sub - second.sub;
}

function validateTaskFields_(input) {
	if (!input || typeof input !== 'object') throw new UserError('Enter the task details.');
	const title = requiredText_(input.title, 'Title', 100);
	const details = requiredText_(input.details, 'Task details', 4000);
	const assigneeText = typeof input.assigneeEmail === 'string' ? input.assigneeEmail.trim() : '';
	const assignee = assigneeText ? validEmail_(assigneeText, 'assignee') : '';
	if (!validDate_(input.estStartDate)) throw new UserError('Enter a valid estimated start date.');
	const estStartTime = typeof input.estStartTime === 'string' ? input.estStartTime.trim() : '';
	if (estStartTime && minutes_(estStartTime) === null) {
		throw new UserError('Enter a valid estimated start time, or leave it blank.');
	}
	if (!validDate_(input.estCompleteDate)) throw new UserError('Enter a valid estimated complete date.');
	if (input.estCompleteDate < input.estStartDate) {
		throw new UserError('The estimated complete date can’t be before the estimated start date.');
	}
	const links = input.linkedIssues ?? [];
	if (!Array.isArray(links) || links.length > MAX_LINKED_ISSUES
		|| links.some((number) => typeof number !== 'string' || !/^ISS-\d{4}-\d{5,}$/.test(number))) {
		throw new UserError(`Link at most ${MAX_LINKED_ISSUES} issues.`);
	}
	return {
		title, details, assignee, estStartDate: input.estStartDate, estStartTime,
		estCompleteDate: input.estCompleteDate, linkedIssues: [...new Set(links)],
	};
}

// Issues that aren't closed, with the first 30 characters of the description.
function issueSummaries_(config) {
	if (!config.issuesSpreadsheetId) return [];
	return issueRows_(issuesSpreadsheet_(config))
		.filter(({ closed }) => !closed)
		.sort((a, b) => String(b.values[ISSUE.number]).localeCompare(String(a.values[ISSUE.number])))
		.map(({ values }) => {
			const status = String(values[ISSUE.status]);
			return {
				number: String(values[ISSUE.number]),
				status,
				pending: LINKABLE_ISSUE_STATUSES.includes(status),
				summary: summaryText_(values[ISSUE.description]),
			};
		});
}

// The first 30 characters of a description or title, on one line.
function summaryText_(value) {
	const text = String(value ?? '').replace(/\s+/g, ' ').trim();
	return text.length > ISSUE_SUMMARY_LENGTH ? `${text.slice(0, ISSUE_SUMMARY_LENGTH)}…` : text;
}

// New links must be pending issues; links the task already has are kept as they are.
function checkTaskLinks_(config, links, existing) {
	const added = links.filter((number) => !existing.includes(number));
	if (!added.length) return;
	const pending = new Set(issueSummaries_(config).filter((issue) => issue.pending).map((issue) => issue.number));
	const invalid = added.find((number) => !pending.has(number));
	if (invalid) throw new UserError(`${invalid} is not a pending issue.`);
}

// Admins see every task; assignees see their tasks, plus every subtask of a main task assigned to them.
function visibleTaskRows_(rows, viewer) {
	if (viewer.admin) return rows;
	const myMains = new Set(rows.filter(({ values }) => isTaskAssignee_(values, viewer))
		.map(({ values }) => taskParts_(values[TASK.number]))
		.filter((parts) => parts?.sub === 0)
		.map((parts) => parts.base));
	return rows.filter(({ values }) => isTaskAssignee_(values, viewer)
		|| myMains.has(taskParts_(values[TASK.number])?.base));
}

function listTasks_(user, config) {
	const viewer = viewer_(user, config);
	const spreadsheet = tasksSpreadsheet_(config);
	const rows = taskRows_(spreadsheet);
	const tasks = visibleTaskRows_(rows, viewer)
		.map(({ values }) => publicTask_(values, viewer))
		.sort(compareTasks_);
	addThumbnails_(spreadsheet, tasks);
	addNotes_(spreadsheet, tasks);
	if (!viewer.admin) return { tasks, isAdmin: false };
	let issues = [];
	try {
		issues = issueSummaries_(config);
	} catch (error) {
		console.error('Could not read issues for linking.', error?.stack || String(error));
	}
	const assignees = emailList_([
		...teamEmails_(config, 'HELPER'),
		...rows.map(({ values }) => String(values[TASK.assignee] ?? '')),
	].join(','));
	return { tasks, isAdmin: true, issues, assignees };
}

function createTask_(user, config, input, attachments) {
	const viewer = viewer_(user, config);
	const { values, created } = saveNewTask_(user, config, input, attachments);
	const emailSent = created ? notifyAssignee_(values, viewer) : undefined;
	return { task: withThumbnails_(publicTask_(values, viewer), attachments.map((file) => file.thumb)), emailSent };
}

// Returns { values, created }; created is false for a retried submission.
function saveNewTask_(user, config, input, attachments) {
	const viewer = viewer_(user, config);
	if (!validUuid_(input?.id)) throw new UserError('Invalid submission ID. Reload the page and try again.');
	const fields = validateTaskFields_(input);
	const parentNumber = typeof input.parentNumber === 'string' ? input.parentNumber.trim() : '';
	if (!parentNumber && !viewer.admin) throw new UserError('Only an admin can create main tasks.');
	if (!viewer.admin && fields.linkedIssues.length) throw new UserError('Only an admin can link issues.');
	// An assignee adding a subtask to their own task takes it on unless they name someone else.
	if (!viewer.admin && !fields.assignee) fields.assignee = viewer.email;
	checkTaskLinks_(config, fields.linkedIssues, []);

	const spreadsheet = tasksSpreadsheet_(config);
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		const rows = taskRows_(spreadsheet);
		const duplicate = rows.find(({ values }) => values[TASK.id] === input.id);
		if (duplicate) {
			if (sameEmail_(duplicate.values[TASK.createdBy], viewer.email)) return { values: duplicate.values, created: false };
			throw new UserError('Invalid submission ID.');
		}
		const now = new Date();
		let year;
		let number;
		if (parentNumber) {
			const parts = taskParts_(parentNumber);
			const parent = parts?.sub === 0 && rows.find(({ values }) => values[TASK.number] === parentNumber);
			if (!parent) throw new UserError('Choose a main task for the subtask.');
			if (TASK_FINAL_STATUSES.includes(parent.values[TASK.status])) {
				throw new UserError('The main task is already completed or cancelled.');
			}
			if (!viewer.admin && !isTaskAssignee_(parent.values, viewer)) {
				throw new UserError('Only an admin or the main task’s assignee can add subtasks.');
			}
			const highest = rows.map(({ values }) => taskParts_(values[TASK.number]))
				.filter((task) => task?.base === parts.base)
				.reduce((max, task) => Math.max(max, task.sub), 0);
			if (highest >= MAX_SUBTASKS) throw new UserError(`A task can have at most ${MAX_SUBTASKS} subtasks.`);
			year = parts.year;
			number = `${parts.base}-${String(highest + 1).padStart(2, '0')}`;
		} else {
			year = today_(now).slice(0, 4);
			const bases = rows.filter((row) => row.year === year).map(({ values }) => taskParts_(values[TASK.number])?.base);
			number = `${recordNumber_('TT', year, bases)}-00`;
		}

		const sheet = taskSheet_(spreadsheet, year);
		let created = [];
		let writeAttempted = false;
		try {
			created = saveAttachments_(config.folderId, 'Task Tracker', year, number, attachments, now);
			const values = new Array(TASK_HEADERS.length).fill('');
			values[TASK.number] = number;
			values[TASK.id] = input.id;
			values[TASK.title] = fields.title;
			values[TASK.details] = fields.details;
			values[TASK.linkedIssues] = fields.linkedIssues.join(', ');
			values[TASK.assignee] = fields.assignee;
			values[TASK.estStartDate] = fields.estStartDate;
			values[TASK.estStartTime] = fields.estStartTime;
			values[TASK.estCompleteDate] = fields.estCompleteDate;
			values[TASK.createdBy] = viewer.email;
			values[TASK.createdAt] = now.toISOString();
			values[TASK.attachments] = JSON.stringify(created);
			writeAttempted = true;
			sheet.appendRow(sheetValues_(values));
			timed_('write sheet', () => SpreadsheetApp.flush());
			saveThumbnails_(spreadsheet, number, attachments);
			return { values, created: true };
		} catch (error) {
			if (!writeAttempted) trashFiles_(created);
			if (writeAttempted) throw new UserError('Could not confirm the task was saved. Retry without changing the form.');
			throw error;
		}
	} finally {
		lock.releaseLock();
	}
}

// Runs update(values, row, rows) on a task while holding the script lock.
function withTask_(spreadsheet, taskNumber, update) {
	if (!taskParts_(taskNumber)) throw new UserError('Invalid task number.');
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		const rows = taskRows_(spreadsheet);
		const row = rows.find(({ values }) => values[TASK.number] === taskNumber);
		if (!row) throw new UserError('Task not found.');
		if (TASK_FINAL_STATUSES.includes(row.values[TASK.status])) {
			throw new UserError('This task is already completed or cancelled.');
		}
		const result = update(Array.from(row.values), row, rows);
		SpreadsheetApp.flush();
		return result;
	} finally {
		lock.releaseLock();
	}
}

function updateTask_(user, config, taskNumber, input) {
	requireAdmin_(user, config);
	const fields = validateTaskFields_(input);
	const spreadsheet = tasksSpreadsheet_(config);
	const current = taskRows_(spreadsheet).find(({ values }) => values[TASK.number] === taskNumber);
	checkTaskLinks_(config, fields.linkedIssues, current ? linkedIssues_(current.values) : []);
	let previousAssignee = '';
	const values = withTask_(spreadsheet, taskNumber, (values, row) => {
		previousAssignee = String(values[TASK.assignee] ?? '').trim().toLowerCase();
		values[TASK.title] = fields.title;
		values[TASK.details] = fields.details;
		values[TASK.linkedIssues] = fields.linkedIssues.join(', ');
		values[TASK.assignee] = fields.assignee;
		values[TASK.estStartDate] = fields.estStartDate;
		values[TASK.estStartTime] = fields.estStartTime;
		values[TASK.estCompleteDate] = fields.estCompleteDate;
		values[TASK.updatedAt] = new Date().toISOString();
		writeTask_(row, values);
		return values;
	});
	const viewer = viewer_(user, config);
	const emailSent = fields.assignee && fields.assignee !== previousAssignee ? notifyAssignee_(values, viewer) : undefined;
	return { task: publicTask_(values, viewer), emailSent };
}

// Cancelling a main task also cancels its subtasks that aren't finished.
function cancelTask_(user, config, taskNumber) {
	requireAdmin_(user, config);
	const now = new Date().toISOString();
	const spreadsheet = tasksSpreadsheet_(config);
	const { values, cancelledSubtasks } = withTask_(spreadsheet, taskNumber, (values, row, rows) => {
		const cancel = (target, targetValues) => {
			targetValues[TASK.status] = 'CANCELLED';
			targetValues[TASK.cancelledAt] = now;
			writeTask_(target, targetValues);
		};
		cancel(row, values);
		const parts = taskParts_(taskNumber);
		let count = 0;
		if (parts.sub === 0) {
			for (const other of rows) {
				const otherParts = taskParts_(other.values[TASK.number]);
				if (otherParts?.base !== parts.base || otherParts.sub === 0) continue;
				if (TASK_FINAL_STATUSES.includes(other.values[TASK.status])) continue;
				cancel(other, Array.from(other.values));
				count++;
			}
		}
		return { values, cancelledSubtasks: count };
	});
	return { task: publicTask_(values, viewer_(user, config)), cancelledSubtasks };
}

function requireTaskWorker_(values, viewer) {
	if (!viewer.admin && !isTaskAssignee_(values, viewer)) {
		throw new UserError('Only the assignee or an admin can update this task.');
	}
}

function startTask_(user, config, taskNumber) {
	const viewer = viewer_(user, config);
	const values = withTask_(tasksSpreadsheet_(config), taskNumber, (values, row) => {
		requireTaskWorker_(values, viewer);
		if (values[TASK.status] !== '') throw new UserError('This task has already been started.');
		values[TASK.status] = 'STARTED';
		values[TASK.startedAt] = new Date().toISOString();
		writeTask_(row, values);
		return values;
	});
	return { task: publicTask_(values, viewer) };
}

// Internal notes stay in the Task Tracker; public notes are also copied to each linked issue.
function completeTask_(user, config, taskNumber, internalInput, publicInput) {
	const viewer = viewer_(user, config);
	const internalNotes = requiredText_(internalInput, 'Internal notes', 2000);
	const publicNotes = optionalText_(publicInput ?? '', 'Public notes', 1000);
	const spreadsheet = tasksSpreadsheet_(config);
	const values = withTask_(spreadsheet, taskNumber, (values, row, rows) => {
		requireTaskWorker_(values, viewer);
		const parts = taskParts_(taskNumber);
		const openSubtask = parts.sub === 0 && rows.some((other) => {
			const otherParts = taskParts_(other.values[TASK.number]);
			return otherParts?.base === parts.base && otherParts.sub > 0
				&& !TASK_FINAL_STATUSES.includes(other.values[TASK.status]);
		});
		if (openSubtask) throw new UserError('Complete or cancel its subtasks first.');
		const now = new Date().toISOString();
		const links = linkedIssues_(values);
		if (publicNotes && links.length) {
			const notesSheet = taskNotesSheet_(issuesSpreadsheet_(config));
			for (const issueNumber of links) {
				notesSheet.appendRow(sheetValues_([issueNumber, taskNumber, publicNotes, viewer.email, now]));
			}
		}
		values[TASK.status] = 'COMPLETED';
		if (!values[TASK.startedAt]) values[TASK.startedAt] = now;
		values[TASK.completedAt] = now;
		values[TASK.internalNotes] = internalNotes;
		values[TASK.publicNotes] = publicNotes;
		writeTask_(row, values);
		return values;
	});
	return { task: publicTask_(values, viewer) };
}

// Anyone who can see a task may add a note, also after it is completed or cancelled.
function addTaskNote_(user, config, taskNumber, note) {
	const viewer = viewer_(user, config);
	if (!taskParts_(taskNumber)) throw new UserError('Invalid task number.');
	const spreadsheet = tasksSpreadsheet_(config);
	const visible = visibleTaskRows_(taskRows_(spreadsheet), viewer)
		.some(({ values }) => values[TASK.number] === taskNumber);
	if (!visible) throw new UserError('Task not found.');
	return { taskNumber, notes: appendNote_(spreadsheet, taskNumber, note, user) };
}

function taskNotesSheet_(spreadsheet) {
	let sheet = spreadsheet.getSheetByName(TASK_NOTES_SHEET);
	if (!sheet) {
		sheet = spreadsheet.insertSheet(TASK_NOTES_SHEET);
		sheet.getRange(1, 1, 1, TASK_NOTE_HEADERS.length).setValues([TASK_NOTE_HEADERS]);
		sheet.setFrozenRows(1);
	}
	return sheet;
}

// Map of issue number to [{ taskNumber, notes, completedAt }], oldest first.
function issueTaskNotes_(spreadsheet) {
	const notes = new Map();
	const sheet = spreadsheet.getSheetByName(TASK_NOTES_SHEET);
	if (!sheet) return notes;
	for (const row of sheet.getDataRange().getValues().slice(1)) {
		const issueNumber = String(row[0] ?? '');
		if (!issueNumber || !row[2]) continue;
		if (!notes.has(issueNumber)) notes.set(issueNumber, []);
		notes.get(issueNumber).push({ taskNumber: String(row[1] ?? ''), notes: String(row[2]), completedAt: String(row[4] ?? '') });
	}
	return notes;
}

// Skipped when admins assign a task to themselves.
function notifyAssignee_(values, viewer) {
	const to = String(values[TASK.assignee] ?? '');
	if (!to || sameEmail_(to, viewer.email)) return undefined;
	const start = `${values[TASK.estStartDate]}${values[TASK.estStartTime] ? ` ${values[TASK.estStartTime]}` : ''}`;
	const links = linkedIssues_(values);
	return sendEmail_({
		to,
		subject: `Task ${values[TASK.number]} has been assigned to you`,
		body: [
			'A City View Tennis Club task has been assigned to you.',
			'',
			`Task: ${values[TASK.number]}`,
			`Title: ${values[TASK.title]}`,
			`Planned: ${start} to ${values[TASK.estCompleteDate]}`,
			...(links.length ? [`Linked issues: ${links.join(', ')}`] : []),
			'',
			String(values[TASK.details]),
			'',
			`Sign in to the Task Tracker with this email address to start and complete it: ${APP_URL}/tasks/`,
		].join('\n'),
	});
}
