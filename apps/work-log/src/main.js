import { setupAccount } from '../../shared/account.js';
import { createAttachmentPicker } from '../../shared/attachments.js';
import { requestBackend } from '../../shared/backend.js';
import { element, errorMessage, openPickerOnClick, setMessage } from '../../shared/dom.js';
import { auth } from '../../shared/firebase.js';
import { formatDate } from '../../shared/toronto-time.js';
import {
	MAX_BACKLOG_DAYS, checkShift, formatDuration, roundToFive, shiftDate, toMinutes, toTime, torontoNow,
} from './work-time.js';
import '../../shared/styles.css';

const workLogForm = document.querySelector('#work-log-form');
const workDateInput = document.querySelector('#work-date');
const startTimeInput = document.querySelector('#start-time');
const endTimeInput = document.querySelector('#end-time');
const workMinutes = document.querySelector('#work-minutes');
const descriptionInput = document.querySelector('#work-description');
const supervisorInput = document.querySelector('#supervisor');
const preScheduledInput = document.querySelector('#pre-scheduled');
const workLogMessage = document.querySelector('#work-log-message');
const recentLogs = document.querySelector('#recent-logs');
const recentLogsMessage = document.querySelector('#recent-logs-message');
let submissionId;

const attachments = createAttachmentPicker({
	fileInput: document.querySelector('#attachments'),
	cameraInput: document.querySelector('#camera-input'),
	list: document.querySelector('#attachment-list'),
	onProblem: (text) => setMessage(workLogMessage, text, text ? 'error' : ''),
});

function refreshDateLimits() {
	const now = torontoNow();
	workDateInput.max = now.date;
	workDateInput.min = shiftDate(now.date, -MAX_BACKLOG_DAYS);
	workDateInput.defaultValue = now.date;
	endTimeInput.max = workDateInput.value === now.date ? toTime(Math.floor(now.minutes / 5) * 5) : '';
	return now;
}

function updateMinutes() {
	const now = refreshDateLimits();
	const start = toMinutes(startTimeInput.value);
	const end = toMinutes(endTimeInput.value);
	workMinutes.textContent = start !== null && end !== null && end > start ? formatDuration(end - start) : '–';
	return now;
}

function snapTime(input) {
	refreshDateLimits();
	if (input.value) {
		input.value = roundToFive(input.value);
		// Rounding up must not push today's end time into the future.
		if (input === endTimeInput && endTimeInput.max && input.value > endTimeInput.max) input.value = endTimeInput.max;
	}
	updateMinutes();
}

startTimeInput.addEventListener('change', () => snapTime(startTimeInput));
endTimeInput.addEventListener('change', () => snapTime(endTimeInput));
startTimeInput.addEventListener('input', updateMinutes);
endTimeInput.addEventListener('input', updateMinutes);
workDateInput.addEventListener('change', updateMinutes);
openPickerOnClick([workDateInput, startTimeInput, endTimeInput]);

function resetWorkLogForm() {
	refreshDateLimits();
	workLogForm.reset();
	attachments.reset();
	updateMinutes();
}

