import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import {
	assertFails, assertSucceeds, initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
	deleteDoc, doc, getDoc, getDocs, collection, query, where, serverTimestamp, setDoc, updateDoc, writeBatch,
} from 'firebase/firestore';
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage';
import { contestMonth } from './src/contest.js';

// Run with `npm run test:rules`, which starts the Firestore and Storage emulators.
const OWNER = { email: 'cityviewtennis@gmail.com', email_verified: true };
let env;

before(async () => {
	env = await initializeTestEnvironment({
		projectId: 'demo-cvtc',
		firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8180 },
		storage: { rules: readFileSync(new URL('../storage.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 9199 },
	});
});
after(() => env?.cleanup());
beforeEach(async () => {
	await env.clearFirestore();
	await env.clearStorage();
});

const member = (uid, verified = true) => env.authenticatedContext(uid, { email: `${uid}@gmail.com`, email_verified: verified });
const owner = () => env.authenticatedContext('owner', OWNER);
const month = contestMonth(new Date());
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

function newPhoto(uid, extra = {}) {
	return {
		uid, name: 'Pat', title: 'Sunset on court 3', month, retention: 'season', status: 'pending',
		createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
	};
}

// Mirrors the page: claim the next counter slot and create the record in one batch.
function submit(context, uid, photoId, count, extra) {
	const db = context.firestore();
	const batch = writeBatch(db);
	const counter = doc(db, 'uploadCounts', `${uid}_${month}`);
	batch.set(counter, count === 1 ? { uid, month, count } : { count }, { merge: count !== 1 });
	batch.set(doc(db, 'photos', photoId), newPhoto(uid, extra));
	return batch.commit();
}

async function seedPhoto(photoId, uid, status) {
	await env.withSecurityRulesDisabled(async (context) => {
		await setDoc(doc(context.firestore(), 'photos', photoId), { ...newPhoto(uid), status, createdAt: new Date(), updatedAt: new Date() });
	});
}

test('a verified user creates a pending photo by taking the next monthly counter slot', async () => {
	const pat = member('pat');
	await assertSucceeds(submit(pat, 'pat', 'p1', 1));
	await assertSucceeds(submit(pat, 'pat', 'p2', 2));
	await assertFails(setDoc(doc(pat.firestore(), 'photos', 'p3'), newPhoto('pat')));
	await assertFails(submit(pat, 'pat', 'p4', 2));
	await assertFails(submit(member('sam', false), 'sam', 's1', 1));
	await assertFails(submit(pat, 'pat', 'p5', 3, { status: 'approved' }));
	await assertFails(submit(member('sam'), 'pat', 's2', 1));
	await assertFails(submit(pat, 'pat', 'p6', 3, { month: '2001-01' }));
});

test('the monthly counter stops at 30 uploads', async () => {
	await env.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore(), 'uploadCounts', `pat_${month}`), { uid: 'pat', month, count: 30 }));
	await assertFails(submit(member('pat'), 'pat', 'p31', 31));
	await assertFails(updateDoc(doc(member('pat').firestore(), 'uploadCounts', `pat_${month}`), { count: 29 }));
});

test('pending photos are visible only to the uploader and the owner; approved ones to every signed-in user', async () => {
	await seedPhoto('pending', 'pat', 'pending');
	await seedPhoto('approved', 'pat', 'approved');
	await assertSucceeds(getDoc(doc(member('pat').firestore(), 'photos', 'pending')));
	await assertSucceeds(getDoc(doc(owner().firestore(), 'photos', 'pending')));
	await assertFails(getDoc(doc(member('sam').firestore(), 'photos', 'pending')));
	await assertSucceeds(getDoc(doc(member('sam').firestore(), 'photos', 'approved')));
	await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'photos', 'approved')));
	await assertSucceeds(getDocs(query(collection(member('sam').firestore(), 'photos'), where('status', '==', 'approved'))));
	await assertSucceeds(getDocs(query(collection(member('pat').firestore(), 'photos'), where('uid', '==', 'pat'))));
	await assertFails(getDocs(collection(member('sam').firestore(), 'photos')));
	await assertSucceeds(getDocs(collection(owner().firestore(), 'photos')));
});

