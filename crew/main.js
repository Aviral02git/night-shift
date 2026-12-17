import { loadState, saveState, logLine } from './lib/state.mjs';

const STEPS = ['scout', 'fixer', 'checker', 'reporter'];

function parseArgs() {
    const args = process.argv.slice(2);
    let target = null;
    let workdir = null;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--target' && args[i + 1]) {
            target = args[i + 1];
            i++;
        } else if (args[i] === '--workdir' && args[i + 1]) {
            workdir = args[i + 1];
            i++;
        }
    }
    return { target, workdir };
}

async function main() {
    const { target, workdir } = parseArgs();
    if (!target || !workdir) {
        console.error('Usage: node crew/main.js --target <dir> --workdir <dir>');
        process.exit(1);
    }

    const state = loadState(workdir);

    for (const step of STEPS) {
        if (state.completed.includes(step)) {
            logLine(workdir, step, 'skipped');
            continue;
        }

        try {
            const module = await import(`./${step}.mjs`);
            const result = await module.run({ target, workdir });
            if (step === 'scout' && result && result.blockCount === 0) {
                logLine(workdir, 'main', 'no duplicated block in this target, nothing to fix');
                state.completed.push('scout');
                saveState(workdir, state);
                return;
            }
            state.completed.push(step);
            saveState(workdir, state);
            logLine(workdir, step, 'done');
        } catch (err) {
            logLine(workdir, step, `failed: ${err.message}`);
            process.exit(1);
        }
    }
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
