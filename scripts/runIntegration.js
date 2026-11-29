const { runTests } = require('@vscode/test-electron');
const path = require('path');

// Plain reporter: avoids the default console reporter which dynamically
// imports the ESM-only `ora` package (broken by the Node 18.19.x
// legacyMainResolve regression in this environment).
const reporter = {
  report(info) {
    if (info && info.stage) {
      console.log(`[vscode-test] ${info.stage}`);
    }
  },
  error(message) {
    console.error(`[vscode-test] error: ${message}`);
  },
};

async function main() {
  const extensionDevelopmentPath = path.resolve(__dirname, '..');
  const extensionTestsPath = path.resolve(extensionDevelopmentPath, 'out/test/integration/index.js');
  await runTests({
    extensionDevelopmentPath,
    extensionTestsPath,
    launchArgs: [extensionDevelopmentPath, '--disable-extensions', '--disable-gpu'],
    reporter,
  });
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Integration tests failed:', err);
    process.exit(1);
  });
