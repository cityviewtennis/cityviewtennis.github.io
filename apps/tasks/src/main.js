import { setupAccount } from '../../shared/account.js';
import { createAttachmentPicker } from '../../shared/attachments.js';
import { requestBackend } from '../../shared/backend.js';
import { attachmentThumbs, element, errorMessage, openPickerOnClick, setMessage } from '../../shared/dom.js';
import { auth } from '../../shared/firebase.js';
import { notesSection } from '../../shared/notes.js';
import { formatDate, toTime, torontoNow } from '../../shared/toronto-time.js';
import { renderGantt } from './gantt-view.js';
import { checkTaskDates, issueLabel, mergeTask, nestTasks } from './task-list.js';
import '../../shared/styles.css';

const taskFormCard = document.querySelector('#task-form-card');
const taskFormTitle = document.querySelector('#task-form-title');
const taskForm = document.querySelector('#task-form');
const parentSelect = document.querySelector('#task-parent');
const titleInput = document.querySelector('#task-title');
const detailsInput = document.querySelector('#task-details');
const issuesField = document.querySelector('#task-issues-field');
const issueChoices = document.querySelector('#task-issues');
const issueChoicesEmpty = document.querySelector('#task-issues-empty');
const assigneeInput = document.querySelector('#task-assignee');
const assigneeOptions = document.querySelector('#task-assignee-options');
const startDateInput = document.querySelector('#task-start-date');
const startTimeInput = document.querySelector('#task-start-time');
const completeDateInput = document.querySelector('#task-complete-date');
const attachmentsField = document.querySelector('#task-attachments-field');
const submitButton = document.querySelector('#task-submit');
const stopEditingButton = document.querySelector('#task-cancel-edit');
const taskMessage = document.querySelector('#task-message');
const tasksTitle = document.querySelector('#tasks-title');
const tasksHint = document.querySelector('#tasks-hint');
const taskList = document.querySelector('#task-list');
const taskListMessage = document.querySelector('#task-list-message');
const ganttCard = document.querySelector('#gantt-card');
const ganttBox = document.querySelector('#gantt');
const ganttEmpty = document.querySelector('#gantt-empty');
const ganttIncludeDone = document.querySelector('#gantt-include-done');

const teamCard = document.querySelector('#team-card');
const teamHint = document.querySelector('#team-hint');
const adminList = document.querySelector('#admin-list');
const helperList = document.querySelector('#helper-list');
const teamForm = document.querySelector('#team-form');
const teamEmail = document.querySelector('#team-email');
const teamName = document.querySelector('#team-name');
const teamRole = document.querySelector('#team-role');
const adminRoleOption = teamRole.querySelector('option[value="ADMIN"]');
const teamMessage = document.querySelector('#team-message');
const ROLE_LABELS = { ADMIN: 'admin', HELPER: 'frequent helper' };
const STATUS_LABELS = { '': 'Pending', STARTED: 'Started', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };

let state = { isAdmin: false, tasks: [], issues: [] };
let editing = null;
let submissionId;

const attachments = createAttachmentPicker({
	fileInput: document.querySelector('#task-attachments'),
	cameraInput: document.querySelector('#task-camera-input'),
	list: document.querySelector('#task-attachment-list'),
	onProblem: (text) => setMessage(taskMessage, text, text ? 'error' : ''),
});

openPickerOnClick([startDateInput, startTimeInput, completeDateInput]);
startDateInput.addEventListener('change', () => { completeDateInput.min = startDateInput.value; });

function option(value, text) {
	const node = element('option', '', text);
	node.value = value;
	return node;
}

function shorten(text, length = 40) {
	return text.length > length ? `${text.slice(0, length)}…` : text;
}

function checkedIssues() {
	return [...issueChoices.querySelectorAll('input:checked')].map((box) => box.value);
}

