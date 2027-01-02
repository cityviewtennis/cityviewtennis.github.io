const FIREBASE_AUTH_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=';
const TIME_ZONE = 'America/Toronto';
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BYTES = 22 * 1024 * 1024;
// Three previews plus the JSON around them must fit one cell (50,000 characters).
const MAX_THUMBNAIL_CHARS = 14000;
const THUMBNAILS_SHEET = 'Thumbnails';
const THUMBNAIL_HEADERS = ['Record No.', 'Thumbnails (JSON)'];
const DAY_MS = 24 * 60 * 60 * 1000;
const APP_URL = 'https://go.cityviewtennis.ca';
// Used when the OWNER_EMAIL Script property is not set. The owner is always an admin.
const DEFAULT_OWNER_EMAIL = 'cityviewtennis@gmail.com';
const DEFAULT_MEMBERSHIP_EMAIL = 'admin@cityviewtennis.ca';

// Each app's .gs file contributes its actions here.
function actions_() {
	return {
		checkConnection: checkConnection_, ...workLogActions_(), ...issueActions_(), ...teamActions_(), ...taskActions_(), ...dashboardActions_(),
		...boardActions_(), ...photoContestActions_(), ...scorekeeperActions_(), ...matchmakerActions_(), ...grandSlamActions_(), ...membershipActions_(),
	};
}

function emailList_(value) {
	return [...new Set(String(value || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean))];
}

function loadConfig_(properties) {
	const config = {
		apiKey: properties.getProperty('FIREBASE_API_KEY'),
		projectId: properties.getProperty('FIREBASE_PROJECT_ID'),
		spreadsheetId: properties.getProperty('SPREADSHEET_ID'),
		folderId: properties.getProperty('DRIVE_FOLDER_ID'),
	};
	if (Object.values(config).some((value) => !value)) {
		throw new UserError('The server is not configured.');
	}
	config.issuesSpreadsheetId = properties.getProperty('ISSUES_SPREADSHEET_ID') || '';
	config.tasksSpreadsheetId = properties.getProperty('TASKS_SPREADSHEET_ID') || '';
	config.boardSpreadsheetId = properties.getProperty('BOARD_SPREADSHEET_ID') || '';
	config.ownerEmail = emailList_(properties.getProperty('OWNER_EMAIL') || DEFAULT_OWNER_EMAIL)[0];
	config.fixedAdminEmails = emailList_(properties.getProperty('ADMIN_EMAILS'));
	config.membershipEmail = emailList_(properties.getProperty('MEMBERSHIP_EMAIL') || DEFAULT_MEMBERSHIP_EMAIL)[0];
	// Team admins live in the Task Tracker sheet, so read them only when an admin check needs them.
	let adminEmails;
	Object.defineProperty(config, 'adminEmails', {
		enumerable: true,
		get() {
			if (!adminEmails) {
				adminEmails = emailList_([config.ownerEmail, ...config.fixedAdminEmails, ...teamEmails_(config, 'ADMIN')].join(','));
			}
			return adminEmails;
		},
	});
	return config;
}

function doPost(event) {
	let action = 'Unknown';
	const started = Date.now();
	try {
		if (!event?.postData || event.postData.length > MAX_REQUEST_BYTES) {
			throw new UserError('Request is too large or invalid.');
		}
		const request = JSON.parse(event.postData.contents);
		// The one action that needs no sign-in: logging an "Ask the club" question.
		if (request?.action === 'logQuestion') {
			action = 'logQuestion';
			return jsonResponse_({ ok: true, ...logQuestion_(request, loadConfig_(PropertiesService.getScriptProperties())) });
		}
		if (!request || typeof request.idToken !== 'string') throw new UserError('Invalid request.');
		const handlers = actions_();
		if (typeof request.action !== 'string' || !Object.prototype.hasOwnProperty.call(handlers, request.action)) {
			throw new UserError('Invalid request.');
		}
		action = request.action;
		requestTimings_ = [];
		const config = loadConfig_(PropertiesService.getScriptProperties());
		const user = timed_('sign-in check', () => authenticate_(request.idToken, config));
		const result = handlers[action](request, { user, config });
		// Milliseconds per step inside Apps Script, to see where a slow request spends its time.
		const timings = [...requestTimings_, `total ${Date.now() - started}`].join(', ');
		return jsonResponse_({ ok: true, action, ...result, timings });
	} catch (error) {
		if (error instanceof UserError) return jsonResponse_({ ok: false, error: error.message });
		console.error(`${action} request failed.`, error?.stack || String(error));
		return jsonResponse_({ ok: false, error: 'Request failed. Check Apps Script settings and permissions.' });
	}
}

