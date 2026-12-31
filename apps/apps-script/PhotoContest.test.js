import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

function setup(members) {
	const cache = new Map();
	const lookups = [];
	const context = createContext({
		console: { error() {} },
		CacheService: {
			getScriptCache: () => ({ get: (key) => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }),
		},
		GroupsApp: {
			getGroupByEmail: () => ({
				hasUser: (email) => {
					lookups.push(email);
					if (email.endsWith('@example.test')) throw new Error(`Invalid email: ${email}`);
					if (email === 'down@gmail.com') throw new Error('Service invoked too many times');
					return members.includes(email);
				},
			}),
		},
	});
	loadAppsScript(context);
	return { c: context, lookups };
}

const user = (email, emailVerified = true) => ({ email, emailVerified });

test('photo uploads require a verified email in the members group, cached per Google account', () => {
	const { c, lookups } = setup(['past.member@gmail.com']);
	assert.equal(c.isPhotoMember_(user('Past.Member@gmail.com')), true);
	assert.equal(c.isPhotoMember_(user('pastmember+club@gmail.com')), true);
	assert.deepEqual(lookups, ['past.member@gmail.com']);
	assert.equal(c.isPhotoMember_(user('past.member@gmail.com', false)), false);
	assert.equal(c.isPhotoMember_(user('stranger@gmail.com')), false);
	assert.equal(c.isPhotoMember_(user('no-account@example.test')), false);
	assert.deepEqual(
		{ ...c.photoContestActions_().checkPhotoMember({}, { user: user('stranger@gmail.com') }) },
		{ member: false, groupEmail: 'cityviewmembers@googlegroups.com' },
	);
	assert.throws(() => c.isPhotoMember_(user('down@gmail.com')), /too many times/);
});
