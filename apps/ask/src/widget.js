import { element, setMessage } from '../../shared/dom.js';
import { torontoNow } from '../../shared/toronto-time.js';
import { createConversation, friendlyError, logQuestion, pages } from './assistant.js';
import { MAX_QUESTION_LENGTH, countQuestion, linkParts, pickSuggestions, questionsLeft, splitSources } from './prompt.js';
import './ask.css';

function link(href, text) {
	const anchor = element('a', '', text);
	anchor.href = href;
	anchor.target = '_blank';
	anchor.rel = 'noopener noreferrer';
	return anchor;
}

function withLinks(node, line) {
	for (const part of linkParts(line)) node.append(part.href ? link(part.href, part.text) : document.createTextNode(part.text));
	return node;
}

// Plain-text answer: paragraphs, "- " lists and https links, all built as DOM text (never HTML).
function renderAnswer(box, text, done) {
	const { answer, sources } = done ? splitSources(text, pages) : { answer: text, sources: [] };
	const nodes = [];
	let list = null;
	for (const raw of answer.split('\n')) {
		const line = raw.trim();
		if (!line) {
			list = null;
			continue;
		}
		if (/^[-*•] /.test(line)) {
			if (!list) {
				list = element('ul', 'ask-list');
				nodes.push(list);
			}
			list.append(withLinks(element('li'), line.slice(2)));
		} else {
			list = null;
			nodes.push(withLinks(element('p'), line));
		}
	}
	if (sources.length) {
		const footer = element('p', 'ask-sources', 'Source: ');
		sources.forEach((source, index) => {
			if (index) footer.append(', ');
			footer.append(source.url ? link(source.url, source.title) : source.title);
		});
		nodes.push(footer);
	}
	box.replaceChildren(...nodes);
}

// Builds the ask box inside root. compact (splash page) keeps only the latest answer.
export function setupAsk(root, { compact = false } = {}) {
	const conversation = createConversation();
	const thread = element('div', 'ask-thread');
	thread.setAttribute('aria-live', 'polite');
	const form = element('form', 'ask-form');
	const input = element('input', 'ask-input');
	input.type = 'text';
	input.maxLength = MAX_QUESTION_LENGTH;
	input.placeholder = 'Ask about bookings, guests, membership…';
	input.setAttribute('aria-label', 'Your question');
	input.autocomplete = 'off';
	input.enterKeyHint = 'send';
	const button = element('button', 'button button-primary ask-send', 'Ask');
	button.type = 'submit';
	form.append(input, button);
	const chips = element('div', 'ask-chips');
	const status = element('p', 'message ask-status');
	const note = element('p', 'ask-note', 'Answers come from the club website and may be incomplete. For anything about your account, email info@cityviewtennis.ca.');

	for (const text of pickSuggestions()) {
		const chip = element('button', 'ask-chip', text);
		chip.type = 'button';
		chip.addEventListener('click', () => submit(text));
		chips.append(chip);
	}
	root.append(form, chips, thread, status, note);

	async function submit(text) {
		const question = text.trim().slice(0, MAX_QUESTION_LENGTH);
		if (!question || button.disabled) return;
		const today = torontoNow().date;
		if (questionsLeft(localStorage, today) <= 0) {
			setMessage(status, 'That’s all the questions for today on this device. Email info@cityviewtennis.ca if you need more help.', 'error');
			return;
		}
		countQuestion(localStorage, today);
		setMessage(status, '');
		input.value = '';
		button.disabled = true;
		chips.hidden = true;
		const entry = element('div', 'ask-entry');
		const answer = element('div', 'ask-answer');
		answer.append(element('p', 'muted', 'Thinking…'));
		entry.append(element('p', 'ask-question', question), answer);
		if (compact) thread.replaceChildren(entry);
		else thread.append(entry);
		try {
			const text = await conversation.ask(question, (sofar) => renderAnswer(answer, sofar, false));
			renderAnswer(answer, text || 'Sorry, I don’t have an answer for that. Email info@cityviewtennis.ca.', true);
			// An answer with sources came from the club website; anything else counts as not answered.
			const { sources } = splitSources(text || '', pages);
			logQuestion({ question, answered: sources.length > 0, sources: sources.map((source) => source.title).slice(0, 8) });
			if (compact) {
				const more = element('a', 'ask-more', 'Ask a follow-up question →');
				more.href = '/ask/';
				entry.append(more);
			}
		} catch (error) {
			console.error(error);
			answer.replaceChildren(element('p', 'ask-error', friendlyError(error)));
		} finally {
			button.disabled = false;
			if (!compact) entry.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
		}
	}

	form.addEventListener('submit', (event) => {
		event.preventDefault();
		submit(input.value);
	});
	return { submit, focus: () => input.focus() };
}
