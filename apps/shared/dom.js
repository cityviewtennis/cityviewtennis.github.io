export function element(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

export function setMessage(node, text, tone = '') {
	node.textContent = text;
	node.dataset.tone = tone;
}

export function errorMessage(error, fallback) {
	return error instanceof Error ? error.message : fallback;
}

// Desktop browsers and device emulation don't always open the native picker on click.
export function openPickerOnClick(inputs) {
	for (const input of inputs) {
		input.addEventListener('click', () => {
			try {
				input.showPicker?.();
			} catch {
				// Unsupported or already open; the native control still works.
			}
		});
	}
}
