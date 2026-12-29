import { setupAccount } from '../../shared/account.js';
import { createAttachmentPicker } from '../../shared/attachments.js';
import { requestBackend } from '../../shared/backend.js';
import { attachmentThumbs, element, errorMessage, openPickerOnClick, setMessage } from '../../shared/dom.js';
import { auth } from '../../shared/firebase.js';
import { keepPreviews } from '../../shared/previews.js';
import { formatDate, shiftDate, toTime, torontoNow } from '../../shared/toronto-time.js';
import { ISSUE_BACKLOG_DAYS, checkReportedOn, checkResolvedOn } from './issue-time.js';
import '../../shared/styles.css';

const issueForm = document.querySelector('#issue-form');
const reportedDateInput = document.querySelector('#reported-date');
const reportedTimeInput = document.querySelector('#reported-time');
const descriptionInput = document.querySelector('#issue-description');
const issueMessage = document.querySelector('#issue-message');
const issueList = document.querySelector('#issue-list');
const issueListTitle = document.querySelector('#issue-list-title');
const issueListHint = document.querySelector('#issue-list-hint');
const issueListMessage = document.querySelector('#issue-list-message');
const assigneeOptions = document.querySelector('#assignee-options');
const STATUS_LABELS = { OPEN: 'Open', ASSIGNED: 'Assigned', RESOLVED: 'Resolved', COMPLETE: 'Complete' };
let submissionId;
// The issues on screen by number, so a saved issue can replace its card.
let shownIssues = new Map();

const attachments = createAttachmentPicker({
	fileInput: document.querySelector('#attachments'),
	cameraInput: document.querySelector('#camera-input'),
	list: document.querySelector('#attachment-list'),
	onProblem: (text) => setMessage(issueMessage, text, text ? 'error' : ''),
	// Issue photos are kept larger, since they often need detail to show the problem.
	maxPhotoSize: 2400,
});

function setToNow(dateInput, timeInput) {
	const now = torontoNow();
	dateInput.value = now.date;
	timeInput.value = toTime(now.minutes);
}

function refreshReportedLimits() {
	const now = torontoNow();
	reportedDateInput.max = now.date;
	reportedDateInput.min = shiftDate(now.date, -ISSUE_BACKLOG_DAYS);
	reportedTimeInput.max = reportedDateInput.value === now.date ? toTime(now.minutes) : '';
	return now;
}

reportedDateInput.addEventListener('change', refreshReportedLimits);
openPickerOnClick([reportedDateInput, reportedTimeInput]);

function resetIssueForm() {
	issueForm.reset();
	setToNow(reportedDateInput, reportedTimeInput);
	refreshReportedLimits();
	attachments.reset();
}

function formatDateTime(value) {
	const [date, time] = String(value).split(' ');
	return date && time ? `${formatDate(date)} · ${time}` : String(value);
}

async function runIssueAction(user, button, action, data, done) {
	button.disabled = true;
	setMessage(issueListMessage, '');
	try {
		const result = await requestBackend(user, action, data);
		if (auth.currentUser?.uid !== user.uid) return;
		const emailNote = result.emailSent === false ? ' The notification email could not be sent.' : '';
		if (action === 'closeIssue') removeIssue(data.issueNumber);
		else if (result.issue) showSavedIssue(user, result.issue);
		else await loadIssues(user);
		setMessage(issueListMessage, `${done}${emailNote}`, emailNote ? 'error' : 'success');
	} catch (error) {
		setMessage(issueListMessage, errorMessage(error, 'Could not update the issue.'), 'error');
		button.disabled = false;
	}
}

function assignForm(user, issue) {
	const form = element('form', 'inline-form');
	const input = element('input');
	input.type = 'email';
	input.required = true;
	input.value = issue.assigneeEmail;
	input.placeholder = 'Assignee email';
	input.setAttribute('list', 'assignee-options');
	input.setAttribute('aria-label', `Assignee email for ${issue.number}`);
	const button = element('button', 'button button-secondary', issue.assigneeEmail ? 'Reassign' : 'Assign');
	button.type = 'submit';
	form.append(input, button);
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		if (!input.value.trim()) return;
		runIssueAction(user, button, 'assignIssue', { issueNumber: issue.number, assigneeEmail: input.value },
			`${issue.number} assigned to ${input.value.trim().toLowerCase()}.`);
	});
	return form;
}

