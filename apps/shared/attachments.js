import { element } from './dom.js';

const MAX_FILES = 3;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

function formatBytes(bytes) {
	return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function readAttachment(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.addEventListener('error', () => reject(new Error(`Could not read ${file.name}.`)));
		reader.addEventListener('load', () => {
			if (typeof reader.result !== 'string') {
				reject(new Error(`Could not read ${file.name}.`));
				return;
			}
			resolve({ name: file.name, type: file.type, data: reader.result.split(',')[1] });
		});
		reader.readAsDataURL(file);
	});
}

// "Take photo" and "Choose files" inputs feeding one removable list of up to 3 files.
export function createAttachmentPicker({ fileInput, cameraInput, list, onProblem }) {
	let selected = [];

	function render() {
		list.replaceChildren(...selected.map((file, index) => {
			const item = document.createElement('li');
			const remove = element('button', 'button-link', 'Remove');
			remove.type = 'button';
			remove.setAttribute('aria-label', `Remove ${file.name}`);
			remove.addEventListener('click', () => {
				selected.splice(index, 1);
				render();
			});
			item.append(element('span', 'attachment-name', file.name), element('span', 'muted small', formatBytes(file.size)), remove);
			return item;
		}));
	}

	function add(input) {
		const problems = [];
		for (const file of input.files) {
			if (selected.length >= MAX_FILES) {
				problems.push(`You can attach up to ${MAX_FILES} files.`);
				break;
			}
			if (file.size > MAX_FILE_BYTES) {
				problems.push(`${file.name} is larger than 5 MB.`);
				continue;
			}
			selected.push(file);
		}
		input.value = '';
		render();
		onProblem(problems.join(' '));
	}

	fileInput.addEventListener('change', () => add(fileInput));
	cameraInput.addEventListener('change', () => add(cameraInput));

	return {
		get count() { return selected.length; },
		reset() {
			selected = [];
			render();
		},
		read: () => Promise.all(selected.map(readAttachment)),
	};
}
