import assert from 'node:assert/strict';
import test from 'node:test';
import { htmlToText } from '../update-club-pages.js';
import {
	DAILY_QUESTIONS, SUGGESTIONS_SHOWN, SUGGESTION_POOL, countQuestion, linkParts, pickSuggestions, questionsLeft, splitSources, systemInstruction,
} from './prompt.js';

const pages = [
	{ title: 'FAQ', url: 'https://cityviewtennis.ca/faq/', text: 'Members can book up to 3 days in advance.' },
	{ title: 'Bookings', url: 'https://cityviewtennis.ca/bookings/', text: 'Max 3 outstanding bookings.' },
];

test('the instructions hold the rules, the board clarifications and every page', () => {
	const text = systemInstruction(pages, ['Doubles may book two hours on any court.']);
	assert.match(text, /Answer only from the club information below/);
	assert.match(text, /Board clarifications:\n- Doubles may book two hours on any court\./);
	assert.match(text, /=== FAQ \(https:\/\/cityviewtennis\.ca\/faq\/\) ===\nMembers can book up to 3 days in advance\./);
	assert.match(text, /from: FAQ, Bookings, Board clarifications/);
});

test('splits the sources line and links known pages', () => {
	const { answer, sources } = splitSources('You can book 3 days ahead.\nSources: FAQ, Board clarifications.', pages);
	assert.equal(answer, 'You can book 3 days ahead.');
	assert.deepEqual(sources, [
		{ title: 'FAQ', url: 'https://cityviewtennis.ca/faq/' },
		{ title: 'Board clarifications', url: '' },
	]);
	assert.deepEqual(splitSources('I don’t know.', pages), { answer: 'I don’t know.', sources: [] });
});

test('links only https addresses, without trailing punctuation', () => {
	assert.deepEqual(linkParts('Book at https://app.courtreserve.com/. Or javascript:alert(1)'), [
		{ text: 'Book at ' },
		{ text: 'https://app.courtreserve.com/', href: 'https://app.courtreserve.com/' },
		{ text: '. Or javascript:alert(1)' },
	]);
});

test('counts questions per day on this device', () => {
	const saved = new Map();
	const storage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
	assert.equal(questionsLeft(storage, '2027-05-01'), DAILY_QUESTIONS);
	countQuestion(storage, '2027-05-01');
	countQuestion(storage, '2027-05-01');
	assert.equal(questionsLeft(storage, '2027-05-01'), DAILY_QUESTIONS - 2);
	assert.equal(questionsLeft(storage, '2027-05-02'), DAILY_QUESTIONS, 'a new day starts over');
});

test('turns website HTML into readable text with list items and link targets', () => {
	const html = '<h3>Guests</h3><p>Yes&#8217;s &amp; more.</p><ul><li>Max 3</li><li><a href="https://app.courtreserve.com/">Book</a></li></ul><script>x()</script>';
	assert.equal(htmlToText(html), '### Guests\nYes’s & more.\n- Max 3\n- Book (https://app.courtreserve.com/)');
});

test('picks different example questions in random order', () => {
	const pool = ['a', 'b', 'c', 'd', 'e'];
	const picked = pickSuggestions(pool, 3, () => 0);
	assert.equal(picked.length, 3);
	assert.equal(new Set(picked).size, 3);
	assert.ok(picked.every((item) => pool.includes(item)));
	assert.notDeepEqual(pickSuggestions(pool, 5, () => 0), pickSuggestions(pool, 5, () => 0.99));
	assert.ok(SUGGESTION_POOL.length > SUGGESTIONS_SHOWN);
});