// Pending issues, plus any the task already links to (they may since have been resolved).
function renderIssueChoices(selected = []) {
	const shown = state.issues.filter((issue) => issue.pending || selected.includes(issue.number));
	const known = new Set(shown.map((issue) => issue.number));
	const missing = selected.filter((number) => !known.has(number)).map((number) => ({ number, summary: '' }));
	issueChoices.replaceChildren(...[...shown, ...missing].map((issue) => {
		const label = element('label', 'check-item');
		const box = element('input');
		box.type = 'checkbox';
		box.value = issue.number;
		box.checked = selected.includes(issue.number);
		label.append(box, element('span', '', issueLabel(issue)));
		return label;
	}));
	issueChoicesEmpty.hidden = issueChoices.children.length > 0;
}

function renderParentOptions(selected = '') {
	const mains = state.tasks.filter((task) => !task.parent && task.canAddSubtask);
	if (selected && !mains.some((task) => task.number === selected)) {
		mains.unshift({ number: selected, title: '' });
	}
	parentSelect.replaceChildren(
		option('', 'Main task (no parent)'),
		...mains.map((task) => option(task.number, task.title ? `${task.number} · ${shorten(task.title)}` : task.number)),
	);
	parentSelect.value = selected;
}

function resetTaskForm() {
	editing = null;
	submissionId = undefined;
	taskForm.reset();
	attachments.reset();
	taskFormTitle.textContent = 'New task';
	submitButton.textContent = 'Create task';
	stopEditingButton.hidden = true;
	attachmentsField.hidden = false;
	parentSelect.disabled = false;
	stopEditingButton.textContent = 'Stop editing';
	taskFormCard.hidden = !state.isAdmin;
	issuesField.hidden = !state.isAdmin;
	assigneeInput.placeholder = state.isAdmin
		? 'Pick a frequent helper or type an email' : 'Leave blank to take it on yourself';
	const today = torontoNow().date;
	startDateInput.value = today;
	completeDateInput.value = today;
	completeDateInput.min = today;
	renderParentOptions();
	renderIssueChoices();
}

function showForm() {
	taskFormCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
	titleInput.focus({ preventScroll: true });
}

function startEditing(task) {
	resetTaskForm();
	editing = task;
	taskFormTitle.textContent = `Edit ${task.number}`;
	submitButton.textContent = 'Save changes';
	stopEditingButton.hidden = false;
	attachmentsField.hidden = true;
	renderParentOptions(task.parent);
	parentSelect.disabled = true;
	titleInput.value = task.title;
	detailsInput.value = task.details;
	assigneeInput.value = task.assigneeEmail;
	startDateInput.value = task.estStartDate;
	startTimeInput.value = task.estStartTime;
	completeDateInput.value = task.estCompleteDate;
	completeDateInput.min = task.estStartDate;
	renderIssueChoices(task.linkedIssues);
	setMessage(taskMessage, '');
	showForm();
}

function startSubtask(task) {
	resetTaskForm();
	taskFormCard.hidden = false;
	taskFormTitle.textContent = `New subtask of ${task.number}`;
	parentSelect.value = task.number;
	if (!state.isAdmin) {
		parentSelect.disabled = true;
		stopEditingButton.textContent = 'Close';
		stopEditingButton.hidden = false;
	}
	setMessage(taskMessage, '');
	showForm();
}

function formatTimestamp(iso) {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return '';
	const toronto = torontoNow(date);
	return `${formatDate(toronto.date)} ${toTime(toronto.minutes)}`;
}

function noteLine(label, text) {
	const line = element('p', 'task-note');
	line.append(element('strong', '', `${label}: `), document.createTextNode(text));
	return line;
}

function notesField(label, hint, maxLength) {
	const field = element('label', 'field');
	const input = element('textarea');
	input.rows = 3;
	input.maxLength = maxLength;
	field.append(element('span', 'label', label), input, element('span', 'hint', hint));
	return { field, input };
}

