/**
 * Builds the static shell of the Code Explanation webview: CSP, design-token
 * CSS (IDE theme variables with a dark fallback palette), chrome markup
 * (header / configuration toolbar / tabs / content / sticky footer) and the
 * bootstrap payload consumed by the webview bundle.
 */
import type { CommentLanguage } from '../../types';
import type { EntityMeta } from '../../explanation/types';
import { icon } from './render';

export interface PanelBootstrap {
  language: CommentLanguage;
  depth: string;
  meta: EntityMeta;
}

export interface PanelAssets {
  /** Webview URI of the bundled script. */
  script: string;
  /** Webview URI of the Explainix logo. */
  logo: string;
  /** CSP source covering the extension's own resources. */
  cspSource: string;
}

export function panelHtml(boot: PanelBootstrap, assets: PanelAssets, nonce: string): string {
  const dir = boot.language === 'fa' ? 'rtl' : 'ltr';
  const bootJson = JSON.stringify(boot).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="${boot.language}" dir="${dir}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${assets.cspSource}; script-src 'nonce-${nonce}';">
<style>
:root{
  --bg: var(--vscode-sideBar-background, #141414);
  --surface: var(--vscode-editorWidget-background, #1C1C1C);
  --elevated: var(--vscode-editorHoverWidget-background, #222222);
  --code-bg: var(--vscode-textCodeBlock-background, #101010);
  --border: var(--vscode-panel-border, #303030);
  --fg: var(--vscode-foreground, #E4E4E7);
  --fg2: var(--vscode-descriptionForeground, #A1A1AA);
  --muted: #8A8A93;
  --accent: var(--vscode-focusBorder, #007ACC);
  --btn-bg: var(--vscode-button-background, #007ACC);
  --btn-hover: var(--vscode-button-hoverBackground, #0268B4);
  --btn-fg: var(--vscode-button-foreground, #FFFFFF);
  --btn2-bg: var(--vscode-button-secondaryBackground, #2E2E2E);
  --btn2-hover: var(--vscode-button-secondaryHoverBackground, #3A3A3A);
  --btn2-fg: var(--vscode-button-secondaryForeground, #E4E4E7);
  --info: var(--vscode-editorInfo-foreground, #60A5FA);
  --ok: var(--vscode-testing-iconPassed, #4ADE80);
  --warn: var(--vscode-editorWarning-foreground, #FBBF24);
  --err: var(--vscode-editorError-foreground, #F87171);
  --tech: var(--vscode-symbol-keyword, #A78BFA);
  --mono: var(--vscode-editor-font-family, "JetBrains Mono", Menlo, Consolas, monospace);
  --sans: var(--vscode-font-family, system-ui, -apple-system, sans-serif);
  --r-sm: 4px; --r-md: 6px;
  --t: 140ms ease;
}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--sans);font-size:13px;line-height:1.55;-webkit-font-smoothing:antialiased}
[hidden]{display:none !important}
.icon{flex:0 0 auto}

/* ---------- Bidirectional isolation ----------
   Code content is always LTR regardless of the panel language (fa/ar/he):
   the surrounding UI keeps the document direction, code does not. */
pre,
code,
.code-pre,
.diff-line,
.diff-text,
.diff-gutter,
.pv-anchor-line,
.term{
    direction: ltr;
    text-align: left;
    unicode-bidi: isolate;
}
pre,
.code-pre{
    white-space: pre;
    overflow-x: auto;
}

/* ---------- Frame ---------- */
.panel{display:flex;flex-direction:column;height:100vh;container-type:inline-size;container-name:panel}
.hdr{display:flex;align-items:center;gap:9px;padding:9px 12px 7px;flex:0 0 auto}
.hdr-logo{display:block;border-radius:4px;flex:0 0 auto}
.hdr-title{font-size:16px;font-weight:600;margin:0;letter-spacing:.01em}
.hdr-spacer{flex:1 1 auto}

/* ---------- Configuration toolbar ---------- */
.toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:0 12px 8px;flex:0 0 auto}
.ctl{display:inline-flex;align-items:center;gap:6px;background:var(--surface);border:1px solid var(--border);border-radius:var(--r-sm);padding-inline:8px 6px;min-height:26px;transition:border-color var(--t)}
.ctl:hover{background:var(--elevated)}
.ctl:focus-within{border-color:var(--accent)}
.ctl-icon{display:flex;color:var(--fg2)}
.ctl select{appearance:none;-webkit-appearance:none;background:transparent;color:var(--fg);border:0;font:inherit;font-size:12px;padding:3px 2px;cursor:pointer;max-width:180px;border-radius:3px}
.ctl select:focus-visible{outline:none}
.ctl-caret{display:flex;color:var(--muted);pointer-events:none}

/* ---------- Tabs ---------- */
.tabs{display:flex;gap:2px;padding:0 12px;border-bottom:1px solid var(--border);flex:0 0 auto}
.tab{appearance:none;background:transparent;border:0;border-bottom:2px solid transparent;color:var(--fg2);font:inherit;font-size:12px;font-weight:500;padding:5px 10px 6px;cursor:pointer;transition:color var(--t),border-color var(--t)}
.tab:hover:not(:disabled){color:var(--fg)}
.tab.active{color:var(--fg);border-bottom-color:var(--accent)}
.tab:disabled{opacity:.45;cursor:default}

/* ---------- Content ---------- */
.content{flex:1 1 auto;overflow-y:auto;overflow-x:hidden;padding:16px;min-height:0}
.content::-webkit-scrollbar{width:10px;height:10px}
.content::-webkit-scrollbar-thumb{background:rgba(121,121,121,.35);border-radius:5px;border:2px solid transparent;background-clip:content-box}
.content::-webkit-scrollbar-track{background:transparent}

.cols{display:block}
@container panel (min-width: 740px){
  .cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(250px, 320px);gap:24px;align-items:start}
}

/* ---------- Entity header ---------- */
.entity{display:flex;align-items:center;gap:11px;padding:11px 12px;background:var(--surface);border:1px solid var(--border);border-radius:var(--r-md);margin-bottom:16px}
.entity-icon{display:flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:var(--r-sm);background:var(--elevated);color:var(--tech)}
.entity-name{font-family:var(--mono);font-size:14px;font-weight:600;word-break:break-all}
.entity-meta{font-size:11px;color:var(--fg2);margin-top:2px}

/* ---------- Sections ---------- */
.section{margin-bottom:22px;min-width:0}
.sec-title{display:flex;align-items:center;gap:7px;font-size:14px;font-weight:600;margin:0 0 9px}
.sec-title .icon{color:var(--fg2)}
.overview{margin:0 0 9px;font-size:13.5px;max-width:70ch}
.term{font-family:var(--mono);font-size:.86em;background:var(--elevated);border:1px solid var(--border);border-radius:3px;padding:0 4px;color:var(--tech);white-space:nowrap}
.muted-p{font-size:12px;color:var(--fg2);margin:0 0 8px}

/* ---------- Concept badges ---------- */
.badges{display:flex;flex-wrap:wrap;gap:6px}
.badge{display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--fg2);background:var(--surface);border:1px solid var(--border);border-radius:999px;padding:2px 9px}
.badge .icon{color:var(--tech)}

/* ---------- Timeline ---------- */
.timeline{list-style:none;margin:0;padding:0}
.step{display:flex;gap:12px}
.step-rail{display:flex;flex-direction:column;align-items:center;flex:0 0 auto;align-self:stretch}
.step-num{width:22px;height:22px;border-radius:999px;background:var(--elevated);border:1px solid var(--border);color:var(--fg);font-size:11px;font-weight:600;display:flex;align-items:center;justify-content:center;flex:0 0 auto}
.step-line{width:1px;flex:1 1 auto;background:var(--border);margin:5px 0;min-height:10px}
.step:last-child .step-line{display:none}
.step-body{flex:1 1 auto;padding-bottom:18px;min-width:0}
.step:last-child .step-body{padding-bottom:2px}
.step-title{font-size:13px;font-weight:600;margin:1px 0 4px}
.step-desc{margin:8px 0 0;font-size:13px;max-width:70ch}
.step-details{margin-top:8px}

/* ---------- Code blocks ---------- */
.code{margin:8px 0;border:1px solid var(--border);border-radius:var(--r-md);overflow:hidden;background:var(--code-bg)}
.code-bar{display:flex;align-items:center;justify-content:space-between;gap:6px;background:var(--surface);border-bottom:1px solid var(--border);padding:3px 6px 3px 10px;min-height:27px}
.code-lang{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--fg2);font-family:var(--mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.code-pre{margin:0;padding:10px 12px;overflow-x:auto;font-family:var(--mono);font-size:13px;line-height:1.5;tab-size:4}
.code-pre::-webkit-scrollbar{height:8px}
.code-pre::-webkit-scrollbar-thumb{background:rgba(121,121,121,.35);border-radius:4px}
.code-pre code{white-space:pre;display:block}
.tok-keyword{color:var(--vscode-symbol-keyword, #A78BFA)}
.tok-string{color:var(--vscode-terminal-ansiGreen, #4ADE80)}
.tok-number{color:var(--vscode-terminal-ansiBlue, #60A5FA)}
.tok-comment{color:var(--muted);font-style:italic}
.tok-func{color:var(--vscode-symbol-function, #DCDCAA)}
.tok-type{color:var(--vscode-symbol-class, #4EC9B0)}

/* ---------- Input & Output ---------- */
.io{background:var(--surface);border:1px solid var(--border);border-radius:var(--r-md);padding:10px 12px}
.io-group + .io-group{margin-top:10px;padding-top:10px;border-top:1px solid var(--border)}
.io-sub{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--fg2);margin:0 0 7px;font-weight:600}
.io-row{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;padding:2.5px 0;min-width:0}
.io-name{font-family:var(--mono);font-size:12.5px;font-weight:600}
.io-type{font-family:var(--mono);font-size:12px;color:var(--tech)}
.io-desc{font-size:12px;color:var(--fg2);flex:1 1 140px;min-width:0}
.io-empty{color:var(--muted);font-size:12px}

/* ---------- Insight lists ---------- */
.ins-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:7px}
.ins-list li{position:relative;padding-inline-start:15px;font-size:13px}
.ins-list li::before{content:"";position:absolute;inset-inline-start:2px;top:.58em;width:4px;height:4px;border-radius:999px;background:var(--fg2)}
.ins-list.tone-info li::before{background:var(--info)}
.ins-list.tone-warn li::before{background:var(--warn)}
.section.tone-info-bg{background:rgba(96,165,250,.05);border:1px solid rgba(96,165,250,.22);border-radius:var(--r-md);padding:10px 12px}
.section.tone-warn-bg{background:rgba(251,191,36,.05);border:1px solid rgba(251,191,36,.22);border-radius:var(--r-md);padding:10px 12px}
.section.tone-info-bg .sec-title .icon,
.section.tone-warn-bg .sec-title .icon{color:inherit}
.section.tone-info-bg .sec-title .icon{color:var(--info)}
.section.tone-warn-bg .sec-title .icon{color:var(--warn)}

/* ---------- Collapsibles ---------- */
.disclose summary{cursor:pointer;list-style:none;display:flex;align-items:center;gap:6px;color:var(--fg2);font-size:12px;font-weight:500;transition:color var(--t)}
.disclose summary::-webkit-details-marker{display:none}
.disclose summary:hover{color:var(--fg)}
.disclose[open] > summary{color:var(--fg)}
.disclose summary .chev{transition:transform var(--t)}
.disclose[open] > summary .chev{transform:rotate(180deg)}
.disclose-body{padding-top:8px}
.usage > summary.as-summary{font-size:14px;font-weight:600;gap:7px}
.usage > summary.as-summary .icon:first-child{color:var(--fg2)}
.usage .disclose-body{padding-top:4px}

/* ---------- Comment preview ---------- */
.pv{display:flex;flex-direction:column;gap:10px}
.pv-note{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--fg2);background:var(--surface);border:1px solid var(--border);border-radius:var(--r-md);padding:7px 10px}
.pv-note .icon{color:var(--info)}
.diff-line{display:block;background:rgba(74,222,128,.07)}
.diff-gutter{display:inline-block;width:18px;color:var(--ok);user-select:none}
.pv-anchor{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px dashed var(--border);border-radius:var(--r-md);background:var(--code-bg)}
.pv-anchor-label{font-size:11px;color:var(--muted)}
.pv-anchor-line{font-family:var(--mono);font-size:12px;color:var(--fg2);white-space:pre;overflow-x:auto}

/* ---------- Empty / error / banner ---------- */
.empty{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:9px;padding:48px 24px;color:var(--fg2);min-height:220px}
.empty p{margin:0;font-size:13px;max-width:46ch}
.empty-icon{display:flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:999px;background:var(--surface);border:1px solid var(--border);color:var(--muted)}
.empty-icon.accent{color:var(--tech)}
.empty-icon.danger{color:var(--err)}
.err-title{font-size:14px;font-weight:600;margin:2px 0 0;color:var(--fg)}
.err-msg{max-width:420px;color:var(--fg2);font-size:12.5px}
.error-view .btn{margin-top:6px}
.banner{display:flex;align-items:center;gap:8px;border:1px solid rgba(251,191,36,.3);background:rgba(251,191,36,.07);border-radius:var(--r-md);padding:8px 10px;margin-bottom:16px;font-size:12.5px}
.banner .icon{color:var(--warn)}
.banner > span{flex:1 1 auto;min-width:0}

/* ---------- Skeleton ---------- */
.skeleton{display:flex;flex-direction:column;gap:10px}
.sk{background:var(--elevated);border-radius:var(--r-sm);animation:pulse 1.6s ease-in-out infinite}
.sk-entity{display:flex;align-items:center;gap:10px;margin-bottom:8px}
.sk-icon{width:36px;height:36px;border-radius:var(--r-md)}
.sk-line{height:12px;width:100%}
.sk-line.sm{height:9px;margin-top:6px}
.sk-block{height:64px}
.sk-block.tall{height:96px}
@keyframes pulse{50%{opacity:.45}}

/* ---------- Status ---------- */
.status{display:flex;align-items:center;gap:7px;min-width:0}
.dot{width:8px;height:8px;border-radius:999px;background:var(--muted);flex:0 0 auto}
.dot.ok{background:var(--ok)}
.dot.bad{background:var(--err)}
.dot.busy{background:var(--info)}
.dot.pulse{animation:pulse 1.4s ease-in-out infinite}
.status-text{font-size:11.5px;color:var(--fg2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tokens{font-size:11px;color:var(--muted);white-space:nowrap}

/* ---------- Footer & buttons ---------- */
.ftr{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:8px 12px;border-top:1px solid var(--border);background:var(--surface);flex:0 0 auto}
.ftr-spacer{flex:1 1 auto}
.actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;gap:6px;border:0;border-radius:var(--r-sm);padding:5px 12px;font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;transition:background var(--t),opacity var(--t),color var(--t)}
.btn.primary{background:var(--btn-bg);color:var(--btn-fg)}
.btn.primary:hover:not(:disabled){background:var(--btn-hover)}
.btn.secondary{background:var(--btn2-bg);color:var(--btn2-fg)}
.btn.secondary:hover:not(:disabled){background:var(--btn2-hover)}
.btn.ghost{background:transparent;color:var(--fg2)}
.btn.ghost:hover{background:var(--elevated);color:var(--fg)}
.btn:disabled{opacity:.45;cursor:default}
.ibtn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border:0;background:transparent;color:var(--fg2);border-radius:var(--r-sm);cursor:pointer;transition:background var(--t),color var(--t)}
.ibtn:hover{background:var(--elevated);color:var(--fg)}
.ibtn.did{color:var(--ok)}

:focus-visible{outline:1.5px solid var(--accent);outline-offset:1px}

@media (prefers-reduced-motion: reduce){
  *{animation:none !important;transition:none !important}
}
</style>
</head>
<body>
<div class="panel" id="panel" role="region">
  <header class="hdr">
    <img class="hdr-logo" src="${assets.logo}" width="19" height="19" alt="">
    <h1 class="hdr-title" id="panel-title">Code Explanation</h1>
    <span class="hdr-spacer"></span>
    <button id="btn-copy" class="ibtn" type="button" aria-label="Copy explanation" title="Copy explanation">${icon('copy', 14)}</button>
    <button id="btn-close" class="ibtn" type="button" aria-label="Close" title="Close">${icon('close', 15)}</button>
  </header>

  <div class="toolbar">
    <label class="ctl">
      <span class="ctl-icon">${icon('globe', 14)}</span>
      <select id="sel-lang" aria-label="Comment language">
        <option value="fa">Persian</option>
        <option value="en">English</option>
      </select>
      <span class="ctl-caret">${icon('chevron', 12)}</span>
    </label>
    <label class="ctl">
      <span class="ctl-icon">${icon('gauge', 14)}</span>
      <select id="sel-depth" aria-label="Explanation depth">
        <option value="beginner">Beginner</option>
        <option value="intermediate">Intermediate</option>
        <option value="advanced">Advanced</option>
        <option value="comprehensive">Comprehensive</option>
      </select>
      <span class="ctl-caret">${icon('chevron', 12)}</span>
    </label>
  </div>

  <div id="tabs" class="tabs" role="tablist" aria-label="Views">
    <button id="tab-explanation" class="tab active" role="tab" type="button" aria-selected="true">Explanation</button>
    <button id="tab-preview" class="tab" role="tab" type="button" aria-selected="false" tabindex="-1">Comment Preview</button>
  </div>

  <main id="content" class="content" role="tabpanel" aria-label="Explanation content" tabindex="0"></main>

  <footer class="ftr">
    <div class="status">
      <span id="status-dot" class="dot idle"></span>
      <span id="status-text" class="status-text">&mdash;</span>
      <span id="token-text" class="tokens"></span>
    </div>
    <span class="ftr-spacer"></span>
    <div class="actions">
      <button id="btn-stop" class="btn secondary" type="button" hidden aria-label="Stop">${icon('square', 12)}<span>Stop</span></button>
      <button id="btn-insert" class="btn primary" type="button" disabled>${icon('check', 13)}<span>Insert Comments</span></button>
      <button id="btn-regen" class="btn secondary" type="button" disabled>${icon('rotate', 12)}<span>Regenerate</span></button>
      <button id="btn-cancel" class="btn ghost" type="button"><span>Cancel</span></button>
    </div>
  </footer>
</div>
<script id="bootstrap" type="application/json">${bootJson}</script>
<script nonce="${nonce}" src="${assets.script}"></script>
</body>
</html>`;
}
