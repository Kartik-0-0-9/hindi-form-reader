// Combines two recognition passes. The Hindi+English pass reads words well but
// often drops or changes the digit 1, so digits come from an English-only pass.
(function (root) {
  const DIGITWORD = /^[A-Za-z]{0,6}[0-9][0-9A-Za-z\/.,:\-]*$/;
  const HASDIGIT = /[0-9\u0966-\u096F]/;
  const toAscii = t => t.replace(/[\u0966-\u096F]/g, c => String(c.charCodeAt(0) - 0x966));
  function words(data) {
    const out = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
      const ws = l.words.map(w => ({ text: w.text.normalize('NFC'), conf: w.confidence, bbox: w.bbox }));
      if (ws.length) out.push({ bbox: l.bbox, words: ws });
    }
    return out;
  }
  const ov = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  // Returns lines: [{words:[{text, conf, fromDigitPass}]}]
  function merge(mixed, eng) {
    const lines = words(mixed), digitWords = [];
    for (const l of words(eng)) for (const w of l.words) {
      const t = w.text.replace(/^[^0-9A-Za-z]+/, '');
      if (DIGITWORD.test(t) && w.conf >= 30) digitWords.push({ ...w, text: t });
    }
    for (const line of lines) {
      const lb = line.bbox, lh = lb.y1 - lb.y0;
      const mine = digitWords.filter(d => !d.used && ov(lb.y0, lb.y1, d.bbox.y0, d.bbox.y1) > 0.5 * Math.min(lh, d.bbox.y1 - d.bbox.y0));
      const keep = [];
      for (const w of line.words) {
        const hit = mine.find(d => ov(w.bbox.x0, w.bbox.x1, d.bbox.x0, d.bbox.x1) > 0.3 * (w.bbox.x1 - w.bbox.x0));
        // For numbers the English pass is trusted over the mixed one. If the two
        // disagree on any digit other than 1 (which the mixed pass often drops),
        // the number is marked unclear.
        // A Hindi word with no digits is never swapped: the English pass
        // reads Devanagari as junk such as "a1".
        const swap = hit && !/[\u0966-\u096F]/.test(w.text) && (/[0-9]/.test(w.text) || (!/[\u0900-\u097F]/.test(w.text) && hit.conf >= 85));
        if (swap) {
          const no1 = t => t.replace(/[^0-9]/g, '').replace(/1/g, '');
          if (no1(w.text) !== no1(hit.text)) hit.conf = Math.min(hit.conf, 50);
          hit.take = true;
          // keep text before the number, such as "नंबर:" glued to it
          const lead = w.text.match(/^[^0-9]*?[:;]\s*/);
          if (lead && lead[0].length < w.text.length && !/[0-9]/.test(lead[0])) keep.push({ ...w, text: lead[0].replace(';', ':').trim(), bbox: w.bbox });
          continue;
        }
        // A number only the mixed pass saw is not trusted, except Devanagari
        // digits, which the English pass can't read; those need high confidence.
        if (/[0-9]/.test(w.text)) w.conf = Math.min(w.conf, 50);
        else if (/[\u0966-\u096F]/.test(w.text) && w.conf < 90) w.conf = Math.min(w.conf, 50);
        keep.push(w);
      }
      for (const d of mine) {
        const free = !line.words.some(w => ov(w.bbox.x0, w.bbox.x1, d.bbox.x0, d.bbox.x1) > 0);
        // a number only the English pass saw is shown, but marked unclear
        if (d.take || (free && d.conf >= 85)) { d.used = true; keep.push({ text: d.text, conf: d.take ? d.conf : Math.min(d.conf, 50), bbox: d.bbox, fromDigitPass: true }); }
      }
      keep.sort((a, b) => a.bbox.x0 - b.bbox.x0);
      line.words = keep.filter(w => w.text);
    }
    return lines.filter(l => l.words.length);
  }
  // Specks of dirt come back as short, very unsure "words". Drop those; keep
  // every other unsure word so the app can mark it as unclear.
  function tidy(lines, minConf) {
    const floor = minConf == null ? 45 : minConf;
    // A colon at the end of a label is often read as a semicolon, and the
    // edges of boxes and underlines come back as | _ [ ] stuck to words.
    const edge = /^[|_\[\]{}=~—]+|[|_\[\]{}=~—]+$/g;
    lines = lines.map(l => ({ ...l, words: l.words.map(w => ({ ...w, text: w.text.replace(edge, '').replace(/;$/, ':') })).filter(w => w.text) }));
    return lines.map(l => ({ ...l, words: l.words.filter(w => !(w.conf < floor && [...w.text].length <= 3 && !w.fromDigitPass)) }))
      .filter(l => l.words.length && !l.words.every(w => w.conf < floor));
  }
  // Third look at every number the reader was not sure of: the number alone,
  // enlarged, read with digits only. Where it reads differently, its reading
  // is shown and the number stays marked unclear.
  async function recheckNumbers(lines, recog, crop) {
    for (const l of lines) for (const w of l.words) {
      if (!/[0-9]/.test(w.text) || w.conf >= 92 || !w.bbox) continue;
      const img = await crop(w.bbox);
      if (!img) continue;
      const d = await recog('digits', img);
      const t = (d.text || '').replace(/\s+/g, '');
      const c = d.confidence || 0;
      if (!/[0-9]/.test(t)) continue;
      const lead = (w.text.match(/^[A-Za-z]+/) || [''])[0];
      const tail = (w.text.match(/[:.,]$/) || [''])[0];
      const digitsOld = w.text.replace(/[^0-9]/g, ''), digitsNew = t.replace(/[^0-9]/g, '');
      if (lead) { if (digitsNew.length && digitsNew !== digitsOld) w.conf = Math.min(w.conf, 50); continue; }
      const agree = digitsNew === digitsOld;
      if (!agree && c > w.conf) w.text = t.replace(/[:.,]+$/, '') + tail;
      // Agreement never makes a number look surer than the first reading said;
      // disagreement always marks it unclear.
      w.conf = agree ? w.conf : Math.min(w.conf, c, 50);
    }
  }
  const meanConf = lines => { const ws = lines.flatMap(l => l.words); return ws.length ? ws.reduce((a, w) => a + w.conf, 0) / ws.length : 0; };
  const UNCLEAR = 70, NUM_CHECK = 85;
  function finish(lines) {
    return lines.map(l => ({ words: l.words.map(w => ({ text: w.text, conf: w.conf, unclear: w.conf < UNCLEAR || (HASDIGIT.test(w.text) && w.conf < NUM_CHECK) })) }));
  }
  // The whole reading: both passes on the photo as taken; if the result looks
  // unsure, both passes again on a cleaned-up copy, and keep the surer one.
  // recog(pass, image) -> tesseract data; image(variant) -> image for that variant.
  async function readPage(recog, image, opts) {
    const o = Object.assign({ retryBelow: 82, force: null, onStage: () => {} }, opts || {});
    async function run(variant) {
      const img = await image(variant);
      const [a, b] = await Promise.all([recog('mixed', img), recog('eng', img)]);
      const lines = tidy(merge(a, b));
      return { variant, lines, conf: meanConf(lines) };
    }
    const v = o.force || 'raw';
    o.onStage(v);
    const r = await run(v);
    if (o.crop) { o.onStage('numbers'); await recheckNumbers(r.lines, recog, o.crop); r.conf = meanConf(r.lines); }
    // quality: share of words the reader was unsure of
    const ws = r.lines.flatMap(l => l.words), unsure = ws.length ? ws.filter(w => w.conf < UNCLEAR).length / ws.length : 1;
    return Object.assign(finish(r.lines), { variant: v, conf: r.conf, unsure });
  }
  root.OcrCore = { merge, words, tidy, readPage, finish, toAscii, HASDIGIT, meanConf };
})(typeof window !== 'undefined' ? window : globalThis);
