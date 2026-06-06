(() => {
  const VERSION = '1.0.0';

  if (window.__studifyIconReferenceProbe && window.__studifyIconReferenceProbe.version === VERSION) {
    return window.__studifyIconReferenceProbe.status();
  }

  const nowIso = () => new Date().toISOString();

  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) {
      return false;
    }
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 1 || rect.height < 1) {
      return false;
    }
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    return !(style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0'));
  };

  const boxOf = (node) => {
    if (!node || !node.getBoundingClientRect) {
      return null;
    }
    const rect = node.getBoundingClientRect();
    return {
      x: Math.round(rect.x * 100) / 100,
      y: Math.round(rect.y * 100) / 100,
      width: Math.round(rect.width * 100) / 100,
      height: Math.round(rect.height * 100) / 100,
      top: Math.round(rect.top * 100) / 100,
      left: Math.round(rect.left * 100) / 100,
      right: Math.round(rect.right * 100) / 100,
      bottom: Math.round(rect.bottom * 100) / 100
    };
  };

  const textOf = (node) => String(node?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240);

  const attrMap = (node) => {
    const attrs = {};
    if (!node || !node.attributes) {
      return attrs;
    }
    for (const attr of Array.from(node.attributes)) {
      if (/^(class|style)$/i.test(attr.name)) {
        attrs[attr.name] = String(attr.value || '').slice(0, 500);
      }
      else if (/^(aria-|data-|role$|title$|href$|src$|alt$|id$|name$)/i.test(attr.name)) {
        attrs[attr.name] = String(attr.value || '').slice(0, 500);
      }
    }
    return attrs;
  };

  const cssUrls = (value) => {
    const urls = [];
    const text = String(value || '');
    const regex = /url\((['"]?)(.*?)\1\)/g;
    let match;
    while ((match = regex.exec(text))) {
      if (match[2]) {
        urls.push(match[2]);
      }
    }
    return urls;
  };

  const computedIconRefs = (node) => {
    const refs = [];
    if (!node || !window.getComputedStyle) {
      return refs;
    }
    const style = window.getComputedStyle(node);
    const before = window.getComputedStyle(node, '::before');
    const after = window.getComputedStyle(node, '::after');
    const props = [
      'backgroundImage',
      'maskImage',
      'webkitMaskImage',
      'borderImageSource',
      'listStyleImage',
      'content'
    ];
    for (const source of [
      { name: 'self', style },
      { name: 'before', style: before },
      { name: 'after', style: after }
    ]) {
      for (const prop of props) {
        const value = source.style && source.style[prop];
        const urls = cssUrls(value);
        if (urls.length) {
          refs.push({ source: source.name, property: prop, value, urls });
        }
        else if (prop === 'content' && value && value !== 'none' && value !== 'normal') {
          refs.push({ source: source.name, property: prop, value });
        }
      }
    }
    return refs;
  };

  const selectorFor = (node) => {
    if (!node || node.nodeType !== 1) {
      return '';
    }
    if (node.id) {
      return `#${CSS.escape(node.id)}`;
    }
    const parts = [];
    let current = node;
    while (current && current.nodeType === 1 && current !== document.body && parts.length < 6) {
      const tag = current.tagName.toLowerCase();
      const testid = current.getAttribute('data-testid') || current.getAttribute('data-studify-testid');
      const aria = current.getAttribute('aria-label');
      const role = current.getAttribute('role');
      let part = tag;
      if (testid) {
        part += `[data-testid="${CSS.escape(testid)}"]`;
      }
      else if (aria) {
        part += `[aria-label="${CSS.escape(aria)}"]`;
      }
      else if (role) {
        part += `[role="${CSS.escape(role)}"]`;
      }
      else {
        const parent = current.parentElement;
        if (parent) {
          const sameTag = Array.from(parent.children).filter((child) => child.tagName === current.tagName);
          if (sameTag.length > 1) {
            part += `:nth-of-type(${sameTag.indexOf(current) + 1})`;
          }
        }
      }
      parts.unshift(part);
      current = current.parentElement;
    }
    return parts.join(' > ');
  };

  const nearestInteresting = (node) => {
    const matches = [
      'button',
      'a[href]',
      '[role="button"]',
      '[data-testid]',
      '[aria-label]',
      'svg',
      'img',
      '[style*="background"]'
    ];
    let current = node;
    while (current && current !== document.body) {
      if (current.matches && matches.some((selector) => {
        try {
          return current.matches(selector);
        }
        catch {
          return false;
        }
      })) {
        return current;
      }
      current = current.parentElement;
    }
    return node;
  };

  const svgData = (root) => {
    const svgs = [];
    for (const svg of Array.from(root.querySelectorAll ? root.querySelectorAll('svg') : [])) {
      if (!visible(svg)) {
        continue;
      }
      svgs.push({
        selector: selectorFor(svg),
        box: boxOf(svg),
        attributes: attrMap(svg),
        viewBox: svg.getAttribute('viewBox') || '',
        paths: Array.from(svg.querySelectorAll('path')).map((path) => ({
          d: path.getAttribute('d') || '',
          fill: path.getAttribute('fill') || '',
          stroke: path.getAttribute('stroke') || '',
          attributes: attrMap(path)
        })),
        outerHTML: svg.outerHTML.slice(0, 4000)
      });
    }
    if (root.matches && root.matches('svg') && visible(root)) {
      svgs.unshift({
        selector: selectorFor(root),
        box: boxOf(root),
        attributes: attrMap(root),
        viewBox: root.getAttribute('viewBox') || '',
        paths: Array.from(root.querySelectorAll('path')).map((path) => ({
          d: path.getAttribute('d') || '',
          fill: path.getAttribute('fill') || '',
          stroke: path.getAttribute('stroke') || '',
          attributes: attrMap(path)
        })),
        outerHTML: root.outerHTML.slice(0, 4000)
      });
    }
    return svgs.slice(0, 20);
  };

  const imageData = (root) => {
    const images = [];
    const nodes = [];
    if (root.matches && root.matches('img')) {
      nodes.push(root);
    }
    if (root.querySelectorAll) {
      nodes.push(...Array.from(root.querySelectorAll('img')));
    }
    for (const img of nodes) {
      if (!visible(img)) {
        continue;
      }
      images.push({
        selector: selectorFor(img),
        box: boxOf(img),
        src: img.currentSrc || img.src || img.getAttribute('src') || '',
        srcset: img.getAttribute('srcset') || '',
        alt: img.getAttribute('alt') || '',
        naturalWidth: img.naturalWidth || 0,
        naturalHeight: img.naturalHeight || 0,
        attributes: attrMap(img)
      });
    }
    return images.slice(0, 20);
  };

  const ancestorTrail = (node) => {
    const trail = [];
    let current = node;
    while (current && current !== document.body && trail.length < 8) {
      trail.push({
        tag: current.tagName ? current.tagName.toLowerCase() : '',
        selector: selectorFor(current),
        box: boxOf(current),
        text: textOf(current),
        attributes: attrMap(current),
        cssRefs: computedIconRefs(current)
      });
      current = current.parentElement;
    }
    return trail;
  };

  let shouldStop = false;

  const capture = (event) => {
    const rawTarget = event.target;
    const target = nearestInteresting(rawTarget);
    const root = target.closest && target.closest('button, a[href], [role="button"], [data-testid], [aria-label]') || target;
    const record = {
      id: `icon-click-${records.length + 1}`,
      at: nowIso(),
      eventType: event.type,
      pointer: {
        clientX: Math.round(event.clientX * 100) / 100,
        clientY: Math.round(event.clientY * 100) / 100,
        button: event.button,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        metaKey: event.metaKey
      },
      target: {
        selector: selectorFor(target),
        box: boxOf(target),
        tag: target.tagName ? target.tagName.toLowerCase() : '',
        text: textOf(target),
        attributes: attrMap(target),
        cssRefs: computedIconRefs(target)
      },
      owner: {
        selector: selectorFor(root),
        box: boxOf(root),
        tag: root.tagName ? root.tagName.toLowerCase() : '',
        text: textOf(root),
        attributes: attrMap(root),
        cssRefs: computedIconRefs(root)
      },
      svgs: svgData(root),
      images: imageData(root),
      links: Array.from(root.querySelectorAll ? root.querySelectorAll('a[href]') : []).slice(0, 20).map((link) => ({
        selector: selectorFor(link),
        href: link.href || link.getAttribute('href') || '',
        text: textOf(link),
        attributes: attrMap(link)
      })),
      ancestors: ancestorTrail(target),
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio || 1,
        url: window.location.href,
        title: document.title
      }
    };
    records.push(record);
    window.dispatchEvent(new CustomEvent('studify-icon-reference-captured', { detail: record }));
  };

  const stopShortcut = (event) => {
    if (event.ctrlKey && !event.shiftKey && !event.altKey && String(event.key || '').toLowerCase() === 'k') {
      shouldStop = true;
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const records = [];
  document.addEventListener('click', capture, true);
  document.addEventListener('keydown', stopShortcut, true);

  window.__studifyIconReferenceProbe = {
    version: VERSION,
    records,
    status() {
      return {
        success: true,
        version: VERSION,
        active: true,
        shouldStop,
        recordCount: records.length,
        installedAt
      };
    },
    export() {
      return {
        success: true,
        version: VERSION,
        exportedAt: nowIso(),
        shouldStop,
        count: records.length,
        records
      };
    },
    clear() {
      records.splice(0, records.length);
      return this.status();
    },
    stop() {
      document.removeEventListener('click', capture, true);
      document.removeEventListener('keydown', stopShortcut, true);
      return {
        success: true,
        version: VERSION,
        active: false,
        recordCount: records.length
      };
    }
  };

  const installedAt = nowIso();
  return window.__studifyIconReferenceProbe.status();
})();
