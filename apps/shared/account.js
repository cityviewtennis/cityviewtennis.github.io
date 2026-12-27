import {
	GoogleAuthProvider,
	onAuthStateChanged,
	sendEmailVerification,
	signInWithEmailAndPassword,
	signInWithPopup,
	signOut,
	updateProfile,
} from 'firebase/auth';
import { requestBackend } from './backend.js';
import { assertConnectionResult } from './connection-result.js';
import { element } from './dom.js';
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
	'auth/requires-recent-login': 'Sign out and sign in again, then retry.',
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

	// The backend only trusts verified emails, so unverified accounts can't be matched to their
	// tasks, issues or admin rights until they verify.
	const signedInEmail = element('p', 'muted small');
	signedInDisplayName.after(signedInEmail);
	const verifyNote = element('div', 'verify-note');
	const verifyText = element('p', '', '');
	const sendVerifyButton = element('button', 'button button-secondary', 'Send verification email');
	sendVerifyButton.type = 'button';
	const checkVerifyButton = element('button', 'button-link', 'I\u2019ve verified');
	checkVerifyButton.type = 'button';
	const verifyButtons = element('div', 'verify-buttons');
	verifyButtons.append(sendVerifyButton, checkVerifyButton);
	verifyNote.append(verifyText, verifyButtons);
	verifyNote.hidden = true;
	signedInDisplayName.closest('.profile-card').append(verifyNote);

	function showVerifyNote(user) {
		signedInEmail.textContent = user?.email ?? '';
		verifyNote.hidden = !user?.email || user.emailVerified;
		verifyText.textContent = `Your email ${user?.email ?? ''} isn\u2019t verified yet, so the club can\u2019t match `
			+ 'you to your tasks, issues or emails. Send yourself a verification email, click the link in it, '
			+ 'then press \u201cI\u2019ve verified\u201d. Signing in with Google avoids this step.';
	}

	sendVerifyButton.addEventListener('click', async () => {
		const user = auth.currentUser;
		if (!user) return;
		message.textContent = '';
		sendVerifyButton.disabled = true;
		try {
			await sendEmailVerification(user, { url: window.location.href });
			message.textContent = `Verification email sent to ${user.email}. Check your inbox and spam folder.`;
		} catch (error) {
			showError(error);
		} finally {
			sendVerifyButton.disabled = false;
		}
	});

	checkVerifyButton.addEventListener('click', async () => {
		const user = auth.currentUser;
		if (!user) return;
		message.textContent = '';
		checkVerifyButton.disabled = true;
		try {
			await user.reload();
			if (!auth.currentUser?.emailVerified) {
				message.textContent = 'Not verified yet. Open the link in the verification email first.';
				return;
			}
			// A fresh token carries the verified flag to the backend.
			await auth.currentUser.getIdToken(true);
			showVerifyNote(auth.currentUser);
			message.textContent = 'Email verified.';
			onUserChanged(auth.currentUser);
		} catch (error) {
			showError(error);
		} finally {
			checkVerifyButton.disabled = false;
		}
	});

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
			showVerifyNote(user);
			onUserChanged(user);
		},
		showError,
	);
}
