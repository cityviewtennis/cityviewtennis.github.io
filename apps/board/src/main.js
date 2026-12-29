import { setupAccount } from '../../shared/account.js';
import { createAttachmentPicker } from '../../shared/attachments.js';
import { requestBackend } from '../../shared/backend.js';
import { attachmentThumbs, element, errorMessage, openPickerOnClick, setMessage } from '../../shared/dom.js';
import { auth } from '../../shared/firebase.js';
import { notesSection } from '../../shared/notes.js';
import { formatDate, torontoNow } from '../../shared/toronto-time.js';
import { renderGantt } from '../../tasks/src/gantt-view.js';
import { mergeTask, nestTasks } from '../../tasks/src/task-list.js';
import {
	FINISHED, STATUS_LABELS, barClass, ganttItems, isLate, lateDependencies, linkLabel, parseLinks,
} from './board-items.js';
import '../../shared/styles.css';

const boardStatus = document.querySelector('#board-status');
const deniedCard = document.querySelector('#board-denied');
const formCard = document.querySelector('#item-form-card');
const formTitle = document.querySelector('#item-form-title');
const form = document.querySelector('#item-form');
const parentSelect = document.querySelector('#item-parent');
const titleInput = document.querySelector('#item-title');
const detailsInput = document.querySelector('#item-details');
const ownerSelect = document.querySelector('#item-owner');
const startInput = document.querySelector('#item-start');
const dueInput = document.querySelector('#item-due');
const statusSelect = document.querySelector('#item-status');
const progressInput = document.querySelector('#item-progress');
const depsBox = document.querySelector('#item-deps');
const depsEmpty = document.querySelector('#item-deps-empty');
const linksInput = document.querySelector('#item-links');
const attachmentsField = document.querySelector('#item-attachments-field');
const submitButton = document.querySelector('#item-submit');
const stopEditingButton = document.querySelector('#item-cancel-edit');
const formMessage = document.querySelector('#item-message');
const itemsCard = document.querySelector('#items-card');
const itemList = document.querySelector('#item-list');
const listMessage = document.querySelector('#item-list-message');
const ganttCard = document.querySelector('#gantt-card');
const ganttBox = document.querySelector('#gantt');
const ganttEmpty = document.querySelector('#gantt-empty');
const ganttIncludeDone = document.querySelector('#gantt-include-done');
const membersCard = document.querySelector('#members-card');
const membersHint = document.querySelector('#members-hint');
const memberList = document.querySelector('#member-list');
const memberForm = document.querySelector('#member-form');
const memberEmail = document.querySelector('#member-email');
const memberName = document.querySelector('#member-name');
const memberMessage = document.querySelector('#member-message');

const EMPTY = { member: false, isOwner: false, ownerEmail: '', members: [], items: [] };
let state = EMPTY;
let editing = null;
let submissionId;

const attachments = createAttachmentPicker({
	fileInput: document.querySelector('#item-attachments'),
	cameraInput: document.querySelector('#item-camera-input'),
	list: document.querySelector('#item-attachment-list'),
	onProblem: (text) => setMessage(formMessage, text, text ? 'error' : ''),
});

openPickerOnClick([startInput, dueInput]);
startInput.addEventListener('change', () => { dueInput.min = startInput.value; });
statusSelect.addEventListener('change', () => {
	if (statusSelect.value === 'DONE') progressInput.value = '100';
});

function option(value, text) {
	const node = element('option', '', text);
	node.value = value;
	return node;
}

function shorten(text, length = 40) {
	return text.length > length ? `${text.slice(0, length)}…` : text;
}

function people() {
	return [{ email: state.ownerEmail, name: '' }, ...state.members];
}

function personName(email) {
	const person = people().find((member) => member.email === email);
	return person?.name || email;
}

function renderOwnerOptions(selected = '') {
	const options = people().map((member) => option(member.email, member.name ? `${member.name} (${member.email})` : member.email));
	if (selected && !people().some((member) => member.email === selected)) options.push(option(selected, `${selected} (no longer on the board)`));
	ownerSelect.replaceChildren(option('', 'No owner yet'), ...options);
	ownerSelect.value = selected;
}

function renderParentOptions(selected = '') {
	const projects = state.items.filter((item) => !item.parent);
	parentSelect.replaceChildren(
		option('', 'New project'),
		...projects.map((item) => option(item.number, `${item.number} · ${shorten(item.title)}`)),
	);
	parentSelect.value = selected;
}