function renderLog(user, log) {
	const entry = element('article', 'log-card');
	const header = element('div', 'log-header');
	const when = element('div');
	if (log.number) when.append(element('p', 'muted small', log.number));
	when.append(
		element('p', 'log-date', formatDate(log.workDate)),
		element('p', 'muted small', `${log.startTime}–${log.endTime} · ${formatDuration(log.minutes)}`),
	);
	header.append(when, element('span', `badge ${log.paid ? 'badge-paid' : 'badge-unpaid'}`, log.paid ? 'Paid' : 'Not paid'));
	entry.append(header, element('p', 'log-description', log.description));

	const meta = [];
	if (log.supervisor) meta.push(`Supervisor: ${log.supervisor}`);
	if (log.preScheduled) meta.push('Pre-scheduled');
	if (Array.isArray(log.attachments) && log.attachments.length) {
		meta.push(`${log.attachments.length} attachment${log.attachments.length > 1 ? 's' : ''}`);
	}
	if (meta.length) entry.append(element('p', 'muted small', meta.join(' · ')));

	const footer = element('div', 'log-footer');
	const submitted = new Date(log.submittedAt).toLocaleString(undefined, {
		timeZone: 'America/Toronto', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
	});
	footer.append(element('span', 'muted small', `Submitted ${submitted}`));
	if (!log.paid) {
		const deleteButton = element('button', 'button-link button-danger', 'Delete');
		deleteButton.type = 'button';
		deleteButton.addEventListener('click', async () => {
			if (!window.confirm('Delete this log? Its attachments remain private.')) return;
			deleteButton.disabled = true;
			setMessage(recentLogsMessage, '');
			try {
				await requestBackend(user, 'deleteLog', { logId: log.id });
				if (auth.currentUser?.uid === user.uid) await loadRecentLogs(user);
			} catch (error) {
				setMessage(recentLogsMessage, errorMessage(error, 'Could not delete the log.'), 'error');
				deleteButton.disabled = false;
			}
		});
		footer.append(deleteButton);
	}
	entry.append(footer);
	return entry;
}

async function loadRecentLogs(user) {
	recentLogs.replaceChildren();
	setMessage(recentLogsMessage, 'Loading…');
	try {
		const result = await requestBackend(user, 'listLogs');
		if (!Array.isArray(result.logs)) throw new Error('The server returned an invalid log list.');
		if (auth.currentUser?.uid !== user.uid) return;
		setMessage(recentLogsMessage, result.logs.length ? '' : 'No logs yet.');
		recentLogs.replaceChildren(...result.logs.map((log) => renderLog(user, log)));
	} catch (error) {
		if (auth.currentUser?.uid === user.uid) {
			setMessage(recentLogsMessage, errorMessage(error, 'Could not load work logs.'), 'error');
		}
	}
}

workLogForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	setMessage(workLogMessage, '');
	const user = auth.currentUser;
	if (!user) {
		setMessage(workLogMessage, 'Sign in before submitting a work log.', 'error');
		return;
	}
	const now = updateMinutes();
	const shift = { workDate: workDateInput.value, startTime: startTimeInput.value, endTime: endTimeInput.value };
	const problem = checkShift(shift, now)
		|| (!descriptionInput.value.trim() ? 'Describe the work you did.' : null);
	if (problem) {
		setMessage(workLogMessage, problem, 'error');
		return;
	}
	const submitButton = workLogForm.querySelector('button[type="submit"]');
	submitButton.disabled = true;
	submitButton.textContent = attachments.count ? 'Uploading…' : 'Submitting…';
	submissionId ||= crypto.randomUUID();
	try {
		const log = {
			id: submissionId,
			...shift,
			description: descriptionInput.value,
			supervisor: supervisorInput.value,
			preScheduled: preScheduledInput.checked,
		};
		const result = await requestBackend(user, 'createLog', { log, attachments: await attachments.read() });
		if (!result.log || result.log.id !== submissionId) throw new Error('The server returned an invalid submission response.');
		submissionId = undefined;
		if (auth.currentUser?.uid === user.uid) {
			resetWorkLogForm();
			setMessage(workLogMessage, 'Work log submitted.', 'success');
			await loadRecentLogs(user);
		}
	} catch (error) {
		setMessage(workLogMessage, errorMessage(error, 'Could not submit the work log.'), 'error');
	} finally {
		submitButton.disabled = false;
		submitButton.textContent = 'Submit work log';
	}
});

setupAccount({
	onUserChanged: (user) => {
		submissionId = undefined;
		resetWorkLogForm();
		setMessage(workLogMessage, '');
		recentLogs.replaceChildren();
		setMessage(recentLogsMessage, '');
		if (user) loadRecentLogs(user);
	},
});