function checkConnection_(request, { config }) {
	SpreadsheetApp.openById(config.spreadsheetId).getName();
	DriveApp.getFolderById(config.folderId).getName();
	if (config.issuesSpreadsheetId) SpreadsheetApp.openById(config.issuesSpreadsheetId).getName();
	if (config.tasksSpreadsheetId) SpreadsheetApp.openById(config.tasksSpreadsheetId).getName();
	if (config.boardSpreadsheetId) SpreadsheetApp.openById(config.boardSpreadsheetId).getName();
	return { verified: true };
}

class UserError extends Error {}

let requestTimings_ = [];

// Runs fn and records how long it took under label (repeated labels add up).
function timed_(label, fn) {
	const start = Date.now();
	try {
		return fn();
	} finally {
		const entry = requestTimings_.find((timing) => timing.startsWith(`${label} `));
		const total = Date.now() - start + (entry ? Number(entry.slice(label.length + 1)) : 0);
		requestTimings_ = requestTimings_.filter((timing) => timing !== entry).concat(`${label} ${total}`);
	}
}

// Only Firebase-verified emails count; anyone can type an unverified address.
function verifiedEmail_(user) {
	return user.emailVerified === true && typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
}

// Gmail ignores dots and anything after "+" in the name, so first.last@gmail.com,
// firstlast@gmail.com and firstlast+club@gmail.com are one inbox and one Google account.
function emailKey_(value) {
	const email = String(value ?? '').trim().toLowerCase();
	const gmail = /^([^@]+)@(?:gmail|googlemail)\.com$/.exec(email);
	return gmail ? `${gmail[1].split('+')[0].replace(/\./g, '')}@gmail.com` : email;
}

function sameEmail_(a, b) {
	const key = emailKey_(a);
	return Boolean(key) && key === emailKey_(b);
}

function isAdmin_(user, config) {
	const email = verifiedEmail_(user);
	return Boolean(email) && config.adminEmails.some((admin) => sameEmail_(admin, email));
}

function isOwner_(user, config) {
	const email = verifiedEmail_(user);
	return Boolean(email) && sameEmail_(email, config.ownerEmail);
}

function validEmail_(value, name) {
	const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
	if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		throw new UserError(`Enter a valid ${name} email address.`);
	}
	return email;
}

// Returns false instead of throwing so a mail problem doesn't undo the sheet change.
// Every email gets the club sender name and the branded HTML version of its body (Email.gs).
function sendEmail_(message) {
	if (!message.to) return false;
	try {
		MailApp.sendEmail({ name: EMAIL_SENDER_NAME, htmlBody: emailHtml_(message.subject, message.body), ...message });
		return true;
	} catch (error) {
		console.error('Could not send email.', error?.stack || String(error));
		return false;
	}
}

// Run from the editor once to grant the "send email" permission; sends nothing.
function testEmailPermission() {
	console.log(`Email permission granted; ${MailApp.getRemainingDailyQuota()} emails left today.`);
}

function authenticate_(idToken, config) {
	const cacheKey = authCacheKey_(idToken);
	const cached = cacheKey && readCache_(cacheKey);
	if (cached) {
		const user = JSON.parse(cached);
		if (!user.disabled && validTokenClaims_(idToken, user, config.projectId)) return user;
	}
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
	// Remembering a verified token until it expires (at most an hour) skips the lookup on the
	// user's next requests. A disabled or revoked account keeps working until then.
	const expiresIn = (tokenClaims_(idToken)?.exp ?? 0) - Math.floor(Date.now() / 1000);
	if (cacheKey && expiresIn > 60) writeCache_(cacheKey, JSON.stringify(user), Math.min(expiresIn, 3600));
	return user;
}

// A hash of the token, so the cache never holds the token itself.
function authCacheKey_(idToken) {
	try {
		const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken, Utilities.Charset.UTF_8);
		return `auth:${Utilities.base64EncodeWebSafe(digest)}`;
	} catch (error) {
		return '';
	}
}

// The cache only saves time; when it fails, requests still work.
function readCache_(key) {
	try {
		return CacheService.getScriptCache().get(key);
	} catch (error) {
		return null;
	}
}

function writeCache_(key, value, seconds) {
	try {
		CacheService.getScriptCache().put(key, value, seconds);
	} catch (error) {
		console.error('Could not cache a verified sign-in.');
	}
}