function renderDependencyChoices(selected = []) {
	const self = editing?.number;
	const choices = state.items.filter((item) => item.number !== self && (!FINISHED.includes(item.status) || selected.includes(item.number)));
	depsBox.replaceChildren(...choices.map((item) => {
		const label = element('label', 'check-item');
		const box = element('input');
		box.type = 'checkbox';
		box.value = item.number;
		box.checked = selected.includes(item.number);
		label.append(box, element('span', '', `${item.number} · ${shorten(item.title, 30)} (due ${formatDate(item.dueDate)})`));
		return label;
	}));
	depsEmpty.hidden = choices.length > 0;
}

function checkedDependencies() {
	return [...depsBox.querySelectorAll('input:checked')].map((box) => box.value);
}

function resetForm() {
	editing = null;
	submissionId = undefined;
	form.reset();
	attachments.reset();
	formTitle.textContent = 'New project';
	submitButton.textContent = 'Create project';
	stopEditingButton.hidden = true;
	attachmentsField.hidden = false;
	parentSelect.disabled = false;
	const today = torontoNow().date;
	startInput.value = today;
	dueInput.value = today;
	dueInput.min = today;
	renderParentOptions();
	renderOwnerOptions();
	renderDependencyChoices();
}

function showForm() {
	formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
	titleInput.focus({ preventScroll: true });
}

function startEditing(item) {
	resetForm();
	editing = item;
	formTitle.textContent = `Edit ${item.number}`;
	submitButton.textContent = 'Save changes';
	stopEditingButton.hidden = false;
	attachmentsField.hidden = true;
	renderParentOptions(item.parent);
	parentSelect.disabled = true;
	titleInput.value = item.title;
	detailsInput.value = item.details;
	renderOwnerOptions(item.ownerEmail);
	startInput.value = item.startDate;
	dueInput.value = item.dueDate;
	dueInput.min = item.startDate;
	statusSelect.value = item.status;
	progressInput.value = String(item.progress);
	renderDependencyChoices(item.dependsOn);
	linksInput.value = item.links.join('\n');
	setMessage(formMessage, '');
	showForm();
}

function startTask(project) {
	resetForm();
	formTitle.textContent = `New task in ${project.number}`;
	submitButton.textContent = 'Create task';
	parentSelect.value = project.number;
	setMessage(formMessage, '');
	showForm();
}

parentSelect.addEventListener('change', () => {
	if (editing) return;
	const isTask = Boolean(parentSelect.value);
	formTitle.textContent = isTask ? `New task in ${parentSelect.value}` : 'New project';
	submitButton.textContent = isTask ? 'Create task' : 'Create project';
});

function focusItem(item) {
	const card = document.getElementById(`item-${item.number}`);
	if (!card) return;
	card.scrollIntoView({ behavior: 'smooth', block: 'center' });
	card.classList.add('task-flash');
	setTimeout(() => card.classList.remove('task-flash'), 1600);
}

function updateGantt() {
	ganttCard.hidden = state.items.length === 0;
	// Arrows are placed from the bars' laid-out positions, so the chart must be visible first.
	ganttBox.hidden = false;
	const shown = renderGantt(ganttBox, ganttItems(state.items), {
		today: torontoNow().date,
		includeDone: ganttIncludeDone.checked,
		done: FINISHED,
		statusLabel: (status) => STATUS_LABELS[status] ?? status,
		statusClass: barClass,
		conflict: isLate,
		onSelect: focusItem,
	});
	ganttBox.hidden = shown === 0;
	ganttEmpty.hidden = shown > 0;
}

ganttIncludeDone.addEventListener('change', updateGantt);

function progressBar(item) {
	const bar = element('div', 'progress');
	bar.setAttribute('role', 'progressbar');
	bar.setAttribute('aria-valuemin', '0');
	bar.setAttribute('aria-valuemax', '100');
	bar.setAttribute('aria-valuenow', String(item.progress));
	bar.setAttribute('aria-label', `${item.number} progress`);
	const fill = element('span', 'progress-fill');
	fill.style.width = `${item.progress}%`;
	bar.append(fill);
	return bar;
}

