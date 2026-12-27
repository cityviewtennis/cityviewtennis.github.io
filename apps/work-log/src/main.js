import {
	GoogleAuthProvider,
	onAuthStateChanged,
	signInWithEmailAndPassword,
	signInWithPopup,
	signOut,
	updateProfile,
} from 'firebase/auth';
import { auth } from '../../shared/firebase.js';
import { assertConnectionResult } from '../../shared/connection-result.js';
import { requestBackend } from '../../shared/backend.js';
import {
	MAX_BACKLOG_DAYS, checkShift, formatDuration, roundToFive, shiftDate, toMinutes, toTime, torontoNow,
} from './work-time.js';
import '../../shared/styles.css';

const signedOutView = document.querySelector('#signed-out-view');
const signInForm = document.querySelector('#sign-in-form');
const googleSignInButton = document.querySelector('#google-sign-in-button');
const emailInput = document.querySelector('#email');
const passwordInput = document.querySelector('#password');
const signedInView = document.querySelector('#signed-in-view');
const signedInDisplayName = document.querySelector('#signed-in-display-name');
const displayNameForm = document.querySelector('#display-name-form');
const displayNameInput = document.querySelector('#display-name');
const signOutButton = document.querySelector('#sign-out-button');
const checkConnectionButton = document.querySelector('#check-connection-button');
const connectionMessage = document.querySelector('#connection-message');
const workLogForm = document.querySelector('#work-log-form');
const workDateInput = document.querySelector('#work-date');
const startTimeInput = document.querySelector('#start-time');
const endTimeInput = document.querySelector('#end-time');
const workMinutes = document.querySelector('#work-minutes');
const descriptionInput = document.querySelector('#work-description');
const supervisorInput = document.querySelector('#supervisor');
const preScheduledInput = document.querySelector('#pre-scheduled');
const attachmentsInput = document.querySelector('#attachments');
const cameraInput = document.querySelector('#camera-input');
const attachmentList = document.querySelector('#attachment-list');
const workLogMessage = document.querySelector('#work-log-message');
const recentLogs = document.querySelector('#recent-logs');
const recentLogsMessage = document.querySelector('#recent-logs-message');
const message = document.querySelector('#message');
const signInButton = signInForm.querySelector('button[type="submit"]');
const googleProvider = new GoogleAuthProvider();
const MAX_FILES = 3;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
let submissionId;
let selectedFiles = [];

function showError(error) {
	const messages = {
		'auth/account-exists-with-different-credential': 'This email is already linked to another sign-in method.',
		'auth/cancelled-popup-request': 'Another sign-in window is already open.',
		'auth/invalid-credential': 'The sign-in credentials were rejected.',
		'auth/invalid-email': 'Enter a valid email address.',
		'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase.',
		'auth/popup-blocked': 'Allow pop-ups for this site, then try Google sign-in again.',
		'auth/popup-closed-by-user': 'Google sign-in was cancelled.',
		'auth/too-many-requests': 'Too many attempts. Please wait and try again.',
		'auth/unauthorized-domain': 'Add this hostname to Firebase Authentication authorized domains.',
	};

	message.textContent = messages[error?.code]
		?? (error instanceof Error ? error.message : 'Authentication failed.');
}

function setSignInBusy(isBusy) {
	signInButton.disabled = isBusy;
	googleSignInButton.disabled = isBusy;
}

signInForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	message.textContent = '';
	setSignInBusy(true);

	try {
		await signInWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
		passwordInput.value = '';
	} catch (error) {
		showError(error);
	} finally {
		setSignInBusy(false);
	}
});

googleSignInButton.addEventListener('click', async () => {
	message.textContent = '';
	setSignInBusy(true);

	try {
		await signInWithPopup(auth, googleProvider);
	} catch (error) {
		showError(error);
	} finally {
		setSignInBusy(false);
	}
});

displayNameForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	message.textContent = '';

	const user = auth.currentUser;
	const displayName = displayNameInput.value.trim();
	if (!user || !displayName) {
		message.textContent = 'Sign in and enter a display name before saving.';
		return;
	}

	const saveButton = displayNameForm.querySelector('button[type="submit"]');
	saveButton.disabled = true;

	try {
		await updateProfile(user, { displayName });
		signedInDisplayName.textContent = displayName;
		message.textContent = 'Display name saved.';
	} catch (error) {
		showError(error);
	} finally {
		saveButton.disabled = false;
	}
});

signOutButton.addEventListener('click', async () => {
	message.textContent = '';

	try {
		await signOut(auth);
	} catch (error) {
		showError(error);
	}
});

checkConnectionButton.addEventListener('click', async () => {
	connectionMessage.textContent = '';
	checkConnectionButton.disabled = true;

	try {
		const user = auth.currentUser;
		if (!user) throw new Error('Sign in before checking the connection.');

		const result = await requestBackend(user, 'checkConnection');
		assertConnectionResult(result);
		if (auth.currentUser?.uid === user.uid) {
			connectionMessage.textContent = 'Connected to the spreadsheet and Drive folder.';
		}
	} catch (error) {
		connectionMessage.textContent = error instanceof Error ? error.message : 'Connection check failed.';
	} finally {
		checkConnectionButton.disabled = false;
	}
});

