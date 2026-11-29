import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { panelHtml } from '../../src/ui/explanation/panelHtml';
import { contentHtml, esc } from '../../src/ui/explanation/render';
import { PANEL_LABELS } from '../../src/ui/explanation/labels';
import { parseStructuredExplanation } from '../../src/explanation/parser';
import { emptyExplanation } from '../../src/explanation/types';
import type { ViewState } from '../../src/ui/explanation/render';

const NONCE = 'abc123';
const SCRIPT = 'vscode-webview://webview/dist/webview/explanation.js';
const LOGO = 'vscode-webview://webview/media/explainix.svg';
const CSP_SOURCE = 'https://*.vscode-cdn.net';
const ASSETS = { script: SCRIPT, logo: LOGO, cspSource: CSP_SOURCE };

function baseState(overrides: Partial<ViewState> = {}): ViewState {
  return {
    phase: 'ready',
    language: 'en',
    depth: 'comprehensive',
    meta: { entityName: 'getUser', entityType: 'Method', languageName: 'Go', languageId: 'go' },
    explanation: undefined,
    streamChars: 0,
    errorMessage: '',
    usageText: '',
    tokenCount: undefined,
    previewBlock: null,
    previewLanguage: undefined,
    anchorLine: null,
    activeTab: 'explanation',
    showErrorBanner: false,
    ...overrides,
  };
}

