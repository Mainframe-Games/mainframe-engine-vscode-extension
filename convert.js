// Turns an RmlUi document (RML + RCSS) into browser HTML/CSS. Approximate by design:
// it maps the common RCSS differences, not the whole RmlUi feature set.
const fs = require('fs');
const path = require('path');

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

// RmlUi has no user-agent stylesheet: every element starts inline, unstyled, white 12px text,
// and it never fakes bold/italic for a font that lacks them.
// RCSS borders have no style keyword ("border: 2dp red"), so default every border to solid.
// :where() keeps specificity at 0 so the document's own RCSS always wins.
const RESET = `
:where(html){background:#1e1e1e;}
:where(body, body *){all:unset;display:inline;border:0 solid black;font-synthesis:none;}
:where(body){display:block;position:relative;min-height:100%;color:#fff;font-family:sans-serif;font-size:12px;}
:where(title, head, style, script, template){display:none;}
`;

const attr = (tag, name) => (tag.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i')) || [])[2];

/**
 * @param {string} rml document text
 * @param {{docPath:string, rootDir:string, readFile:(f:string)=>string, toUri:(f:string)=>string, cspSource:string,
 *   exists?:(f:string)=>boolean, fonts?:{family:string,weight:number,style:string,file:string}[],
 *   viewport?:{width:number,height:number}, nonce?:string}} o
 */
function convertRml(rml, o) {
  const docDir = path.dirname(o.docPath);
  const exists = o.exists || fs.existsSync;

  // RmlUi resolves "/x" against the app's asset root (e.g. the folder holding Assets/), which is
  // usually an ancestor of the document: take the nearest ancestor where the file exists.
  const toPath = (p, baseDir) => {
    if (!p.startsWith('/')) return path.resolve(baseDir, p);
    for (let d = docDir; ; d = path.dirname(d)) {
      if (exists(path.join(d, p))) return path.join(d, p);
      if (d === path.dirname(d)) return path.join(o.rootDir, p);
    }
  };
  const resolver = (baseDir) => (p) => (/^(data:|https?:|vscode-|file:)/i.test(p) ? p : o.toUri(toPath(p, baseDir)));
  const docResolve = resolver(docDir);

  let html = rml
    .replace(/<\?xml[^>]*\?>/g, '')
    .replace(/<\/?rml\b[^>]*>/gi, '')
    // XML self-closing tags mean nothing to the HTML parser; expand them.
    .replace(/<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)\s*\/>/g,
      (_, tag, attrs) => (VOID.has(tag.toLowerCase()) ? `<${tag}${attrs}>` : `<${tag}${attrs}></${tag}>`))
    // Inline <style> blocks first, so the RCSS files inlined below are not converted twice.
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, a, css, b) => a + convertRcss(css, docResolve) + b)
    .replace(/(\sstyle\s*=\s*)(["'])(.*?)\2/gi, (_, a, q, css) => `${a}${q}${convertRcss(css, docResolve)}${q}`)
    .replace(/(<img\b[^>]*?\ssrc\s*=\s*)(["'])(.*?)\2/gi, (_, a, q, p) => `${a}${q}${docResolve(p)}${q}`)
    .replace(/<link\b[^>]*>/gi, (tag) => {
      const href = attr(tag, 'href');
      const type = attr(tag, 'type') || '';
      if (!href || !/css/i.test(type)) return ''; // shortcut: text/template links are dropped, templates not applied
      const file = toPath(href, docDir);
      let css;
      try { css = o.readFile(file); } catch { return `<!-- RML preview: could not read ${href} -->`; }
      return `<style>${convertRcss(css, resolver(path.dirname(file)))}</style>`;
    });

  const src = o.cspSource;
  const fontFaces = (o.fonts || [])
    .map((f) => `@font-face{font-family:"${f.family}";font-weight:${f.weight};font-style:${f.style};src:url("${o.toUri(f.file)}");}`)
    .join('');
  let prelude = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${src} data: https:; style-src ${src} 'unsafe-inline'; font-src ${src} data:;${o.nonce ? ` script-src 'nonce-${o.nonce}';` : ''}"><style>${fontFaces}${RESET}</style>`;
  if (o.viewport && o.nonce) {
    // Lay out at the game's resolution, then scale the whole page down to fit the pane.
    const { width: w, height: h } = o.viewport;
    prelude += `<style>html{width:${w}px;height:${h}px;transform-origin:0 0;overflow:hidden;box-shadow:0 0 0 2px #444;}</style>`
      + `<script nonce="${o.nonce}">const r=document.documentElement,f=()=>r.style.transform='scale('+Math.min(innerWidth/${w},innerHeight/${h})+')';addEventListener('resize',f);f();</script>`;
  }
  html = /<head\b[^>]*>/i.test(html)
    ? html.replace(/<head\b[^>]*>/i, (m) => m + prelude)
    : `<head>${prelude}</head>${html}`;
  return `<!DOCTYPE html><html>${html}</html>`;
}

function convertRcss(css, resolve) {
  return css
    .replace(/(\d*\.?\d+)dp\b/g, '$1px')
    // RCSS border shorthands omit the style; in CSS that means "none".
    .replace(/(\bborder(?:-top|-right|-bottom|-left)?\s*:\s*)([^;}"']+)/gi,
      (m, prop, v) => (/\b(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset)\b/i.test(v) ? m : `${prop}${v.trim()} solid`))
    // RmlUi tween names ("cubic-in-out") are invalid CSS and would drop the whole animation.
    .replace(/\b(?:back|bounce|circular|cubic|elastic|exponential|quadratic|quartic|quintic|sine)-(in-out|in|out)\b/gi, 'ease-$1')
    .replace(/decorator\s*:\s*image\(\s*([^\s)]+)[^)]*\)/gi,
      'background-image:url($1);background-size:100% 100%;background-repeat:no-repeat')
    .replace(/decorator\s*:\s*(horizontal|vertical)-gradient\(\s*(\S+)\s+([^\s)]+)\s*\)/gi,
      (_, dir, a, b) => `background-image:linear-gradient(${dir === 'horizontal' ? 'to right' : 'to bottom'},${a},${b})`)
    .replace(/decorator\s*:\s*((?:repeating-)?(?:linear|radial|conic)-gradient\()/gi, 'background-image:$1')
    // RmlUi rgba() alpha is 0-255; CSS wants 0-1.
    .replace(/rgba\(\s*([^,()]+),\s*([^,()]+),\s*([^,()]+),\s*([\d.]+)\s*\)/gi,
      (m, r, g, b, a) => (+a > 1 ? `rgba(${r},${g},${b},${(+a / 255).toFixed(3)})` : m))
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_, q, p) => `url("${resolve(p.trim())}")`);
}

module.exports = { convertRml, convertRcss };
