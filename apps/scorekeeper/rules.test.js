import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
	Timestamp, deleteField, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch,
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

const person = (uid, verified = true) => env.authenticatedContext(uid, { email: `${uid}@gmail.com`, email_verified: verified });
const HOUR = 3600000;

async function seedMatch(extra = {}) {
	const now = Date.now();
	await env.withSecurityRulesDisabled(async (context) => {
		await setDoc(doc(context.firestore(), 'scoreMatches', 'm1'), {
			date: '2027-07-01', court: 3, startHour: 18, hours: 2,
			startsAt: new Date(now - 10 * 60000), endsAt: new Date(now + 2 * HOUR - 10 * 60000),
			umpireEmail: 'ump@gmail.com', umpireName: 'Ump',
			sideA: '', sideB: '', format: 'bo3', noAd: false, balls: 'none', firstServer: 'A',
			status: 'scheduled', points: '', pointCount: 0,
			startedAt: null, lastPointAt: null, finishedAt: null,
			createdBy: 'ump@gmail.com', createdAt: new Date(now), updatedAt: new Date(now),
			...extra,
		});
	});
}

function point(context, points, side) {
	const db = context.firestore();
	const batch = writeBatch(db);
	const next = points + side;
	batch.update(doc(db, 'scoreMatches', 'm1'), {
		points: next, pointCount: next.length, lastPointAt: serverTimestamp(), status: 'live', updatedAt: serverTimestamp(),
	});
	batch.set(doc(db, 'scoreMatches', 'm1', 'points', String(next.length)), {
		n: next.length, winner: side, at: serverTimestamp(), by: 'ump@gmail.com',
	});
	return batch.commit();
}

function undo(context, points, withDelete = true) {
	const db = context.firestore();
	const batch = writeBatch(db);
	batch.update(doc(db, 'scoreMatches', 'm1'), {
		points: points.slice(0, -1), pointCount: points.length - 1, lastPointAt: null, status: 'live', updatedAt: serverTimestamp(),
	});
	if (withDelete) batch.delete(doc(db, 'scoreMatches', 'm1', 'points', String(points.length)));
	return batch.commit();
}

test('anyone signed in with a verified email can follow a match; nobody creates matches or reads slots directly', async () => {
	await seedMatch();
	await assertSucceeds(getDoc(doc(person('viewer').firestore(), 'scoreMatches', 'm1')));
	await assertFails(getDoc(doc(person('viewer', false).firestore(), 'scoreMatches', 'm1')));
	await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'scoreMatches', 'm1')));
	await assertFails(setDoc(doc(person('ump').firestore(), 'scoreMatches', 'm2'), { umpireEmail: 'ump@gmail.com' }));
	await assertFails(getDoc(doc(person('ump').firestore(), 'scoreSlots', '2027-07-01_3_18')));
});

test('only the umpire sets up and starts the match, and can’t change the claim itself', async () => {
	await seedMatch();
	const setup = { sideA: 'Alex', sideB: 'Sam', format: 'bo3mtb', noAd: true, status: 'live', startedAt: serverTimestamp(), updatedAt: serverTimestamp() };
	await assertFails(updateDoc(doc(person('viewer').firestore(), 'scoreMatches', 'm1'), setup));
	await assertSucceeds(updateDoc(doc(person('ump').firestore(), 'scoreMatches', 'm1'), setup));
	const db = person('ump').firestore();
	await assertFails(updateDoc(doc(db, 'scoreMatches', 'm1'), { hours: 4, updatedAt: serverTimestamp() }));
	await assertFails(updateDoc(doc(db, 'scoreMatches', 'm1'), { umpireEmail: 'friend@gmail.com', updatedAt: serverTimestamp() }));
	await assertFails(updateDoc(doc(db, 'scoreMatches', 'm1'), { format: 'bo5', updatedAt: serverTimestamp() }));
	await assertFails(updateDoc(doc(db, 'scoreMatches', 'm1'), { sideA: 'x'.repeat(41), updatedAt: serverTimestamp() }));
	await assertSucceeds(updateDoc(doc(db, 'scoreMatches', 'm1'), {
		timer: { label: 'Warm-up', endsAt: Timestamp.fromMillis(Date.now() + 300000) }, updatedAt: serverTimestamp(),
	}));
	await assertSucceeds(updateDoc(doc(db, 'scoreMatches', 'm1'), { timer: deleteField(), updatedAt: serverTimestamp() }));
});

test('points are added and undone one at a time, each with its point record', async () => {
	await seedMatch({ status: 'live' });
	const ump = person('ump');
	await assertSucceeds(point(ump, '', 'A'));
	await assertSucceeds(point(ump, 'A', 'B'));
	await assertFails(point(person('viewer'), 'AB', 'A'));
	await assertFails(point(ump, 'A', 'A'));

	const db = ump.firestore();
	await assertFails(updateDoc(doc(db, 'scoreMatches', 'm1'), {
		points: 'ABA', pointCount: 3, lastPointAt: serverTimestamp(), updatedAt: serverTimestamp(),
	}));
	const skip = writeBatch(db);
	skip.update(doc(db, 'scoreMatches', 'm1'), { points: 'ABAA', pointCount: 4, lastPointAt: serverTimestamp(), updatedAt: serverTimestamp() });
	skip.set(doc(db, 'scoreMatches', 'm1', 'points', '4'), { n: 4, winner: 'A', at: serverTimestamp(), by: 'ump@gmail.com' });
	await assertFails(skip.commit());
	await assertFails(updateDoc(doc(db, 'scoreMatches', 'm1'), { format: 'one', updatedAt: serverTimestamp() }));

	await assertFails(undo(ump, 'AB', false));
	await assertSucceeds(undo(ump, 'AB'));
	await assertSucceeds(getDoc(doc(person('viewer').firestore(), 'scoreMatches', 'm1', 'points', '1')));
	const after = await getDoc(doc(db, 'scoreMatches', 'm1'));
	if (after.data().points !== 'A' || after.data().pointCount !== 1) throw new Error('undo did not apply');
});

test('the umpire can’t start or score more than an hour before the claim, or score once it has been over for 3 hours', async () => {
	const now = Date.now();
	await seedMatch({ status: 'live', startsAt: new Date(now + 2 * HOUR), endsAt: new Date(now + 4 * HOUR) });
	await assertFails(point(person('ump'), '', 'A'));
	await seedMatch({ startsAt: new Date(now + 2 * HOUR), endsAt: new Date(now + 4 * HOUR) });
	const early = doc(person('ump').firestore(), 'scoreMatches', 'm1');
	await assertSucceeds(updateDoc(early, { sideA: 'Alex', updatedAt: serverTimestamp() }));
	await assertFails(updateDoc(early, { status: 'live', startedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
	await seedMatch({ status: 'live', startsAt: new Date(now - 6 * HOUR), endsAt: new Date(now - 3.5 * HOUR) });
	await assertFails(point(person('ump'), '', 'A'));
	await assertFails(updateDoc(doc(person('ump').firestore(), 'scoreMatches', 'm1'), { sideA: 'Late', updatedAt: serverTimestamp() }));
});
