// CLI wrapper for the shared reviewed Neon production resolver.
import {pathToFileURL} from 'node:url';
import {resolveNeonAuthProduction} from '../apps/ceo/gateway/lib/neon-production-metadata.mjs';
export {resolveNeonAuthProduction};
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const result=await resolveNeonAuthProduction({apiKey:process.env.FBMN_NEON_API_KEY});
    console.log(JSON.stringify(result));
  } catch {
    console.error('Neon production endpoint verification failed. Do not provision or reuse the Auth bridge.');
    process.exitCode=1;
  }
}
