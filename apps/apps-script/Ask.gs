// "Ask the club" question log and weekly summary. The assistant itself runs in the browser
// (Firebase AI Logic); after showing an answer, the page sends the question here without
// waiting, so logging never slows answers down. No names, emails or IP addresses are stored.
const ASK_LOG_SHEET = 'Ask Log';
const ASK_LOG_HEADERS = ['Asked At (UTC)', 'Question', 'Answered', 'Sources'];
// Visitors aren't signed in, so cap the rows per day to limit spam.
const MAX_ASK_LOGS_PER_DAY = 500;
const ASK_SUMMARY_DAYS = 7;
const ASK_SUMMARY_TOP = 10;
const ASK_SUMMARY_UNANSWERED = 25;

// Called from doPost before sign-in checks: the only action that needs no sign-in.
function logQuestion_(request, config) {
	const question = requiredText_(request.question, 'Question', 300).replace(/\s+/g, ' ');
	if (typeof request.answered !== 'boolean') throw new UserError('Invalid request.');
	const sources = Array.isArray(request.sources) ? request.sources : [];
	if (sources.length > 8 || sources.some((source) => typeof source !== 'string' || source.length > 60)) {
		throw new UserError('Invalid request.');
	}
	const now = new Date();
	const countKey = `ask-log:${today_(now)}`;
	const count = Number(readCache_(countKey)) || 0;
	if (count >= MAX_ASK_LOGS_PER_DAY) return { logged: false };
	writeCache_(countKey, String(count + 1), 86400);
	askLogSheet_(SpreadsheetApp.openById(config.spreadsheetId))
		.appendRow(sheetValues_([now.toISOString(), question, request.answered ? 'Yes' : 'No', sources.join(', ')]));
	return { logged: true };
}

// The log lives in the Work Log spreadsheet, which only reads tabs named by year.
function askLogSheet_(spreadsheet) {
	let sheet = spreadsheet.getSheetByName(ASK_LOG_SHEET);
	if (!sheet) {
		sheet = spreadsheet.insertSheet(ASK_LOG_SHEET);
		sheet.getRange(1, 1, 1, ASK_LOG_HEADERS.length).setValues([ASK_LOG_HEADERS]);
		sheet.setFrozenRows(1);
	}
	return sheet;
}

// Questions that differ only in case, spacing or punctuation count as the same question.
function questionKey_(question) {
	return String(question).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
}

// [{ question, count }], most asked first, keeping the first wording seen.
function groupQuestions_(questions) {
	const groups = new Map();
	for (const question of questions) {
		const key = questionKey_(question);
		if (!key) continue;
		const group = groups.get(key) ?? { question, count: 0 };
		group.count++;
		groups.set(key, group);
	}
	return [...groups.values()].sort((a, b) => b.count - a.count || a.question.localeCompare(b.question));
}

function askSummary_(rows, now) {
	const since = new Date(now.getTime() - ASK_SUMMARY_DAYS * DAY_MS).toISOString();
	const recent = rows.filter((row) => String(row[0]) >= since && row[1]);
	const unanswered = recent.filter((row) => row[2] !== 'Yes');
	return {
		total: recent.length,
		unansweredTotal: unanswered.length,
		top: groupQuestions_(recent.map((row) => String(row[1]))).slice(0, ASK_SUMMARY_TOP),
		unanswered: groupQuestions_(unanswered.map((row) => String(row[1]))).slice(0, ASK_SUMMARY_UNANSWERED),
	};
}

function askSummaryBody_(summary, from, to) {
	const line = ({ question, count }) => `- ${question}${count > 1 ? ` (×${count})` : ''}`;
	return [
		`Ask the club, ${from} to ${to}`,
		'',
		`${summary.total} question${summary.total === 1 ? '' : 's'}, ${summary.unansweredTotal} not answered from the club website.`,
		...(summary.top.length ? ['', 'Most asked:', ...summary.top.map(line)] : []),
		...(summary.unanswered.length ? ['', 'Not answered (consider adding these to the FAQ):', ...summary.unanswered.map(line)] : []),
		'',
		`All questions are in the "${ASK_LOG_SHEET}" tab of the Work Log spreadsheet.`,
	].join('\n');
}

// Runs weekly from the trigger installed by installAskSummaryTrigger.
function sendAskSummary() {
	const config = loadConfig_(PropertiesService.getScriptProperties());
	const sheet = SpreadsheetApp.openById(config.spreadsheetId).getSheetByName(ASK_LOG_SHEET);
	const rows = sheet ? sheet.getDataRange().getValues().slice(1) : [];
	const now = new Date();
	const summary = askSummary_(rows, now);
	const from = today_(new Date(now.getTime() - ASK_SUMMARY_DAYS * DAY_MS));
	sendEmail_({
		to: config.ownerEmail,
		subject: `Ask the club: ${summary.total} question${summary.total === 1 ? '' : 's'} this week`,
		body: askSummaryBody_(summary, from, today_(now)),
	});
}

// Run once from the Apps Script editor (it asks for permission to manage triggers):
// emails the summary every Monday around 8am Toronto time.
function installAskSummaryTrigger() {
	for (const trigger of ScriptApp.getProjectTriggers()) {
		if (trigger.getHandlerFunction() === 'sendAskSummary') ScriptApp.deleteTrigger(trigger);
	}
	ScriptApp.newTrigger('sendAskSummary').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).create();
	console.log('The weekly Ask the club summary is scheduled for Mondays around 8am.');
}
