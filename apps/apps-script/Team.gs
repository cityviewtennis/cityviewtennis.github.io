const TEAM_SHEET = 'Team';
const TEAM_HEADERS = ['Email', 'Role', 'Name', 'Added By', 'Added At (UTC)'];
const TEAM_ROLES = ['ADMIN', 'HELPER'];
// Admins in total, counting the owner and any ADMIN_EMAILS.
const MAX_ADMINS = 8;
const TEAM_CACHE_KEY = 'team';
const TEAM_CACHE_SECONDS = 600;

function teamActions_() {
	return {
		listTeam: (request, { user, config }) => listTeam_(user, config),
		addTeamMember: (request, { user, config }) => addTeamMember_(user, config, request.member),
		removeTeamMember: (request, { user, config }) => removeTeamMember_(user, config, request.email, request.role),
	};
}

function tasksSpreadsheet_(config) {
	if (!config.tasksSpreadsheetId) throw new UserError('The Task Tracker is not set up yet.');
	return SpreadsheetApp.openById(config.tasksSpreadsheetId);
}

function readTeam_(spreadsheet) {
	const sheet = spreadsheet.getSheetByName(TEAM_SHEET);
	if (!sheet) return [];
	const values = sheet.getDataRange().getValues();
	if (TEAM_HEADERS.some((header, i) => values[0]?.[i] !== header)) {
		throw new UserError('The Team worksheet has unexpected headers. Contact the coordinator.');
	}
	return values.slice(1)
		.map((row) => ({
			email: String(row[0] ?? '').trim().toLowerCase(),
			role: String(row[1] ?? '').trim().toUpperCase(),
			name: String(row[2] ?? ''),
			addedBy: String(row[3] ?? ''),
			addedAt: String(row[4] ?? ''),
		}))
		.filter((member) => member.email && TEAM_ROLES.includes(member.role));
}

// Every admin check reads the team, so it is cached; the owner may also edit the tab by hand.
function cachedTeam_(config) {
	if (!config.tasksSpreadsheetId) return [];
	const cache = CacheService.getScriptCache();
	const cached = cache.get(TEAM_CACHE_KEY);
	if (cached) return JSON.parse(cached);
	const members = readTeam_(tasksSpreadsheet_(config));
	cache.put(TEAM_CACHE_KEY, JSON.stringify(members), TEAM_CACHE_SECONDS);
	return members;
}

// A broken Team tab must not block the other apps; it only drops the extra admins and helpers.
function teamEmails_(config, role) {
	try {
		return cachedTeam_(config).filter((member) => member.role === role).map((member) => member.email);
	} catch (error) {
		console.error('Could not read the Team worksheet.', error?.stack || String(error));
		return [];
	}
}

function listTeam_(user, config) {
	if (!isAdmin_(user, config)) {
		return { isOwner: false, isAdmin: false, ownerEmail: '', fixedAdmins: [], admins: [], helpers: [] };
	}
	const members = readTeam_(tasksSpreadsheet_(config));
	const byRole = (role) => members.filter((member) => member.role === role)
		.map(({ email, name, addedBy, addedAt }) => ({ email, name, addedBy, addedAt }));
	return {
		isOwner: isOwner_(user, config),
		isAdmin: true,
		ownerEmail: config.ownerEmail,
		fixedAdmins: config.fixedAdminEmails.filter((email) => email !== config.ownerEmail),
		admins: byRole('ADMIN'),
		helpers: byRole('HELPER'),
	};
}

// The owner manages admins; any admin manages frequent helpers.
function teamRole_(user, config, role) {
	if (!TEAM_ROLES.includes(role)) throw new UserError('Choose admin or frequent helper.');
	if (role === 'ADMIN' && !isOwner_(user, config)) throw new UserError('Only the club account can add or remove admins.');
	if (!isAdmin_(user, config)) throw new UserError('Only an admin can manage frequent helpers.');
	return role;
}

function withTeamSheet_(config, update) {
	const spreadsheet = tasksSpreadsheet_(config);
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		let sheet = spreadsheet.getSheetByName(TEAM_SHEET);
		if (!sheet) {
			sheet = spreadsheet.insertSheet(TEAM_SHEET);
			sheet.getRange(1, 1, 1, TEAM_HEADERS.length).setValues([TEAM_HEADERS]);
			sheet.setFrozenRows(1);
		}
		readTeam_(spreadsheet);
		const rows = sheet.getDataRange().getValues();
		update(sheet, rows);
		SpreadsheetApp.flush();
		CacheService.getScriptCache().remove(TEAM_CACHE_KEY);
	} finally {
		lock.releaseLock();
	}
}

function requireAdminRoom_(config, rows, email) {
	const admins = new Set([config.ownerEmail, ...config.fixedAdminEmails].map(emailKey_));
	rows.slice(1).forEach((row) => {
		if (String(row[1]).trim().toUpperCase() === 'ADMIN') admins.add(emailKey_(row[0]));
	});
	if (!admins.has(emailKey_(email)) && admins.size >= MAX_ADMINS) {
		throw new UserError(`There can be at most ${MAX_ADMINS} admins, including the club account. Remove one first.`);
	}
}

function teamRowIndex_(rows, email, role) {
	return rows.findIndex((row, i) => i > 0
		&& sameEmail_(row[0], email) && String(row[1]).trim().toUpperCase() === role);
}

function addTeamMember_(user, config, member) {
	const role = teamRole_(user, config, member?.role);
	const email = validEmail_(member.email, role === 'ADMIN' ? 'admin' : 'helper');
	if (role === 'ADMIN' && sameEmail_(email, config.ownerEmail)) throw new UserError('The owner is always an admin.');
	const name = optionalText_(member.name ?? '', 'Name', 60);
	withTeamSheet_(config, (sheet, rows) => {
		const index = teamRowIndex_(rows, email, role);
		if (index > 0) {
			sheet.getRange(index + 1, 3, 1, 1).setValues([sheetValues_([name])]);
		} else {
			if (role === 'ADMIN') requireAdminRoom_(config, rows, email);
			sheet.appendRow(sheetValues_([email, role, name, verifiedEmail_(user), new Date().toISOString()]));
		}
	});
	return listTeam_(user, config);
}

function removeTeamMember_(user, config, emailInput, roleInput) {
	const role = teamRole_(user, config, roleInput);
	const email = validEmail_(emailInput, role === 'ADMIN' ? 'admin' : 'helper');
	withTeamSheet_(config, (sheet, rows) => {
		const index = teamRowIndex_(rows, email, role);
		if (index < 1) throw new UserError(`${email} is not on the team list.`);
		sheet.deleteRow(index + 1);
	});
	return listTeam_(user, config);
}
