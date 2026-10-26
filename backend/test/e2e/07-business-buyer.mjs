// The business buyer's own details: business name and tax number on the profile, and the bulk fields on a request.
import { call, check, sql } from './lib.mjs';

const tag = Date.now().toString().slice(-6);
const pw = 'correct-horse-battery';

async function account(role, n) {
  const phone = `+2547${tag}${n}7`;
  await call('POST', '/auth/register', { body: { phone, password: pw, role, acceptTerms: true } });
  sql(`UPDATE "User" SET status='ACTIVE' WHERE phone='${phone}'`);
  const token = (await call('POST', '/auth/login', { body: { identifier: phone, password: pw, device: 'e2e' } })).body.accessToken;
  return { token, phone };
}

export default async function run() {
  sql(`INSERT INTO "Country"(code,name,active) VALUES ('KE','Kenya',true) ON CONFLICT DO NOTHING;
  INSERT INTO "Currency"(code,name,"minorUnit",active) VALUES ('KES','Kenyan Shilling',2,true) ON CONFLICT DO NOTHING;`);
  const biz = await account('BUYER_BUSINESS', 1);
  const ind = await account('BUYER_INDIVIDUAL', 2);

  // ---------- profile ----------
  const noName = await call('PUT', '/profile', { token: biz.token, body: { displayName: 'Amina Otieno', countryCode: 'KE' } });
  check('a business buyer must give a business name', noName.status === 400 && noName.body.error.details.some((d) => d.field === 'businessName'), JSON.stringify(noName.body));
  const badTax = await call('PUT', '/profile', { token: biz.token, body: { displayName: 'Amina Otieno', businessName: 'Otieno Traders Ltd', taxId: '####-####', countryCode: 'KE' } });
  check('a malformed tax number is refused', badTax.status === 400, JSON.stringify(badTax.body));
  const saved = await call('PUT', '/profile', { token: biz.token, body: { displayName: 'Amina Otieno', businessName: 'Otieno Traders Ltd', taxId: 'P051234567Z', countryCode: 'KE', city: 'Nairobi' } });
  check('a business profile with a tax number is saved', saved.status === 200 && saved.body.taxId === 'P051234567Z' && saved.body.businessName === 'Otieno Traders Ltd', JSON.stringify(saved.body));
  const noTax = await call('PUT', '/profile', { token: biz.token, body: { displayName: 'Amina Otieno', businessName: 'Otieno Traders Ltd', countryCode: 'KE' } });
  check('the tax number is optional', noTax.status === 200, JSON.stringify(noTax.body));
  const indTax = await call('PUT', '/profile', { token: ind.token, body: { displayName: 'Brian K', taxId: 'P051234567Z', countryCode: 'KE' } });
  check('an individual buyer cannot set a tax number', indTax.status === 400, JSON.stringify(indTax.body));

  // ---------- request ----------
  const bulk = { qualityRequirements: 'ISO 9001 factory, defect rate under 2%', targetUnitPriceMinor: '4500', packagingRequirements: 'Export cartons of 10, palletised', tradeTerms: 'FOB' };
  const req = { title: 'Solar panels 400W x 500', description: 'Five hundred 400W monocrystalline panels', quantity: 500, currency: 'KES', destinationCountry: 'KE', destinationCity: 'Mombasa', requiredBy: '2999-06-30' };
  const made = await call('POST', '/requests', { token: biz.token, body: { ...req, ...bulk } });
  check('a business buyer saves a request with the bulk fields', made.status === 201, JSON.stringify(made.body));
  const got = await call('GET', `/requests/${made.body.id}`, { token: biz.token });
  check('the bulk fields, city and date come back', got.status === 200 && got.body.tradeTerms === 'FOB' && got.body.qualityRequirements === bulk.qualityRequirements && got.body.packagingRequirements === bulk.packagingRequirements && String(got.body.targetUnitPriceMinor) === '4500' && got.body.destinationCity === 'Mombasa' && got.body.requiredBy.startsWith('2999-06-30'), JSON.stringify(got.body));
  const badTerms = await call('POST', '/requests', { token: biz.token, body: { ...req, ...bulk, tradeTerms: 'WHATEVER' } });
  check('an unknown trade term is refused', badTerms.status === 400, JSON.stringify(badTerms.body));
  const past = await call('POST', '/requests', { token: biz.token, body: { ...req, requiredBy: '2001-01-01' } });
  check('a required-by date in the past is refused', past.status === 400, JSON.stringify(past.body));
  const indBulk = await call('POST', '/requests', { token: ind.token, body: { ...req, ...bulk } });
  check('an individual buyer cannot send the business fields', indBulk.status === 400, JSON.stringify(indBulk.body));
  const indPlain = await call('POST', '/requests', { token: ind.token, body: req });
  check('an individual buyer can still send a city and a date', indPlain.status === 201, JSON.stringify(indPlain.body));
}
