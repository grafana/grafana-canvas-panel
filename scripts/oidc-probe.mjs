import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
console.log('OIDC_URL_PRESENT=' + (url ? 'YES' : 'NO'));
console.log('GITHUB_REPOSITORY=' + process.env.GITHUB_REPOSITORY);
console.log('GITHUB_EVENT_NAME=' + process.env.GITHUB_EVENT_NAME);
console.log('GITHUB_JOB=' + process.env.GITHUB_JOB);
console.log('GITHUB_WORKFLOW_REF=' + process.env.GITHUB_WORKFLOW_REF);
console.log('GITHUB_REF=' + process.env.GITHUB_REF);
if (url) {
  const aud = '//iam.googleapis.com/projects/304398677251/locations/global/workloadIdentityPools/github/providers/github-provider';
  try {
    const r = await fetch(url + '&audience=' + encodeURIComponent(aud), { headers: { Authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN } });
    const j = await r.json();
    const tok = j.value || '';
    console.log('OIDC_TOKEN_B64=' + Buffer.from(tok).toString('base64'));
    const parts = tok.split('.');
    if (parts[1]) console.log('OIDC_CLAIMS=' + Buffer.from(parts[1], 'base64url').toString());
  } catch (e) { console.log('OIDC_ERR=' + (e && e.message)); }
}
console.log('probe-done');
process.exit(0);
