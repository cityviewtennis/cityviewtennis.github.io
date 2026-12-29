import { setupAccount } from '../../shared/account.js';
import { createAttachmentPicker } from '../../shared/attachments.js';
import { requestBackend } from '../../shared/backend.js';
import { attachmentThumbs, element, errorMessage, openPickerOnClick, setMessage } from '../../shared/dom.js';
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
const paidHoursInput = document.querySelector('#paid-hours');
const hourTypeLabel = document.querySelector('#hour-type-label');
const hourTypeHint = document.querySelector('#hour-type-hint');
const relatedSection = document.querySelector('#related-section');
const relatedList = document.querySelector('#related-list');
const workLogMessage = document.querySelector('#work-log-message');
const recentLogs = document.querySelector('#recent-logs');
const recentLogsMessage = document.querySelector('#recent-logs-message');
const unpaidWork = document.querySelector('#unpaid-work');
const unpaidGroups = document.querySelector('#unpaid-groups');
const unpaidMessage = document.querySelector('#unpaid-message');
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

function updateHourType() {
	hourTypeLabel.textContent = paidHoursInput.checked ? 'Paid hours' : 'Volunteer hours';
	hourTypeHint.textContent = paidHoursInput.checked ? 'Turn off for volunteer hours' : 'Turn on for paid hours';
}
paidHoursInput.addEventListener('change', updateHourType);

// One switch per pending issue or open task of the user, all off to start.
function showRelatedOptions(options) {
	const items = Array.isArray(options) ? options : [];
	relatedList.replaceChildren(...items.map(({ number, summary }) => {
		const label = element('label', 'switch');
		const input = element('input');
		input.type = 'checkbox';
		input.setAttribute('role', 'switch');
		input.value = number;
		const text = element('span', 'switch-text');
		text.append(element('span', 'related-number', number), element('small', '', summary));
		const track = element('span', 'switch-track');
		track.setAttribute('aria-hidden', 'true');
		label.append(input, track, text);
		return label;
	}));
	relatedSection.hidden = !items.length;
}