function renderItem(user, item) {
	const card = element('article', 'log-card');
	card.id = `item-${item.number}`;
	const header = element('div', 'log-header');
	const heading = element('div');
	heading.append(element('p', 'muted small', item.number), element('p', 'task-title', item.title));
	header.append(heading, element('span', `badge badge-${barClass(item.status)}`, STATUS_LABELS[item.status] ?? item.status));
	card.append(header);
	if (item.details) card.append(element('p', 'log-description', item.details));
	const thumbs = attachmentThumbs(item.attachments);
	if (thumbs) card.append(thumbs);

	const progress = element('div', 'progress-row');
	progress.append(progressBar(item), element('span', 'small', `${item.progress}%`));
	card.append(progress);

	const when = item.startDate === item.dueDate ? formatDate(item.startDate) : `${formatDate(item.startDate)} → ${formatDate(item.dueDate)}`;
	const meta = [item.ownerEmail ? `Owner: ${personName(item.ownerEmail)}` : 'No owner yet', when];
	if (item.attachments.length) meta.push(`${item.attachments.length} attachment${item.attachments.length > 1 ? 's' : ''}`);
	card.append(element('p', 'muted small', meta.join(' · ')));
	if (item.dependsOn.length) card.append(element('p', 'muted small', `Starts after ${item.dependsOn.join(', ')}`));
	const late = FINISHED.includes(item.status) ? [] : lateDependencies(item, state.items);
	if (late.length) {
		const due = late.map((dependency) => `${dependency.number} is due ${formatDate(dependency.dueDate)}`).join('; ');
		card.append(element('p', 'warning-note', `Planned to start before what it depends on is finished: ${due}.`));
	}
	if (item.links.length) {
		const links = element('ul', 'item-links');
		for (const url of item.links) {
			const link = element('a', '', linkLabel(url));
			link.href = url;
			link.target = '_blank';
			link.rel = 'noopener noreferrer';
			link.title = url;
			const entry = element('li');
			entry.append(link);
			links.append(entry);
		}
		card.append(links);
	}

	card.append(notesSection(item.notes, async (note) => {
		const result = await requestBackend(user, 'addBoardNote', { itemNumber: item.number, note });
		if (!Array.isArray(result.notes)) throw new Error('The server returned an invalid response.');
		state = { ...state, items: state.items.map((other) => (other.number === item.number ? { ...other, notes: result.notes } : other)) };
		return result.notes;
	}));

	const buttons = element('div', 'task-buttons');
	const edit = element('button', 'button button-secondary', 'Edit');
	edit.type = 'button';
	edit.addEventListener('click', () => startEditing(item));
	buttons.append(edit);
	if (!item.parent) {
		const add = element('button', 'button-link', 'Add task');
		add.type = 'button';
		add.addEventListener('click', () => startTask(item));
		buttons.append(add);
	}
	card.append(buttons);
	return card;
}

function renderGroup(user, { task, subtasks }) {
	const group = element('div', 'task-group');
	group.append(renderItem(user, task));
	if (subtasks.length) {
		const list = element('div', 'subtask-list');
		list.setAttribute('aria-label', `Tasks of ${task.number}`);
		list.append(...subtasks.map((subtask) => renderItem(user, subtask)));
		group.append(list);
	}
	return group;
}

function renderItems(user) {
	setMessage(listMessage, state.items.length ? '' : 'No projects yet. Create the first one above.');
	itemList.replaceChildren(...nestTasks(state.items).map((group) => renderGroup(user, group)));
	updateGantt();
}

function showSavedItem(user, item) {
	state = { ...state, items: mergeTask(state.items, item) };
	if (!editing) {
		renderParentOptions(parentSelect.value);
		renderDependencyChoices(checkedDependencies());
	}
	renderItems(user);
}

function memberItem(person, onRemove) {
	const item = element('li', 'team-member');
	const who = element('div', 'team-who');
	who.append(element('p', 'team-name', person.name || person.email));
	if (person.name) who.append(element('p', 'muted small', person.email));
	if (person.note) who.append(element('p', 'muted small', person.note));
	item.append(who);
	if (onRemove) {
		const button = element('button', 'button-link button-danger', 'Remove');
		button.type = 'button';
		button.setAttribute('aria-label', `Remove ${person.email}`);
		button.addEventListener('click', () => onRemove(button));
		item.append(button);
	}
	return item;
}

function renderMembers(user) {
	membersCard.hidden = false;
	memberForm.hidden = !state.isOwner;
	membersHint.textContent = state.isOwner
		? 'You are the owner: add or remove board members here. Only people on this list can open Board Projects.'
		: 'Only people on this list can open Board Projects. The owner manages the list.';
	memberList.replaceChildren(
		memberItem({ email: state.ownerEmail, name: state.ownerEmail, note: 'Owner · always a member' }),
		...state.members.map((member) => memberItem(member, state.isOwner ? async (button) => {
			if (!window.confirm(`Remove ${member.email} from the board?`)) return;
			button.disabled = true;
			const ok = await updateMembers(user, 'removeBoardMember', { email: member.email }, `${member.email} removed.`);
			if (!ok) button.disabled = false;
		} : null)),
	);
}

async function updateMembers(user, action, data, done) {
	setMessage(memberMessage, '');
	try {
		const team = await requestBackend(user, action, data);
		if (auth.currentUser?.uid !== user.uid) return false;
		state = { ...state, ownerEmail: team.ownerEmail, members: team.members ?? [] };
		renderMembers(user);
		if (!editing) renderOwnerOptions(ownerSelect.value);
		setMessage(memberMessage, done, 'success');
		return true;
	} catch (error) {
		setMessage(memberMessage, errorMessage(error, 'Could not update the board members.'), 'error');
		return false;
	}
}

memberForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const user = auth.currentUser;
	if (!user) return;
	const email = memberEmail.value.trim().toLowerCase();
	if (!email || !memberEmail.checkValidity()) {
		setMessage(memberMessage, 'Enter a valid email address.', 'error');
		return;
	}
	const button = memberForm.querySelector('button[type="submit"]');
	button.disabled = true;
	const added = await updateMembers(user, 'addBoardMember', { member: { email, name: memberName.value } }, `${email} added.`);
	button.disabled = false;
	if (added) memberForm.reset();
});

async function loadBoard(user) {
	setMessage(boardStatus, 'Loading…');
	try {
		const result = await requestBackend(user, 'listBoard');
		if (auth.currentUser?.uid !== user.uid) return;
		setMessage(boardStatus, '');
		if (!result.member) {
			deniedCard.hidden = false;
			return;
		}
		if (!Array.isArray(result.items)) throw new Error('The server returned an invalid list.');
		state = {
			member: true, isOwner: Boolean(result.isOwner), ownerEmail: result.ownerEmail, members: result.members ?? [], items: result.items,
		};
		formCard.hidden = false;
		itemsCard.hidden = false;
		resetForm();
		renderItems(user);
		renderMembers(user);
	} catch (error) {
		if (auth.currentUser?.uid === user.uid) setMessage(boardStatus, errorMessage(error, 'Could not load Board Projects.'), 'error');
	}
}

stopEditingButton.addEventListener('click', () => {
	resetForm();
	setMessage(formMessage, '');
});

form.addEventListener('submit', async (event) => {
	event.preventDefault();
	setMessage(formMessage, '');
	const user = auth.currentUser;
	if (!user) return;
	const item = {
		title: titleInput.value,
		details: detailsInput.value,
		ownerEmail: ownerSelect.value,
		startDate: startInput.value,
		dueDate: dueInput.value,
		status: statusSelect.value,
		progress: Number(progressInput.value || 0),
		dependsOn: checkedDependencies(),
		links: parseLinks(linksInput.value),
	};
	const problem = (!item.title.trim() && 'Enter a title.')
		|| (!item.startDate && 'Enter the start date.')
		|| (!item.dueDate && 'Enter the due date.')
		|| (item.dueDate < item.startDate && 'The due date can’t be before the start date.')
		|| ((!Number.isInteger(item.progress) || item.progress < 0 || item.progress > 100) && 'Progress must be a whole number from 0 to 100.')
		|| (item.links.length > 5 && 'Add at most 5 links.')
		|| (item.links.some((link) => !/^https:\/\//i.test(link)) && 'Each link must start with https://.');
	if (problem) {
		setMessage(formMessage, problem, 'error');
		return;
	}
	const wasEditing = editing;
	submitButton.disabled = true;
	const label = submitButton.textContent;
	submitButton.textContent = wasEditing ? 'Saving…' : attachments.count ? 'Uploading…' : 'Creating…';
	try {
		let result;
		let done;
		if (wasEditing) {
			result = await requestBackend(user, 'updateBoardItem', { itemNumber: wasEditing.number, item });
			done = `${result.item.number} updated.`;
		} else {
			submissionId ||= crypto.randomUUID();
			result = await requestBackend(user, 'createBoardItem', {
				item: { ...item, id: submissionId, parentNumber: parentSelect.value },
				attachments: await attachments.read(),
			});
			if (!result.item || result.item.id !== submissionId) throw new Error('The server returned an invalid response.');
			done = `${result.item.number} created.`;
		}
		if (auth.currentUser?.uid !== user.uid) return;
		if (result.emailSent === true) done += ` ${personName(result.item.ownerEmail)} has been emailed.`;
		if (result.emailSent === false) done += ' The owner email could not be sent.';
		resetForm();
		showSavedItem(user, result.item);
		setMessage(formMessage, done, result.emailSent === false ? 'error' : 'success');
		focusItem(result.item);
	} catch (error) {
		setMessage(formMessage, errorMessage(error, 'Could not save.'), 'error');
		submitButton.textContent = label;
	} finally {
		submitButton.disabled = false;
		if (submitButton.textContent.endsWith('…')) submitButton.textContent = label;
	}
});

setupAccount({
	onUserChanged: (user) => {
		state = EMPTY;
		for (const card of [deniedCard, formCard, ganttCard, itemsCard, membersCard]) card.hidden = true;
		itemList.replaceChildren();
		ganttBox.replaceChildren();
		memberList.replaceChildren();
		setMessage(boardStatus, '');
		setMessage(formMessage, '');
		setMessage(listMessage, '');
		setMessage(memberMessage, '');
		if (user) loadBoard(user);
	},
});
