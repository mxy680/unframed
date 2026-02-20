/**
 * Minimal HTML rewriter — mirrors the NoCodeXport approach.
 *
 * 1. Regex-remove Framer badge & editor bar HTML
 * 2. Rewrite internal href/action links to local filenames
 * 3. Inject defensive CSS to hide any late-appearing Framer UI
 * 4. Inject MutationObserver script to remove late-injected badge nodes
 */
export function rewriteHtml(html, siteOrigin, pathToFilename) {
  // --- 1. Remove Framer badge/editor artifacts ---
  html = html
    // Badge container by id
    .replace(
      /<div[^>]*\bid=("|')__framer-badge-container\1[^>]*>[\s\S]*?<\/div>/g,
      ''
    )
    // Any element with __framer-badge class
    .replace(
      /<[^>]*class=("|')[^"']*__framer-badge[^"']*\1[^>]*>[\s\S]*?<\/[a-zA-Z0-9:-]+>/g,
      ''
    )
    // Self-closing badge nodes
    .replace(/<[^>]*class=("|')[^"']*__framer-badge[^"']*\1[^>]*\/>/g, '')
    // Editor bar container
    .replace(
      /<div[^>]*\bid=("|')__framer-editorbar-container\1[^>]*>[\s\S]*?<\/div>/g,
      ''
    )
    // Editor bar button
    .replace(
      /<button[^>]*id=("|')__framer-editorbar-button\1[^>]*>[\s\S]*?<\/button>/g,
      ''
    )
    // Editor bar label
    .replace(
      /<span[^>]*id=("|')__framer-editorbar-label\1[^>]*>[\s\S]*?<\/span>/g,
      ''
    )
    // Any remaining editorbar elements
    .replace(
      /<[^>]*id=("|')__framer-editorbar[^"']*\1[^>]*>[\s\S]*?<\/[a-zA-Z0-9:-]+>/g,
      ''
    )
    // Editorbar iframes
    .replace(
      /<iframe[^>]*id=("|')__framer-editorbar\1[\s\S]*?<\/iframe>/g,
      ''
    )
    .replace(/<iframe[^>]*id=("|')__framer-editorbar\1[^>]*\/>/g, '');

  // --- 2. Rewrite internal links ---
  const originEscaped = siteOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Absolute same-origin href
  const absHrefRe = new RegExp(
    `href=("|')(${originEscaped})(/[^"']*)(\\1)`,
    'g'
  );
  html = html.replace(absHrefRe, (_m, q, _o, path, q2) => {
    const file = rewritePath(path, siteOrigin, pathToFilename);
    return file ? `href=${q}${file}${q2}` : _m;
  });

  // Absolute same-origin action
  const absActionRe = new RegExp(
    `action=("|')(${originEscaped})(/[^"']*)(\\1)`,
    'g'
  );
  html = html.replace(absActionRe, (_m, q, _o, path, q2) => {
    const file = rewritePath(path, siteOrigin, pathToFilename);
    return file ? `action=${q}${file}${q2}` : _m;
  });

  // Relative href starting with /
  html = html.replace(/href=("|')(\/[^"']*?)(\1)/g, (_m, q, path, q2) => {
    const file = rewritePath(path, siteOrigin, pathToFilename);
    return file ? `href=${q}${file}${q2}` : _m;
  });

  // Relative action starting with /
  html = html.replace(/action=("|')(\/[^"']*?)(\1)/g, (_m, q, path, q2) => {
    const file = rewritePath(path, siteOrigin, pathToFilename);
    return file ? `action=${q}${file}${q2}` : _m;
  });

  // --- 3. Inject defensive CSS ---
  const hideCss =
    '<style data-export="framer-hide">' +
    'a.__framer-badge, .__framer-badge, #__framer-badge-container, ' +
    'div#__framer-badge-container, [data-framer-name="Badge"], ' +
    '[data-framer-appear-id][class*="__framer-badge"], ' +
    '[class*="__framer-badge"], div[id^="__framer-badge"], ' +
    'div[class^="framer-"][class*="__framer-badge"], ' +
    '#__framer-editorbar-container, #__framer-editorbar-button, ' +
    '#__framer-editorbar-label, [id^="__framer-editorbar"], ' +
    'div[id^="__framer-editorbar"] ' +
    '{ display: none !important; pointer-events: none !important; visibility: hidden !important; }' +
    '</style>';

  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<\/head>/i, hideCss + '</head>');
  } else {
    html = hideCss + html;
  }

  // --- 4. Inject runtime remover for late-inserted badge nodes ---
  const removerScript =
    '<script data-export="framer-hide">' +
    '(function(){' +
    'function rm(){try{' +
    'var sel=["a.__framer-badge",".__framer-badge","#__framer-badge-container",' +
    '"div#__framer-badge-container","[data-framer-name=\\"Badge\\"]",' +
    '"[data-framer-appear-id][class*=\\"__framer-badge\\"]",' +
    '"[class*=\\"__framer-badge\\"]","div[id^=\\"__framer-badge\\"]",' +
    '"div[class^=\\"framer-\\"][class*=\\"__framer-badge\\"]",' +
    '"#__framer-editorbar-container","#__framer-editorbar-button",' +
    '"#__framer-editorbar-label","[id^=\\"__framer-editorbar\\"]",' +
    '"div[id^=\\"__framer-editorbar\\"]"];' +
    'document.querySelectorAll(sel.join(",")).forEach(function(n){try{n.remove();}catch(_){}});' +
    '}catch(e){}}' +
    'rm();' +
    'var mo=new MutationObserver(function(){rm();});' +
    'try{mo.observe(document.documentElement||document.body,{childList:true,subtree:true});}catch(_){}' +
    'window.addEventListener("load",rm);' +
    '})();' +
    '</script>';

  if (/<body[^>]*>/i.test(html)) {
    html = html.replace(/<\/body>/i, removerScript + '</body>');
  } else {
    html = html + removerScript;
  }

  return html;
}

function rewritePath(path, origin, pathToFilename) {
  try {
    const u = new URL(path, origin);
    if (u.origin !== origin) return null;
    const file = pathToFilename.get(u.pathname);
    if (file) return file;
    // Try without trailing slash
    const stripped = u.pathname.replace(/\/$/, '');
    return pathToFilename.get(stripped) || null;
  } catch {
    return null;
  }
}
