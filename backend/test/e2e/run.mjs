// Runs the end-to-end scenarios in order against a running API and database: node test/e2e/run.mjs
// Scenarios build on each other (a dispute opened in one is decided in the next), so they share one run.
import { summary, waitForApi } from './lib.mjs';
import auth from './00-auth.mjs';
import kyc from './05-kyc-review.mjs';
import marketplace from './01-marketplace.mjs';
import disputes from './02-disputes-payouts.mjs';
import notifications from './03-notifications-reviews.mjs';
import reports from './04-reports.mjs';
import access from './06-access-control.mjs';
import businessBuyer from './07-business-buyer.mjs';
import logistics from './08-logistics.mjs';

await waitForApi();
const only = process.env.E2E_ONLY;
for (const [name, scenario] of [['account security', auth], ['verification review', kyc], ['marketplace', marketplace], ['disputes and payouts', disputes], ['notifications and reviews', notifications], ['reports', reports], ['access control', access], ['business buyer', businessBuyer], ['logistics and disputes', logistics]]) {
  if (only && !name.includes(only)) continue;
  console.log(`\n=== ${name} ===`);
  await scenario();
}
const { failures, failed } = summary();
console.log(failures ? `\n${failures} FAILED:\n - ${failed.join('\n - ')}` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
