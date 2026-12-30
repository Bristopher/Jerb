// Tests for the jerb patches. fluxer_app ships without a test runner, so these run with the one from fluxer_desktop:
//   pnpm --dir fluxer_desktop exec vitest run --config ../scripts/jerb-tests/vitest.config.mts
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, '../../fluxer_app');

export default {
	root: here,
	resolve: {
		alias: [
			{find: /^@electron\//, replacement: `${path.resolve(here, '../../fluxer_desktop/src').replaceAll('\\', '/')}/`},
			{find: /^@app\//, replacement: `${app.replaceAll('\\', '/')}/src/`},
			{find: /^@livekit-src\//, replacement: `${app.replaceAll('\\', '/')}/pkgs/livekit-client/src/`},
			{
				find: /^@fluxer\/constants\/src\//,
				replacement: `${path.resolve(here, '../../fluxer_common/js/fluxer-constants/src').replaceAll('\\', '/')}/`,
			},
			{find: /^vitest$/, replacement: path.resolve(here, '../../fluxer_desktop/node_modules/vitest/dist/index.js')},
		],
	},
	test: {environment: 'node', include: ['*.test.ts']},
};
