import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
	collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc,
} from 'firebase/firestore';

// Run with `npm run test:rules`, which starts the Firestore emulator.
let env;

before(async () => {
	env = await initializeTestEnvironment({
		projectId: 'demo-cvtc',
		firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8180 },
	});
});
after(() => env?.cleanup());
beforeEach(() => env.clearFirestore());

const HOUR = 3600000;
const person = (uid) => env.authenticatedContext(uid, { email: `${uid}@gmail.com`, email_verified: true });
const owner = () => person('cityviewtennis');
const men = Array.from({ length: 8 }, (_, index) => `M${index}`);
const women = Array.from({ length: 8 }, (_, index) => `W${index}`);

async function seed({ status = 'open', lockIn = HOUR, members = ['alex', 'sam'] } = {}) {
	await env.withSecurityRulesDisabled(async (context) => {
		const db = context.firestore();
		await setDoc(doc(db, 'gsSlams', '2027-wim'), {
			year: 2027, key: 'wim', name: 'Wimbledon 2027', finals: { women: '2027-07-10', men: '2027-07-11' },
			status, players: { women, men }, prize: 'Balls', lockAt: new Date(Date.now() + lockIn), result: null, leaderboard: [],
			updatedAt: new Date(),
		});
		for (const uid of members) await setDoc(doc(db, 'gsMembers', uid), { verifiedUntil: new Date(Date.now() + 24 * HOUR) });
	});
}

const guess = (uid, picks = { men: { finalists: ['M0', 'M1'], champion: 'M1', score: '3:2' } }) => ({
	uid, slamId: '2027-wim', name: 'Alex', picks, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
});
const guessRef = (context, uid) => doc(context.firestore(), 'gsGuesses', `2027-wim_${uid}`);

test('members guess while the round is open, with picks from the players; others can’t', async () => {
	await seed();
	await assertSucceeds(setDoc(guessRef(person('alex'), 'alex'), guess('alex', {
		men: { finalists: ['M0', 'M1'], champion: 'M1', score: '3:2' },
		women: { finalists: ['W2', 'W3'], champion: 'W2', score: '2:0' },
	})));
	await assertFails(setDoc(guessRef(person('stranger'), 'stranger'), guess('stranger')));
	await assertFails(setDoc(guessRef(person('sam'), 'alex'), guess('alex')));
	const bad = (picks) => assertFails(setDoc(guessRef(person('sam'), 'sam'), guess('sam', picks)));
	await bad({ men: { finalists: ['M0', 'M0'], champion: 'M0', score: '3:0' } });
	await bad({ men: { finalists: ['M0', 'Nobody'], champion: 'M0', score: '3:0' } });
	await bad({ men: { finalists: ['M0', 'M1'], champion: 'M2', score: '3:0' } });
	await bad({ men: { finalists: ['M0', 'M1'], champion: 'M0', score: '2:1' } });
	await bad({ women: { finalists: ['W0', 'W1'], champion: 'W0', score: '3:0' } });
	await bad({});
	await assertSucceeds(updateDoc(guessRef(person('alex'), 'alex'), {
		picks: { men: { finalists: ['M2', 'M3'], champion: 'M2', score: '3:0' } }, updatedAt: serverTimestamp(),
	}));
	await assertFails(updateDoc(guessRef(person('alex'), 'alex'), { createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
});

test('guesses lock at the lock time and stay closed until the round opens', async () => {
	await seed({ lockIn: -HOUR });
	await assertFails(setDoc(guessRef(person('alex'), 'alex'), guess('alex')));
	await seed({ status: 'planned' });
	await assertFails(setDoc(guessRef(person('alex'), 'alex'), guess('alex')));
});

test('each member reads only their own guess; the club account lists them all', async () => {
	await seed();
	await assertSucceeds(setDoc(guessRef(person('alex'), 'alex'), guess('alex')));
	await assertSucceeds(getDoc(guessRef(person('alex'), 'alex')));
	await assertSucceeds(getDoc(guessRef(person('sam'), 'sam')));
	await assertFails(getDoc(guessRef(person('sam'), 'alex')));
	await assertFails(getDocs(collection(person('sam').firestore(), 'gsGuesses')));
	await assertSucceeds(getDocs(collection(owner().firestore(), 'gsGuesses')));
	await assertFails(deleteDoc(guessRef(person('sam'), 'alex')));
	await assertSucceeds(deleteDoc(guessRef(person('alex'), 'alex')));
});

test('members read the Slams; only the club account sets them up; anyone reads the Hub status', async () => {
	await seed();
	await assertSucceeds(getDoc(doc(person('alex').firestore(), 'gsSlams', '2027-wim')));
	await assertFails(getDoc(doc(person('stranger').firestore(), 'gsSlams', '2027-wim')));
	await assertFails(updateDoc(doc(person('alex').firestore(), 'gsSlams', '2027-wim'), { prize: 'Car', updatedAt: serverTimestamp() }));
	await assertSucceeds(updateDoc(doc(owner().firestore(), 'gsSlams', '2027-wim'), { prize: 'Car', updatedAt: serverTimestamp() }));
	await assertFails(setDoc(doc(owner().firestore(), 'gsSlams', 'bad-id'), { status: 'planned', updatedAt: serverTimestamp() }));
	await assertSucceeds(setDoc(doc(owner().firestore(), 'gsStatus', 'current'), { slamId: '2027-wim' }));
	await assertFails(setDoc(doc(person('alex').firestore(), 'gsStatus', 'current'), { slamId: 'x' }));
	await assertSucceeds(getDoc(doc(env.unauthenticatedContext().firestore(), 'gsStatus', 'current')));
});
