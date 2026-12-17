/** `npm run eval:bills`: reads the private sample bills in the real app and compares them with the answers written down by hand. */
import base from '../../playwright.config';

// the servers start in the project folder, not next to this file
const servers = [base.webServer ?? []].flat().map((s) => ({ ...s, cwd: process.cwd() }));
export default { ...base, testDir: '.', testMatch: 'bills.eval.ts', timeout: 900_000, webServer: servers };
