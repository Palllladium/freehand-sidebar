import { localImagePath } from './local-image';
import MarkdownIt from 'markdown-it';
import katex from '@vscode/markdown-it-katex';
import hljs from 'highlight.js/lib/core';
import python from 'highlight.js/lib/languages/python';
import bash from 'highlight.js/lib/languages/bash';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import json from 'highlight.js/lib/languages/json';
import cpp from 'highlight.js/lib/languages/cpp';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import powershell from 'highlight.js/lib/languages/powershell';
import diff from 'highlight.js/lib/languages/diff';

for (const [name, grammar] of Object.entries({ python, bash, javascript, typescript, json, cpp, rust, sql, powershell, diff }))
  hljs.registerLanguage(name, grammar);

export const markdown = new MarkdownIt({
  html: false, breaks: true,
  highlight(code, language) {
    if (!language || code.length > 50000 || !hljs.getLanguage(language)) return '';
    return hljs.highlight(code, { language, ignoreIllegals: true }).value;
  },
});
markdown.renderer.rules.image = (tokens, index) => {
  const token = tokens[index];
  const src = String(token.attrGet('src') ?? '');
  const alt = markdown.utils.escapeHtml(token.content || 'Image');
  if (!localImagePath(src)) return alt;
  return `<span class="inline-image" data-file="${markdown.utils.escapeHtml(src)}" data-label="${alt}">${alt}</span>`;
};
// Never turn model-authored command or editor URIs into navigable links.
const allowedLink = markdown.validateLink;
markdown.validateLink = href => !/^(?:command|vscode(?:-insiders)?):/i.test(href.trim()) && allowedLink(href);

// Native MathML keeps the webview offline and requires no inline styles or font downloads.
markdown.use(katex, {
  output: 'mathml', enableFencedBlocks: true, throwOnError: false,
  trust: false, maxExpand: 500, maxSize: 20,
});

// Inline display formulas already have a paragraph parent.
const displayMath = markdown.renderer.rules.math_inline_block!;
markdown.renderer.rules.math_inline_block = (...args) =>
  displayMath(...args).replace(/^<p /, '<span ').replace(/<\/p>\s*$/, '</span>');

// Keep table alignment under the webview's strict style policy.
for (const rule of ['th_open', 'td_open']) {
  markdown.renderer.rules[rule] = (tokens, index, options, _env, renderer) => {
    const token = tokens[index];
    const alignment = token.attrGet('style')?.toString().match(/^text-align:(left|center|right)$/);
    if (alignment) {
      token.attrs = token.attrs?.filter(([name]) => name !== 'style') ?? null;
      token.attrSet('class', `align-${alignment[1]}`);
    }
    return renderer.renderToken(tokens, index, options);
  };
}
markdown.renderer.rules.table_open = () => '<div class="table-wrap" tabindex="0"><table>';
markdown.renderer.rules.table_close = () => '</table></div>\n';

// Recognize TeX delimiters before Markdown consumes the backslashes as escapes.
markdown.inline.ruler.before('escape', 'tex_delimiters', (state, silent) => {
  const start = state.pos;
  if (state.src[start] !== '\\') return false;
  const opener = state.src[start + 1];
  if (opener !== '(' && opener !== '[') return false;
  const end = state.src.indexOf(opener === '(' ? '\\)' : '\\]', start + 2);
  if (end < 0 || end + 2 > state.posMax) return false;
  if (!silent) {
    const token = state.push(opener === '(' ? 'math_inline' : 'math_inline_block', 'math', 0);
    token.content = state.src.slice(start + 2, end);
  }
  state.pos = end + 2;
  return true;
});

// A standalone "=" in display TeX would otherwise become a Setext heading.
markdown.block.ruler.before('lheading', 'tex_display', (state, start, end, silent) => {
  const line = (n: number) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]).trimEnd();
  if (state.sCount[start] - state.blkIndent >= 4 || line(start) !== '\\[') return false;
  let last = start + 1;
  for (; last < end; last++) {
    if (state.sCount[last] < state.blkIndent && !state.isEmpty(last)) return false;
    const value = line(last);
    if (value === '\\]') break;
    if (value === '\\[' || /^(?:~{3,}|`{3,})/.test(value)) return false;
  }
  if (last >= end) return false;
  if (!silent) {
    const token = state.push('math_block', 'math', 0);
    token.map = [start, last + 1];
    token.content = state.getLines(start + 1, last, state.blkIndent, false);
    state.line = last + 1;
  }
  return true;
}, { alt: ['paragraph'] });

// Decorate only unambiguous plain-text tokens. No actions, links or HTML from model text.
markdown.core.ruler.after('inline', 'report', state => {
  let column = 0;
  const priorities = new Set<number>();
  state.tokens.forEach((token, index, tokens) => {
    const next = tokens[index + 1];
    if (token.type === 'table_open') priorities.clear();
    if (token.type === 'tr_open') column = 0;
    if (token.type === 'th_open' || token.type === 'td_open') {
      const value = next?.content.trim();
      if (next?.children?.length === 1 && next.children[0].type === 'text') {
        if (token.type === 'th_open' && /^(priority|приоритет)$/i.test(value)) priorities.add(column);
        if (token.type === 'td_open') {
          if (priorities.has(column) && /^P[012]$/.test(value)) token.attrSet('data-priority', value);
          if (!token.attrGet('style') && /^[-+]?\d+([.,]\d+)?%?$/.test(value)) token.attrSet('class', 'align-right');
        }
      }
      column++;
    }
    if (token.type === 'blockquote_open' && /^\[!(?:WARNING|CAUTION|IMPORTANT)\](?:\s|$)/i.test(tokens[index + 2]?.content))
      token.attrSet('class', 'alert');
    if (token.type === 'heading_open' && /^(?:risks?|риски|warning|предупреждение):?$/i.test(next.content.trim()))
      token.attrSet('class', 'alert');
  });
});
