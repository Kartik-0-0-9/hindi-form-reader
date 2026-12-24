{
  const $ = id => document.getElementById(id);
  const HI_DIGITS = ['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पांच', 'छह', 'सात', 'आठ', 'नौ'];
  const EN_DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  const MAX_SIDE = 2200;               // longest side of the photo the reader gets
  const LOAD_STALL_MS = 45000;         // give up loading if nothing moves for this long
  const base = new URL('.', location.href).href;
  let workers = null, loading = null, lines = [], photoUrl = null, mode = 'exact', rate = 0.9, voice = null;
  let srcImg = null, turn = 0, readId = 0, lastSpoken = [];

  const say = t => { $('status').textContent = t; };
  const show = (el, on) => el.classList.toggle('hidden', !on);
  const both = (hi, en) => hi + ' / ' + en;

  // ---------- can this browser run the app at all? ----------
  function missingFeature() {
    if (typeof WebAssembly !== 'object') return 'WebAssembly';
    if (typeof Worker !== 'function') return 'Web Workers';
    if (typeof Tesseract !== 'object') return 'reader files';
    return '';
  }

  // ---------- speech (the phone's own voice) ----------
  function pickVoice() {
    if (!('speechSynthesis' in window)) return null;
    const vs = speechSynthesis.getVoices();
    return vs.find(v => /^hi([-_]|$)/i.test(v.lang) && v.localService) || vs.find(v => /^hi/i.test(v.lang)) || null;
  }
  function voiceCheck() {
    voice = pickVoice();
    const n = $('voiceNote');
    if (!('speechSynthesis' in window)) {
      n.innerHTML = 'इस ब्राउज़र में बोलने की सुविधा नहीं है। Chrome में खोलकर देखें। <span class="en">This browser cannot speak. Try opening the app in Chrome.</span>';
      show(n, true);
    } else if (!voice && speechSynthesis.getVoices().length) {
      n.innerHTML = 'आपके फोन में हिंदी आवाज़ नहीं मिली। फोन की सेटिंग में "Text-to-speech" खोलकर हिंदी आवाज़ डाउनलोड करें। तब तक जो आवाज़ है, उसी से पढ़ा जाएगा, और हिंदी शब्द ठीक से नहीं बोले जाएंगे। <span class="en">No Hindi voice found on this phone. Download one in the phone\'s text-to-speech settings. Until then the default voice is used and Hindi words will not sound right.</span>';
      show(n, true);
    } else show(n, false);
  }
  if ('speechSynthesis' in window) { speechSynthesis.onvoiceschanged = voiceCheck; setTimeout(voiceCheck, 800); }

  const hindiVoice = () => !voice || /^hi/i.test(voice.lang);
  const isDigit = c => /[0-9\u0966-\u096F]/.test(c);
  const digitValue = c => /[0-9]/.test(c) ? +c : c.charCodeAt(0) - 0x966;
  // Numbers, dates and codes are spoken one character at a time.
  function spokenWord(w) {
    const num = [...w.text].some(isDigit);
    // An unsure number is never read out, because a wrong digit misleads.
    // An unsure word is read with a warning after it.
    if (w.unclear && num) return hindiVoice() ? 'अस्पष्ट नंबर,' : 'unclear number,';
    if (w.unclear) return w.text + (hindiVoice() ? ', अस्पष्ट,' : ', unclear,');
    if (!num) return w.text;
    const D = hindiVoice() ? HI_DIGITS : EN_DIGITS;
    return [...w.text].map(c => isDigit(c) ? D[digitValue(c)] : /[A-Za-z]/.test(c) ? c.toUpperCase() : c === '/' || c === '-' ? ',' : '').filter(Boolean).join(' ') + ',';
  }
  const spokenLine = l => l.words.map(spokenWord).join(' ');
  function speak(texts) {
    if (!('speechSynthesis' in window)) { say(both('इस ब्राउज़र में आवाज़ नहीं है।', 'This browser has no voice.')); return; }
    speechSynthesis.cancel();
    lastSpoken = texts;
    for (const t of texts) {
      const u = new SpeechSynthesisUtterance(t);
      if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'hi-IN';
      u.rate = rate;
      speechSynthesis.speak(u);
    }
  }
  const stopSpeech = () => { if ('speechSynthesis' in window) speechSynthesis.cancel(); };

  // ---------- reading engine (Tesseract, on the phone) ----------
  function engine() {
    if (workers) return Promise.resolve(workers);
    if (loading) return loading;
    const miss = missingFeature();
    if (miss) return Promise.reject(new Error('missing:' + miss));
    show($('prog'), true); $('prog').removeAttribute('value');
    say(both('पढ़ने वाला हिस्सा लोड हो रहा है। पहली बार में लगभग 8 MB डाउनलोड होगा...', 'Loading the reader, about 8 MB the first time...'));
    let last = Date.now();
    const opts = {
      workerPath: base + 'vendor/worker.min.js', corePath: base + 'vendor/', langPath: base + 'vendor/lang',
      gzip: true, cacheMethod: 'none', workerBlobURL: false,
      logger: m => { last = Date.now(); if (m.progress != null) $('prog').value = Math.round(m.progress * 100); },
      errorHandler: e => { console.error(e); }
    };
    const start = (async () => {
      const mixed = await Tesseract.createWorker(['hin', 'eng'], 1, opts);
      const eng = await Tesseract.createWorker(['eng'], 1, opts);
      for (const w of [mixed, eng]) await w.setParameters({ preserve_interword_spaces: '1' });
      return { mixed, eng, digitMode: false };
    })();
    const stall = new Promise((_, rej) => {
      const t = setInterval(() => { if (Date.now() - last > LOAD_STALL_MS) { clearInterval(t); rej(new Error('stalled')); } }, 2000);
      start.finally(() => clearInterval(t)).catch(() => {});
    });
    loading = Promise.race([start, stall]).then(w => { workers = w; loading = null; return w; }, e => { loading = null; throw e; });
    return loading;
  }
  // One English worker serves two jobs: whole-page reading and the digits-only
  // recheck of single numbers. Its settings are switched between them.
  async function recog(pass, img) {
    const w = workers;
    if (pass === 'mixed') return (await w.mixed.recognize(img, {}, { blocks: true })).data;
    if (pass === 'eng') {
      if (w.digitMode) { await w.eng.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '6' }); w.digitMode = false; }
      return (await w.eng.recognize(img, {}, { blocks: true })).data;
    }
    if (!w.digitMode) { await w.eng.setParameters({ tessedit_char_whitelist: '0123456789/-.,:', tessedit_pageseg_mode: '7' }); w.digitMode = true; }
    return (await w.eng.recognize(img)).data;
  }

  // ---------- turning the photo into what the reader needs ----------
  function grayFrom(img, quarterTurns) {
    const iw = img.naturalWidth, ih = img.naturalHeight;
    if (!iw || !ih) throw new Error('empty image');
    const s = Math.min(1, MAX_SIDE / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * s)), h = Math.max(1, Math.round(ih * s));
    const odd = quarterTurns % 2 === 1;
    const c = document.createElement('canvas'); c.width = odd ? h : w; c.height = odd ? w : h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.translate(c.width / 2, c.height / 2); x.rotate(quarterTurns * Math.PI / 2);
    x.drawImage(img, -w / 2, -h / 2, w, h);
    const d = x.getImageData(0, 0, c.width, c.height), g = new Uint8ClampedArray(c.width * c.height);
    for (let i = 0; i < g.length; i++) g[i] = 0.299 * d.data[i * 4] + 0.587 * d.data[i * 4 + 1] + 0.114 * d.data[i * 4 + 2];
    const out = { data: g, width: c.width, height: c.height };
    c.width = c.height = 0;
    return out;
  }
  function toCanvas(p) {
    const c = document.createElement('canvas'); c.width = p.width; c.height = p.height;
    const x = c.getContext('2d'), o = x.createImageData(p.width, p.height);
    for (let i = 0; i < p.data.length; i++) { o.data[i * 4] = o.data[i * 4 + 1] = o.data[i * 4 + 2] = p.data[i]; o.data[i * 4 + 3] = 255; }
    x.putImageData(o, 0, 0);
    return c;
  }
  // A number alone, enlarged, on a white margin, for the digits-only recheck.
  function cropper(p) {
    return async b => {
      const pad = 6, x0 = Math.max(0, b.x0 - pad), y0 = Math.max(0, b.y0 - pad), x1 = Math.min(p.width, b.x1 + pad), y1 = Math.min(p.height, b.y1 + pad);
      const cw = x1 - x0, ch = y1 - y0;
      if (cw < 4 || ch < 4) return null;
      const s = Math.max(1, Math.min(4, 64 / ch)), nw = Math.round(cw * s), nh = Math.round(ch * s);
      const sub = new Uint8ClampedArray(cw * ch);
      for (let y = 0; y < ch; y++) sub.set(p.data.subarray((y0 + y) * p.width + x0, (y0 + y) * p.width + x1), y * cw);
      const r = Prep.resize(sub, cw, ch, nw, nh), m = 20, PW = nw + 2 * m, PH = nh + 2 * m, out = new Uint8ClampedArray(PW * PH).fill(255);
      for (let y = 0; y < nh; y++) out.set(r.subarray(y * nw, (y + 1) * nw), (y + m) * PW + m);
      return toCanvas({ data: out, width: PW, height: PH });
    };
  }

  // ---------- reading ----------
  async function read(cleanUp) {
    if (!srcImg) return;
    const id = ++readId;
    stopSpeech();
    show($('results'), false); show($('stop'), false); show($('quality'), false);
    setBusy(true);
    try {
      await engine();
      if (id !== readId) return;
      say(both('फॉर्म पढ़ा जा रहा है। इसमें कुछ सेकंड लग सकते हैं...', 'Reading the form. This can take a few seconds...'));
      show($('prog'), true); $('prog').removeAttribute('value');
      let p = grayFrom(srcImg, turn);
      if (cleanUp) p = Prep.clean(p.data, p.width, p.height);
      const canvas = toCanvas(p);
      const result = await OcrCore.readPage(recog, async () => canvas, {
        force: cleanUp ? 'clean' : 'raw', crop: cropper(p),
        onStage: s => { if (s === 'numbers' && id === readId) say(both('नंबर दोबारा जांचे जा रहे हैं...', 'Checking the numbers again...')); }
      });
      canvas.width = canvas.height = 0;
      if (id !== readId) return;
      show($('prog'), false); setBusy(false);
      lines = result;
      if (!lines.length) {
        say(both('इस फोटो में कोई लिखाई नहीं मिली। फॉर्म को अच्छी रोशनी में, सीधा और पास से फिर से फोटो लें, या फोटो घुमाकर देखें।', 'No text found. Retake the photo straight on, closer, in good light, or try turning the photo.'));
        return;
      }
      const all = lines.map(l => l.words.map(w => w.text).join(' ')).join('\n');
      if (Glossary.isMedical(all)) { lines = []; show($('stop'), true); say(''); $('stopH').focus(); return; }
      show($('quality'), result.unsure >= 0.25 || result.conf < 80);
      render();
    } catch (e) {
      if (id !== readId) return;
      show($('prog'), false); setBusy(false);
      const msg = String(e && e.message || e);
      if (msg.startsWith('missing:')) say(both('यह ब्राउज़र इस ऐप को नहीं चला सकता। फोन पर Chrome का नया संस्करण इस्तेमाल करें।', 'This browser cannot run the app. Please use an up-to-date Chrome on the phone.') + ' (' + msg.slice(8) + ')');
      else if (msg === 'stalled') say(both('पढ़ने वाला हिस्सा लोड नहीं हो पाया। इंटरनेट जांचें और पेज दोबारा खोलें।', 'The reader did not finish loading. Check the internet connection and reload the page.'));
      else say(both('पढ़ने में गड़बड़ हुई। फिर से कोशिश करें या पेज दोबारा खोलें।', 'Something went wrong while reading. Try again or reload the page.') + ' (' + msg + ')');
    }
  }
  function setBusy(on) {
    for (const id of ['takeBtn', 'pickBtn', 'sample', 'rotate', 'retry']) $(id).disabled = on;
    $('main').setAttribute('aria-busy', on ? 'true' : 'false');
  }

  // ---------- showing results ----------
  function lineNode(l) {
    const span = document.createElement('span');
    l.words.forEach((w, i) => {
      if (i) span.append(' ');
      if (w.unclear) {
        const u = document.createElement('span'); u.className = 'unclear'; u.textContent = w.text;
        u.setAttribute('aria-label', w.text + ', साफ नहीं पढ़ा गया'); span.append(u);
      } else span.append(w.text);
    });
    return span;
  }
  const lineText = l => l.words.map(w => w.text).join(' ');
  function playBtn(label, fn) {
    const b = document.createElement('button'); b.className = 'play'; b.type = 'button'; b.textContent = '▶';
    b.setAttribute('aria-label', label); b.onclick = fn; return b;
  }
  function explainSpeech(l, e) {
    const parts = ['फॉर्म पर लिखा है: ' + spokenLine(l) + '.'];
    if (e) parts.push('इसका मतलब: ' + e.what, 'क्या लिखें: ' + e.write, e.care || '');
    else parts.push('इस पंक्ति के लिए मेरे पास कोई तैयार जानकारी नहीं है।');
    return parts.filter(Boolean);
  }
  function render() {
    const unclear = lines.reduce((n, l) => n + l.words.filter(w => w.unclear).length, 0);
    $('summary').textContent = `${lines.length} पंक्तियां पढ़ी गईं।` + (unclear ? ` ${unclear} शब्द या नंबर साफ नहीं पढ़े गए। उन्हें पीले रंग और ? से दिखाया है।` : '') + ' नंबर हमेशा कागज़ से मिलाएं।';
    const ex = $('exactList'); ex.textContent = '';
    lines.forEach((l, i) => {
      const li = document.createElement('li'); li.className = 'line';
      const t = document.createElement('div'); t.className = 'txt'; t.append(lineNode(l));
      li.append(playBtn(`पंक्ति ${i + 1} सुनें / Play line ${i + 1}`, () => speak([spokenLine(l)])), t);
      ex.append(li);
    });
    const xl = $('explainList'); xl.textContent = '';
    lines.forEach((l, i) => {
      const e = Glossary.explain(lineText(l));
      const card = document.createElement('div'); card.className = 'card';
      const top = document.createElement('div'); top.className = 'cardtop';
      const o = document.createElement('div'); o.className = 'orig';
      const lab = document.createElement('b'); lab.textContent = 'फॉर्म पर लिखा है: '; o.append(lab, lineNode(l));
      top.append(playBtn(`पंक्ति ${i + 1} समझें / Explain line ${i + 1}`, () => speak(explainSpeech(l, e))), o);
      card.append(top);
      const dl = document.createElement('dl');
      if (e) {
        const add = (k, v, cls) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; if (cls) dd.className = cls; dl.append(dt, dd); };
        add('इसका मतलब', e.what); add('क्या लिखें', e.write); if (e.care) add('ध्यान दें', e.care, 'care');
      } else {
        const p = document.createElement('p'); p.className = 'none';
        p.textContent = 'इस पंक्ति के लिए मेरे पास कोई तैयार जानकारी नहीं है। किसी भरोसेमंद व्यक्ति या दफ्तर से पूछें। / No explanation stored for this line.';
        dl.append(p);
      }
      card.append(dl); xl.append(card);
    });
    setMode(mode, false);
    show($('results'), true);
    say('');
    $('resH').focus();
  }
  function setMode(m, announce) {
    mode = m;
    $('tabExact').setAttribute('aria-pressed', m === 'exact');
    $('tabExplain').setAttribute('aria-pressed', m === 'explain');
    show($('exactView'), m === 'exact'); show($('explainView'), m === 'explain');
    if (announce) speak([m === 'exact' ? 'जैसा लिखा है, वैसा पढ़ने का तरीका।' : 'समझाने का तरीका। पहले फॉर्म के असली शब्द, फिर उनका मतलब।']);
  }

  // ---------- events ----------
  function openPhoto(blob) {
    clearAll(false);
    if (!blob) return;
    if (blob.type && !/^image\//.test(blob.type)) { say(both('यह फोटो नहीं है। कोई फोटो चुनें।', 'That is not a photo. Please choose a photo.')); return; }
    photoUrl = URL.createObjectURL(blob);
    const img = $('preview');
    img.style.transform = '';
    img.onload = () => { srcImg = img; turn = 0; show($('tools'), true); read(false); };
    img.onerror = () => { img.style.display = 'none'; say(both('यह फोटो खुल नहीं पाई। JPG या PNG फोटो चुनें, या कैमरे से नई फोटो लें।', 'This photo could not be opened. Choose a JPG or PNG photo, or take a new one.')); };
    img.src = photoUrl; img.style.display = 'block';
  }
  function onFile(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) openPhoto(f);   // cancelling the picker changes nothing
  }
  function clearAll(announce) {
    readId++; stopSpeech();
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = null; srcImg = null; lines = []; lastSpoken = []; turn = 0;
    const img = $('preview'); img.onload = img.onerror = null; img.removeAttribute('src'); img.style.display = 'none'; img.style.transform = '';
    $('exactList').textContent = ''; $('explainList').textContent = '';
    show($('results'), false); show($('stop'), false); show($('quality'), false); show($('tools'), false); show($('prog'), false);
    setBusy(false);
    say(announce ? both('फोटो और पढ़ा हुआ सब हटा दिया।', 'Photo and text removed.') : '');
  }
  $('take').onchange = onFile; $('pick').onchange = onFile;
  $('takeBtn').onclick = () => $('take').click();
  $('pickBtn').onclick = () => $('pick').click();
  $('sample').onclick = async () => {
    try { const r = await fetch('sample.jpg'); if (!r.ok) throw new Error(r.status); openPhoto(await r.blob()); }
    catch (e) { say(both('नमूना फॉर्म नहीं खुल पाया।', 'The sample form could not be opened.')); }
  };
  $('tabExact').onclick = () => setMode('exact', true);
  $('tabExplain').onclick = () => setMode('explain', true);
  $('playAll').onclick = () => speak(mode === 'exact' ? lines.map(spokenLine) : lines.flatMap(l => explainSpeech(l, Glossary.explain(lineText(l)))));
  $('stopBtn').onclick = stopSpeech;
  $('again').onclick = () => lastSpoken.length && speak(lastSpoken);
  $('slow').onclick = () => { rate = rate === 0.9 ? 0.65 : 0.9; $('slow').classList.toggle('on', rate < 0.9); $('slow').setAttribute('aria-pressed', rate < 0.9); };
  $('rotate').onclick = () => { if (!srcImg) return; turn = (turn + 1) % 4; $('preview').style.transform = `rotate(${turn * 90}deg)`; read(false); };
  $('retry').onclick = () => read(true);
  $('clear').onclick = () => clearAll(true);
  const miss = missingFeature();
  if (miss) say(both('यह ब्राउज़र इस ऐप को नहीं चला सकता। फोन पर Chrome का नया संस्करण इस्तेमाल करें।', 'This browser cannot run the app. Please use an up-to-date Chrome on the phone.') + ' (' + miss + ')');

  // Works offline when the app is hosted on its own site. Ignored where not allowed.
  try { if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (e) {}
}
