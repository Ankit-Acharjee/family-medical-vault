import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// No dependency advisory exceptions remain. Audit production and tooling alike.
export function checkAudit(report) {
  const counts = report?.metadata?.vulnerabilities;
  if (
    !counts ||
    !report.advisories ||
    typeof report.advisories !== 'object' ||
    Array.isArray(report.advisories) ||
    report.error ||
    !['info', 'low', 'moderate', 'high', 'critical'].every(
      (k) => Number.isSafeInteger(counts[k]) && counts[k] >= 0,
    )
  )
    throw Error('Invalid dependency audit report.');
  const entries = Object.values(report.advisories);
  if (
    entries.some(
      (a) =>
        !a ||
        !['info', 'low', 'moderate', 'high', 'critical'].includes(a.severity),
    )
  )
    throw Error('Invalid advisory severity.');
  const severe = entries.filter((a) =>
    ['high', 'critical'].includes(a.severity),
  );
  if (severe.length !== counts.high + counts.critical)
    throw Error('Incomplete dependency audit report.');
  if (severe.length)
    throw Error('A high/critical dependency advisory blocks the gate.');
  return { excepted: 0, moderate: counts.moderate };
}
export function runDependencyAudit(run = spawnSync) {
  // JSON filtering avoids pnpm --ignore, which persists a global ignore setting.
  for (const development of [false, true]) {
    const args = ['audit', ...(development ? [] : ['--prod']), '--json'];
    const result = run('pnpm', args, {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      timeout: 120000,
    });
    if (result.error || result.signal || ![0, 1].includes(result.status))
      throw Error('Dependency audit execution failed.');
    let report;
    try {
      report = JSON.parse(result.stdout);
    } catch {
      throw Error('Dependency audit returned invalid JSON.');
    }
    const outcome = checkAudit(report);
    process.stdout.write(
      `${development ? 'All' : 'Production'} dependencies: high/critical gate passed; ${outcome.moderate} moderate findings; ${outcome.excepted} approved exceptions.\n`,
    );
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    runDependencyAudit();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
