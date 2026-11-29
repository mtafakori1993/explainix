import * as path from 'node:path';
import * as fs from 'node:fs';
import Mocha from 'mocha';

async function collectTestFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectTestFiles(full)));
    } else if (entry.name.endsWith('.test.js')) {
      out.push(full);
    }
  }
  return out;
}

export async function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'bdd', timeout: 60000, color: true });
  const testsRoot = __dirname;
  const files = await collectTestFiles(testsRoot);
  for (const f of files) {
    mocha.addFile(f);
  }
  return new Promise<void>((resolve, reject) => {
    const runner = mocha.run((failures) => {
      if (failures > 0) {
        reject(new Error(`${failures} integration test(s) failed`));
      } else {
        resolve();
      }
    });
    // The harness summary reporter may swallow failure details (and the
    // default reporter crashes on Node 18.19's legacyMainResolve regression),
    // so print every failing test and its stack directly to stdout.
    runner.on('fail', (test: { fullTitle(): string }, err: unknown) => {
      console.log(`\nFAIL: ${test.fullTitle()}`);
      console.log(err instanceof Error ? (err.stack ?? err.message) : String(err));
    });
  });
}
