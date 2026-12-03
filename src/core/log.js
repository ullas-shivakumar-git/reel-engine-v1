// Logging: one short line per step on screen; details only when ACE_DEBUG=1.
// The run's log file (run.log) always gets everything, including debug lines.
import fs from 'node:fs';
import path from 'node:path';

let logFile = null;
const DEBUG = () => process.env.ACE_DEBUG === '1';

export function setLogFile(p) {
  logFile = p;
}

function write(level, msg, screen = true) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${level.padEnd(5)} ${msg}`;
  if (screen) (level === 'ERROR' ? console.error : console.log)(level === 'INFO' ? `  ${msg}` : line);
  if (logFile) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, line + '\n');
    } catch {}
  }
}

export const log = {
  info: (m) => write('INFO', m),               // what is happening now, short and generic
  warn: (m) => write('WARN', m),               // something was skipped or retried
  error: (m) => write('ERROR', m),
  debug: (m) => write('DEBUG', m, DEBUG()),    // details: prompts, sizes, per-attempt results
  step: (m) => write('INFO', m),
};
