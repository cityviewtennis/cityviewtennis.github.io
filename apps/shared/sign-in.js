import { GoogleAuthProvider, OAuthProvider, linkWithCredential, signInWithPopup } from 'firebase/auth';
import { auth } from './firebase.js';

const authMessages = {
	'auth/account-exists-with-different-credential': 'This email is already linked to another sign-in method.',
	'auth/cancelled-popup-request': 'Another sign-in window is already open.',
	'auth/invalid-credential': 'The sign-in credentials were rejected.',
	'auth/invalid-email': 'Enter a valid email address.',
	'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase.',
	'auth/popup-blocked': 'Allow pop-ups for this site, then try signing in again.',
	'auth/popup-closed-by-user': 'Sign-in was cancelled.',
	'auth/too-many-requests': 'Too many attempts. Please wait and try again.',
	'auth/requires-recent-login': 'Sign out and sign in again, then retry.',
	'auth/unauthorized-domain': 'Add this hostname to Firebase Authentication authorized domains.',
};

export function authErrorMessage(error) {
	return authMessages[error?.code] ?? (error instanceof Error ? error.message : 'Authentication failed.');
}

export const MICROSOFT_LOGO = '<svg class="ms-logo" viewBox="0 0 21 21" aria-hidden="true">'
	+ '<path fill="#f25022" d="M1 1h9v9H1z"/><path fill="#7fba00" d="M11 1h9v9h-9z"/>'
	+ '<path fill="#00a4ef" d="M1 11h9v9H1z"/><path fill="#ffb900" d="M11 11h9v9h-9z"/></svg>';

function provider(name) {
	if (name !== 'microsoft') return new GoogleAuthProvider();
	const microsoft = new OAuthProvider('microsoft.com');
	microsoft.setCustomParameters({ prompt: 'select_account' });
	return microsoft;
}

// Set when Microsoft sign-in hits an email that already has an account; linked after the
// user signs in the usual way, so both methods open the same account.
let pendingMicrosoft = null;

// Thrown when Microsoft sign-in needs the user to sign in the usual way first.
export class LinkNeededError extends Error {
	constructor(email) {
		super(`${email} already has a club account. Sign in once with Google, or with your email and password, `
			+ 'and Microsoft will be linked to it for next time.');
		this.email = email;
	}
}

// Links a waiting Microsoft sign-in to the account just signed in. Returns a note to show, or ''.
export async function linkPendingMicrosoft(user) {
	if (!pendingMicrosoft) return '';
	const { credential, email } = pendingMicrosoft;
	pendingMicrosoft = null;
	if (user.email?.toLowerCase() !== email) return '';
	try {
		await linkWithCredential(user, credential);
		return 'Microsoft sign-in is now linked to this account.';
	} catch (error) {
		return error?.code === 'auth/provider-already-linked' ? '' : authErrorMessage(error);
	}
}

// Signs in with 'google' or 'microsoft' in a pop-up. Resolves to a note to show, or ''.
export async function signInWith(name) {
	try {
		const { user } = await signInWithPopup(auth, provider(name));
		return await linkPendingMicrosoft(user);
	} catch (error) {
		const credential = name === 'microsoft' ? OAuthProvider.credentialFromError(error) : null;
		const email = error?.customData?.email?.toLowerCase();
		if (error?.code === 'auth/account-exists-with-different-credential' && credential && email) {
			pendingMicrosoft = { credential, email };
			throw new LinkNeededError(email);
		}
		throw error;
	}
}
