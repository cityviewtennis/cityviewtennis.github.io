const FIREBASE_AUTH_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=';
const TIME_ZONE = 'America/Toronto';
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BYTES = 22 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const APP_URL = 'https://go.cityviewtennis.ca';
// Used when the OWNER_EMAIL Script property is not set. The owner is always an admin.
const DEFAULT_OWNER_EMAIL = 'cityviewtennis@gmail.com';

// Each app's .gs file contributes its actions here.
function actions_() {
	return {
		checkConnection: checkConnection_, ...workLogActions_(), ...issueActions_(), ...teamActions_(), ...taskActions_(), ...dashboardActions_(),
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
	config.ownerEmail = emailList_(properties.getProperty('OWNER_EMAIL') || DEFAULT_OWNER_EMAIL)[0];
	config.fixedAdminEmails = emailList_(properties.getProperty('ADMIN_EMAILS'));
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
	try {
		if (!event?.postData || event.postData.length > MAX_REQUEST_BYTES) {
			throw new UserError('Request is too large or invalid.');
		}
		const request = JSON.parse(event.postData.contents);
		if (!request || typeof request.idToken !== 'string') throw new UserError('Invalid request.');
		const handlers = actions_();
		if (typeof request.action !== 'string' || !Object.prototype.hasOwnProperty.call(handlers, request.action)) {
			throw new UserError('Invalid request.');
		}
		action = request.action;
		const config = loadConfig_(PropertiesService.getScriptProperties());
		const user = authenticate_(request.idToken, config);
		return jsonResponse_({ ok: true, action, ...handlers[action](request, { user, config }) });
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
	return { verified: true };
}

class UserError extends Error {}

// Only Firebase-verified emails count; anyone can type an unverified address.
function verifiedEmail_(user) {
	return user.emailVerified === true && typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
}

function isAdmin_(user, config) {
	const email = verifiedEmail_(user);
	return Boolean(email) && config.adminEmails.includes(email);
}

function isOwner_(user, config) {
	const email = verifiedEmail_(user);
	return Boolean(email) && email === config.ownerEmail;
}

function validEmail_(value, name) {
	const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
	if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		throw new UserError(`Enter a valid ${name} email address.`);
	}
	return email;
}

// Returns false instead of throwing so a mail problem doesn't undo the sheet change.
function sendEmail_(message) {
	if (!message.to) return false;
	try {
		MailApp.sendEmail(message);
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
		return { name, type, bytes };
	});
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
		const yearFolder = childFolder_(childFolder_(DriveApp.getFolderById(rootFolderId), appName), year);
		const stamp = Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd_HHmmss');
		for (const [index, attachment] of attachments.entries()) {
			const folder = childFolder_(yearFolder, attachment.type.startsWith('image/') ? 'Photos' : 'Files');
			const sequence = attachments.length > 1 ? `_${index + 1}` : '';
			const name = `${number}_${stamp}${sequence}_${attachment.name}`;
			const file = folder.createFile(Utilities.newBlob(attachment.bytes, attachment.type, name));
			created.push({ name, id: file.getId() });
		}
	} catch (error) {
		trashFiles_(created);
		throw error;
	}
	return created;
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
