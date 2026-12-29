// Board Projects: projects and their tasks for board members only, in its own spreadsheet.
// Members are listed in the Board tab, managed by the owner, who is always a member.
// Items live in a tab per year, numbered like the Task Tracker: BP-2027-00001-00 is a project,
// BP-2027-00001-01 its first task.
const BOARD_SHEET = 'Board';
const BOARD_HEADERS = ['Email', 'Name', 'Added By', 'Added At (UTC)'];
const BOARD_CACHE_KEY = 'board-members';
const BOARD_CACHE_SECONDS = 600;
const MAX_BOARD_MEMBERS = 20;
const ITEM_HEADERS = [
	'Item No.', 'Item ID', 'Status', 'Title', 'Details', 'Owner Email', 'Start Date', 'Due Date',
	'Progress %', 'Depends On', 'Links', 'Created By', 'Created At (UTC)', 'Updated By', 'Updated At (UTC)',
	'Attachments (JSON)',
];
const ITEM = {
	number: 0, id: 1, status: 2, title: 3, details: 4, owner: 5, startDate: 6, dueDate: 7,
	progress: 8, dependsOn: 9, links: 10, createdBy: 11, createdAt: 12, updatedBy: 13, updatedAt: 14,
	attachments: 15,
};
const BOARD_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'ON_HOLD', 'DONE', 'CANCELLED'];
const BOARD_FINAL_STATUSES = ['DONE', 'CANCELLED'];
const MAX_ITEM_LINKS = 5;
const MAX_DEPENDENCIES = 10;
const MAX_BOARD_TASKS = 99;

function boardActions_() {
	return {
		listBoard: (request, { user, config }) => listBoard_(user, config),
		createBoardItem: (request, { user, config }) => createBoardItem_(
			user, config, request.item, validateAttachments_(request.attachments),
		),
		updateBoardItem: (request, { user, config }) => updateBoardItem_(user, config, request.itemNumber, request.item),
		addBoardNote: (request, { user, config }) => addBoardNote_(user, config, request.itemNumber, request.note),
		addBoardMember: (request, { user, config }) => addBoardMember_(user, config, request.member),
		removeBoardMember: (request, { user, config }) => removeBoardMember_(user, config, request.email),
	};
}

function boardSpreadsheet_(config) {
	if (!config.boardSpreadsheetId) throw new UserError('Board Projects is not set up yet.');
	return SpreadsheetApp.openById(config.boardSpreadsheetId);
}

function readBoard_(spreadsheet) {
	const sheet = spreadsheet.getSheetByName(BOARD_SHEET);
	if (!sheet) return [];
	const values = sheet.getDataRange().getValues();
	if (BOARD_HEADERS.some((header, i) => values[0]?.[i] !== header)) {
		throw new UserError('The Board worksheet has unexpected headers. Contact the coordinator.');
	}
	return values.slice(1)
		.map((row) => ({
			email: String(row[0] ?? '').trim().toLowerCase(),
			name: String(row[1] ?? ''),
			addedBy: String(row[2] ?? ''),
			addedAt: String(row[3] ?? ''),
		}))
		.filter((member) => member.email);
}

// Every board request checks membership, so the list is cached; the owner may also edit the tab by hand.
function boardMembers_(config) {
	if (!config.boardSpreadsheetId) return [];
	const cached = readCache_(BOARD_CACHE_KEY);
	if (cached) return JSON.parse(cached);
	const members = readBoard_(boardSpreadsheet_(config));
	writeCache_(BOARD_CACHE_KEY, JSON.stringify(members), BOARD_CACHE_SECONDS);
	return members;
}

// Admins of the other apps get no access unless they are on the board.
function isBoardMember_(user, config) {
	const email = verifiedEmail_(user);
	if (!email || !config.boardSpreadsheetId) return false;
	return sameEmail_(email, config.ownerEmail) || boardMembers_(config).some((member) => sameEmail_(member.email, email));
}

function requireBoardMember_(user, config) {
	if (!isBoardMember_(user, config)) throw new UserError('Board Projects is for board members only.');
	return verifiedEmail_(user);
}

// The owner and the Board tab's members, with the owner first.
function boardPeople_(config) {
	const members = boardMembers_(config).filter((member) => !sameEmail_(member.email, config.ownerEmail));
	return [{ email: config.ownerEmail, name: '', owner: true }, ...members.map(({ email, name }) => ({ email, name }))];
}

function boardItemRows_(spreadsheet) {
	return yearRows_(spreadsheet, ITEM_HEADERS, 'Board Projects');
}

function splitList_(value, separator) {
	return String(value ?? '').split(separator).map((part) => part.trim()).filter(Boolean);
}