function completeForm(user, task) {
	const details = element('details', 'issue-resolve');
	const form = element('form', 'stack');
	const internal = notesField('Internal notes', 'For the club: what was done, materials used, anything to follow up.', 2000);
	const publicHint = task.linkedIssues.length
		? `Also shown to whoever reported ${task.linkedIssues.join(', ')}. The issue status doesn\u2019t change.`
		: 'Shown with the task.';
	const shared = notesField('Public notes (optional)', publicHint, 1000);
	const button = element('button', 'button button-primary', 'Complete task');
	button.type = 'submit';
	form.append(internal.field, shared.field, button);
	details.append(element('summary', '', 'Mark complete'), form);
	form.addEventListener('submit', (event) => {
		event.preventDefault();
		if (!internal.input.value.trim()) {
			setMessage(taskListMessage, 'Enter internal notes before completing the task.', 'error');
			internal.input.focus();
			return;
		}
		runTaskAction(user, button, 'completeTask',
			{ taskNumber: task.number, internalNotes: internal.input.value, publicNotes: shared.input.value },
			() => `${task.number} completed.`);
	});
	return details;
}

function formatPlan(task) {
	const start = `${formatDate(task.estStartDate)}${task.estStartTime ? ` ${task.estStartTime}` : ''}`;
	return task.estCompleteDate && task.estCompleteDate !== task.estStartDate
		? `${start} → ${formatDate(task.estCompleteDate)}` : start;
}

async function runTaskAction(user, button, action, data, done) {
	button.disabled = true;
	setMessage(taskListMessage, '');
	try {
		const result = await requestBackend(user, action, data);
		if (auth.currentUser?.uid !== user.uid) return;
		if (editing?.number === data.taskNumber) resetTaskForm();
		// Cancelling a main task also changes its subtasks, so reload the list then.
		if (result.task && !result.cancelledSubtasks) showSavedTask(user, result.task);
		else await loadTasks(user);
		setMessage(taskListMessage, done(result), 'success');
	} catch (error) {
		setMessage(taskListMessage, errorMessage(error, 'Could not update the task.'), 'error');
		button.disabled = false;
	}
}

function focusTask(task) {
	const card = document.getElementById(`task-${task.number}`);
	if (!card) return;
	card.scrollIntoView({ behavior: 'smooth', block: 'center' });
	card.classList.add('task-flash');
	setTimeout(() => card.classList.remove('task-flash'), 1600);
}

function updateGantt() {
	ganttCard.hidden = state.tasks.length === 0;
	const shown = renderGantt(ganttBox, state.tasks, {
		today: torontoNow().date,
		includeDone: ganttIncludeDone.checked,
		statusLabel: (status) => STATUS_LABELS[status] ?? status,
		onSelect: focusTask,
	});
	ganttBox.hidden = shown === 0;
	ganttEmpty.hidden = shown > 0;
}

ganttIncludeDone.addEventListener('change', updateGantt);

