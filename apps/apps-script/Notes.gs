// Notes (comments) on tasks and board items, in a Notes tab of each app's spreadsheet:
// one row per note, oldest first. Notes can't be edited or deleted from the apps.
const NOTES_SHEET = 'Notes';
const NOTE_HEADERS = ['Record No.', 'Note', 'Author Email', 'Author Name', 'Created At (UTC)'];
const MAX_NOTE_LENGTH = 2000;

// Map of record number to [{ text, authorEmail, authorName, createdAt }], oldest first.
function noteMap_(spreadsheet) {
	const map = new Map();
	const sheet = spreadsheet.getSheetByName(NOTES_SHEET);
	if (!sheet) return map;
	const values = timed_('read notes', () => sheet.getDataRange().getValues());
	for (const row of values.slice(1)) {
		const number = String(row[0] ?? '');
		if (!number || !row[1]) continue;
		if (!map.has(number)) map.set(number, []);
		map.get(number).push({
			text: String(row[1]),
			authorEmail: String(row[2] ?? ''),
			authorName: String(row[3] ?? ''),
			createdAt: String(row[4] ?? ''),
		});
	}
	return map;
}

function addNotes_(spreadsheet, records) {
	const map = noteMap_(spreadsheet);
	for (const record of records) record.notes = map.get(record.number) ?? [];
	return records;
}

// Appends a note and returns all of the record's notes.
function appendNote_(spreadsheet, number, input, user) {
	const text = requiredText_(input, 'Note', MAX_NOTE_LENGTH);
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		let sheet = spreadsheet.getSheetByName(NOTES_SHEET);
		if (!sheet) {
			sheet = spreadsheet.insertSheet(NOTES_SHEET);
			sheet.getRange(1, 1, 1, NOTE_HEADERS.length).setValues([NOTE_HEADERS]);
			sheet.setFrozenRows(1);
		}
		const name = String(user.displayName ?? '').trim().slice(0, 60);
		sheet.appendRow(sheetValues_([number, text, verifiedEmail_(user), name, new Date().toISOString()]));
		SpreadsheetApp.flush();
	} finally {
		lock.releaseLock();
	}
	return noteMap_(spreadsheet).get(number) ?? [];
}
