import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
	CONTACT_PATTERN, fitsLevel, fitsType, hasContact, senderLabel, slotChoices, slotLabel, torontoHour, visibleOffers,
} from './offers.js';

test('time choices are on the hour, 7am to 10pm, within the next 73 hours in Toronto', () => {
	const now = new Date('2027-07-01T14:30:00Z'); // Thursday 10:30am EDT
	const days = slotChoices(now);
	assert.deepEqual(days[0], { date: '2027-07-01', hours: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22] });
	assert.deepEqual(days.map((day) => day.date), ['2027-07-01', '2027-07-02', '2027-07-03', '2027-07-04']);
	// 73 hours after 10:30am Thursday is 11:30am Sunday.
	assert.deepEqual(days[3].hours, [7, 8, 9, 10, 11]);
	assert.equal(torontoHour('2027-01-05', 19).toISOString(), '2027-01-06T00:00:00.000Z');
	assert.equal(slotLabel(new Date('2027-07-03T14:00:00Z')), 'Sat, Jul 3, 10 am');
});

test('offers show while a time is left, soonest first, and filter by level and match type', () => {
	const now = new Date('2027-07-01T14:30:00Z');
	const at = (hours) => new Date(now.getTime() + hours * 3600000);
	const offers = [
		{ id: 'late', status: 'open', slots: [at(30)], lastSlotAt: at(30), wantMin: 2, wantMax: 3, matchType: 'singles' },
		{ id: 'soon', status: 'open', slots: [at(-2), at(5)], lastSlotAt: at(5), wantMin: 3, wantMax: 4, matchType: 'either' },
		{ id: 'past', status: 'open', slots: [at(-1)], lastSlotAt: at(-1), wantMin: 1, wantMax: 4, matchType: 'singles' },
		{ id: 'done', status: 'matched', slots: [at(8)], lastSlotAt: at(8), wantMin: 1, wantMax: 4, matchType: 'singles' },
	];
	const shown = visibleOffers(offers, now);
	assert.deepEqual(shown.map((offer) => offer.id), ['soon', 'late']);
	assert.equal(shown[0].slots.length, 1);
	assert.deepEqual(shown.filter((offer) => fitsLevel(offer, 2.5)).map((offer) => offer.id), ['late']);
	assert.deepEqual(shown.filter((offer) => fitsType(offer, 'doubles')).map((offer) => offer.id), ['soon']);
	assert.equal(shown.filter((offer) => fitsLevel(offer, 0) && fitsType(offer, '')).length, 2);
});

test('emails, links and phone numbers are held back until release, in the page, backend and rules alike', () => {
	for (const text of ['me@x.ca', 'https://x', 'www.club', 'site.com', 'see x.ca.', '613-555-0199', '(613) 555 0199', '6135550199']) {
		assert.ok(hasContact(text), text);
	}
	for (const text of ['Saturday 10am?', 'Level 3.5, court 5', 'I can do 7 or 8pm', 'comfortable playing']) {
		assert.ok(!hasContact(text), text);
	}
	const backend = readFileSync(new URL('../../apps-script/Matchmaker.gs', import.meta.url), 'utf8');
	assert.ok(backend.includes(`const MM_CONTACT_PATTERN = ${CONTACT_PATTERN.toString()};`));
	const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
	assert.ok(rules.includes(`'(?is).*(${CONTACT_PATTERN.source.replace('https?:\\/\\/', 'https?://')}).*'`));
});

test('messages show You, the nickname, or the real name once both released', () => {
	const thread = { aliasA: 'Blue Lob 27', aliasB: 'Teal Ace 12', revealed: null };
	assert.equal(senderLabel({ from: 'A' }, thread, 'A'), 'You');
	assert.equal(senderLabel({ from: 'B' }, thread, 'A'), 'Teal Ace 12');
	assert.equal(senderLabel({ from: 'B' }, { ...thread, revealed: { A: { name: 'Alice' }, B: { name: 'Bob' } } }, 'A'), 'Bob');
});