function renderTask(user, task) {
	const card = element('article', 'log-card');
	card.id = `task-${task.number}`;
	const header = element('div', 'log-header');
	const heading = element('div');
	heading.append(element('p', 'muted small', task.number), element('p', 'task-title', task.title));
	const status = task.status || 'PENDING';
	header.append(heading, element('span', `badge badge-${status.toLowerCase()}`, STATUS_LABELS[task.status] ?? task.status));
	card.append(header, element('p', 'log-description', task.details));
	const thumbs = attachmentThumbs(task.attachments);
	if (thumbs) card.append(thumbs);

	const meta = [task.assigneeEmail ? `Assigned to ${task.assigneeEmail}` : 'Not assigned yet', `Planned ${formatPlan(task)}`];
	if (task.attachments.length) meta.push(`${task.attachments.length} attachment${task.attachments.length > 1 ? 's' : ''}`);
	if (task.startedAt) meta.push(`Started ${formatTimestamp(task.startedAt)}`);
	if (task.completedAt) meta.push(`Completed ${formatTimestamp(task.completedAt)}`);
	card.append(element('p', 'muted small', meta.join(' · ')));
	if (task.linkedIssues.length) card.append(element('p', 'muted small', `Linked issues: ${task.linkedIssues.join(', ')}`));
	if (task.internalNotes) card.append(noteLine('Internal notes', task.internalNotes));
	if (task.publicNotes) card.append(noteLine('Public notes', task.publicNotes));
	card.append(notesSection(task.notes, async (note) => {
		const result = await requestBackend(user, 'addTaskNote', { taskNumber: task.number, note });
		if (!Array.isArray(result.notes)) throw new Error('The server returned an invalid response.');
		state = { ...state, tasks: state.tasks.map((item) => (item.number === task.number ? { ...item, notes: result.notes } : item)) };
		return result.notes;
	}));

	const buttons = element('div', 'task-buttons');
	if (task.canStart) {
		const start = element('button', 'button button-primary', 'Start');
		start.type = 'button';
		start.addEventListener('click', () => runTaskAction(user, start, 'startTask', { taskNumber: task.number },
			() => `${task.number} started.`));
		buttons.append(start);
	}
	if (task.canEdit) {
		const edit = element('button', 'button button-secondary', 'Edit');
		edit.type = 'button';
		edit.addEventListener('click', () => startEditing(task));
		buttons.append(edit);
	}
	if (task.canAddSubtask) {
		const add = element('button', 'button-link', 'Add subtask');
		add.type = 'button';
		add.addEventListener('click', () => startSubtask(task));
		buttons.append(add);
	}
	if (task.canCancel) {
		const cancel = element('button', 'button-link button-danger', 'Cancel task');
		cancel.type = 'button';
		cancel.addEventListener('click', () => {
			const note = task.parent ? '' : ' Its unfinished subtasks are cancelled too.';
			if (!window.confirm(`Cancel ${task.number}?${note}`)) return;
			runTaskAction(user, cancel, 'cancelTask', { taskNumber: task.number }, (result) => {
				const count = result.cancelledSubtasks;
				return `${task.number} cancelled${count ? `, with ${count} subtask${count > 1 ? 's' : ''}` : ''}.`;
			});
		});
		buttons.append(cancel);
	}
	if (buttons.children.length || task.canComplete) {
		const actions = element('div', 'issue-actions');
		if (task.canComplete) actions.append(completeForm(user, task));
		if (buttons.children.length) actions.append(buttons);
		card.append(actions);
	}
	return card;
}

function renderGroup(user, { task, subtasks }) {
	const group = element('div', 'task-group');
	group.append(renderTask(user, task));
	if (subtasks.length) {
		const list = element('div', 'subtask-list');
		list.setAttribute('aria-label', `Subtasks of ${task.number}`);
		list.append(...subtasks.map((subtask) => renderTask(user, subtask)));
		group.append(list);
	}
	return group;
}

function renderTaskList(user) {
	setMessage(taskListMessage, state.tasks.length ? '' : 'No tasks yet.');
	taskList.replaceChildren(...nestTasks(state.tasks).map((group) => renderGroup(user, group)));
	updateGantt();
}

// Shows a task the server just saved without reloading the whole list.
function showSavedTask(user, task) {
	state = { ...state, tasks: mergeTask(state.tasks, task) };
	if (!editing) renderParentOptions(parentSelect.value);
	renderTaskList(user);
}

