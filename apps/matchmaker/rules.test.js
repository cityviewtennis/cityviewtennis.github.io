import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
	collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch,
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

const person = (uid) => env.authenticatedContext(uid, { email: `${uid}@gmail.com`, email_verified: true });
const HOUR = 3600000;

// alice posted the offer (A), bob replied (B), carol is another member, dave's membership check expired.
async function seed({ thread = {} } = {}) {
	const now = Date.now();
	await env.withSecurityRulesDisabled(async (context) => {
		const db = context.firestore();
		for (const uid of ['alice', 'bob', 'carol']) {
			await setDoc(doc(db, 'mmMembers', uid), { email: `${uid}@gmail.com`, verifiedUntil: new Date(now + HOUR), suspended: false });
		}
		await setDoc(doc(db, 'mmMembers', 'dave'), { email: 'dave@gmail.com', verifiedUntil: new Date(now - HOUR), suspended: false });
		await setDoc(doc(db, 'mmOffers', 'o1'), { alias: 'Blue Lob 27', status: 'open', lastSlotAt: new Date(now + 24 * HOUR) });
		await setDoc(doc(db, 'mmOwners', 'o1'), { uid: 'alice', email: 'alice@gmail.com' });
		await setDoc(doc(db, 'mmMyOffers', 'alice_o1'), { uid: 'alice', offerId: 'o1' });
		await setDoc(doc(db, 'mmThreads', 't1'), {
			offerId: 'o1', aliasA: 'Blue Lob 27', aliasB: 'Teal Ace 12', status: 'open', releasedA: false, releasedB: false,
			revealed: null, lastMessageAt: null, lastFrom: '', endsAt: new Date(now + 24 * HOUR), ...thread,
		});
		await setDoc(doc(db, 'mmAccess', 'alice_t1'), { uid: 'alice', threadId: 't1', offerId: 'o1', role: 'A', lastSentAt: new Date(0) });
		await setDoc(doc(db, 'mmAccess', 'bob_t1'), { uid: 'bob', threadId: 't1', offerId: 'o1', role: 'B', lastSentAt: new Date(0) });
		await setDoc(doc(db, 'mmPeople', 't1'), { aUid: 'alice', aEmail: 'alice@gmail.com', bUid: 'bob', bEmail: 'bob@gmail.com' });
	});
}

function send(uid, text, role, id = `m${Math.random().toString(36).slice(2)}`) {
	const db = person(uid).firestore();
	const batch = writeBatch(db);
	batch.set(doc(db, 'mmThreads', 't1', 'messages', id), { from: role, text, at: serverTimestamp() });
	batch.update(doc(db, 'mmAccess', `${uid}_t1`), { lastSentAt: serverTimestamp() });
	batch.update(doc(db, 'mmThreads', 't1'), { lastMessageAt: serverTimestamp(), lastFrom: role });
	return batch.commit();
}

test('current members list offers and their own offers and chats; identities stay unreadable', async () => {
	await seed();
	await assertSucceeds(getDocs(query(collection(person('carol').firestore(), 'mmOffers'), where('status', '==', 'open'))));
	await assertFails(getDocs(collection(person('dave').firestore(), 'mmOffers')));
	await assertFails(getDocs(collection(person('erin').firestore(), 'mmOffers')));
	await assertSucceeds(getDocs(query(collection(person('alice').firestore(), 'mmMyOffers'), where('uid', '==', 'alice'))));
	await assertFails(getDocs(query(collection(person('carol').firestore(), 'mmMyOffers'), where('uid', '==', 'alice'))));
	await assertSucceeds(getDocs(query(collection(person('bob').firestore(), 'mmAccess'), where('uid', '==', 'bob'))));
	await assertFails(getDocs(query(collection(person('carol').firestore(), 'mmAccess'), where('uid', '==', 'bob'))));
	await assertSucceeds(getDoc(doc(person('carol').firestore(), 'mmMembers', 'carol')));
	await assertFails(getDoc(doc(person('carol').firestore(), 'mmMembers', 'alice')));
	for (const path of ['mmOwners/o1', 'mmPeople/t1']) {
		await assertFails(getDoc(doc(person('alice').firestore(), path)));
	}
	await assertFails(setDoc(doc(person('alice').firestore(), 'mmOffers', 'o2'), { alias: 'x', status: 'open' }));
	await assertFails(updateDoc(doc(person('alice').firestore(), 'mmOffers', 'o1'), { status: 'matched' }));
});

test('only the two people in a chat read it', async () => {
	await seed();
	for (const uid of ['alice', 'bob']) {
		await assertSucceeds(getDoc(doc(person(uid).firestore(), 'mmThreads', 't1')));
		await assertSucceeds(getDocs(collection(person(uid).firestore(), 'mmThreads', 't1', 'messages')));
	}
	await assertFails(getDoc(doc(person('carol').firestore(), 'mmThreads', 't1')));
	await assertFails(getDocs(collection(person('carol').firestore(), 'mmThreads', 't1', 'messages')));
});

test('messages are sent as your own side, 3 seconds apart, with the access and chat updates', async () => {
	await seed();
	await assertSucceeds(send('alice', 'Hi! Saturday at 10 works?', 'A', 'm1'));
	await assertFails(send('alice', 'Too quick', 'A'));
	await assertFails(send('bob', 'Pretending to be A', 'A'));
	await assertFails(send('carol', 'Not my chat', 'B'));
	await assertFails(send('bob', 'x'.repeat(501), 'B'));
	const db = person('bob').firestore();
	const alone = writeBatch(db);
	alone.set(doc(db, 'mmThreads', 't1', 'messages', 'lonely'), { from: 'B', text: 'No access update', at: serverTimestamp() });
	await assertFails(alone.commit());
	await assertFails(updateDoc(doc(db, 'mmThreads', 't1'), { releasedB: true }));
	await assertFails(updateDoc(doc(db, 'mmAccess', 'bob_t1'), { role: 'A' }));
	await assertSucceeds(send('bob', 'Sure, see you', 'B'));
});

test('contact details wait for both to release; closed and finished chats take no messages', async () => {
	await seed();
	for (const text of ['mail me at bob@gmail.com', 'call 613-555-0199', 'see https://x.ca', 'www.example', 'example.com/me']) {
		await assertFails(send('bob', text, 'B'));
	}
	await seed({ thread: { revealed: { A: { name: 'Alice', email: 'alice@gmail.com' }, B: { name: 'Bob', email: 'bob@gmail.com' } } } });
	await assertSucceeds(send('bob', 'call 613-555-0199', 'B'));
	await seed({ thread: { status: 'closed' } });
	await assertFails(send('bob', 'Hello?', 'B'));
	await seed({ thread: { endsAt: new Date(Date.now() - HOUR) } });
	await assertFails(send('bob', 'Too late', 'B'));
});
