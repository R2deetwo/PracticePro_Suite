// DEB-01 remediation: seed the production skill directory (idempotent upsert,
// the canonical deployment step that production had never run).
import { ConvexHttpClient } from 'convex/browser';
import fs from 'node:fs';
const state = JSON.parse(fs.readFileSync('/home/z/my-project/.demo-provision/state.json', 'utf8'));
const admin = state.users.vega_admin;
const client = new ConvexHttpClient('https://grand-starfish-982.convex.cloud');
const res = await client.mutation('skillDirectory:seedSkillDirectory', {
  userEmail: admin.email, sessionToken: admin.sessionToken,
});
console.log('seeded:', JSON.stringify(res));
const cat = await client.query('skillDirectory:getSkillCatalogue', { agentKey: 'aloa', product: 'vega', sessionToken: admin.sessionToken });
console.log('aloa catalogue now:', Array.isArray(cat) ? cat.length : cat, 'skills');
process.exit(0);