async function loadTasks(user) {
	taskList.replaceChildren();
	setMessage(taskListMessage, 'Loading…');
	try {
		const result = await requestBackend(user, 'listTasks');
		if (!Array.isArray(result.tasks)) throw new Error('The server returned an invalid task list.');
		if (auth.currentUser?.uid !== user.uid) return;
		state = { isAdmin: Boolean(result.isAdmin), tasks: result.tasks, issues: result.issues ?? [] };
		if (state.isAdmin) taskFormCard.hidden = false;
		issuesField.hidden = !state.isAdmin;
		tasksTitle.textContent = state.isAdmin ? 'All tasks' : 'My tasks';
		tasksHint.textContent = state.isAdmin
			? 'Newest first, with subtasks under their main task.'
			: 'Tasks assigned to you, and the subtasks of your main tasks. Press Start when you begin and Mark complete when it\u2019s done.';
		assigneeOptions.replaceChildren(...(result.assignees ?? []).map((email) => option(email, '')));
		if (!editing) {
			renderParentOptions(parentSelect.value);
			if (state.isAdmin) renderIssueChoices(checkedIssues());
		}
		renderTaskList(user);
	} catch (error) {
		if (auth.currentUser?.uid === user.uid) {
			setMessage(taskListMessage, errorMessage(error, 'Could not load tasks.'), 'error');
		}
	}
}

stopEditingButton.addEventListener('click', () => {
	resetTaskForm();
	setMessage(taskMessage, '');
});

taskForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	setMessage(taskMessage, '');
	const user = auth.currentUser;
	if (!user) return;
	const task = {
		title: titleInput.value,
		details: detailsInput.value,
		assigneeEmail: assigneeInput.value.trim(),
		estStartDate: startDateInput.value,
		estStartTime: startTimeInput.value,
		estCompleteDate: completeDateInput.value,
		linkedIssues: checkedIssues(),
	};
	const problem = (!task.title.trim() && 'Enter a title.')
		|| (!task.details.trim() && 'Enter the task details.')
		|| (task.assigneeEmail && !assigneeInput.checkValidity() && 'Enter a valid assignee email, or leave it blank.')
		|| checkTaskDates(task);
	if (problem) {
		setMessage(taskMessage, problem, 'error');
		return;
	}
	const wasEditing = editing;
	submitButton.disabled = true;
	submitButton.textContent = wasEditing ? 'Saving…' : attachments.count ? 'Uploading…' : 'Creating…';
	try {
		let done;
		let result;
		if (wasEditing) {
			result = await requestBackend(user, 'updateTask', { taskNumber: wasEditing.number, task });
			done = `${result.task.number} updated.`;
		} else {
			submissionId ||= crypto.randomUUID();
			result = await requestBackend(user, 'createTask', {
				task: { ...task, id: submissionId, parentNumber: parentSelect.value },
				attachments: await attachments.read(),
			});
			if (!result.task || result.task.id !== submissionId) throw new Error('The server returned an invalid response.');
			done = `${result.task.number} created.`;
		}
		if (auth.currentUser?.uid !== user.uid) return;
		if (result.emailSent === true) done += ` ${result.task.assigneeEmail} has been emailed.`;
		if (result.emailSent === false) done += ' The assignee email could not be sent.';
		resetTaskForm();
		showSavedTask(user, result.task);
		setMessage(taskMessage, done, result.emailSent === false ? 'error' : 'success');
	} catch (error) {
		setMessage(taskMessage, errorMessage(error, 'Could not save the task.'), 'error');
	} finally {
		submitButton.disabled = false;
		submitButton.textContent = editing ? 'Save changes' : 'Create task';
	}
});

function addedNote(member) {
	const date = /^\d{4}-\d{2}-\d{2}/.test(member.addedAt) ? formatDate(member.addedAt.slice(0, 10)) : '';
	return [member.addedBy && `Added by ${member.addedBy}`, date].filter(Boolean).join(' · ');
}

function memberItem({ email, name, note, onRemove }) {
	const item = element('li', 'team-member');
	const who = element('div', 'team-who');
	who.append(element('p', 'team-name', name || email));
	if (name) who.append(element('p', 'muted small', email));
	if (note) who.append(element('p', 'muted small', note));
	item.append(who);
	if (onRemove) {
		const button = element('button', 'button-link button-danger', 'Remove');
		button.type = 'button';
		button.setAttribute('aria-label', `Remove ${email}`);
		button.addEventListener('click', () => onRemove(button));
		item.append(button);
	}
	return item;
}

