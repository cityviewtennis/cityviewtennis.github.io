import assert from 'node:assert/strict';
import test from 'node:test';
import { emailProblem, parseEmails } from './people.js';

test('player emails split on spaces, commas, semicolons, colons and slashes, lower-cased and de-duplicated', () => {
	assert.deepEqual(parseEmails(' Alex@Gmail.com, kim@x.ca '), { emails: ['alex@gmail.com', 'kim@x.ca'], invalid: [], tooMany: false });
	assert.deepEqual(parseEmails('a@x.ca/b@x.ca').emails, ['a@x.ca', 'b@x.ca']);
	assert.deepEqual(parseEmails('a@x.ca:b@x.ca;A@X.CA').emails, ['a@x.ca', 'b@x.ca']);
	assert.deepEqual(parseEmails('').emails, []);
	assert.equal(emailProblem(parseEmails('a@x.ca b@x.ca'), 'Alex'), '');
	assert.equal(emailProblem(parseEmails('a@x.ca b@x.ca c@x.ca'), 'Alex'), 'Enter at most 2 emails for Alex.');
	assert.equal(emailProblem(parseEmails('a@x.ca alex'), 'Alex'), 'Check Alex’s email: alex');
});
