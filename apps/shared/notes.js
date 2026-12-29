import { element, errorMessage, setMessage } from './dom.js';
import { formatDate, toTime, torontoNow } from './toronto-time.js';

function noteTime(iso) {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return '';
	const toronto = torontoNow(date);
	return `${formatDate(toronto.date)} ${toTime(toronto.minutes)}`;
}

function noteItem(note) {
	const item = element('li', 'note-item');
	const who = note.authorName || note.authorEmail || 'Someone';
	item.append(
		element('p', 'note-meta', [who, noteTime(note.createdAt)].filter(Boolean).join(' · ')),
		element('p', 'note-text', note.text),
	);
	return item;
}

// The notes under a task or board item, oldest first, with a form to add one.
// save(text) sends the note and resolves to the record's updated notes.
export function notesSection(notes, save) {
	const section = element('div', 'notes');
	const list = element('ol', 'note-list');
	const heading = element('p', 'notes-heading');
	const render = (items) => {
		heading.textContent = items.length ? `Notes (${items.length})` : 'Notes';
		list.replaceChildren(...items.map(noteItem));
		list.hidden = items.length === 0;
	};
	render(notes ?? []);

	const details = element('details', 'note-add');
	const form = element('form', 'stack');
	const input = element('textarea');
	input.rows = 3;
	input.maxLength = 2000;
	input.setAttribute('aria-label', 'Note');
	input.placeholder = 'Progress, a question, a decision…';
	const button = element('button', 'button button-secondary', 'Add note');
	button.type = 'submit';
	const message = element('p', 'message');
	message.setAttribute('role', 'status');
	form.append(input, button, message);
	details.append(element('summary', '', 'Add a note'), form);
	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		if (!input.value.trim()) {
			setMessage(message, 'Write a note first.', 'error');
			input.focus();
			return;
		}
		button.disabled = true;
		setMessage(message, '');
		try {
			render(await save(input.value));
			input.value = '';
			details.open = false;
		} catch (error) {
			setMessage(message, errorMessage(error, 'Could not add the note.'), 'error');
		} finally {
			button.disabled = false;
		}
	});
	section.append(heading, list, details);
	return section;
}