function publicBoardItem_(values) {
	const number = String(values[ITEM.number]);
	const parts = taskParts_(number, 'BP');
	return {
		number,
		id: String(values[ITEM.id]),
		parent: parts && parts.sub > 0 ? `${parts.base}-00` : '',
		status: String(values[ITEM.status] || 'NOT_STARTED'),
		title: String(values[ITEM.title] ?? ''),
		details: String(values[ITEM.details] ?? ''),
		ownerEmail: String(values[ITEM.owner] ?? ''),
		startDate: taskCell_(values[ITEM.startDate], 'yyyy-MM-dd'),
		dueDate: taskCell_(values[ITEM.dueDate], 'yyyy-MM-dd'),
		progress: Number(values[ITEM.progress]) || 0,
		dependsOn: splitList_(values[ITEM.dependsOn], ','),
		links: splitList_(values[ITEM.links], '\n'),
		createdBy: String(values[ITEM.createdBy] ?? ''),
		createdAt: String(values[ITEM.createdAt] ?? ''),
		updatedBy: String(values[ITEM.updatedBy] ?? ''),
		updatedAt: String(values[ITEM.updatedAt] ?? ''),
		attachments: JSON.parse(values[ITEM.attachments] || '[]').map((file) => ({ name: file.name })),
	};
}

// Newest project first, each followed by its tasks in order.
function compareBoardItems_(a, b) {
	const base = (number) => number.slice(0, -3);
	if (base(a.number) !== base(b.number)) return base(b.number).localeCompare(base(a.number));
	return a.number.localeCompare(b.number);
}

