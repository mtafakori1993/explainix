const esbuild = require('esbuild');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

async function main() {
  // Extension host bundle (CommonJS, node).
  const nodeCtx = await esbuild.context({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    outfile: 'dist/extension.js',
    external: ['vscode'],
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    logLevel: 'info',
  });

  // Code Explanation webview bundle (browser IIFE, loaded with a CSP nonce).
  const webviewCtx = await esbuild.context({
    entryPoints: ['src/ui/explanation/webviewMain.ts'],
    outfile: 'dist/webview/explanation.js',
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome114'],
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    logLevel: 'info',
  });

  if (watch) {
    await Promise.all([nodeCtx.watch(), webviewCtx.watch()]);
  } else {
    await nodeCtx.rebuild();
    await nodeCtx.dispose();
    await webviewCtx.rebuild();
    await webviewCtx.dispose();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