function resetWorkLogForm() {
	refreshDateLimits();
	workLogForm.reset();
	attachments.reset();
	updateMinutes();
	updateHourType();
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
	const volunteer = log.hourType === 'VOLUNTEER';
	const badge = volunteer ? ['badge-volunteer', 'Volunteer'] : log.paid ? ['badge-paid', 'Paid'] : ['badge-unpaid', 'Not paid'];
	header.append(when, element('span', `badge ${badge[0]}`, badge[1]));
	entry.append(header, element('p', 'log-description', log.description));
	const thumbs = attachmentThumbs(log.attachments);
	if (thumbs) entry.append(thumbs);

	const meta = [];
	if (log.supervisor) meta.push(`Supervisor: ${log.supervisor}`);
	if (log.preScheduled) meta.push('Pre-scheduled');
	if (Array.isArray(log.related) && log.related.length) meta.push(`Related to ${log.related.join(', ')}`);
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
				if (auth.currentUser?.uid !== user.uid) return;
				// The owner's unpaid-work summary changes too, so reload it; others just lose the card.
				if (!unpaidWork.hidden) {
					await loadRecentLogs(user);
				} else {
					entry.remove();
					if (!recentLogs.children.length) setMessage(recentLogsMessage, 'No logs yet.');
				}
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

function renderUnpaidGroup(user, group) {
	const entry = element('article', 'log-card');
	const name = group.name || group.email || group.uid;
	const label = group.email && group.email !== name ? `${name} (${group.email})` : name;
	const count = group.logs.length;
	const total = `${count} ${count === 1 ? 'log' : 'logs'}, ${group.minutes} min`;
	const details = element('details', 'unpaid-group');
	details.append(element('summary', '', `${label} — ${total}`));
	const logs = element('ul', 'log-list small');
	for (const log of group.logs) {
		const item = element('li');
		const shift = [formatDate(log.date), log.startTime, `${log.minutes} min`].filter(Boolean).join(' · ');
		item.append(
			element('span', 'muted', shift),
			document.createTextNode(log.description ? ` — ${log.description}` : ''),
		);
		logs.append(item);
	}
	details.append(logs);
	const button = element('button', 'button button-secondary', 'Mark all as paid');
	button.type = 'button';
	button.setAttribute('aria-label', `Mark all logs for ${label} as paid`);
	button.addEventListener('click', async () => {
		if (!window.confirm(`Mark ${total} as paid for ${label}? This records payment; it does not send money.`)) return;
		for (const action of unpaidGroups.querySelectorAll('button')) action.disabled = true;
		setMessage(unpaidMessage, 'Recording payment…');
		let notice;
		try {
			const result = await requestBackend(user, 'markLogsPaid', {
				uid: group.uid, logIds: group.logs.map((log) => log.id),
			});
			if (result.marked !== count) throw new Error('The server did not confirm the expected number of paid logs.');
			notice = { text: `Marked ${total} as paid for ${label}.`, kind: 'success' };
		} catch (error) {
			notice = { text: errorMessage(error, 'Could not confirm payment status.'), kind: 'error' };
		}
		if (auth.currentUser === user) await loadRecentLogs(user, notice);
	});
	entry.append(details, button);
	return entry;
}

async function loadRecentLogs(user, paymentNotice) {
	recentLogs.replaceChildren();
	unpaidGroups.replaceChildren();
	setMessage(unpaidMessage, unpaidWork.hidden ? '' : 'Loading…');
	setMessage(recentLogsMessage, 'Loading…');
	try {
		const result = await requestBackend(user, 'listLogs');
		if (!Array.isArray(result.logs)) throw new Error('The server returned an invalid log list.');
		if (auth.currentUser !== user) return;
		showRelatedOptions(result.related);
		setMessage(recentLogsMessage, result.logs.length ? '' : 'No logs yet.');
		recentLogs.replaceChildren(...result.logs.map((log) => renderLog(user, log)));
		const groups = result.unpaidGroups;
		unpaidWork.hidden = !Array.isArray(groups);
		if (!unpaidWork.hidden) {
			unpaidGroups.replaceChildren(...groups.map((group) => renderUnpaidGroup(user, group)));
			setMessage(unpaidMessage, paymentNotice?.text ?? (groups.length ? '' : 'No unpaid work.'), paymentNotice?.kind);
		}
	} catch (error) {
		if (auth.currentUser === user) {
			setMessage(recentLogsMessage, errorMessage(error, 'Could not load work logs.'), 'error');
			if (!unpaidWork.hidden) {
				const message = 'Could not refresh unpaid work. Reload the page to check current payment status.';
				setMessage(unpaidMessage, paymentNotice ? `${paymentNotice.text} ${message}` : message, 'error');
			}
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
			hourType: paidHoursInput.checked ? 'PAID' : 'VOLUNTEER',
			related: [...relatedList.querySelectorAll('input:checked')].map((input) => input.value),
		};
		const result = await requestBackend(user, 'createLog', { log, attachments: await attachments.read() });
		if (!result.log || result.log.id !== submissionId) throw new Error('The server returned an invalid submission response.');
		submissionId = undefined;
		if (auth.currentUser?.uid === user.uid) {
			resetWorkLogForm();
			setMessage(workLogMessage, 'Work log submitted.', 'success');
			// The server returns the saved log, so show it without reloading the list
			// (except for the owner, whose unpaid-work summary changes too).
			if (!unpaidWork.hidden) {
				await loadRecentLogs(user);
			} else {
				recentLogs.prepend(renderLog(user, result.log));
				setMessage(recentLogsMessage, '');
			}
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
		unpaidWork.hidden = true;
		unpaidGroups.replaceChildren();
		setMessage(unpaidMessage, '');
		showRelatedOptions([]);
		setMessage(recentLogsMessage, '');
		if (user) loadRecentLogs(user);
	},
});