test('only the owner moderates; uploaders can withdraw or change retention', async () => {
	await seedPhoto('p1', 'pat', 'pending');
	const at = { updatedAt: serverTimestamp() };
	await assertFails(updateDoc(doc(member('pat').firestore(), 'photos', 'p1'), { status: 'approved', ...at }));
	await assertFails(updateDoc(doc(member('sam').firestore(), 'photos', 'p1'), { status: 'withdrawn', ...at }));
	await assertSucceeds(updateDoc(doc(owner().firestore(), 'photos', 'p1'), { status: 'hidden', ...at }));
	await assertFails(updateDoc(doc(owner().firestore(), 'photos', 'p1'), { title: 'Renamed', ...at }));
	await assertSucceeds(updateDoc(doc(member('pat').firestore(), 'photos', 'p1'), { retention: 'archive', ...at }));
	await assertSucceeds(updateDoc(doc(member('pat').firestore(), 'photos', 'p1'), { status: 'withdrawn', ...at }));
	await assertFails(updateDoc(doc(owner().firestore(), 'photos', 'p1'), { status: 'approved', ...at }));
});

test('uploaders store files before the record; approved display copies are shared, originals stay private', async () => {
	const pat = member('pat').storage();
	const image = { contentType: 'image/jpeg' };
	await assertSucceeds(uploadBytes(ref(pat, 'photos/pat/p1/original'), jpeg, image));
	await assertSucceeds(uploadBytes(ref(pat, 'photos/pat/p1/display.jpg'), jpeg, image));
	await assertFails(uploadBytes(ref(pat, 'photos/pat/p1/display.jpg'), jpeg, image));
	await assertFails(uploadBytes(ref(pat, 'photos/pat/p1/notes.txt'), jpeg, image));
	await assertFails(uploadBytes(ref(pat, 'photos/pat/p2/original'), jpeg, { contentType: 'application/pdf' }));
	await assertFails(uploadBytes(ref(member('sam').storage(), 'photos/pat/p3/original'), jpeg, image));

	await seedPhoto('p1', 'pat', 'pending');
	await assertFails(uploadBytes(ref(pat, 'photos/pat/p1/extra'), jpeg, image));
	await assertFails(deleteObject(ref(pat, 'photos/pat/p1/original')));
	await assertFails(getBytes(ref(member('sam').storage(), 'photos/pat/p1/display.jpg')));
	await assertSucceeds(getBytes(ref(owner().storage(), 'photos/pat/p1/original')));

	await seedPhoto('p1', 'pat', 'approved');
	await assertSucceeds(getBytes(ref(member('sam').storage(), 'photos/pat/p1/display.jpg')));
	await assertFails(getBytes(ref(member('sam').storage(), 'photos/pat/p1/original')));

	await seedPhoto('p1', 'pat', 'withdrawn');
	await assertSucceeds(deleteObject(ref(pat, 'photos/pat/p1/original')));
});

test('storage refuses uploads once the monthly cap is used', async () => {
	await env.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore(), 'uploadCounts', `pat_${month}`), { uid: 'pat', month, count: 30 }));
	await assertFails(uploadBytes(ref(member('pat').storage(), 'photos/pat/p31/original'), jpeg, { contentType: 'image/jpeg' }));
});

// Mirrors the page: write the rating and its monthly counter in one batch.
async function rate(context, uid, photoId, stars, comment, ratingMonth = month) {
	const db = context.firestore();
	const counterRef = doc(db, 'ratingCounts', `${uid}_${ratingMonth}`);
	const ratingRef = doc(db, 'ratings', `${uid}_${photoId}`);
	let counter;
	let existing;
	await env.withSecurityRulesDisabled(async (admin) => {
		counter = (await getDoc(doc(admin.firestore(), 'ratingCounts', `${uid}_${ratingMonth}`))).data();
		existing = (await getDoc(doc(admin.firestore(), 'ratings', `${uid}_${photoId}`))).data();
	});
	const blank = (counter?.blank ?? 0) + (comment ? 0 : 1) - (existing && !existing.comment ? 1 : 0);
	const batch = writeBatch(db);
	batch.set(counterRef, {
		uid, month: ratingMonth, count: (counter?.count ?? 0) + (existing ? 0 : 1), blank, last: `${uid}_${photoId}`,
	});
	batch.set(ratingRef, {
		uid, photoId, month: ratingMonth, stars, comment,
		createdAt: existing ? existing.createdAt : serverTimestamp(), updatedAt: serverTimestamp(),
	});
	return batch.commit();
}