function removeHandler(user, member, role) {
	return async (button) => {
		if (!window.confirm(`Remove ${member.email} as ${ROLE_LABELS[role]}?`)) return;
		button.disabled = true;
		await updateTeam(user, 'removeTeamMember', { email: member.email, role },
			`${member.email} removed as ${ROLE_LABELS[role]}.`, () => { button.disabled = false; });
	};
}

function renderTeam(user, team) {
	teamHint.textContent = team.isOwner
		? 'You are signed in with the club account: you can add or remove admins (up to 8 including this account) and frequent helpers.'
		: 'Admins can add or remove frequent helpers. Only the club account can change admins.';
	adminRoleOption.hidden = !team.isOwner;
	adminRoleOption.disabled = !team.isOwner;
	if (!team.isOwner) teamRole.value = 'HELPER';

	adminList.replaceChildren(
		memberItem({ email: team.ownerEmail, name: team.ownerEmail, note: 'Owner · always an admin' }),
		...team.fixedAdmins.map((email) => memberItem({ email, name: email, note: 'Set in Script properties' })),
		...team.admins.map((member) => memberItem({
			...member, note: addedNote(member), onRemove: team.isOwner ? removeHandler(user, member, 'ADMIN') : null,
		})),
	);
	helperList.replaceChildren(...team.helpers.map((member) => memberItem({
		...member, note: addedNote(member), onRemove: removeHandler(user, member, 'HELPER'),
	})));
	if (!team.helpers.length) helperList.append(element('li', 'muted small', 'No frequent helpers yet.'));
}

function showTeam(user, team) {
	teamCard.hidden = !team.isAdmin;
	if (team.isAdmin) renderTeam(user, team);
}

async function updateTeam(user, action, data, done, onFail) {
	setMessage(teamMessage, '');
	try {
		const team = await requestBackend(user, action, data);
		if (auth.currentUser?.uid !== user.uid) return;
		showTeam(user, team);
		setMessage(teamMessage, done, 'success');
		// New helpers become assignee suggestions.
		if (!editing) loadTasks(user);
		return true;
	} catch (error) {
		setMessage(teamMessage, errorMessage(error, 'Could not update the team.'), 'error');
		onFail?.();
		return false;
	}
}

async function loadTeam(user) {
	try {
		const team = await requestBackend(user, 'listTeam');
		if (auth.currentUser?.uid === user.uid) showTeam(user, team);
	} catch (error) {
		if (auth.currentUser?.uid === user.uid) {
			setMessage(teamMessage, errorMessage(error, 'Could not load the team.'), 'error');
		}
	}
}

teamForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const user = auth.currentUser;
	if (!user) return;
	const email = teamEmail.value.trim().toLowerCase();
	if (!teamEmail.checkValidity() || !email) {
		setMessage(teamMessage, 'Enter a valid email address.', 'error');
		return;
	}
	const role = teamRole.value;
	const button = teamForm.querySelector('button[type="submit"]');
	button.disabled = true;
	const added = await updateTeam(user, 'addTeamMember', { member: { email, name: teamName.value, role } },
		`${email} added as ${ROLE_LABELS[role]}.`);
	button.disabled = false;
	if (added) teamForm.reset();
});

setupAccount({
	onUserChanged: (user) => {
		state = { isAdmin: false, tasks: [], issues: [] };
		taskFormCard.hidden = true;
		resetTaskForm();
		setMessage(taskMessage, '');
		taskList.replaceChildren();
		setMessage(taskListMessage, '');
		ganttCard.hidden = true;
		ganttBox.replaceChildren();
		tasksTitle.textContent = 'My tasks';
		teamCard.hidden = true;
		teamForm.reset();
		setMessage(teamMessage, '');
		if (user) {
			loadTasks(user);
			loadTeam(user);
		}
	},
});
