// Used by Jerb-Test-Update.ps1: waits until the running app offers an update, then starts it the way the button does.
const port = process.argv[2];
const deadline = Date.now() + 120_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function evaluate(expression) {
	let page;
	try {
		const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
		page = targets.find((target) => target.type === 'page' && String(target.url).startsWith('fluxer-app://app'));
	} catch {}
	if (page == null) return null;
	return await new Promise((resolve) => {
		const socket = new WebSocket(page.webSocketDebuggerUrl);
		const finish = (value) => {
			clearTimeout(timer);
			socket.close();
			resolve(value);
		};
		const timer = setTimeout(() => finish(null), 5000);
		socket.addEventListener('error', () => finish(null));
		socket.addEventListener('open', () =>
			socket.send(
				JSON.stringify({id: 1, method: 'Runtime.evaluate', params: {expression, awaitPromise: true, returnByValue: true}}),
			),
		);
		socket.addEventListener('message', (event) => {
			const message = JSON.parse(String(event.data));
			if (message.id === 1) finish(message.result?.result?.value ?? null);
		});
	});
}

// No click on "check for updates": the app has to find the new version by itself.
while (Date.now() < deadline) {
	const state = await evaluate('window.electron.desktopUpdate.state()');
	if (state?.available === true) {
		console.log('The app offers the update:', JSON.stringify(state));
		await evaluate('window.electron.desktopUpdate.start().then(() => true, () => false)');
		process.exit(0);
	}
	await sleep(500);
}
console.error('No update was offered within two minutes');
process.exit(1);
