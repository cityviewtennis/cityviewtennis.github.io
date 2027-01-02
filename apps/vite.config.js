import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const root = import.meta.dirname;

export default defineConfig({
	base: '/',
	build: {
		// Keep built files apart from the legacy site's root /assets folder.
		assetsDir: 'static',
		rolldownOptions: {
			input: {
				home: resolve(root, 'index.html'),
				workLog: resolve(root, 'work-log/index.html'),
				issues: resolve(root, 'issues/index.html'),
				tasks: resolve(root, 'tasks/index.html'),
				board: resolve(root, 'board/index.html'),
				ask: resolve(root, 'ask/index.html'),
				photoContest: resolve(root, 'photo-contest/index.html'),
				scorekeeper: resolve(root, 'scorekeeper/index.html'),
				matchmaker: resolve(root, 'matchmaker/index.html'),
				grandSlam: resolve(root, 'grand-slam/index.html'),
			},
		},
	},
	server: {
		host: 'localhost',
		port: 5234,
		strictPort: true,
	},
	preview: {
		host: 'localhost',
		port: 5234,
		strictPort: true,
	},
});