function validLink_(value) {
	if (typeof value !== 'string') return false;
	const link = value.trim();
	return link.length <= 500 && /^https:\/\/[^\s/?#]+\.[^\s/?#]+(?:[/?#]\S*)?$/i.test(link);
}

function validateBoardItem_(input, config) {
	if (!input || typeof input !== 'object') throw new UserError('Enter the item details.');
	const title = requiredText_(input.title, 'Title', 100);
	const details = optionalText_(input.details ?? '', 'Details', 4000);
	const ownerText = typeof input.ownerEmail === 'string' ? input.ownerEmail.trim() : '';
	let owner = '';
	if (ownerText) {
		owner = boardPeople_(config).find((member) => sameEmail_(member.email, ownerText))?.email;
		if (!owner) throw new UserError('The owner must be a board member.');
	}
	if (!validDate_(input.startDate)) throw new UserError('Enter a valid start date.');
	if (!validDate_(input.dueDate)) throw new UserError('Enter a valid due date.');
	if (input.dueDate < input.startDate) throw new UserError('The due date can’t be before the start date.');
	const status = input.status ?? 'NOT_STARTED';
	if (!BOARD_STATUSES.includes(status)) throw new UserError('Choose a valid status.');
	const progress = status === 'DONE' ? 100 : Number(input.progress ?? 0);
	if (!Number.isInteger(progress) || progress < 0 || progress > 100) {
		throw new UserError('Progress must be a whole number from 0 to 100.');
	}
	const dependsOn = input.dependsOn ?? [];
	if (!Array.isArray(dependsOn) || dependsOn.length > MAX_DEPENDENCIES
		|| dependsOn.some((number) => !taskParts_(number, 'BP'))) {
		throw new UserError(`Choose at most ${MAX_DEPENDENCIES} items it depends on.`);
	}
	const links = (input.links ?? []).map((link) => (typeof link === 'string' ? link.trim() : link)).filter(Boolean);
	if (!Array.isArray(input.links ?? []) || links.length > MAX_ITEM_LINKS) {
		throw new UserError(`Add at most ${MAX_ITEM_LINKS} links.`);
	}
	const badLink = links.find((link) => !validLink_(link));
	if (badLink !== undefined) throw new UserError('Each link must be a full https:// address, such as a Google Doc or Drive link.');
	return {
		title, details, owner, startDate: input.startDate, dueDate: input.dueDate, status, progress,
		dependsOn: [...new Set(dependsOn)], links: [...new Set(links)],
	};
}

// Dependencies must be other existing items, without a loop back to this one.
function checkDependencies_(rows, number, dependsOn) {
	const graph = new Map(rows.map(({ values }) => [String(values[ITEM.number]), splitList_(values[ITEM.dependsOn], ',')]));
	for (const dependency of dependsOn) {
		if (dependency === number) throw new UserError('An item can’t depend on itself.');
		if (!graph.has(dependency)) throw new UserError(`${dependency} was not found.`);
	}
	graph.set(number, dependsOn);
	const seen = new Set();
	const reaches = (from) => (graph.get(from) ?? []).some((next) => {
		if (next === number) return true;
		if (seen.has(next)) return false;
		seen.add(next);
		return reaches(next);
	});
	if (reaches(number)) throw new UserError('Those dependencies would form a loop.');
}

function listBoard_(user, config) {
	if (!isBoardMember_(user, config)) return { member: false };
	const spreadsheet = boardSpreadsheet_(config);
	const items = boardItemRows_(spreadsheet).map(({ values }) => publicBoardItem_(values)).sort(compareBoardItems_);
	addThumbnails_(spreadsheet, items);
	addNotes_(spreadsheet, items);
	return { member: true, isOwner: isOwner_(user, config), ...boardTeam_(config), items };
}

function boardTeam_(config) {
	const members = boardMembers_(config).filter((member) => !sameEmail_(member.email, config.ownerEmail));
	return { ownerEmail: config.ownerEmail, members };
}

function createBoardItem_(user, config, input, attachments) {
	const email = requireBoardMember_(user, config);
	if (!validUuid_(input?.id)) throw new UserError('Invalid submission ID. Reload the page and try again.');
	const fields = validateBoardItem_(input, config);
	const parentNumber = typeof input.parentNumber === 'string' ? input.parentNumber.trim() : '';
	const spreadsheet = boardSpreadsheet_(config);
	let values;
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		const rows = boardItemRows_(spreadsheet);
		const duplicate = rows.find((row) => row.values[ITEM.id] === input.id);
		if (duplicate) {
			if (sameEmail_(duplicate.values[ITEM.createdBy], email)) return { item: publicBoardItem_(duplicate.values) };
			throw new UserError('Invalid submission ID.');
		}
		const now = new Date();
		let year;
		let number;
		if (parentNumber) {
			const parts = taskParts_(parentNumber, 'BP');
			const parent = parts?.sub === 0 && rows.find((row) => row.values[ITEM.number] === parentNumber);
			if (!parent) throw new UserError('Choose a project for the task.');
			const highest = rows.map((row) => taskParts_(row.values[ITEM.number], 'BP'))
				.filter((item) => item?.base === parts.base)
				.reduce((max, item) => Math.max(max, item.sub), 0);
			if (highest >= MAX_BOARD_TASKS) throw new UserError(`A project can have at most ${MAX_BOARD_TASKS} tasks.`);
			year = parts.year;
			number = `${parts.base}-${String(highest + 1).padStart(2, '0')}`;
		} else {
			year = today_(now).slice(0, 4);
			const bases = rows.filter((row) => row.year === year).map((row) => taskParts_(row.values[ITEM.number], 'BP')?.base);
			number = `${recordNumber_('BP', year, bases)}-00`;
		}
		checkDependencies_(rows, number, fields.dependsOn);

		const sheet = yearSheet_(spreadsheet, year, ITEM_HEADERS);
		let created = [];
		let writeAttempted = false;
		try {
			created = saveAttachments_(config.folderId, 'Board', year, number, attachments, now);
			values = new Array(ITEM_HEADERS.length).fill('');
			values[ITEM.number] = number;
			values[ITEM.id] = input.id;
			values[ITEM.createdBy] = email;
			values[ITEM.createdAt] = now.toISOString();
			values[ITEM.attachments] = JSON.stringify(created);
			setBoardFields_(values, fields);
			writeAttempted = true;
			sheet.appendRow(sheetValues_(values));
			timed_('write sheet', () => SpreadsheetApp.flush());
			saveThumbnails_(spreadsheet, number, attachments);
		} catch (error) {
			if (!writeAttempted) trashFiles_(created);
			if (writeAttempted) throw new UserError('Could not confirm the item was saved. Retry without changing the form.');
			throw error;
		}
	} finally {
		lock.releaseLock();
	}
	const item = withThumbnails_(publicBoardItem_(values), attachments.map((file) => file.thumb));
	item.notes = [];
	return { item, emailSent: notifyBoardOwner_(values, email, user) };
}

function setBoardFields_(values, fields) {
	values[ITEM.status] = fields.status;
	values[ITEM.title] = fields.title;
	values[ITEM.details] = fields.details;
	values[ITEM.owner] = fields.owner;
	values[ITEM.startDate] = fields.startDate;
	values[ITEM.dueDate] = fields.dueDate;
	values[ITEM.progress] = fields.progress;
	values[ITEM.dependsOn] = fields.dependsOn.join(', ');
	values[ITEM.links] = fields.links.join('\n');
}