describe('panel shell html', () => {
  it('contains CSP nonce, script src and all element ids the webview expects', () => {
    const html = panelHtml({ language: 'en', depth: 'advanced', meta: {} }, ASSETS, NONCE);
    for (const id of [
      'panel', 'panel-title', 'btn-copy', 'btn-close', 'sel-lang', 'sel-depth', 'tabs',
      'tab-explanation', 'tab-preview', 'content', 'status-dot', 'status-text', 'token-text',
      'btn-stop', 'btn-insert', 'btn-regen', 'btn-cancel', 'bootstrap',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
    }
    assert.ok(html.includes(`script-src 'nonce-${NONCE}'`), 'CSP nonce missing');
    assert.ok(html.includes(`nonce="${NONCE}" src="${SCRIPT}"`), 'webview script tag missing');
    assert.ok(html.includes(`img-src ${CSP_SOURCE}`), 'logo CSP source missing');
    assert.ok(html.includes(`src="${LOGO}"`), 'logo image missing');
    assert.ok(html.includes('dir="ltr"'));
    const faHtml = panelHtml({ language: 'fa', depth: 'beginner', meta: {} }, ASSETS, NONCE);
    assert.ok(faHtml.includes('dir="rtl"'));
  });

  it('escapes the bootstrap payload against script breakout', () => {
    const html = panelHtml(
      { language: 'en', depth: 'advanced', meta: { entityName: '</script><script>alert(1)</script>' } },
      ASSETS,
      NONCE,
    );
    assert.ok(!html.includes('</script><script>alert(1)'), 'bootstrap not escaped');
    assert.ok(html.includes('\\u003c'));
  });
});

describe('content rendering', () => {
  const ex = parseStructuredExplanation(
    [
      'OVERVIEW: Fetches a user via user_repository.',
      'CONCEPTS: repository pattern',
      'STEP 1: Check context',
      'Ensures cancellation.',
      'INPUTS:',
      'ctx | context.Context',
      'OUTPUTS:',
      'user | *User',
      'INSIGHTS:',
      '- Easy to test.',
      'EDGE CASES:',
      '- Unknown ids.',
      'EXAMPLE:',
      '```go',
      'u, err := GetUser(ctx, "1")',
      '```',
    ].join('\n'),
  );

  it('renders entity header, timeline, io, insights and usage example', () => {
    const html = contentHtml(baseState({ explanation: ex }), { ...PANEL_LABELS.en });
    assert.ok(html.includes('getUser'), 'entity name');
    assert.ok(html.includes('Overview'), 'overview heading');
    assert.ok(html.includes('How It Works'), 'timeline heading');
    assert.ok(html.includes('step-num'), 'numbered timeline');
    assert.ok(html.includes('step-line'), 'timeline connector');
    assert.ok(html.includes('Input &amp; Output'), 'io heading');
    assert.ok(html.includes('context.Context'), 'param type');
    assert.ok(html.includes('Good to Know'));
    assert.ok(html.includes('tone-warn'), 'edge case warning tone');
    assert.ok(html.includes('Usage Example'));
    assert.ok(html.includes('tok-func'), 'syntax highlighting applied');
    assert.ok(html.includes('data-copy='), 'copy button present');
    // Unprovided sections must not render.
    assert.ok(!html.includes('Error Handling'));
    assert.ok(!html.includes('Performance'));
  });

  it('never emits unescaped code into markup', () => {
    const hostile = parseStructuredExplanation(
      'OVERVIEW: <img src=x onerror=alert(1)>\nSTEP 1: <script>alert(2)</script>\nBad line.',
    );
    const html = contentHtml(baseState({ explanation: hostile }), {
      ...PANEL_LABELS.en,
      entityFallback: 'Code Block',
      typeFallback: 'Selection',
    });
    assert.ok(!html.includes('<script>alert(2)'), 'script tag not escaped');
    assert.ok(!html.includes('<img src=x'), 'img tag not escaped');
  });

  it('keeps code LTR-isolated in RTL locales and RTL prose outside code', () => {
    const fa = contentHtml(baseState({ language: 'fa', explanation: ex, previewBlock: '// test', activeTab: 'preview' }), { ...PANEL_LABELS.fa });
    assert.ok(fa.includes('<figure class="code diff" dir="ltr">'), 'preview tab renders the LTR diff figure');
    const faHtml = panelHtml({ language: 'fa', depth: 'advanced', meta: {} }, ASSETS, NONCE);
    assert.ok(faHtml.includes('unicode-bidi: isolate'), 'bidi isolation CSS present');
    assert.ok(faHtml.includes('direction: ltr'), 'code direction CSS present');
    assert.ok(faHtml.includes('dir="rtl"'), 'panel chrome stays RTL for fa');

    const stepHtml = contentHtml(baseState({ language: 'fa', explanation: ex }), { ...PANEL_LABELS.fa });
    assert.ok(stepHtml.includes('<figure class="code" dir="ltr">'), 'step snippet container forced LTR');
    assert.ok(stepHtml.includes('<code class="term"'), 'inline terms rendered as code');
    assert.ok(stepHtml.includes('dir="rtl"') === false, 'content markup itself carries no global rtl');

    const previewFa = contentHtml(
      baseState({ language: 'fa', activeTab: 'preview', previewBlock: '// کامنت', anchorLine: 'func x() {}' }),
      { ...PANEL_LABELS.fa, previewNote: 'note', previewAnchor: 'anchor', copySnippet: 'copy', emptyMessage: 'empty' },
    );
    assert.ok(previewFa.includes('<figure class="code diff" dir="ltr">'), 'comment preview diff forced LTR');
    assert.ok(previewFa.includes('class="pv-anchor-line" dir="ltr"'), 'anchor line LTR');
  });

  it('shows initial / skeleton / error / empty / preview states', () => {
    const labels = { ...PANEL_LABELS.en, initialMessage: 'Ready.', emptyMessage: 'Nothing here.' };
    assert.ok(contentHtml(baseState({ phase: 'initial' }), labels).includes('Ready.'));
    assert.ok(contentHtml(baseState({ phase: 'generating' }), labels).includes('skeleton'));
    const err = contentHtml(baseState({ phase: 'error', errorMessage: 'boom' }), labels);
    assert.ok(err.includes('boom') && err.includes('Retry'));
    const empty = contentHtml(baseState({ phase: 'ready', explanation: emptyExplanation() }), labels);
    assert.ok(empty.includes('Nothing here.'));
    const preview = contentHtml(
      baseState({ activeTab: 'preview', previewBlock: '// ⚡ Explainix — Method getUser\n// OVERVIEW: Fetches a user.', anchorLine: 'func GetUser() {' }),
      { ...labels, previewNote: 'note', previewAnchor: 'anchor', copySnippet: 'copy', emptyMessage: 'empty' },
    );
    assert.ok(preview.includes('diff-gutter'));
    assert.ok(preview.includes('func GetUser() {'));
  });
});

describe('esc helper', () => {
  it('escapes html special characters', () => {
    assert.equal(esc('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  });
});