function resolveForm(user, issue) {
	const details = element('details', 'issue-resolve');
	const form = element('form', 'stack');
	const date = element('input');
	date.type = 'date';
	date.setAttribute('aria-label', 'Resolved on date');
	const time = element('input');
	time.type = 'time';
	time.setAttribute('aria-label', 'Resolved on time');
	setToNow(date, time);
	date.max = date.value;
	openPickerOnClick([date, time]);
	const row = element('div', 'time-row');
	row.append(date, time);
	const button = element('button', 'button button-primary', 'Mark resolved');
	button.type = 'submit';
	form.append(element('span', 'label', 'Resolved on'), row, button);
	details.append(element('summary', '', 'Mark resolved'), form);
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		const problem = checkResolvedOn({ date: date.value, time: time.value }, issue.reportedOn);
		if (problem) {
			setMessage(issueListMessage, problem, 'error');
			return;
		}
		runIssueAction(user, button, 'resolveIssue',
			{ issueNumber: issue.number, resolvedDate: date.value, resolvedTime: time.value }, `${issue.number} marked resolved.`);
	});
	return details;
}

function renderIssue(user, issue) {
	const card = element('article', 'log-card');
	card.id = `issue-${issue.number}`;
	const header = element('div', 'log-header');
	const when = element('div');
	when.append(
		element('p', 'muted small', issue.number),
		element('p', 'log-date', `Reported ${formatDateTime(issue.reportedOn)}`),
	);
	const status = STATUS_LABELS[issue.status] ?? issue.status;
	header.append(when, element('span', `badge badge-${issue.status.toLowerCase()}`, status));
	card.append(header, element('p', 'log-description', issue.description));
	const thumbs = attachmentThumbs(issue.attachments);
	if (thumbs) card.append(thumbs);
	for (const note of issue.taskNotes ?? []) {
		const line = element('p', 'task-note');
		line.append(element('strong', '', `Update from task ${note.taskNumber}: `), document.createTextNode(note.notes));
		card.append(line);
	}

	const meta = [`Reported by ${issue.mine ? 'you' : issue.reporterName || 'unknown'}`
		+ (issue.reporterEmail && !issue.mine ? ` (${issue.reporterEmail})` : '')];
	if (issue.assigneeEmail) meta.push(`Assigned to ${issue.assigneeEmail}`);
	if (issue.resolvedOn) meta.push(`Resolved ${formatDateTime(issue.resolvedOn)}`);
	if (issue.attachments.length) meta.push(`${issue.attachments.length} attachment${issue.attachments.length > 1 ? 's' : ''}`);
	card.append(element('p', 'muted small', meta.join(' · ')));

	const actions = element('div', 'issue-actions');
	if (issue.canAssign) actions.append(assignForm(user, issue));
	if (issue.canResolve) actions.append(resolveForm(user, issue));
	const buttons = element('div', 'issue-buttons');
	if (issue.canComplete) {
		const complete = element('button', 'button button-secondary', 'Mark complete');
		complete.type = 'button';
		complete.addEventListener('click', () => runIssueAction(user, complete, 'completeIssue',
			{ issueNumber: issue.number }, `${issue.number} marked complete.`));
		buttons.append(complete);
	}
	if (issue.canClose) {
		const close = element('button', 'button-link button-danger', 'Close issue');
		close.type = 'button';
		close.addEventListener('click', () => {
			if (!window.confirm(`Close ${issue.number}? It moves to the Closed tab and leaves this list.`)) return;
			runIssueAction(user, close, 'closeIssue', { issueNumber: issue.number }, `${issue.number} closed.`);
		});
		buttons.append(close);
	}
	if (buttons.children.length) actions.append(buttons);
	if (actions.children.length) card.append(actions);
	return card;
}