// Every member may edit every item, including finished ones (to reopen them).
function updateBoardItem_(user, config, itemNumber, input) {
	const email = requireBoardMember_(user, config);
	if (!taskParts_(itemNumber, 'BP')) throw new UserError('Invalid item number.');
	const fields = validateBoardItem_(input, config);
	const spreadsheet = boardSpreadsheet_(config);
	let values;
	let previousOwner;
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		const rows = boardItemRows_(spreadsheet);
		const row = rows.find((candidate) => candidate.values[ITEM.number] === itemNumber);
		if (!row) throw new UserError('Item not found.');
		checkDependencies_(rows, itemNumber, fields.dependsOn);
		values = Array.from(row.values);
		previousOwner = String(values[ITEM.owner] ?? '');
		setBoardFields_(values, fields);
		values[ITEM.updatedBy] = email;
		values[ITEM.updatedAt] = new Date().toISOString();
		row.sheet.getRange(row.rowNumber, 1, 1, ITEM_HEADERS.length).setValues([sheetValues_(values)]);
		SpreadsheetApp.flush();
	} finally {
		lock.releaseLock();
	}
	const changedOwner = fields.owner && !sameEmail_(fields.owner, previousOwner);
	return { item: publicBoardItem_(values), emailSent: changedOwner ? notifyBoardOwner_(values, email, user) : undefined };
}

function addBoardNote_(user, config, itemNumber, note) {
	requireBoardMember_(user, config);
	const spreadsheet = boardSpreadsheet_(config);
	if (!boardItemRows_(spreadsheet).some(({ values }) => values[ITEM.number] === itemNumber)) {
		throw new UserError('Item not found.');
	}
	return { itemNumber, notes: appendNote_(spreadsheet, itemNumber, note, user) };
}

// Adding a member sends nothing; members are emailed only when an item is assigned to them,
// and not when they assign it to themselves.
function notifyBoardOwner_(values, actorEmail, user) {
	const to = String(values[ITEM.owner] ?? '');
	if (!to || sameEmail_(to, actorEmail)) return undefined;
	const by = String(user.displayName ?? '').trim() || actorEmail;
	return sendEmail_({
		to,
		subject: `Board item ${values[ITEM.number]} has been assigned to you`,
		body: [
			`${by} assigned you a City View Tennis Club board item.`,
			'',
			`Item: ${values[ITEM.number]}`,
			`Title: ${values[ITEM.title]}`,
			`Planned: ${values[ITEM.startDate]} to ${values[ITEM.dueDate]}`,
			...(values[ITEM.details] ? ['', String(values[ITEM.details])] : []),
			'',
			`Sign in to Board Projects with this email address to see it: ${APP_URL}/board/`,
		].join('\n'),
	});
}

function requireBoardOwner_(user, config) {
	if (!isOwner_(user, config)) throw new UserError('Only the owner can change the board members.');
}

function withBoardSheet_(config, update) {
	const spreadsheet = boardSpreadsheet_(config);
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		let sheet = spreadsheet.getSheetByName(BOARD_SHEET);
		if (!sheet) {
			sheet = spreadsheet.insertSheet(BOARD_SHEET);
			sheet.getRange(1, 1, 1, BOARD_HEADERS.length).setValues([BOARD_HEADERS]);
			sheet.setFrozenRows(1);
		}
		readBoard_(spreadsheet);
		update(sheet, sheet.getDataRange().getValues());
		SpreadsheetApp.flush();
		try {
			CacheService.getScriptCache().remove(BOARD_CACHE_KEY);
		} catch (error) {
			console.error('Could not clear the cached board members.');
		}
	} finally {
		lock.releaseLock();
	}
}

function addBoardMember_(user, config, member) {
	requireBoardOwner_(user, config);
	const email = validEmail_(member?.email, 'board member');
	if (sameEmail_(email, config.ownerEmail)) throw new UserError('The owner is always a board member.');
	const name = optionalText_(member.name ?? '', 'Name', 60);
	withBoardSheet_(config, (sheet, rows) => {
		const index = rows.findIndex((row, i) => i > 0 && sameEmail_(row[0], email));
		if (index > 0) {
			sheet.getRange(index + 1, 2, 1, 1).setValues([sheetValues_([name])]);
			return;
		}
		if (rows.length - 1 >= MAX_BOARD_MEMBERS) throw new UserError(`The board can have at most ${MAX_BOARD_MEMBERS} members.`);
		sheet.appendRow(sheetValues_([email, name, verifiedEmail_(user), new Date().toISOString()]));
	});
	return boardTeam_(config);
}

function removeBoardMember_(user, config, emailInput) {
	requireBoardOwner_(user, config);
	const email = validEmail_(emailInput, 'board member');
	withBoardSheet_(config, (sheet, rows) => {
		const index = rows.findIndex((row, i) => i > 0 && sameEmail_(row[0], email));
		if (index < 1) throw new UserError(`${email} is not on the board.`);
		sheet.deleteRow(index + 1);
	});
	return boardTeam_(config);
}
