import { loadState, saveState, logLine } from './lib/state.mjs';

export const STEPS = ['scout', 'fixer', 'checker', 'reporter'];

export function parseArgs(argv) {
    let target = null;
    let workdir = null;
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--target' && argv[i + 1]) {
            target = argv[i + 1];
            i++;
        } else if (argv[i] === '--workdir' && argv[i + 1]) {
            workdir = argv[i + 1];
            i++;
        }
    }
    return { target, workdir };
}

// One night shift for one target: run each step once, checkpoint after each, and
// stop cleanly when the scout finds nothing to fix.
export async function runPipeline({ target, workdir, steps = STEPS, loadStep = name => import(`./${name}.mjs`) }) {
    const state = loadState(workdir);

    for (const step of steps) {
        if (state.completed.includes(step)) {
            logLine(workdir, step, 'skipped');
            continue;
        }

        const module = await loadStep(step);
        let result;
        try {
            result = await module.run({ target, workdir });
        } catch (err) {
            // A blocked pass still owes the human a report: write it, then fail.
            if (step === 'checker' && !state.completed.includes('reporter')) {
                logLine(workdir, 'main', `checker blocked the pass (${err.message}); writing the morning report`);
                try {
                    const reporter = await loadStep('reporter');
                    await reporter.run({ target, workdir });
                } catch (reportErr) {
                    logLine(workdir, 'main', `morning report failed: ${reportErr.message}`);
                }
            }
            throw err;
        }
        if (step === 'scout' && result && result.blockCount === 0) {
            logLine(workdir, 'main', 'no duplicated block in this target, nothing to fix');
            state.completed.push('scout');
            saveState(workdir, state);
            return { completed: state.completed, stopped: 'no-work' };
        }
        state.completed.push(step);
        saveState(workdir, state);
        logLine(workdir, step, 'done');
    }

    return { completed: state.completed, stopped: null };
}

const invokedDirectly = process.argv[1] && process.argv[1].endsWith('main.js');
if (invokedDirectly) {
    const { target, workdir } = parseArgs(process.argv.slice(2));
    if (!target || !workdir) {
        console.error('Usage: node crew/main.js --target <dir> --workdir <dir>');
        process.exit(1);
    }
    runPipeline({ target, workdir }).catch(err => {
        console.error(err);
        process.exit(1);
    });
}
