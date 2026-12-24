import fs from 'node:fs';
import { finishNight } from './lib/deliver.mjs';

// Rebuild the night's dashboard and digest from a run directory, for a run that
// ended without them or after someone moved the files. Reads the pass files and
// writes the two pages; sends nothing unless the environment has mail or webhook
// settings, and can be told to send nothing at all with CREW_DIGEST_SEND=0.
const invokedDirectly = process.argv[1] && process.argv[1].endsWith('dashboard.mjs');
if (invokedDirectly) {
    const runDir = process.argv[2];
    if (!runDir) {
        console.error('Usage: node crew/dashboard.mjs <run directory>');
        process.exit(1);
    }
    if (!fs.existsSync(runDir)) {
        console.error(`No such run directory: ${runDir}`);
        process.exit(1);
    }
    finishNight({
        runDir,
        env: process.env,
        log: message => console.log(message)
    }).catch(err => {
        console.error(err);
        process.exit(1);
    });
}
