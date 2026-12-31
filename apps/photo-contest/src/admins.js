import {
	collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc,
} from 'firebase/firestore/lite';
import { element, setMessage } from '../../shared/dom.js';
import { db } from './data.js';

export const OWNER_EMAIL = 'cityviewtennis@gmail.com';

const card = document.querySelector('#admins-card');
const list = document.querySelector('#admins-list');
const empty = document.querySelector('#admins-empty');
const form = document.querySelector('#admins-form');
const input = document.querySelector('#admins-email');
const message = document.querySelector('#admins-message');

let current = null;

const emailOf = (user) => user?.email?.toLowerCase() ?? '';
export const isOwner = (user) => user?.emailVerified === true && emailOf(user) === OWNER_EMAIL;

// The owner, or a verified user the owner named on the Photo admins card.
export async function isPhotoAdmin(user) {
	if (isOwner(user)) return true;
	if (user?.emailVerified !== true || !user.email) return false;
	try {
		return (await getDoc(doc(db, 'photoAdmins', emailOf(user)))).exists();
	} catch (error) {
		console.error('Could not check photo admin access', error);
		return false;
	}
}

export function resetAdmins() {
	current = null;
	card.hidden = true;
	form.reset();
	setMessage(message, '');
}

function render(emails) {
	list.replaceChildren(...emails.map((email) => {
		const item = element('li', 'contest-admin');
		const button = element('button', 'button button-ghost', 'Remove');
		button.type = 'button';
		button.setAttribute('aria-label', `Remove ${email}`);
		button.addEventListener('click', () => remove(email, button));
		item.append(element('span', '', email), button);
		return item;
	}));
	empty.hidden = emails.length > 0;
}

async function remove(email, button) {
	if (!window.confirm(`Remove ${email} as a photo admin?`)) return;
	button.disabled = true;
	try {
		await deleteDoc(doc(db, 'photoAdmins', email));
		current = current.filter((other) => other !== email);
		render(current);
		setMessage(message, `${email} is no longer a photo admin.`, 'success');
	} catch (error) {
		console.error('Could not remove the photo admin', error);
		setMessage(message, 'Removing didn’t work. Please try again.', 'error');
		button.disabled = false;
	}
}

form.addEventListener('submit', async (event) => {
	event.preventDefault();
	const email = input.value.trim().toLowerCase();
	if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
		setMessage(message, 'Enter an email address.', 'error');
		return;
	}
	if (email === OWNER_EMAIL || current?.includes(email)) {
		setMessage(message, `${email} is already a photo admin.`, 'error');
		return;
	}
	const button = form.querySelector('button');
	button.disabled = true;
	try {
		await setDoc(doc(db, 'photoAdmins', email), { email, addedAt: serverTimestamp() });
		current = [...current, email].sort();
		render(current);
		form.reset();
		setMessage(message, `${email} is now a photo admin. They’ll see the review tools next time they open this page.`, 'success');
	} catch (error) {
		console.error('Could not add the photo admin', error);
		setMessage(message, 'Adding didn’t work. Please try again.', 'error');
	} finally {
		button.disabled = false;
	}
});

export async function loadAdmins(isCurrent) {
	const snapshot = await getDocs(collection(db, 'photoAdmins'));
	if (!isCurrent()) return;
	current = snapshot.docs.map((admin) => admin.id).sort();
	render(current);
	card.hidden = false;
}