test('reviewers rate up to five approved photos a month, not their own, with at most two blank comments', async () => {
	for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) await seedPhoto(id, 'pat', 'approved');
	await seedPhoto('mine', 'sam', 'approved');
	await seedPhoto('waiting', 'pat', 'pending');
	const sam = member('sam');
	await assertFails(rate(sam, 'sam', 'mine', 5, 'Nice'));
	await assertFails(rate(sam, 'sam', 'waiting', 5, 'Nice'));
	await assertFails(rate(sam, 'sam', 'a', 6, 'Nice'));
	await assertSucceeds(rate(sam, 'sam', 'a', 5, ''));
	await assertSucceeds(rate(sam, 'sam', 'b', 4, ''));
	await assertFails(rate(sam, 'sam', 'c', 3, ''));
	await assertSucceeds(rate(sam, 'sam', 'c', 3, 'Great light'));
	await assertSucceeds(rate(sam, 'sam', 'a', 2, 'Changed my mind'));
	await assertSucceeds(rate(sam, 'sam', 'd', 4, ''));
	await assertSucceeds(rate(sam, 'sam', 'e', 4, 'Lovely'));
	await assertFails(rate(sam, 'sam', 'f', 4, 'One too many'));
	await assertFails(updateDoc(doc(sam.firestore(), 'ratingCounts', `sam_${month}`), { blank: 0, last: 'sam_a' }));
});

test('ratings are private to the reviewer and the owner', async () => {
	await seedPhoto('a', 'pat', 'approved');
	await assertSucceeds(rate(member('sam'), 'sam', 'a', 5, 'Nice'));
	await assertSucceeds(getDoc(doc(member('sam').firestore(), 'ratings', 'sam_a')));
	await assertSucceeds(getDoc(doc(owner().firestore(), 'ratings', 'sam_a')));
	await assertFails(getDoc(doc(member('pat').firestore(), 'ratings', 'sam_a')));
	await assertSucceeds(getDocs(query(collection(owner().firestore(), 'ratings'), where('month', '==', month))));
	await assertFails(getDocs(query(collection(member('pat').firestore(), 'ratings'), where('month', '==', month))));
});

test('rating and publishing follow the deadline; only the owner publishes results', async () => {
	await env.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore(), 'photos', 'old'), {
		...newPhoto('pat'), month: '2020-01', status: 'approved', createdAt: new Date(), updatedAt: new Date(),
	}));
	await assertFails(rate(member('sam'), 'sam', 'old', 5, 'Late', '2020-01'));
	const result = { month: '2020-01', winners: [{ photoId: 'old', average: 5, count: 1 }], publishedAt: serverTimestamp() };
	await assertFails(setDoc(doc(member('sam').firestore(), 'results', '2020-01'), result));
	await assertSucceeds(setDoc(doc(owner().firestore(), 'results', '2020-01'), result));
	await assertFails(setDoc(doc(owner().firestore(), 'results', month), { ...result, month }));
	await assertSucceeds(getDoc(doc(member('sam').firestore(), 'results', '2020-01')));
});

