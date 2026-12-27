import { setupAccount } from '../../shared/account.js';
import { requestBackend } from '../../shared/backend.js';
import { element, errorMessage, setMessage } from '../../shared/dom.js';
import { auth } from '../../shared/firebase.js';
import { formatDate } from '../../shared/toronto-time.js';
import '../../shared/styles.css';

const tasksTitle = document.querySelector('#tasks-title');
const tasksPlaceholder = document.querySelector('#tasks-placeholder');
const teamCard = document.querySelector('#team-card');
const teamHint = document.querySelector('#team-hint');
const adminList = document.querySelector('#admin-list');
const helperList = document.querySelector('#helper-list');
const teamForm = document.querySelector('#team-form');
const teamEmail = document.querySelector('#team-email');
const teamName = document.querySelector('#team-name');
const teamRole = document.querySelector('#team-role');
const adminRoleOption = teamRole.querySelector('option[value="ADMIN"]');
const teamMessage = document.querySelector('#team-message');
const ROLE_LABELS = { ADMIN: 'admin', HELPER: 'frequent helper' };

function addedNote(member) {
	const date = /^\d{4}-\d{2}-\d{2}/.test(member.addedAt) ? formatDate(member.addedAt.slice(0, 10)) : '';
	return [member.addedBy && `Added by ${member.addedBy}`, date].filter(Boolean).join(' · ');
}

function memberItem({ email, name, note, onRemove }) {
	const item = element('li', 'team-member');
	const who = element('div', 'team-who');
	who.append(element('p', 'team-name', name || email));
	if (name) who.append(element('p', 'muted small', email));
	if (note) who.append(element('p', 'muted small', note));
	item.append(who);
	if (onRemove) {
		const button = element('button', 'button-link button-danger', 'Remove');
		button.type = 'button';
		button.setAttribute('aria-label', `Remove ${email}`);
		button.addEventListener('click', () => onRemove(button));
		item.append(button);
	}
	return item;
}

function removeHandler(user, member, role) {
	return async (button) => {
		if (!window.confirm(`Remove ${member.email} as ${ROLE_LABELS[role]}?`)) return;
		button.disabled = true;
		await updateTeam(user, 'removeTeamMember', { email: member.email, role },
			`${member.email} removed as ${ROLE_LABELS[role]}.`, () => { button.disabled = false; });
	};
}

function renderTeam(user, team) {
	teamHint.textContent = team.isOwner
		? 'You are the owner: you can add or remove admins (up to 8 including you) and frequent helpers.'
		: 'Admins can add or remove frequent helpers. Only the owner can change admins.';
	adminRoleOption.hidden = !team.isOwner;
	adminRoleOption.disabled = !team.isOwner;
	if (!team.isOwner) teamRole.value = 'HELPER';

	adminList.replaceChildren(
		memberItem({ email: team.ownerEmail, name: team.ownerEmail, note: 'Owner · always an admin' }),
		...team.fixedAdmins.map((email) => memberItem({ email, name: email, note: 'Set in Script properties' })),
		...team.admins.map((member) => memberItem({
			...member, note: addedNote(member), onRemove: team.isOwner ? removeHandler(user, member, 'ADMIN') : null,
		})),
	);
	helperList.replaceChildren(...team.helpers.map((member) => memberItem({
		...member, note: addedNote(member), onRemove: removeHandler(user, member, 'HELPER'),
	})));
	if (!team.helpers.length) helperList.append(element('li', 'muted small', 'No frequent helpers yet.'));
}

function showTeam(user, team) {
	teamCard.hidden = !team.isAdmin;
	tasksTitle.textContent = team.isAdmin ? 'Tasks' : 'My tasks';
	tasksPlaceholder.textContent = team.isAdmin
		? 'Creating, assigning and following tasks comes next. Set up your team below first.'
		: 'Tasks assigned to you will appear here. Task assignment is coming soon.';
	if (team.isAdmin) renderTeam(user, team);
}

async function updateTeam(user, action, data, done, onFail) {
	setMessage(teamMessage, '');
	try {
		const team = await requestBackend(user, action, data);
		if (auth.currentUser?.uid !== user.uid) return;
		showTeam(user, team);
		setMessage(teamMessage, done, 'success');
		return true;
	} catch (error) {
		setMessage(teamMessage, errorMessage(error, 'Could not update the team.'), 'error');
		onFail?.();
		return false;
	}
}

async function loadTeam(user) {
	setMessage(tasksPlaceholder, 'Loading…');
	try {
		const team = await requestBackend(user, 'listTeam');
		if (auth.currentUser?.uid === user.uid) showTeam(user, team);
	} catch (error) {
		if (auth.currentUser?.uid === user.uid) {
			setMessage(tasksPlaceholder, errorMessage(error, 'Could not load the Task Tracker.'), 'error');
		}
	}
}

teamForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const user = auth.currentUser;
	if (!user) return;
	const email = teamEmail.value.trim().toLowerCase();
	if (!teamEmail.checkValidity() || !email) {
		setMessage(teamMessage, 'Enter a valid email address.', 'error');
		return;
	}
	const role = teamRole.value;
	const button = teamForm.querySelector('button[type="submit"]');
	button.disabled = true;
	const added = await updateTeam(user, 'addTeamMember', { member: { email, name: teamName.value, role } },
		`${email} added as ${ROLE_LABELS[role]}.`);
	button.disabled = false;
	if (added) teamForm.reset();
});

setupAccount({
	onUserChanged: (user) => {
		teamCard.hidden = true;
		teamForm.reset();
		setMessage(teamMessage, '');
		tasksTitle.textContent = 'My tasks';
		if (user) loadTeam(user);
	},
});
