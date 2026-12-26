import { defineConfig } from 'vite';

export default defineConfig({
	base: './',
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