test('only the owner names photo admins, who then moderate, read ratings and see originals', async () => {
	const admin = { email: 'ada@gmail.com', addedAt: serverTimestamp() };
	await seedPhoto('p1', 'pat', 'pending');
	await env.withSecurityRulesDisabled((context) => uploadBytes(ref(context.storage(), 'photos/pat/p1/original'), jpeg, { contentType: 'image/jpeg' }));
	const ada = env.authenticatedContext('ada', { email: 'Ada@gmail.com', email_verified: true });
	const at = { updatedAt: serverTimestamp() };
	await assertFails(updateDoc(doc(ada.firestore(), 'photos', 'p1'), { status: 'approved', ...at }));
	await assertFails(setDoc(doc(ada.firestore(), 'photoAdmins', 'ada@gmail.com'), admin));
	await assertFails(setDoc(doc(owner().firestore(), 'photoAdmins', 'Ada@gmail.com'), { ...admin, email: 'Ada@gmail.com' }));
	await assertFails(setDoc(doc(owner().firestore(), 'photoAdmins', 'cityviewtennis@gmail.com'), { ...admin, email: 'cityviewtennis@gmail.com' }));
	await assertSucceeds(setDoc(doc(owner().firestore(), 'photoAdmins', 'ada@gmail.com'), admin));
	await assertSucceeds(getDoc(doc(ada.firestore(), 'photoAdmins', 'ada@gmail.com')));
	await assertFails(getDocs(collection(ada.firestore(), 'photoAdmins')));
	await assertSucceeds(getBytes(ref(ada.storage(), 'photos/pat/p1/original')));
	await assertSucceeds(updateDoc(doc(ada.firestore(), 'photos', 'p1'), { status: 'approved', ...at }));
	await assertSucceeds(getDocs(query(collection(ada.firestore(), 'ratings'), where('month', '==', month))));
	await assertSucceeds(setDoc(doc(ada.firestore(), 'results', '2020-01'), { month: '2020-01', winners: [], publishedAt: serverTimestamp() }));
	await assertFails(deleteDoc(doc(ada.firestore(), 'results', '2020-01')));
	await assertSucceeds(deleteDoc(doc(owner().firestore(), 'results', '2020-01')));
	await assertFails(deleteDoc(doc(ada.firestore(), 'photoAdmins', 'ada@gmail.com')));
	await assertSucceeds(deleteDoc(doc(owner().firestore(), 'photoAdmins', 'ada@gmail.com')));
	await assertFails(updateDoc(doc(ada.firestore(), 'photos', 'p1'), { status: 'hidden', ...at }));
});

test('overturning a rejection takes two different admins', async () => {
	await seedPhoto('p1', 'pat', 'pending');
	const admin = (name) => env.authenticatedContext(name, { email: `${name}@gmail.com`, email_verified: true }).firestore();
	await env.withSecurityRulesDisabled(async (context) => {
		for (const name of ['ada', 'bo']) await setDoc(doc(context.firestore(), 'photoAdmins', `${name}@gmail.com`), { email: `${name}@gmail.com`, addedAt: new Date() });
	});
	const photo = (db) => doc(db, 'photos', 'p1');
	const at = { updatedAt: serverTimestamp() };
	await assertFails(updateDoc(photo(admin('ada')), { status: 'rejected', ...at }));
	await assertFails(updateDoc(photo(admin('ada')), { status: 'rejected', rejectedBy: 'bo@gmail.com', rejectedAt: serverTimestamp(), restoreVotes: [], ...at }));
	await assertSucceeds(updateDoc(photo(admin('ada')), { status: 'rejected', rejectedBy: 'ada@gmail.com', rejectedAt: serverTimestamp(), restoreVotes: [], ...at }));
	// One admin alone can't bring it back, even after voting.
	await assertFails(updateDoc(photo(admin('bo')), { status: 'approved', ...at }));
	await assertFails(updateDoc(photo(admin('bo')), { status: 'approved', restoreVotes: ['bo@gmail.com'], ...at }));
	await assertFails(updateDoc(photo(admin('bo')), { restoreVotes: ['ada@gmail.com'], ...at }));
	await assertSucceeds(updateDoc(photo(admin('bo')), { restoreVotes: ['bo@gmail.com'], ...at }));
	await assertFails(updateDoc(photo(admin('bo')), { status: 'approved', restoreVotes: ['bo@gmail.com', 'bo@gmail.com'], ...at }));
	await assertFails(updateDoc(photo(admin('ada')), { restoreVotes: [], ...at }));
	await assertSucceeds(updateDoc(photo(admin('bo')), { restoreVotes: [], ...at }));
	await assertSucceeds(updateDoc(photo(admin('bo')), { restoreVotes: ['bo@gmail.com'], ...at }));
	// The admin who rejected it can be the second one.
	await assertSucceeds(updateDoc(photo(admin('ada')), { status: 'approved', restoreVotes: ['bo@gmail.com', 'ada@gmail.com'], ...at }));
});
