import {
	GoogleAuthProvider,
	onAuthStateChanged,
	signInWithEmailAndPassword,
	signInWithPopup,
	signOut,
	updateProfile,
} from 'firebase/auth';
import { requestBackend } from './backend.js';
import { assertConnectionResult } from './connection-result.js';
import { auth } from './firebase.js';

const authMessages = {
	'auth/account-exists-with-different-credential': 'This email is already linked to another sign-in method.',
	'auth/cancelled-popup-request': 'Another sign-in window is already open.',
	'auth/invalid-credential': 'The sign-in credentials were rejected.',
	'auth/invalid-email': 'Enter a valid email address.',
	'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase.',
	'auth/popup-blocked': 'Allow pop-ups for this site, then try Google sign-in again.',
	'auth/popup-closed-by-user': 'Google sign-in was cancelled.',
	'auth/too-many-requests': 'Too many attempts. Please wait and try again.',
	'auth/unauthorized-domain': 'Add this hostname to Firebase Authentication authorized domains.',
};

// Wires the sign-in card, profile card and troubleshooting section that every app page shares,
// then calls onUserChanged(user or null) whenever the signed-in user changes.
export function setupAccount({ onUserChanged }) {
	const signedOutView = document.querySelector('#signed-out-view');
	const signInForm = document.querySelector('#sign-in-form');
	const googleSignInButton = document.querySelector('#google-sign-in-button');
	const emailInput = document.querySelector('#email');
	const passwordInput = document.querySelector('#password');
	const signedInView = document.querySelector('#signed-in-view');
	const signedInDisplayName = document.querySelector('#signed-in-display-name');
	const displayNameForm = document.querySelector('#display-name-form');
	const displayNameInput = document.querySelector('#display-name');
	const signOutButton = document.querySelector('#sign-out-button');
	const checkConnectionButton = document.querySelector('#check-connection-button');
	const connectionMessage = document.querySelector('#connection-message');
	const message = document.querySelector('#message');
	const signInButton = signInForm.querySelector('button[type="submit"]');
	const googleProvider = new GoogleAuthProvider();

	function showError(error) {
		message.textContent = authMessages[error?.code]
			?? (error instanceof Error ? error.message : 'Authentication failed.');
	}

	function setSignInBusy(isBusy) {
		signInButton.disabled = isBusy;
		googleSignInButton.disabled = isBusy;
	}

	signInForm.addEventListener('submit', async (event) => {
		event.preventDefault();
		message.textContent = '';
		setSignInBusy(true);
		try {
			await signInWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
			passwordInput.value = '';
		} catch (error) {
			showError(error);
		} finally {
			setSignInBusy(false);
		}
	});

	googleSignInButton.addEventListener('click', async () => {
		message.textContent = '';
		setSignInBusy(true);
		try {
			await signInWithPopup(auth, googleProvider);
		} catch (error) {
			showError(error);
		} finally {
			setSignInBusy(false);
		}
	});

	displayNameForm.addEventListener('submit', async (event) => {
		event.preventDefault();
		message.textContent = '';
		const user = auth.currentUser;
		const displayName = displayNameInput.value.trim();
		if (!user || !displayName) {
			message.textContent = 'Sign in and enter a display name before saving.';
			return;
		}
		const saveButton = displayNameForm.querySelector('button[type="submit"]');
		saveButton.disabled = true;
		try {
			await updateProfile(user, { displayName });
			signedInDisplayName.textContent = displayName;
			message.textContent = 'Display name saved.';
		} catch (error) {
			showError(error);
		} finally {
			saveButton.disabled = false;
		}
	});

	signOutButton.addEventListener('click', async () => {
		message.textContent = '';
		try {
			await signOut(auth);
		} catch (error) {
			showError(error);
		}
	});

	checkConnectionButton.addEventListener('click', async () => {
		connectionMessage.textContent = '';
		checkConnectionButton.disabled = true;
		try {
			const user = auth.currentUser;
			if (!user) throw new Error('Sign in before checking the connection.');
			assertConnectionResult(await requestBackend(user, 'checkConnection'));
			if (auth.currentUser?.uid === user.uid) {
				connectionMessage.textContent = 'Connected to the spreadsheets and Drive folder.';
			}
		} catch (error) {
			connectionMessage.textContent = error instanceof Error ? error.message : 'Connection check failed.';
		} finally {
			checkConnectionButton.disabled = false;
		}
	});

	onAuthStateChanged(
		auth,
		(user) => {
			signedOutView.hidden = Boolean(user);
			signedInView.hidden = !user;
			const displayName = user?.displayName ?? '';
			displayNameInput.value = displayName;
			signedInDisplayName.textContent = displayName || 'Choose a display name';
			connectionMessage.textContent = '';
			onUserChanged(user);
		},
		showError,
	);
}
