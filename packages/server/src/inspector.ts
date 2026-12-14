/**
 * The in-page design review, run inside the render page. Kept as plain
 * JavaScript source (not a compiled function) so it runs unchanged in the
 * browser. Given a frame id it returns every layer's box (relative to the
 * frame) and the problems a careful designer would catch: text cut off or
 * spilling out, layers outside the frame or their parent, text overlapping
 * text, low contrast, tiny text and click targets, broken images, missing
 * alt text and web fonts that didn't load.
 */
export const INSPECT_SOURCE = String.raw`(function (args) {
  var frameId = args.frameId;
  var host = document.querySelector('[data-host="' + frameId + '"]');
  var frame = host && host.shadowRoot && host.shadowRoot.querySelector('[data-id="' + frameId + '"]');
  if (!frame) return { boxes: {}, problems: [], fonts: [] };
  var fr = frame.getBoundingClientRect();
  var mobile = fr.width <= 480;
  var els = [frame].concat(Array.prototype.slice.call(frame.querySelectorAll('[data-id]')));
  var boxes = {};
  var problems = [];
  var reported = [];
  function idOf(el) { return el.getAttribute('data-id'); }
  function nameOf(el) { return el.getAttribute('data-name') || el.tagName.toLowerCase(); }
  function add(el, kind, severity, message) { problems.push({ id: idOf(el), name: nameOf(el), kind: kind, severity: severity, message: message }); }
  function shown(el) {
    for (var n = el; n && n !== frame.parentNode; n = n.parentElement) {
      if (n.hasAttribute && n.hasAttribute('hidden')) return false;
      var c = getComputedStyle(n);
      if (c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0') return false;
    }
    return true;
  }
  function directText(el) {
    for (var i = 0; i < el.childNodes.length; i++) {
      var n = el.childNodes[i];
      if (n.nodeType === 3 && n.textContent.trim()) return true;
    }
    return false;
  }
  function clips(c) { return c.overflowX !== 'visible' || c.overflowY !== 'visible'; }
  function underReported(el) {
    for (var p = el; p && p !== frame; p = p.parentElement) if (reported.indexOf(p) >= 0) return true;
    return false;
  }
  function clippedBy(el) {
    for (var p = el.parentElement; p && p !== frame; p = p.parentElement) if (clips(getComputedStyle(p))) return p;
    return null;
  }
  function round(n) { return Math.round(n); }

  for (var i = 0; i < els.length; i++) {
    var r = els[i].getBoundingClientRect();
    boxes[idOf(els[i])] = { x: round(r.left - fr.left), y: round(r.top - fr.top), w: round(r.width), h: round(r.height) };
  }

  var fixedHeight = frame.style.height && frame.style.height !== 'auto';
  for (var k = 1; k < els.length; k++) {
    var el = els[k];
    if (!shown(el) || underReported(el)) continue;
    var rect = el.getBoundingClientRect();
    if (!rect.width && !rect.height) continue;
    var cs = getComputedStyle(el);
    var txt = directText(el);
    if (txt && clips(cs) && cs.textOverflow !== 'ellipsis' && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) {
      add(el, 'clipped', 'error', 'text is cut off: needs ' + el.scrollWidth + '×' + el.scrollHeight + 'px, has ' + el.clientWidth + '×' + el.clientHeight + 'px');
      reported.push(el);
      continue;
    }
    if (txt && !clips(cs) && cs.display !== 'inline' && el.scrollWidth > el.clientWidth + 2) {
      add(el, 'overflow', 'error', 'text runs ' + (el.scrollWidth - el.clientWidth) + 'px past its box (a long word, or no room): let it wrap (overflow-wrap: anywhere) or give it more space');
      reported.push(el);
      continue;
    }
    var by = clippedBy(el);
    var outR = rect.right - fr.right, outL = fr.left - rect.left, outB = rect.bottom - fr.bottom;
    if (!by && (outR > 1 || outL > 1)) {
      add(el, 'outside', 'error', 'sticks out ' + round(Math.max(outR, outL)) + 'px past the frame\'s ' + (outR > 1 ? 'right' : 'left') + ' edge');
      reported.push(el);
      continue;
    }
    if (!by && fixedHeight && outB > 1) {
      add(el, 'outside', 'error', 'is cut off by the bottom of the frame (' + round(outB) + 'px below it)');
      reported.push(el);
      continue;
    }
    var parent = el.parentElement;
    if (parent && parent !== frame && cs.position !== 'absolute' && cs.position !== 'fixed') {
      var pr = parent.getBoundingClientRect();
      var spill = Math.max(rect.right - pr.right, pr.left - rect.left);
      if (spill > 2 && !clips(getComputedStyle(parent)) && cs.display !== 'inline') {
        add(el, 'overflow', 'error', 'is ' + round(spill) + 'px wider than its parent "' + nameOf(parent) + '" #' + idOf(parent));
        reported.push(el);
        continue;
      }
    }
  }

  // Text over text, measured on the text itself (a heading's box is often wider than its words).
  var texts = els.filter(function (e) { return e !== frame && shown(e) && directText(e); });
  function inkRect(el) {
    var range = document.createRange();
    range.selectNodeContents(el);
    var r = range.getBoundingClientRect();
    return r.width && r.height ? r : el.getBoundingClientRect();
  }
  var overlaps = 0;
  for (var a = 0; a < texts.length && overlaps < 6; a++) {
    var ra = inkRect(texts[a]);
    for (var b = a + 1; b < texts.length; b++) {
      if (texts[a].contains(texts[b]) || texts[b].contains(texts[a])) continue;
      var rb = inkRect(texts[b]);
      var w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      var h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w > 2 && h > 2 && w * h > 0.25 * Math.min(ra.width * ra.height, rb.width * rb.height)) {
        add(texts[a], 'overlap', 'error', 'text overlaps "' + nameOf(texts[b]) + '" #' + idOf(texts[b]));
        overlaps++;
        break;
      }
    }
  }

  // Contrast. Text over images, gradients, drawn shapes or other layers can't be measured reliably: skipped.
  function parse(c) {
    var m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[, /]+([\d.]+))?\)/.exec(c);
    return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null;
  }
  function over(top, below) {
    var a = top[3];
    return [top[0] * a + below[0] * (1 - a), top[1] * a + below[1] * (1 - a), top[2] * a + below[2] * (1 - a), 1];
  }
  function lum(c) {
    var v = [c[0], c[1], c[2]].map(function (x) { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  }
  function hex(c) { return '#' + [c[0], c[1], c[2]].map(function (x) { return ('0' + Math.round(x).toString(16)).slice(-2); }).join(''); }
  var imagey = els.filter(function (e) {
    var t = e.tagName.toLowerCase();
    var c = getComputedStyle(e);
    // Drawn shapes (vectors, boolean groups, icons) paint with SVG fills, not backgrounds.
    return shown(e) && (t === 'img' || t === 'video' || t === 'picture' || t === 'canvas' || t === 'svg' || (c.backgroundImage && c.backgroundImage !== 'none'));
  });
  function backdrop(el) {
    var layers = [];
    for (var n = el; n; n = n.parentElement) {
      var c = getComputedStyle(n);
      if (c.backgroundImage && c.backgroundImage !== 'none') return null;
      var col = parse(c.backgroundColor);
      if (col && col[3] > 0) { layers.push(col); if (col[3] >= 0.99) break; }
      if (n === frame) break;
    }
    var base = [255, 255, 255, 1];
    for (var i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  }
  var contrastIssues = 0;
  texts.forEach(function (el) {
    if (contrastIssues >= 8) return;
    var r = el.getBoundingClientRect();
    var onImage = imagey.some(function (im) {
      if (im.contains(el) || el.contains(im)) return false;
      var q = im.getBoundingClientRect();
      return Math.min(r.right, q.right) - Math.max(r.left, q.left) > 0 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 0;
    });
    if (onImage) return;
    var c = getComputedStyle(el);
    var fg = parse(c.color);
    var bg = backdrop(el);
    if (!fg || !bg) return;
    var col = over(fg, bg);
    var l1 = lum(col), l2 = lum(bg);
    var ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    var size = parseFloat(c.fontSize);
    var large = size >= 24 || (size >= 18.66 && (+c.fontWeight || 400) >= 700);
    var min = large ? 3 : 4.5;
    if (ratio < min) {
      add(el, 'contrast', 'error', 'text contrast ' + ratio.toFixed(1) + ':1 is below ' + min + ':1 (' + hex(col) + ' on ' + hex(bg) + ')');
      contrastIssues++;
    }
  });

  // Small text and small targets.
  var minText = mobile ? 12 : 11;
  texts.forEach(function (el) {
    var size = parseFloat(getComputedStyle(el).fontSize);
    if (size < minText) add(el, 'small-text', 'warning', 'text is ' + size + 'px: hard to read (use at least ' + minText + 'px)');
  });
  var minTarget = mobile ? 40 : 24;
  els.forEach(function (el) {
    var t = el.tagName.toLowerCase();
    var role = el.getAttribute('role');
    if (!(t === 'button' || t === 'a' || t === 'input' || t === 'select' || t === 'textarea' || role === 'button')) return;
    if (!shown(el)) return;
    var c = getComputedStyle(el);
    if (t === 'a' && c.display === 'inline' && el.parentElement && directText(el.parentElement)) return; // a link inside a sentence
    var r = el.getBoundingClientRect();
    if (r.width < minTarget || r.height < minTarget) add(el, 'target', 'warning', 'click/tap target is ' + round(r.width) + '×' + round(r.height) + 'px: make it at least ' + minTarget + '×' + minTarget + (mobile ? ' on a phone' : ''));
  });

  // Images.
  els.forEach(function (el) {
    if (el.tagName.toLowerCase() !== 'img' || !shown(el)) return;
    if (!el.complete || el.naturalWidth === 0) add(el, 'image', 'error', 'image didn\'t load: ' + (el.getAttribute('src') || '(no src)'));
    if (!el.hasAttribute('alt')) add(el, 'alt', 'warning', 'image has no alt text (alt="" if it\'s decorative)');
  });

  // Fonts: a family with no web font that isn't a common system font shows in a fallback.
  var SYSTEM = /^(system-ui|-apple-system|blinkmacsystemfont|ui-[\w-]+|sans-serif|serif|monospace|cursive|fantasy|inherit|initial|arial|helvetica|helvetica neue|georgia|times|times new roman|courier|courier new|verdana|tahoma|trebuchet ms|segoe ui|menlo|monaco|consolas|sf pro.*|sf mono|apple color emoji|segoe ui emoji)$/i;
  var faces = [];
  document.fonts.forEach(function (f) { faces.push({ family: f.family.replace(/^["']|["']$/g, '').toLowerCase(), status: f.status }); });
  var seen = {};
  var fonts = [];
  texts.forEach(function (el) {
    var fam = getComputedStyle(el).fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '');
    var key = fam.toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    var mine = faces.filter(function (f) { return f.family === key; });
    var loaded = mine.some(function (f) { return f.status === 'loaded'; });
    fonts.push({ family: fam, loaded: loaded || SYSTEM.test(key) });
    if (!loaded && !SYSTEM.test(key)) add(el, 'font', 'error', 'font "' + fam + '" isn\'t loaded, so this shows in a fallback font' + (mine.length ? ' (it failed to load)' : ' (no web font for it: use a Google font, imported automatically, or check the name)'));
  });

  if (frame.scrollWidth > frame.clientWidth + 1 && !problems.some(function (p) { return p.kind === 'outside'; })) {
    add(frame, 'outside', 'error', 'content is ' + (frame.scrollWidth - frame.clientWidth) + 'px wider than the frame');
  }
  return { boxes: boxes, problems: problems, fonts: fonts };
})`;
