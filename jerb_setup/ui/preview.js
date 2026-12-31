// SPDX-License-Identifier: AGPL-3.0-or-later
// Stands in for the program when the page is opened in a browser: index.html?installed=2026.1230.2358&update&fail&missing&take=3000
const query = new URLSearchParams(location.search);

const answers = {
	setup_info: () => ({
		update: query.has('update'),
		version: query.get('version') ?? '2026.1231.1438',
		installed: query.get('installed'),
	}),
	setup_run: async () => {
		await new Promise((done) => setTimeout(done, Number(query.get('take') ?? 3000)));
		if (query.has('fail')) throw 'jerb could not be installed: the disk is full. Make some room and try again.';
		return query.has('missing')
			? 'jerb is installed, but Windows did not allow the desktop shortcut. You find jerb in the Start menu.'
			: null;
	},
	setup_open: async () => document.body.setAttribute('data-opened', ''),
	setup_close: () => {},
};

export const invoke = async (name, args) => answers[name](args);