function tokenClaims_(token) {
	try {
		const parts = token.split('.');
		if (parts.length !== 3) return null;
		const payload = parts[1] + '='.repeat((4 - parts[1].length % 4) % 4);
		return JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(payload)).getDataAsString());
	} catch (error) {
		return null;
	}
}

function validTokenClaims_(token, user, projectId) {
	const claims = tokenClaims_(token);
	if (!claims) return false;
	const now = Math.floor(Date.now() / 1000);
	const validSince = Number(user.validSince || 0);
	return claims.aud === projectId
		&& claims.iss === `https://securetoken.google.com/${projectId}`
		&& claims.sub === user.localId
		&& typeof claims.exp === 'number' && claims.exp > now
		&& typeof claims.auth_time === 'number' && claims.auth_time <= now
		&& Number.isFinite(validSince) && claims.auth_time >= validSince;
}

function validUuid_(value) {
	return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function requiredText_(value, name, maxLength) {
	if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
		throw new UserError(`${name} is required and must be at most ${maxLength} characters.`);
	}
	return value.trim();
}

function optionalText_(value, name, maxLength) {
	if (typeof value !== 'string' || value.trim().length > maxLength) {
		throw new UserError(`${name} must be at most ${maxLength} characters.`);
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

function today_(now) {
	return Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd');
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
		return { name, type, bytes, thumb: validThumbnail_(file.thumb) };
	});
}

// A photo preview is a small JPEG data URL made in the browser; it is only ever shown as an image.
function validThumbnail_(value) {
	if (value === undefined || value === null || value === '') return '';
	const prefix = 'data:image/jpeg;base64,';
	if (typeof value !== 'string' || value.length > MAX_THUMBNAIL_CHARS || !value.startsWith(prefix)
		|| !validBase64_(value.slice(prefix.length))) {
		throw new UserError('A photo preview is invalid. Remove the photo and add it again.');
	}
	return value;
}

// Previews live in a Thumbnails tab rather than the records' own rows, so the sheets that every
// request reads stay small. One row per record: its number and a JSON list matching its attachments.
function saveThumbnails_(spreadsheet, number, attachments) {
	const thumbs = attachments.map((file) => file.thumb || '');
	if (!thumbs.some(Boolean)) return;
	timed_('thumbnails', () => savePreviewRow_(spreadsheet, number, thumbs));
}

function savePreviewRow_(spreadsheet, number, thumbs) {
	try {
		let sheet = spreadsheet.getSheetByName(THUMBNAILS_SHEET);
		if (!sheet) {
			sheet = spreadsheet.insertSheet(THUMBNAILS_SHEET);
			sheet.getRange(1, 1, 1, THUMBNAIL_HEADERS.length).setValues([THUMBNAIL_HEADERS]);
			sheet.setFrozenRows(1);
		}
		sheet.appendRow([textCell_(number), textCell_(JSON.stringify(thumbs))]);
	} catch (error) {
		// The record and its files are saved; only the preview is lost.
		console.error('Could not save photo previews.', error?.stack || String(error));
	}
}

function thumbnailMap_(spreadsheet) {
	const map = new Map();
	try {
		const sheet = spreadsheet.getSheetByName(THUMBNAILS_SHEET);
		if (!sheet) return map;
		const values = sheet.getDataRange().getValues();
		for (let i = 1; i < values.length; i++) {
			if (values[i][0]) map.set(String(values[i][0]), JSON.parse(String(values[i][1] || '[]')));
		}
	} catch (error) {
		console.error('Could not read photo previews.', error?.stack || String(error));
	}
	return map;
}

// Adds previews to a public record's attachments, matched by position.
function withThumbnails_(record, thumbs) {
	if (!Array.isArray(thumbs)) return record;
	record.attachments.forEach((file, index) => {
		if (typeof thumbs[index] === 'string' && thumbs[index]) file.thumb = thumbs[index];
	});
	return record;
}

// Reads the Thumbnails tab only when some record has attachments.
function addThumbnails_(spreadsheet, records) {
	if (!records.some((record) => record.attachments.length)) return records;
	const map = thumbnailMap_(spreadsheet);
	for (const record of records) withThumbnails_(record, map.get(record.number));
	return records;
}