// Shows an issue the server just saved without reloading the list. Update responses carry no
// task notes or previews, so the ones already shown are kept.
function showSavedIssue(user, issue) {
	const previous = shownIssues.get(issue.number);
	const merged = keepPreviews({ ...issue, taskNotes: issue.taskNotes?.length ? issue.taskNotes : previous?.taskNotes ?? [] }, previous);
	shownIssues.set(issue.number, merged);
	const card = renderIssue(user, merged);
	const existing = document.getElementById(card.id);
	if (existing) existing.replaceWith(card);
	else issueList.prepend(card);
	if (issueListMessage.dataset.tone !== 'error') setMessage(issueListMessage, '');
}

function removeIssue(number) {
	shownIssues.delete(number);
	document.getElementById(`issue-${number}`)?.remove();
	if (!shownIssues.size) setMessage(issueListMessage, 'No open issues.');
}

async function loadIssues(user) {
	issueList.replaceChildren();
	setMessage(issueListMessage, 'Loading…');
	try {
		const result = await requestBackend(user, 'listIssues');
		if (!Array.isArray(result.issues)) throw new Error('The server returned an invalid issue list.');
		if (auth.currentUser?.uid !== user.uid) return;
		issueListTitle.textContent = result.isAdmin ? 'All open issues' : 'My issues';
		issueListHint.textContent = result.isAdmin
			? 'Every issue that isn’t closed, newest first. Closed issues move to the year’s Closed tab in the sheet.'
			: 'Issues you reported or that are assigned to you, newest first.';
		assigneeOptions.replaceChildren(...(result.assignees ?? []).map((email) => {
			const option = element('option');
			option.value = email;
			return option;
		}));
		shownIssues = new Map(result.issues.map((issue) => [issue.number, issue]));
		setMessage(issueListMessage, result.issues.length ? '' : 'No open issues.');
		issueList.replaceChildren(...result.issues.map((issue) => renderIssue(user, issue)));
	} catch (error) {
		if (auth.currentUser?.uid === user.uid) {
			setMessage(issueListMessage, errorMessage(error, 'Could not load issues.'), 'error');
		}
	}
}

issueForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	setMessage(issueMessage, '');
	const user = auth.currentUser;
	if (!user) {
		setMessage(issueMessage, 'Sign in before reporting an issue.', 'error');
		return;
	}
	const now = refreshReportedLimits();
	const reported = { date: reportedDateInput.value, time: reportedTimeInput.value };
	const problem = checkReportedOn(reported, now)
		|| (!descriptionInput.value.trim() ? 'Describe the issue.' : null);
	if (problem) {
		setMessage(issueMessage, problem, 'error');
		return;
	}
	const submitButton = issueForm.querySelector('button[type="submit"]');
	submitButton.disabled = true;
	submitButton.textContent = attachments.count ? 'Uploading…' : 'Submitting…';
	submissionId ||= crypto.randomUUID();
	try {
		const issue = {
			id: submissionId, reportedDate: reported.date, reportedTime: reported.time, description: descriptionInput.value,
		};
		const result = await requestBackend(user, 'createIssue', { issue, attachments: await attachments.read() });
		if (!result.issue || result.issue.id !== submissionId) throw new Error('The server returned an invalid submission response.');
		submissionId = undefined;
		if (auth.currentUser?.uid === user.uid) {
			resetIssueForm();
			setMessage(issueMessage, `Issue ${result.issue.number} submitted.`, 'success');
			showSavedIssue(user, result.issue);
		}
	} catch (error) {
		setMessage(issueMessage, errorMessage(error, 'Could not submit the issue.'), 'error');
	} finally {
		submitButton.disabled = false;
		submitButton.textContent = 'Submit issue';
	}
});

setupAccount({
	onUserChanged: (user) => {
		submissionId = undefined;
		resetIssueForm();
		setMessage(issueMessage, '');
		issueList.replaceChildren();
		shownIssues = new Map();
		setMessage(issueListMessage, '');
		if (user) loadIssues(user);
	},
});