function setMessage(element, text, tone = '') {
	element.textContent = text;
	element.dataset.tone = tone;
}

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

// Desktop browsers and device emulation don't always open the native picker on click.
for (const input of [workDateInput, startTimeInput, endTimeInput]) {
	input.addEventListener('click', () => {
		try {
			input.showPicker?.();
		} catch {
			// Unsupported or already open; the native control still works.
		}
	});
}

function formatBytes(bytes) {
	return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function renderAttachments() {
	attachmentList.replaceChildren(...selectedFiles.map((file, index) => {
		const item = document.createElement('li');
		const name = document.createElement('span');
		name.className = 'attachment-name';
		name.textContent = file.name;
		const size = document.createElement('span');
		size.className = 'muted small';
		size.textContent = formatBytes(file.size);
		const remove = document.createElement('button');
		remove.type = 'button';
		remove.className = 'button-link';
		remove.textContent = 'Remove';
		remove.setAttribute('aria-label', `Remove ${file.name}`);
		remove.addEventListener('click', () => {
			selectedFiles.splice(index, 1);
			renderAttachments();
		});
		item.append(name, size, remove);
		return item;
	}));
}

function addFiles(input) {
	const problems = [];
	for (const file of input.files) {
		if (selectedFiles.length >= MAX_FILES) {
			problems.push(`You can attach up to ${MAX_FILES} files.`);
			break;
		}
		if (file.size > MAX_FILE_BYTES) {
			problems.push(`${file.name} is larger than 5 MB.`);
			continue;
		}
		selectedFiles.push(file);
	}
	input.value = '';
	renderAttachments();
	setMessage(workLogMessage, problems.join(' '), problems.length ? 'error' : '');
}

attachmentsInput.addEventListener('change', () => addFiles(attachmentsInput));
cameraInput.addEventListener('change', () => addFiles(cameraInput));

function resetWorkLogForm() {
	refreshDateLimits();
	workLogForm.reset();
	selectedFiles = [];
	renderAttachments();
	updateMinutes();
}

function readAttachment(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.addEventListener('error', () => reject(new Error(`Could not read ${file.name}.`)));
		reader.addEventListener('load', () => {
			if (typeof reader.result !== 'string') {
				reject(new Error(`Could not read ${file.name}.`));
				return;
			}
			resolve({ name: file.name, type: file.type, data: reader.result.split(',')[1] });
		});
		reader.readAsDataURL(file);
	});
}

function element(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function formatWorkDate(isoDate) {
	return new Intl.DateTimeFormat(undefined, {
		weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
	}).format(new Date(`${isoDate}T00:00:00Z`));
}

function renderLog(user, log) {
	const entry = element('article', 'log-card');
	const header = element('div', 'log-header');
	const when = element('div');
	if (log.number) when.append(element('p', 'muted small', log.number));
	when.append(
		element('p', 'log-date', formatWorkDate(log.workDate)),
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
				setMessage(recentLogsMessage, error instanceof Error ? error.message : 'Could not delete the log.', 'error');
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
			setMessage(recentLogsMessage, error instanceof Error ? error.message : 'Could not load work logs.', 'error');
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
	submitButton.textContent = selectedFiles.length ? 'Uploading…' : 'Submitting…';
	submissionId ||= crypto.randomUUID();
	try {
		const attachments = await Promise.all(selectedFiles.map(readAttachment));
		const log = {
			id: submissionId,
			...shift,
			description: descriptionInput.value,
			supervisor: supervisorInput.value,
			preScheduled: preScheduledInput.checked,
		};
		const result = await requestBackend(user, 'createLog', { log, attachments });
		if (!result.log || result.log.id !== submissionId) throw new Error('The server returned an invalid submission response.');
		submissionId = undefined;
		if (auth.currentUser?.uid === user.uid) {
			resetWorkLogForm();
			setMessage(workLogMessage, 'Work log submitted.', 'success');
			await loadRecentLogs(user);
		}
	} catch (error) {
		setMessage(workLogMessage, error instanceof Error ? error.message : 'Could not submit the work log.', 'error');
	} finally {
		submitButton.disabled = false;
		submitButton.textContent = 'Submit work log';
	}
});

onAuthStateChanged(
	auth,
	(user) => {
		signedOutView.hidden = Boolean(user);
		signedInView.hidden = !user;
		const displayName = user?.displayName ?? '';
		displayNameInput.value = displayName;
		signedInDisplayName.textContent = displayName || 'Choose a display name';
		connectionMessage.textContent = '';
		submissionId = undefined;
		resetWorkLogForm();
		setMessage(workLogMessage, '');
		recentLogs.replaceChildren();
		setMessage(recentLogsMessage, '');
		if (user) loadRecentLogs(user);
	},
	(error) => {
		showError(error);
	},
);