// A repeated-group regex overflows the V8 stack on multi-megabyte uploads.
function validBase64_(data) {
	if (data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(data)) return false;
	const padding = data.indexOf('=');
	return padding === -1 || (padding >= data.length - 2 && /^=+$/.test(data.slice(padding)));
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

function textCell_(value) {
	return `'${value}`;
}

// Next per-year number such as WL-2027-00012; call while holding the script lock.
function recordNumber_(prefix, year, existingNumbers) {
	const pattern = new RegExp(`^${prefix}-${year}-(\\d+)$`);
	const highest = existingNumbers.reduce((max, value) => {
		const match = pattern.exec(String(value ?? ''));
		return match ? Math.max(max, Number(match[1])) : max;
	}, 0);
	return `${prefix}-${year}-${String(highest + 1).padStart(5, '0')}`;
}

function childFolder_(parent, name) {
	const existing = parent.getFoldersByName(name);
	return existing.hasNext() ? existing.next() : parent.createFolder(name);
}

// Saves to <root>/<app>/<year>/Photos for images, or Files for anything else.
function saveAttachments_(rootFolderId, appName, year, number, attachments, now) {
	if (!attachments.length) return [];
	const created = [];
	try {
		const stamp = Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd_HHmmss');
		const folders = {};
		for (const [index, attachment] of attachments.entries()) {
			const kind = attachment.type.startsWith('image/') ? 'Photos' : 'Files';
			if (!folders[kind]) folders[kind] = timed_('drive folder', () => attachmentFolder_(rootFolderId, appName, year, kind));
			const sequence = attachments.length > 1 ? `_${index + 1}` : '';
			const name = `${number}_${stamp}${sequence}_${attachment.name}`;
			const file = timed_('drive file', () => folders[kind].createFile(Utilities.newBlob(attachment.bytes, attachment.type, name)));
			created.push({ name, id: file.getId() });
		}
	} catch (error) {
		trashFiles_(created);
		throw error;
	}
	return created;
}

// Finding <root>/<app>/<year>/<kind> takes four Drive calls, so its ID is remembered for six hours.
function attachmentFolder_(rootFolderId, appName, year, kind) {
	const key = `folder:${rootFolderId}:${appName}:${year}:${kind}`;
	const cachedId = readCache_(key);
	if (cachedId) {
		try {
			const folder = DriveApp.getFolderById(cachedId);
			if (!folder.isTrashed()) return folder;
		} catch (error) {
			// Deleted or no longer accessible: look it up again below.
		}
	}
	const root = DriveApp.getFolderById(rootFolderId);
	const folder = childFolder_(childFolder_(childFolder_(root, appName), year), kind);
	try {
		writeCache_(key, folder.getId(), 21600);
	} catch (error) {
		// Caching only saves time.
	}
	return folder;
}

function trashFiles_(files) {
	for (const file of files) {
		try {
			DriveApp.getFileById(file.id).setTrashed(true);
		} catch (cleanupError) {
			console.error('Could not clean up an attachment after a failed submission.');
		}
	}
}

function jsonResponse_(body) {
	return ContentService.createTextOutput(JSON.stringify(body))
		.setMimeType(ContentService.MimeType.JSON);
}

// Club members are the members of the club's Google Group, whatever their subscription setting.
const CLUB_MEMBERS_GROUP = 'cityviewmembers@googlegroups.com';
const CLUB_MEMBER_CACHE_SECONDS = 21600;
const CLUB_NON_MEMBER_CACHE_SECONDS = 600;

// Groups reads are rate-limited, so each answer is cached; a member who just joined waits up to 10 minutes.
function isClubMember_(user) {
	const email = verifiedEmail_(user);
	if (!email) return false;
	const key = `club-member:${emailKey_(email)}`;
	const cached = readCache_(key);
	if (cached) return cached === 'yes';
	let member;
	try {
		member = GroupsApp.getGroupByEmail(CLUB_MEMBERS_GROUP).hasUser(email);
	} catch (error) {
		// Addresses without a Google account throw instead of returning false.
		if (!/invalid email/i.test(error?.message || '')) throw error;
		member = false;
	}
	writeCache_(key, member ? 'yes' : 'no', member ? CLUB_MEMBER_CACHE_SECONDS : CLUB_NON_MEMBER_CACHE_SECONDS);
	return member;
}

// Run from the editor once to grant the Groups permission and check the script can read the group.
function testMembersGroup() {
	const group = GroupsApp.getGroupByEmail(CLUB_MEMBERS_GROUP);
	const owner = Session.getEffectiveUser().getEmail();
	console.log(`Opened ${group.getEmail()}; the script owner's role is ${group.getRole(owner)}.`);
	console.log(`${owner} is a member: ${group.hasUser(owner)}`);
}
