/*
 * Application Autofill (PhD, internships, jobs) - field-recognition engine.
 * Injected into the page (main world) by the extension. Reads every visible form
 * field (including Google Forms-style ARIA radios, dropdowns and tick boxes), works
 * out what the question is asking from its label, help text, section heading and
 * neighbours, and fills it from the profile.
 *
 * Short open questions ("Why this internship?", "Tell us about yourself") can be
 * drafted by writer.js in a chosen style; every draft is marked amber to check.
 *
 * It never: uploads files, fills referee/recommender sections, writes long statements
 * of purpose, ticks consent/declaration boxes, enters passwords or clicks
 * Save/Next/Submit. Those are left for a person and listed in the report.
 */
(function () {
  'use strict';
  const VERSION = '2.0.0';
  if (window.__ccAutofill && window.__ccAutofill.version === VERSION) return;

  /* ------------------------------------------------------------------ */
  /* Text helpers                                                        */
  /* ------------------------------------------------------------------ */
  const norm = (s) =>
    String(s == null ? '' : s)
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[‘’`´]/g, "'")
      .toLowerCase()
      .replace(/[*:•]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const splitAttr = (s) =>
    norm(String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.[\]]+/g, ' '));

  const FIELD_SEL = 'input, select, textarea';
  const UI_ATTR = 'data-cc-af-ui';

  function isOurUi(node) {
    return node && node.closest && node.closest('[' + UI_ATTR + ']');
  }

  function textOf(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.textContent.replace(/\s+/g, ' ').trim();
    const clone = node.cloneNode(true);
    clone.querySelectorAll('input,select,textarea,button,script,style,option,noscript,[' + UI_ATTR + ']').forEach((n) => n.remove());
    return clone.textContent.replace(/\s+/g, ' ').trim();
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    return el.getClientRects().length > 0;
  }

  // A <select> hidden behind a Chosen / Select2 / bootstrap-select widget.
  function enhancedProxy(el) {
    if (el.tagName !== 'SELECT') return null;
    const sib = el.nextElementSibling;
    if (sib && /chosen-container|select2|bootstrap-select|ts-wrapper|choices/.test(sib.className || '')) return sib;
    const par = el.parentElement;
    if (par && /bootstrap-select|choices|ts-wrapper/.test(par.className || '')) return par;
    if (el.classList.contains('select2-hidden-accessible') && sib) return sib;
    return null;
  }

  const WIDGET_INTERNALS = '.chosen-container, .select2-container, .select2-dropdown, .bs-searchbox, .choices__input, .ts-control, .ts-dropdown, .ui-datepicker, .flatpickr-calendar, .daterangepicker';
  function usable(el) {
    if (isOurUi(el) || el.disabled) return false;
    if (el.tagName === 'INPUT' && el.closest(WIDGET_INTERNALS)) return false;
    if (el.tagName === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'image'].includes(t)) return false;
      if (t === 'radio' || t === 'checkbox') return isVisible(el) || isVisible(el.closest('label') || el.parentElement);
    }
    if (isVisible(el)) return true;
    const proxy = enhancedProxy(el);
    return !!(proxy && isVisible(proxy));
  }

  /* ------------------------------------------------------------------ */
  /* Reading what a field asks                                           */
  /* ------------------------------------------------------------------ */
  // The nearest piece of text just before `child` inside `parent`
  // (a label, a bold question, a bare text node), not the whole section.
  function directTextBefore(parent, child) {
    let out = '';
    for (const n of parent.childNodes) {
      if (n === child) break;
      if (n.nodeType === 3) { const t = n.textContent.replace(/\s+/g, ' ').trim(); if (t) out = t; }
      else if (n.nodeType === 1 && !isOurUi(n)) {
        if (n.matches(FIELD_SEL) || n.querySelector(FIELD_SEL)) out = '';
        else if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.tagName)) continue;
        else { const t = textOf(n); if (t) out = t; }
      }
    }
    return out;
  }

  function labelFor(el) {
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lb.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map(textOf).join(' ');
      if (t) return t;
    }
    if (el.id) {
      try {
        const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (l) { const t = textOf(l); if (t) return t; }
      } catch (e) { /* ignore */ }
    }
    const wrap = el.closest('label');
    if (wrap) { const t = textOf(wrap); if (t) return t; }
    const al = el.getAttribute('aria-label');
    if (al && al.trim()) return al.trim();

    const td = el.closest('td');
    if (td && td.parentElement) {
      let p = td.previousElementSibling;
      while (p) { const s = textOf(p); if (s) return s; p = p.previousElementSibling; }
    }

    let node = el;
    for (let depth = 0; depth < 5 && node && node !== document.body; depth++) {
      const parent = node.parentElement;
      if (parent) {
        const direct = directTextBefore(parent, node);
        if (direct && direct.length <= 400) return direct;
      }
      let sib = node.previousElementSibling, steps = 0;
      while (sib && steps < 4) {
        if (!isOurUi(sib)) {
          const hasField = sib.matches(FIELD_SEL) || sib.querySelector(FIELD_SEL);
          if (hasField) { sib = null; break; }
          const s = textOf(sib);
          if (s && s.length <= 400) return s;
        }
        sib = sib.previousElementSibling; steps++;
      }
      if (sib === null && steps < 4 && node.previousElementSibling) break;
      node = parent;
    }
    return '';
  }

  function hintFor(el) {
    const parts = [];
    if (el.placeholder) parts.push(el.placeholder);
    if (el.title) parts.push(el.title);
    const db = el.getAttribute('aria-describedby');
    if (db) db.split(/\s+/).forEach((id) => { const n = document.getElementById(id); if (n) parts.push(textOf(n)); });
    let base = enhancedProxy(el) || el;
    for (let lvl = 0; lvl < 3 && base && base !== document.body; lvl++) {
      let sib = base.nextElementSibling, steps = 0, found = false;
      while (sib && steps < 3) {
        if (!isOurUi(sib) && !(sib.matches(FIELD_SEL) || sib.querySelector(FIELD_SEL))) {
          const s = textOf(sib); if (s && s.length < 500) { parts.push(s); found = true; }
        } else break;
        sib = sib.nextElementSibling; steps++;
      }
      if (found) break;
      base = base.parentElement;
      if (base && base.querySelectorAll(FIELD_SEL).length > 1) break;
    }
    return parts.join(' ');
  }

  // Smallest ancestor holding this field plus at least one more: used for
  // radio/checkbox questions and split day/month/year pickers.
  function groupOf(el) {
    let n = el.parentElement;
    for (let i = 0; i < 6 && n && n !== document.body; i++) {
      if (n.querySelectorAll(FIELD_SEL).length >= 2) return n;
      n = n.parentElement;
    }
    return null;
  }

  const HEAD_SEL = 'h1,h2,h3,h4,h5,h6,legend,[role="heading"],caption,.section-title,.panel-title,.panel-heading,.card-title,.card-header,[class*="heading"],[class*="Heading"],[class*="section-title"],[class*="sectionTitle"]';
  let HEADINGS = [];
  function collectHeadings() {
    HEADINGS = [];
    document.querySelectorAll(HEAD_SEL).forEach((h) => {
      if (isOurUi(h) || !isVisible(h)) return;
      if (h.querySelector(FIELD_SEL)) return;
      const t = textOf(h);
      if (t && t.length <= 120) HEADINGS.push({ el: h, text: t });
    });
    // Styled headings that are not <h*> tags: noticeably larger text, no fields inside.
    const base = parseFloat(getComputedStyle(document.body).fontSize) || 14;
    let n = 0;
    for (const el of document.body.querySelectorAll('div,p,span,strong,b,td,th,label')) {
      if (++n > 5000) break;
      if (el.childElementCount > 2 || isOurUi(el)) continue;
      const tx = el.textContent.trim();
      if (tx.length < 3 || tx.length > 80 || el.querySelector(FIELD_SEL)) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize) || base;
      if (fs >= base * 1.2 && isVisible(el) && !HEADINGS.some((h) => h.el === el || h.el.contains(el) || el.contains(h.el))) HEADINGS.push({ el, text: tx.replace(/\s+/g, ' ') });
    }
    HEADINGS.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  }
  function headingsBefore(el) {
    let last = null, prev = null;
    for (const h of HEADINGS) {
      if (h.el.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) { prev = last; last = h; }
      else break;
    }
    return [last && last.text, prev && prev.text].filter(Boolean);
  }

  /* ------------------------------------------------------------------ */
  /* Context: which degree, which address, is it a referee block?        */
  /* ------------------------------------------------------------------ */
  const RX = {
    referee: /\b(referee|referees|reference|references|recommend\w*|letter writer|letters? of recommendation)\b/,
    emergency: /\bemergency\b/,
    bachelor: /\b(bachelor'?s?|undergrad\w*|b\.?\s?sc|bsc|b\.?\s?tech|b\.?\s?s\b|first degree|first[- ]cycle|\bug\b|licen[cs]e)\b/,
    master: /\b(master'?s?|m\.?\s?sc|msc|m\.?\s?tech|post-?grad\w*|\bpg\b|second degree|second[- ]cycle|graduate degree|current degree)\b/,
    school12: /\b(class\s?(xii|12)|12th|higher secondary|senior secondary|hsc|a[- ]level|intermediate|plus two|pre-university|high school)\b/,
    school10: /\b(class\s?(x|10)|10th|secondary school(?! certificate examination, 20)|ssc|matric\w*|o[- ]level)\b/,
    permanent: /\b(permanent|home address|domicile|native|legal address)\b/,
    current: /\b(current|present|correspondence|mailing|postal address|contact address|residential)\b/,
    parent: /\b(father|mother|parent|guardian|spouse)\b/,
    consent: /\b(i agree|agree|consent|declar\w*|certify|confirm that|accept|terms|privacy|gdpr|truthful|correct to the best|acknowledge|subscribe|newsletter)\b/,
  };

  // Education questions that name no level ("College", "CGPA", "Branch", "Graduation year")
  // are taken to be about the current degree.
  const EDU_Q = /\b(college|university|institute|institution|degree|branch|major|minor|cgpa|gpa|grade point|graduat\w*|passing (out )?year|year of passing|batch|department|stream|speciali[sz]ation|discipline)\b|^(school|school name|name of (the |your )?school)$/;
  const NOT_EDU = /\b(phd|doctoral|applying|apply|applied|interest\w*|prefer\w*|which (program|programme|department|team|group)|choose|want|wish|like to|hear|heard|hiring|team you|referr)\b/;
  function levelOf(texts) {
    for (const t of texts) {
      if (!t) continue;
      const b = RX.bachelor.test(t), m = RX.master.test(t);
      if (m && !b) return 'masters';
      if (b && !m) return 'bachelors';
      if (RX.school12.test(t)) return 'class12';
      if (RX.school10.test(t)) return 'class10';
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Value helpers                                                       */
  /* ------------------------------------------------------------------ */
  const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  const filled = (v) => v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '');
  const yesno = (b) => (b ? 'Yes' : 'No');
  const COUNTRIES = { 'india': /\bindia\b/, 'united kingdom': /\b(united kingdom|uk|u\.k\.|britain|england|scotland)\b/, 'united states': /\b(united states|usa|u\.s\.a?\.?|us)\b/, 'germany': /\bgermany\b/, 'canada': /\bcanada\b/, 'singapore': /\bsingapore\b/, 'australia': /\baustralia\b/, 'japan': /\bjapan\b/, 'netherlands': /\bnetherlands\b/, 'france': /\bfrance\b/, 'switzerland': /\bswitzerland\b/, 'austria': /\baustria\b/, 'european union': /\b(european union|eu|eea|schengen)\b/ };
  function countryIn(t) { for (const [c, rx] of Object.entries(COUNTRIES)) if (rx.test(t)) return c; return null; }

  const ALIASES = {
    'india': ['India', 'IN', 'IND', 'Republic of India', 'India (IN)', 'Bharat'],
    'indian': ['Indian', 'India', 'IN', 'IND'],
    'female': ['Female', 'Woman', 'F', 'Weiblich', 'Femme', 'Mujer', 'Femenino', 'Feminin'],
    'male': ['Male', 'Man', 'M', 'Männlich', 'Maennlich', 'Homme', 'Hombre', 'Masculino', 'Masculin'],
    'single': ['Single', 'Unmarried', 'Never married', 'Ledig', 'Celibataire', 'Soltera'],
    'yes': ['Yes', 'Y', 'Ja', 'Oui', 'Si', 'Sí', 'True'],
    'no': ['No', 'N', 'Nein', 'Non', 'False', 'None', 'Not applicable'],
    "master's": ["Master's", "Master's degree", 'Master', 'Masters', 'Master degree', 'MSc', 'M.Sc.', 'M.Sc', 'Master of Science', 'Postgraduate', 'Graduate (Master)', 'Master (or equivalent)', 'Integrated Master', 'BS-MS', 'Dual degree'],
    "bachelor's": ["Bachelor's", "Bachelor's degree", 'Bachelor', 'Bachelors', 'BSc', 'B.Sc.', 'B.Sc', 'Bachelor of Science', 'Undergraduate'],
    'ms': ['Ms', 'Ms.', 'Miss'],
    'mr': ['Mr', 'Mr.', 'Mister', 'Herr', 'M.', 'Monsieur'],
    'general': ['General', 'GEN', 'UR', 'Unreserved', 'Open', 'General (UR)'],
    'english': ['English'],
    'msc': ['MSc', 'M.Sc.', 'M.Sc', 'Master of Science', "Master's", 'Master'],
    'bsc (hons)': ['BSc (Hons)', 'B.Sc. (Hons.)', 'BSc', 'B.Sc.', 'Bachelor of Science', "Bachelor's"],
  };
  function aliasesFor(v) {
    if (typeof v === 'boolean') return ALIASES[v ? 'yes' : 'no'];
    const s = String(v);
    const a = ALIASES[norm(s)];
    return a ? [s, ...a] : [s];
  }

  const PLACEHOLDER_OPT = /^(-+|\.\.\.|select\b.*|please (select|choose).*|choose.*|--.*|none selected|\s*)$/i;
  function optionScore(optText, alias) {
    const o = norm(optText), a = norm(alias);
    if (!o || !a) return 0;
    if (o === a) return 100;
    if (a.startsWith('+') && o.includes(a)) return 85;
    const esc = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp('^' + esc + '\\b').test(o)) return 80 - Math.min(15, (o.length - a.length) / 4);
    if (new RegExp('\\b' + esc + '\\b').test(o)) return 65 - Math.min(8, (o.length - a.length) / 6);
    if (a.length > 4 && new RegExp('^' + o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(a)) return 60;
    return 0;
  }
  function bestChoice(options, value) {
    const al = aliasesFor(value);
    let best = null, bestScore = 0;
    options.forEach((opt, i) => {
      const t = opt.text;
      if (PLACEHOLDER_OPT.test(t.trim()) && (opt.value === '' || opt.value == null || i === 0)) return;
      for (const a of al) {
        const s = optionScore(t, a) || optionScore(opt.value || '', a) * 0.9;
        if (s > bestScore) { bestScore = s; best = i; }
      }
    });
    return bestScore >= 55 ? { index: best, score: bestScore } : null;
  }

  // Date formatting from placeholder / help text / input type.
  function dateFormatFor(el, hint) {
    const t = (el.type || '').toLowerCase();
    if (t === 'date') return 'YYYY-MM-DD';
    if (t === 'month') return 'YYYY-MM';
    const src = [el.placeholder, hint, el.getAttribute('pattern'), el.getAttribute('data-date-format'), el.getAttribute('data-format')]
      .filter(Boolean).join(' ').toUpperCase().replace(/JJJJ/g, 'YYYY').replace(/AAAA/g, 'YYYY').replace(/TT/g, 'DD').replace(/JJ/g, 'DD');
    const m = src.match(/\b(YYYY|YY|DD|MM|D|M)([\/\-. ])(YYYY|YY|DD|MM|D|M)(?:\2(YYYY|YY|DD|MM|D|M))?\b/);
    return m ? m[0] : null;
  }
  function formatDate(iso, fmt) {
    const [Y, M, D] = iso.split('-');
    if (!fmt) return { text: iso, sure: false };
    let out = fmt;
    out = out.replace('YYYY', Y).replace('YY', Y.slice(2));
    out = out.replace('MM', M || '01').replace('DD', D || '01');
    out = out.replace(/\bM\b/, String(+M || 1)).replace(/\bD\b/, String(+D || 1));
    return { text: out, sure: true };
  }

  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

  /* ------------------------------------------------------------------ */
  /* The rules: what each kind of question wants                         */
  /* ------------------------------------------------------------------ */
  // Each rule: test(f) -> bool; val(P, f) -> value | null.
  // Values: string, boolean (yes/no), {date, gran} or {skip:'reason'}.
  // review:true marks answers a person should glance at.
  const SHORT = (f) => !f.long;
  const edu = (P, f) => (f.level ? get(P, 'education.' + f.level) : null);
  const eduV = (key) => (P, f) => { const e = edu(P, f); return e ? e[key] : null; };
  const addr = (P, f) => (f.addr === 'permanent' ? P.permanentAddress : P.currentAddress) || {};

  const tval = (P, k, f) => ((P.tests && P.tests[k] && P.tests[k][f]) || '');
  const RULES = [
    // ---- things a person must do -----------------------------------
    { id: 'upload', test: (f) => f.type === 'file', val: () => ({ skip: 'upload' }) },
    { id: 'password', test: (f) => f.type === 'password' || /\bpassword|captcha|security (code|question)\b/.test(f.t), val: () => ({ skip: 'manual' }) },
    { id: 'referee', test: (f) => f.isRef, val: () => ({ skip: 'referee' }) },
    { id: 'emergency', test: (f) => RX.emergency.test(f.t + ' ' + f.ctx), val: () => ({ skip: 'manual' }) },
    { id: 'consent', test: (f) => f.type === 'checkbox' && RX.consent.test(f.t), val: () => ({ skip: 'consent' }) },
    { id: 'researchChoice', test: (f) => /\b(research (area|interest|group|topic)s?|professors?|supervisors? (you|of interest)|group leaders?|faculty member|projects? (choice|preference)|choose up to|order of (preference|interest))\b/.test(f.t) && !/thesis|master/.test(f.t), val: () => ({ skip: 'choice' }) },
    { id: 'howHeard', test: (f) => /\b(how did you (hear|learn|find)|where did you (hear|learn|find)|source of information|discovered)\b/.test(f.t), val: (P) => (filled(P.answers.howHeard) ? P.answers.howHeard : { skip: 'manual' }) },
    { id: 'visited', test: (f) => /\b(previously visited|have you (ever )?(visited|attended)|open day|virtual student)\b/.test(f.t), val: () => ({ skip: 'manual' }) },
    { id: 'referral', test: (f) => /\b(referred by|referral|refer(r)?er|employee who referred|referral code)\b/.test(f.t), val: () => ({ skip: 'manual' }) },
    { id: 'eeo', test: (f) => /\b(race|ethnicity|ethnic (origin|background)|veteran|hispanic|latin[oax]|gender identity|sexual orientation|pronouns?|transgender|caste)\b/.test(f.t), val: () => ({ skip: 'manual' }) },

    // ---- internships and jobs --------------------------------------
    // (before the address and education rules so "start date", "preferred city" etc. land here)
    { id: 'roleApplied', test: (f) => SHORT(f) && /\b((position|role|job|internship|profile|opening|vacancy|post)( title)? (you are |you're )?(applying|applied) (for|to)|desired (position|role|job)|which (role|position|internship|profile|opening)|position of interest|role of interest|job title applying)\b/.test(f.t), val: (P, f, O) => (filled(O.role) ? O.role : { missing: 'the role (type it in the popup\'s Role box)' }), review: true },
    { id: 'studentStatus', test: (f) => f.isChoice && /\b(currently (enrolled|a student|pursuing|studying)|are you (a |currently a )?(student|enrolled)|enrolled in (a |an )?(degree|university|college|programme|program))\b/.test(f.t), val: () => true },
    { id: 'joinNow', test: (f) => f.isChoice && /\b(join|start|starting|joining) (immediately|right away|now|asap)\b|\bimmediate (joining|start)\b/.test(f.t), val: (P) => (typeof get(P, 'internship.canJoinImmediately') === 'boolean' ? P.internship.canJoinImmediately : { missing: 'internship.canJoinImmediately (true/false)' }), review: true },
    { id: 'availFrom', test: (f) => SHORT(f) && !f.level && /\b(available from|availability (start|from)|start(ing)? date|earliest (possible )?(start|joining|available) date|(date of )?joining( date)?|when can you (start|join)|can start|preferred start|internship start|from date)\b/.test(f.t) && !/\b(birth|end|until|till)\b/.test(f.t), val: (P) => (filled(get(P, 'internship.availableFrom')) ? { date: P.internship.availableFrom, gran: 'day' } : { missing: 'internship.availableFrom (YYYY-MM-DD)' }), review: true },
    { id: 'availUntil', test: (f) => SHORT(f) && !f.level && /\b(available (until|till|to)|availability (end|until)|end date|last (working )?date|internship end|to date|until when)\b/.test(f.t), val: (P) => (filled(get(P, 'internship.availableUntil')) ? { date: P.internship.availableUntil, gran: 'day' } : { missing: 'internship.availableUntil (YYYY-MM-DD)' }), review: true },
    { id: 'duration', test: (f) => SHORT(f) && !f.level && /\b(duration|how long|how many (weeks|months)|internship (period|length)|length of (the )?internship|available for (how long|\d+))\b/.test(f.t), val: (P, f) => (filled(get(P, 'internship.durationText')) ? (f.isChoice ? (P.internship.durationChoice || P.internship.durationText) : P.internship.durationText) : { missing: 'internship.durationText (e.g. "8 weeks")' }), review: true },
    { id: 'hoursWeek', test: (f) => SHORT(f) && /\bhours (per|a|each|\/) ?week\b|\bweekly hours\b|\bhours can you (commit|work)\b/.test(f.t), val: (P) => get(P, 'internship.hoursPerWeek') || { missing: 'internship.hoursPerWeek' }, review: true },
    { id: 'fullPart', test: (f) => SHORT(f) && /\b(full[- ]time|part[- ]time)\b/.test(f.t) && !/\bhours\b/.test(f.t), val: (P) => get(P, 'internship.fullOrPartTime') || { missing: 'internship.fullOrPartTime ("Full-time" or "Part-time")' }, review: true },
    { id: 'stipend', test: (f) => SHORT(f) && /\b((expected|desired|minimum|stipend|salary|compensation|pay) (stipend|salary|compensation|pay|ctc|expectation)s?|stipend|expected ctc|salary expectations?)\b/.test(f.t) && !/\bcurrent\b/.test(f.t), val: (P) => get(P, 'internship.expectedStipend') || { missing: 'internship.expectedStipend' }, review: true },
    { id: 'currentCtc', test: (f) => SHORT(f) && /\bcurrent (ctc|salary|compensation|stipend|pay)\b/.test(f.t), val: (P) => get(P, 'internship.currentCTC') || { missing: 'internship.currentCTC' } },
    { id: 'notice', test: (f) => SHORT(f) && /\bnotice period\b/.test(f.t), val: (P) => get(P, 'internship.noticePeriod') || { missing: 'internship.noticePeriod' } },
    { id: 'relocate', test: (f) => f.isChoice && /\b(willing|open|able|ready) to (re-?locate|move|travel)\b|\brelocation\b/.test(f.t), val: (P) => (typeof get(P, 'internship.willingToRelocate') === 'boolean' ? P.internship.willingToRelocate : { missing: 'internship.willingToRelocate (true/false)' }), review: true },
    { id: 'workMode', test: (f) => SHORT(f) && /\b(work mode|work arrangement|remote|on-?site|hybrid|work from home|wfh|in-office|in office|mode of (work|internship))\b/.test(f.t) && !/\bauthori/.test(f.t), val: (P, f) => (f.isChoice ? (get(P, 'internship.workModeChoice') || { skip: 'manual' }) : get(P, 'internship.workMode') || { missing: 'internship.workMode' }), review: true },
    { id: 'prefLocation', test: (f) => SHORT(f) && /\b(preferred|desired|preferable) (work |job |internship )?(locations?|city|cities|office)\b|\blocation preferences?\b|\bwhich (city|location|office)\b|\bpreferred place\b/.test(f.t), val: (P, f) => (f.isChoice ? (get(P, 'internship.preferredLocationChoice') || { skip: 'manual' }) : get(P, 'internship.preferredLocations') || { missing: 'internship.preferredLocations' }), review: true },
    { id: 'workAuth', test: (f) => f.isChoice && /\b(legally )?(authori[sz]ed|eligible|permitted|entitled|right|permission) to work\b|\bwork (authori[sz]ation|permit)\b/.test(f.t) && !/\bsponsor/.test(f.t), val: (P, f) => {
        const c = countryIn(f.t + ' ' + f.ctx);
        if (!c) return { skip: 'manual' };
        return (get(P, 'internship.authorizedToWorkIn') || []).map(norm).includes(c);
      }, review: true },
    { id: 'sponsorship', test: (f) => f.isChoice && /\b(require|need|will you need|requires?)\b.*\b(sponsor\w*|visa)\b|\bvisa sponsorship\b/.test(f.t), val: (P, f) => {
        const c = countryIn(f.t + ' ' + f.ctx);
        if (!c) return { skip: 'manual' };
        return !(get(P, 'internship.authorizedToWorkIn') || []).map(norm).includes(c);
      }, review: true },
    { id: 'progLangs', test: (f) => /\b(programming|coding|computer|software) languages?\b|\blanguages? (you )?(code|program) in\b|\btech(nical)? stack\b/.test(f.t), val: (P) => get(P, 'internship.programmingLanguages') || { missing: 'internship.programmingLanguages' } },
    { id: 'resumeLink', test: (f) => SHORT(f) && f.type !== 'file' && (/\b(resume|cv|curriculum vitae)\b.*\b(link|url|drive|google drive)\b|\b(link|url) (to|of|for) (your )?(resume|cv)\b/.test(f.t)), val: (P) => get(P, 'internship.resumeUrl') || { missing: 'internship.resumeUrl (a share link to the CV PDF, set to "Anyone with the link can view")' } },
    { id: 'rollNo', test: (f) => SHORT(f) && /\b(roll|enrol?ment|registration|student|matriculation|college) (no|number|id)\b|\broll no\b/.test(f.t) && !/\b(gate|jam|jee|exam|test|application)\b/.test(f.t), val: (P) => get(P, 'education.masters.rollNumber') || { missing: 'education.masters.rollNumber' } },
    { id: 'yearOfStudy', test: (f) => SHORT(f) && /\b(year of study|current(ly in)? year|which year|study year|academic year|semester|year of (your )?(degree|course|programme|program))\b/.test(f.t) && !/\b(graduat|passing|completion|expected)\b/.test(f.t), val: (P, f) => (f.isChoice ? get(P, 'internship.yearOfStudyChoice') : get(P, 'internship.yearOfStudy')) || { missing: 'internship.yearOfStudy' }, alt: (P) => get(P, 'internship.yearOfStudyAlt') },

    // ---- personal --------------------------------------------------
    { id: 'title', test: (f) => SHORT(f) && /^(title|salutation|prefix|form of address|anrede)$/.test(f.t) && !f.level, val: (P) => P.personal.title },
    { id: 'firstName', test: (f) => SHORT(f) && /\b(first|given|fore)[ -]?names?\b|\bvorname|\bprenom|\bnombre\b/.test(f.t) && !RX.parent.test(f.t) || f.ac === 'given-name', val: (P) => P.personal.firstName },
    { id: 'middleName', test: (f) => SHORT(f) && /\bmiddle[ -]?names?\b/.test(f.t), val: (P) => (filled(P.personal.middleName) ? P.personal.middleName : { skip: 'empty-ok' }) },
    { id: 'lastName', test: (f) => SHORT(f) && /\b(last|family|sur)[ -]?names?\b|\bsurname\b|\bnachname|\bapellidos?\b|\bnom de famille\b/.test(f.t) && !RX.parent.test(f.t) || f.ac === 'family-name', val: (P) => P.personal.lastName },
    { id: 'fatherName', test: (f) => SHORT(f) && /\bfather'?s? (full )?name\b|name of (the )?father/.test(f.t), val: (P) => P.personal.fatherName },
    { id: 'motherName', test: (f) => SHORT(f) && /\bmother'?s? (full )?name\b|name of (the )?mother/.test(f.t), val: (P) => P.personal.motherName },
    { id: 'passportName', test: (f) => SHORT(f) && /name (as|in) (in |on |per )?(your )?passport/.test(f.t), val: (P) => P.personal.nameAsInPassport },
    { id: 'fullName', test: (f) => SHORT(f) && (/^((your|full|complete|applicant'?s?|candidate'?s?|student'?s?) )*name( \(.*\))?$/.test(f.t) || f.ac === 'name'), val: (P) => P.personal.fullName },
    { id: 'gender', test: (f) => SHORT(f) && /\b(gender|sex|geschlecht|genre)\b/.test(f.t), val: (P) => P.personal.gender },
    { id: 'dobParts', test: (f) => SHORT(f) && /^(day|month|year|dd|mm|yyyy|tag|monat|jahr)$/.test(f.t) && /\b(birth|dob|geburt)\b/.test(f.G), val: (P, f) => ({ datePart: f.t, iso: P.personal.dateOfBirth }) },
    { id: 'dob', test: (f) => SHORT(f) && (/\b(date of birth|birth ?date|\bdob\b|birthday|geburtsdatum|date de naissance|fecha de nacimiento)\b/.test(f.t) || f.ac === 'bday'), val: (P) => ({ date: P.personal.dateOfBirth, gran: 'day' }) },
    { id: 'countryOfBirth', test: (f) => SHORT(f) && /\b(country of birth|birth ?country|country where you were born)\b/.test(f.t), val: (P) => P.personal.countryOfBirth },
    { id: 'placeOfBirth', test: (f) => SHORT(f) && /\b(place of birth|city of birth|birth ?place|town of birth|geburtsort)\b/.test(f.t), val: (P) => P.personal.placeOfBirth },
    { id: 'nationality', test: (f) => SHORT(f) && /\b(nationality|nationalities|citizenship|citizen of|staatsangeh)/.test(f.t) && !/\b(dual|second|other|additional)\b/.test(f.t), val: (P, f) => (f.isSelect ? P.personal.citizenshipCountry : P.personal.nationality), alt: (P) => P.personal.nationality },
    { id: 'marital', test: (f) => SHORT(f) && /\b(marital|civil|family) status\b/.test(f.t), val: (P) => P.personal.maritalStatus },
    { id: 'category', test: (f) => SHORT(f) && /^(social |reservation )?category$|\b(caste|reservation) category\b/.test(f.t), val: (P) => P.personal.category, needOption: true },
    { id: 'disability', test: (f) => SHORT(f) && /\b(disab\w*|pwd|pwbd|handicap\w*|impairment)\b/.test(f.t), val: (P) => P.personal.disability, review: true },
    { id: 'age', test: (f) => SHORT(f) && /^(your )?age( \(.*\))?$|\bage (in years|as on|as of)\b|\bcurrent age\b/.test(f.t), val: (P) => { const d = P.personal.dateOfBirth; if (!filled(d)) return null; const b = new Date(d + 'T00:00:00'), n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--; return String(a); }, review: true },
    { id: 'nativeLang', test: (f) => SHORT(f) && /\b(native language|mother tongue|first language|muttersprache)\b/.test(f.t), val: (P) => P.personal.nativeLanguage },

    // ---- contact ---------------------------------------------------
    { id: 'altEmail', test: (f) => SHORT(f) && /\b(alternat\w*|secondary|other|second|institutional|university) e-?mail\b/.test(f.t), val: (P) => P.contact.altEmail },
    { id: 'email', test: (f) => SHORT(f) && (/\be-?mail\b/.test(f.t) || f.type === 'email' || f.ac === 'email') && !RX.parent.test(f.t) && !/supervisor|advisor|institution/.test(f.t), val: (P) => P.contact.email },
    { id: 'phoneCode', test: (f) => SHORT(f) && /\b(country|dial(ling)?|area)[ -]?code\b|\bphone prefix\b|^prefix$/.test(f.t) && !/postal|zip|pin/.test(f.t), val: (P) => P.contact.phoneCountryCode },
    { id: 'phone', test: (f) => SHORT(f) && (/\b(phone|mobile|telephone|tel\.?|cell|contact (number|no)|whatsapp|handy|telefon)\b/.test(f.t) || f.type === 'tel' || /^tel/.test(f.ac || '')) && !RX.parent.test(f.t) && !/fax/.test(f.t), val: (P) => ({ phone: true }) },
    { id: 'linkedin', test: (f) => SHORT(f) && /\blinkedin\b/.test(f.t), val: (P) => P.contact.linkedin },
    { id: 'eduWebsite', test: (f) => SHORT(f) && /\b(website|web ?site|url|homepage|web address)\b/.test(f.t) && /\b(institution|university|college|school|institute|faculty|department)\b/.test(f.t), val: eduV('website') },
    { id: 'website', test: (f) => SHORT(f) && /\b(homepage|home page|online profile|personal (web)?site|website|web ?site|profile url|portfolio|personal url|orcid|google scholar)\b/.test(f.t) && !/\b(orcid|scholar|github)\b/.test(f.t), val: (P) => P.contact.website },

    // ---- address ---------------------------------------------------
    { id: 'addrDifferent', test: (f) => /\b(permanent|home) address\b.*\b(different|differ|same)\b|\b(different|same)\b.*\b(permanent|home|current) address\b/.test(f.t), val: (P, f) => {
        const pa = P.permanentAddress || {};
        if (!filled(pa.line1)) return { missing: 'permanentAddress.line1 (needed to answer "is your permanent address different?")' };
        const diff = norm(pa.line1 + pa.city) !== norm(P.currentAddress.line1 + P.currentAddress.city);
        return /same/.test(f.t) && !/different|differ/.test(f.t) ? !diff : diff;
      } },
    { id: 'addrLine2', test: (f) => SHORT(f) && !f.level && /\b(address (line )?2|address 2|street 2|line 2|additional address|apartment|suite|c\/o)\b/.test(f.t), val: (P, f) => addr(P, f).line2 || { skip: 'empty-ok' } },
    { id: 'addrPostal', test: (f) => SHORT(f) && !f.level && /\b(postal|post|zip|pin)[ -]?(code|no)?\b|\bpostcode\b|\bplz\b|\bpin\b/.test(f.t), val: (P, f) => addr(P, f).postalCode },
    { id: 'addrCity', test: (f) => SHORT(f) && !f.level && /\b(city|town|ort|ville|ciudad|municipality|place of residence)\b/.test(f.t) && !/\bbirth\b/.test(f.t), val: (P, f) => addr(P, f).city },
    { id: 'addrState', test: (f) => SHORT(f) && !f.level && /\b(state|province|region|county|district|bundesland)\b/.test(f.t) && !/\bstatement|status\b/.test(f.t), val: (P, f) => addr(P, f).state },
    { id: 'addrCountry', test: (f) => SHORT(f) && !f.level && /\bcountry\b/.test(f.t) && !/\b(birth|citizen|nationality|code)\b/.test(f.t), val: (P, f) => addr(P, f).country },
    { id: 'addrLine1', test: (f) => !f.level && /\b(address|street|strasse|stra\w*e|adresse|direccion|house (no|number))\b/.test(f.t) && !/\b(e-?mail|web|ip|url)\b/.test(f.t) && f.t.length < 160, val: (P, f) => {
        const a = addr(P, f); if (!filled(a.line1)) return null;
        if (f.isTextarea) return [a.line1, a.line2, a.city + (a.postalCode ? ' ' + a.postalCode : ''), a.state, a.country].filter(filled).join('\n');
        if (/street|strasse|line 1|address 1|number/.test(f.t)) return a.line2 ? a.line1 + ', ' + a.line2 : a.line1;
        return a.line2 ? a.line1 + ', ' + a.line2 : a.line1;
      } },

    // ---- education -------------------------------------------------
    { id: 'highestDegree', test: (f) => /\bhighest (degree|level|qualification|academic)\b|\bdegree level you will have\b|\blevel of (education|study) (completed|obtained|achieved)\b/.test(f.t), val: (P) => P.education.highestLevelByStart },
    { id: 'otherDegrees', test: (f) => /\b(any|an?) ?(other|additional|further|another) degrees?\b/.test(f.t), val: (P, f) => (f.level === 'masters' ? false : true) },
    { id: 'notYetAwarded', test: (f) => f.type === 'checkbox' && /\b(not (yet )?(been )?(awarded|completed|finished|conferred)|in progress|ongoing|currently (enrolled|studying)|still studying|expected)\b/.test(f.t), val: (P, f) => { const e = edu(P, f); return e ? !e.completed : null; } },
    { id: 'eduCompleted', test: (f) => SHORT(f) && f.level && /\b(completed|finished|degree status|status of (the )?degree|awarded)\b\??$/.test(f.t), val: (P, f) => { const e = edu(P, f); return e ? (f.isChoice ? e.completed : (e.completed ? 'Completed' : 'Ongoing (expected ' + e.endDate + ')')) : null; } },
    { id: 'gradeMax', test: (f) => SHORT(f) && /\b(highest|maximum|best|max\.?)( possible)? (grade|gpa|mark|score|value)\b|\bgrading scale (max|top)/.test(f.t) || (SHORT(f) && /\bout of\b/.test(f.t) && !/\bout of \d/.test(f.t) && !/\b(cgpa|gpa|percentage|marks)\b/.test(f.t)), val: eduV('gradeMax') },
    { id: 'gradeMin', test: (f) => SHORT(f) && /\b(lowest|minimum|min\.?) (passing )?(grade|gpa|mark|score)\b|\bpass(ing)? (mark|grade|threshold)\b/.test(f.t), val: eduV('gradeMinPass') },
    { id: 'gpa4', test: (f) => SHORT(f) && /\b(convert\w*|4[- ]?point|scale of 4|4\.0 scale|us gpa|u\.s\. gpa)\b/.test(f.t), val: (P, f) => { const e = edu(P, f); if (!e) return null; return filled(e.gpa4) ? e.gpa4 : { missing: f.level + '.gpa4 (convert with the Scholaro calculator the form names)' }; } },
    { id: 'percentage', test: (f) => SHORT(f) && /\b(percentage|percent|%|aggregate marks)\b/.test(f.t) && f.level, val: eduV('percentage') },
    { id: 'gpa', test: (f) => SHORT(f) && f.level && /\b(gpa|cgpa|grade point|average (grade|mark)|final (grade|mark|result)|overall (grade|result|mark)|grade obtained|marks obtained|your .* (grade|gpa)|result|score|grade)\b/.test(f.t) && !/\b(scale|system|highest|lowest)\b/.test(f.t), val: (P, f) => { const e = edu(P, f); if (!e) return null; return f.long || /describe|text/.test(f.t) ? e.gpaText : e.gpa; } },
    { id: 'classification', test: (f) => SHORT(f) && f.level && /\b(classification|division|class of degree|honours class|distinction)\b/.test(f.t), val: eduV('classification') },
    { id: 'rank', test: (f) => SHORT(f) && f.level && /\b(class rank|rank in (class|batch|cohort)|position in (class|batch)|ranking)\b/.test(f.t), val: eduV('rank'), review: true },
    { id: 'thesisTitle', test: (f) => SHORT(f) && /\b(thesis|dissertation)( project)? title\b|\btitle of (your |the )?(thesis|dissertation|master'?s? project)\b/.test(f.t), val: (P, f) => (edu(P, f) || P.education.masters).thesisTitle },
    { id: 'thesisSupervisor', test: (f) => SHORT(f) && /\b(thesis|dissertation|project|research)?\s?(supervisor|advisor|adviser|guide|mentor)\b/.test(f.t) && !/e-?mail|phone/.test(f.t), val: (P, f) => (edu(P, f) || P.education.masters).thesisSupervisor },
    { id: 'board', test: (f) => SHORT(f) && /\b(board|examining body|exam(ination)? board)\b/.test(f.t), val: eduV('board') },
    { id: 'instructionLang', test: (f) => SHORT(f) && /\b(language|medium) of (instruction|teaching)|teaching language\b/.test(f.t), val: (P, f) => (edu(P, f) || P.education.masters).languageOfInstruction },
    { id: 'eduDuration', test: (f) => SHORT(f) && f.level && /\b(duration|length of (study|programme|program)|years of study|standard period)\b/.test(f.t), val: eduV('durationYears') },
    { id: 'eduStart', test: (f) => SHORT(f) && f.level && /\b(start|from|begin\w*|commenc\w*|enrol\w*|entry|admission|since)\b/.test(f.t) && /\b(date|year|month|from|since)\b|start/.test(f.t), val: (P, f) => { const e = edu(P, f); return e && e.startDate ? { date: e.startDate, gran: 'month' } : null; } },
    { id: 'eduEnd', test: (f) => SHORT(f) && f.level && /\b(graduat\w*|end|completion|complete|finish\w*|until|to|award(ed)?|passing|conferral|expected)\b/.test(f.t) && /\b(date|year|month|graduation|passing|to|until)\b/.test(f.t), val: (P, f) => { const e = edu(P, f); return e && e.endDate ? { date: e.endDate, gran: 'month' } : null; } },
    { id: 'eduYear', test: (f) => SHORT(f) && f.level && /^year$|\byear of (completion|passing)\b/.test(f.t), val: (P, f) => { const e = edu(P, f); return e ? (e.year || (e.endDate || '').slice(0, 4)) : null; } },
    { id: 'degreeName', test: (f) => SHORT(f) && f.level && /\b(type of degree|degree type|degree (title|name|awarded|obtained)|name of (the )?degree|qualification|degree)\b/.test(f.t) && !/\b(field|subject|level you|highest|other|any)\b/.test(f.t), val: (P, f) => { const e = edu(P, f); if (!e) return null; return f.isChoice ? (e.degreeShort || e.level) : e.degreeName; }, alt: (P, f) => { const e = edu(P, f); return e && e.level; } },
    { id: 'specialization', test: (f) => SHORT(f) && f.level && /\b(speciali[sz]ation|minor|concentration|track|stream)\b/.test(f.t), val: (P, f) => { const e = edu(P, f); return e ? (e.specialization || e.stream) : null; } },
    { id: 'fieldOfStudy', test: (f) => SHORT(f) && f.level && /\b(field of study|field|major|subject|discipline|programme|program|course|branch|area of study|main subject|study area)\b/.test(f.t) && !/\b(department|institution|university)\b/.test(f.t), val: (P, f) => { const e = edu(P, f); return e ? (e.fieldOfStudy || e.stream) : null; } },
    { id: 'department', test: (f) => SHORT(f) && f.level && /\b(department|faculty|school of|division|institute of)\b/.test(f.t) && !/\bname of (the )?(institution|university)\b/.test(f.t), val: eduV('department') },
    { id: 'eduCity', test: (f) => SHORT(f) && f.level && /\b(city|town|location|place)\b/.test(f.t), val: eduV('city') },
    { id: 'eduState', test: (f) => SHORT(f) && f.level && /\b(state|province|region)\b/.test(f.t) && !/statement|status/.test(f.t), val: eduV('state') },
    { id: 'eduCountry', test: (f) => SHORT(f) && f.level && /\bcountry\b/.test(f.t), val: eduV('country') },
    { id: 'institution', test: (f) => SHORT(f) && f.level && /\b(institution|university|college|school|institute|alma mater|name of (the )?(institution|university|college|school))\b/.test(f.t) && !/\b(website|url|city|country|address|e-?mail|state)\b/.test(f.t), val: (P, f) => {
        const e = edu(P, f); if (!e) return null;
        const wantsRegistry = /\bror\b|ror\.org|affiliat|registry|choose from (the )?dropdown|dropdown selection/.test(f.H + ' ' + f.t);
        return { institution: true, primary: wantsRegistry && e.institutionRegistryName ? e.institutionRegistryName : e.institution, alts: [e.institution, e.institutionRegistryName, e.affiliatedUniversity].filter(filled) };
      } },

    // ---- tests / exams ---------------------------------------------
    { id: 'englishTestTaken', test: (f) => f.isChoice && /\b(toefl|ielts|cambridge|english (language )?(test|certificate|exam))\b/.test(f.t) && /\b(taken|have you|do you have)\b/.test(f.t), val: (P) => !!P.tests.englishTest.taken },
    { id: 'englishProf', test: (f) => /\b(english (language )?(proficiency|skills|knowledge|level)|proof of english|language (skills|proficiency|certificat))\b/.test(f.t), val: (P, f) => (f.isChoice ? null : P.answers.englishProficiency), review: true },
    { id: 'gateRank', test: (f) => SHORT(f) && /\bgate\b/.test(f.t) && /\brank|air\b/.test(f.t), val: (P) => tval(P, 'gateDA', 'rank'), review: true },
    { id: 'gateScore', test: (f) => SHORT(f) && /\bgate\b/.test(f.t) && /\bscore|marks\b/.test(f.t), val: (P) => tval(P, 'gateDA', 'score'), review: true },
    { id: 'gateReg', test: (f) => SHORT(f) && /\bgate\b/.test(f.t) && /\b(registration|enrol\w*|roll) (no|number|id)\b/.test(f.t), val: (P) => tval(P, 'gateDA', 'registration'), review: true },
    { id: 'gatePaper', test: (f) => SHORT(f) && /\bgate\b/.test(f.t) && /\b(paper|discipline|subject)\b/.test(f.t), val: (P) => tval(P, 'gateDA', 'paper'), review: true },
    { id: 'jamRank', test: (f) => SHORT(f) && /\bjam\b/.test(f.t) && /\brank|air\b/.test(f.t), val: (P) => tval(P, 'jam', 'rank') },
    { id: 'kvpy', test: (f) => SHORT(f) && /\bkvpy\b/.test(f.t) && /\brank|air\b/.test(f.t), val: (P) => tval(P, 'kvpy', 'rank'), review: true },
    { id: 'github', test: (f) => SHORT(f) && /\bgit ?hub\b/.test(f.t), val: (P) => P.contact.github || '' },

    // ---- experience & standard yes/no questions ---------------------
    { id: 'currentPosition', test: (f) => SHORT(f) && /\b(current (position|occupation|status|job|role|employment)|occupation|job title|present position)\b/.test(f.t), val: (P) => P.experience.currentPosition },
    { id: 'currentOrg', test: (f) => SHORT(f) && /\b(current (employer|organi[sz]ation|institution|affiliation)|employer|affiliation)\b/.test(f.t), val: (P) => P.experience.currentOrganisation },
    { id: 'internAtHost', test: (f) => f.isChoice && /\b(internship|research stay|worked|employed|position|rotation)\b/.test(f.t) && /\b(previously|before|in the past|already)\b/.test(f.t), val: (P) => P.experience.internshipsAtHostBefore, review: true },
    { id: 'appliedBefore', test: (f) => f.isChoice && /\b(applied|application)\b.*\b(before|previously|in the past)\b/.test(f.t), val: () => false, review: true },
    { id: 'otherInternships', test: (f) => f.isChoice && /\b(done|completed|undertaken|had|have you (done|had|completed)|any (previous|prior|other)?)\b.*\binternships?\b|\b(previous|prior|past) internships?\b/.test(f.t) && !/\b(previously|before|in the past)\b.*\b(here|with us|at)\b/.test(f.t), val: (P) => P.experience.otherInternships, review: true },
    { id: 'internshipText', test: (f) => !f.isChoice && (/\b(previous|past|prior|other|earlier|list (your|any|all)|describe (your|any)|details of (your )?)\b.*\binternships?\b|\binternships? (experience|history|completed|undertaken|done)\b/.test(f.t)), val: (P) => (filled(P.experience.internshipsText) ? P.experience.internshipsText : { skip: 'empty-ok' }) },
    { id: 'labExpQ', test: (f) => f.isChoice && /\b(laborator\w*|lab|research) experience\b/.test(f.t), val: (P) => P.experience.labExperience },
    { id: 'labExpText', test: (f) => !f.isChoice && (/\b(laborator\w*|lab) experience\b|\blab you worked\b|\bwhich lab\b/.test(f.t)) && !/\bmost meaningful|paper|motivat/.test(f.t), val: (P) => P.experience.labExperienceText, review: true },
    { id: 'pubsQ', test: (f) => f.isChoice && /\bpublications?\b/.test(f.t), val: (P) => P.experience.publications },
    { id: 'pubsText', test: (f) => !f.isChoice && /\bpublications?\b|\bdois?\b/.test(f.t), val: (P) => (P.experience.publications ? P.experience.publicationsText : { skip: 'empty-ok' }) },
    { id: 'olympiad', test: (f) => /\bolympiads?\b/.test(f.t), val: (P, f) => (P.answers.olympiads ? null : (f.type === 'checkbox' ? { skip: 'empty-ok' } : (f.isChoice ? false : { skip: 'empty-ok' }))) },
    { id: 'awardsOther', test: (f) => f.type === 'checkbox' && /\bawards?\b/.test(f.t) && /\b(other academic|academic achievement)\b/.test(f.opt || ''), val: () => true, review: true },
    { id: 'awardsThesis', test: (f) => f.type === 'checkbox' && /\bawards?\b/.test(f.t) && /\b(thesis|publication)\b/.test(f.opt || ''), val: () => ({ skip: 'empty-ok' }) },
    { id: 'awardsQ', test: (f) => f.isChoice && /\b(awards?|prizes?|honou?rs)\b/.test(f.t), val: () => true, review: true },
    { id: 'awardsText', test: (f) => !f.isChoice && /\b(awards?|prizes?|honou?rs|distinctions?|achievements?)\b/.test(f.t) && !/\bmotivat|statement\b/.test(f.t), val: (P) => P.answers.awards, review: true },
    { id: 'scholarships', test: (f) => !f.isChoice && /\b(scholarships?|fellowships?|grants?) (held|received|awarded)|scholarships?\b/.test(f.t) && !/\bapply|applying\b/.test(f.t), val: (P) => P.answers.scholarships, review: true },
    { id: 'skills', test: (f) => /\b(skills?|techniques|methods you|expertise|competenc\w*|lab equipment|software proficiency)\b/.test(f.t) && !/\blanguage skills\b/.test(f.t), val: (P) => P.answers.skills, review: true },
    { id: 'languages', test: (f) => !f.isChoice && /\b(languages? (known|spoken)|which languages|languages)\b/.test(f.t), val: (P) => P.answers.languages, review: true },
    { id: 'otherApps', test: (f) => /\b(other (graduate )?(programs?|programmes?|applications?|institutions|universities|schools)|applying (to|at|for) other|applied (to|at|for) other|currently applying)\b/.test(f.t) || (/\b(university, country|program type)\b/.test(f.t)), val: (P) => (filled(P.answers.otherApplications) ? P.answers.otherApplications : { missing: 'answers.otherApplications (list the other programmes she is applying to)' }), review: true },
  ];

  const ESSAY = /\b(why|motivat\w*|statement|describe (your|a|the) (most|research|project|experience|interest)|explain|tell us|paper by|research (plan|proposal|interests? and)|goals?|what (would|do) you|cover letter|essay|in your own words|use your own words)\b/;

  /* ------------------------------------------------------------------ */
  /* Writing values into the page                                        */
  /* ------------------------------------------------------------------ */
  function setNative(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, 'value');
    if (d && d.set) d.set.call(el, v); else el.value = v;
  }
  function fire(el, types) {
    types.forEach((t) => el.dispatchEvent(new Event(t, { bubbles: true })));
  }
  function jq(el) {
    const $ = window.jQuery || window.$;
    if (!$ || typeof $ !== 'function' || !$.fn) return;
    try {
      const sib = el.nextElementSibling;
      if (sib && /chosen-container/.test(sib.className)) $(el).trigger('chosen:updated');
      if (sib && /bootstrap-select/.test(el.parentElement && el.parentElement.className) && $.fn.selectpicker) $(el).selectpicker('refresh');
    } catch (e) { /* ignore */ }
  }
  function typeText(el, v) {
    setNative(el, v);
    fire(el, ['input', 'change']);
    el.dispatchEvent(new Event('blur', { bubbles: false }));
    el.dispatchEvent(new Event('focusout', { bubbles: true }));
  }
  function chooseSelect(el, idx) {
    if (el.multiple) { Array.from(el.options).forEach((o) => { if (o.value === '' && o.selected) o.selected = false; }); el.options[idx].selected = true; }
    else { el.selectedIndex = idx; }
    fire(el, ['input', 'change']);
    jq(el);
  }
  function clickEl(el) {
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((t) =>
      el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })));
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Type into an autocomplete box and pick the closest suggestion.
  async function typeahead(el, wanted) {
    el.focus();
    typeText(el, '');
    const q = wanted[0].replace(/\(.*?\)/g, '').trim();
    for (const ch of [q]) {
      setNative(el, ch);
      fire(el, ['input']);
      el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a' }));
      el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a' }));
    }
    const SUG = '[role="option"], .ui-menu-item, .tt-suggestion, .autocomplete-suggestion, .select2-results__option, .awesomplete li, .typeahead li, .dropdown-menu li, .autocomplete-items div, datalist option';
    for (let i = 0; i < 12; i++) {
      await sleep(250);
      const opts = Array.from(document.querySelectorAll(SUG)).filter((o) => !isOurUi(o) && (o.tagName === 'OPTION' || isVisible(o)));
      if (opts.length) {
        const best = bestChoice(opts.map((o) => ({ text: o.textContent || o.value || '', value: o.value || '' })), wanted[0]) ||
          (wanted[1] && bestChoice(opts.map((o) => ({ text: o.textContent || '', value: '' })), wanted[1]));
        if (best) {
          const o = opts[best.index];
          if (o.tagName === 'OPTION') { typeText(el, o.value); return 'picked'; }
          clickEl(o); await sleep(150);
          return 'picked';
        }
        break;
      }
    }
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    typeText(el, wanted[0]);
    return 'typed';
  }

  // Select2 with remote search (no local options).
  async function select2Search(el, wanted) {
    const $ = window.jQuery;
    if (!$ || !$.fn || !$.fn.select2) return false;
    try {
      $(el).select2('open');
      await sleep(150);
      const box = document.querySelector('.select2-container--open .select2-search__field');
      if (!box) { $(el).select2('close'); return false; }
      setNative(box, wanted[0].replace(/\(.*?\)/g, '').trim());
      fire(box, ['input', 'keyup']);
      for (let i = 0; i < 12; i++) {
        await sleep(300);
        const opts = Array.from(document.querySelectorAll('.select2-container--open .select2-results__option')).filter((o) => !/loading|searching|no results/i.test(o.textContent));
        if (opts.length) {
          const best = bestChoice(opts.map((o) => ({ text: o.textContent, value: '' })), wanted[0]) || (wanted[1] && bestChoice(opts.map((o) => ({ text: o.textContent, value: '' })), wanted[1]));
          if (best) { clickEl(opts[best.index]); return true; }
          break;
        }
      }
      $(el).select2('close');
    } catch (e) { /* ignore */ }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* Describing each field                                               */
  /* ------------------------------------------------------------------ */
  function describe(el, prevQuestion, prevAddr) {
    const tag = el.tagName;
    const type = tag === 'SELECT' ? 'select' : tag === 'TEXTAREA' ? 'textarea' : (el.type || 'text').toLowerCase();
    let label = labelFor(el);
    const hint = hintFor(el);
    const attrs = splitAttr([el.name, el.id, el.getAttribute('autocomplete')].filter(Boolean).join(' '));
    const group = groupOf(el);
    const heads = headingsBefore(el);
    const legend = el.closest('fieldset') && el.closest('fieldset').querySelector('legend');
    const ctx = norm([legend && textOf(legend), ...heads].filter(Boolean).join(' | '));

    let L = norm(label), opt = '';
    if (type === 'radio' || type === 'checkbox') {
      opt = L;
      const q = norm(questionForChoice(el));
      if (type === 'checkbox') L = q ? q + ' :: ' + opt : opt;
      else { L = q; if (!L) { L = opt; opt = ''; } }
    }
    if (/^(if (yes|so)|please (describe|specify|explain) it|describe it|specify)\b/.test(L) && prevQuestion) L = L + ' :: ' + norm(prevQuestion);

    const H = norm(hint), A = attrs;
    const t = L || A || H;
    const levelTexts = [L.split(' :: ')[0], legend ? norm(textOf(legend)) : '', norm(heads[0] || ''), A];
    let level = levelOf(levelTexts), levelGuessed = false;
    const L0 = L.split(' :: ')[0];
    if (!level && EDU_Q.test(L0 || A) && !RX.school12.test(L0) && !RX.school10.test(L0) && !NOT_EDU.test(L0)) { level = 'masters'; levelGuessed = true; }
    const refText = L + ' | ' + norm(heads[0] || '') + ' | ' + norm(legend ? textOf(legend) : '');
    const isRef = RX.referee.test(refText) && !/\b(reference number|application reference|your reference)\b/.test(L);
    const addrCtx = RX.permanent.test(L) ? 'permanent' : RX.current.test(L) ? 'current' : RX.permanent.test(ctx) ? 'permanent' : (prevAddr || 'current');
    const isChoice = type === 'select' || type === 'radio';
    return {
      el, type, t, L, H, A, opt, ctx, level, levelGuessed, isRef, addr: addrCtx, rawHint: hint,
      long: t.length > 170 && !isChoice,
      isSelect: type === 'select', isTextarea: type === 'textarea', isChoice,
      ac: (el.getAttribute('autocomplete') || '').toLowerCase(),
      G: norm(group ? (labelFor(group) + ' ' + textOf(group)).slice(0, 300) : ''),
      required: el.required || el.getAttribute('aria-required') === 'true' || /\*\s*$/.test(label) || /\*/.test(label.slice(-3)),
      label: label || el.placeholder || el.name || el.id || '(unlabelled field)',
    };
  }

  function questionForChoice(el) {
    const fs = el.closest('fieldset');
    const fsOnlyThese = fs && el.name && fs.querySelectorAll(FIELD_SEL).length === fs.querySelectorAll('input[name="' + CSS.escape(el.name) + '"]').length;
    if (fsOnlyThese) { const lg = fs.querySelector('legend'); if (lg) return textOf(lg); }
    const rg = el.closest('[role="radiogroup"],[role="group"]');
    if (rg) { const t = rg.getAttribute('aria-label') || labelFor(rg); if (t) return t; }
    const name = el.name;
    let container = el.parentElement;
    for (let i = 0; i < 6 && container && container !== document.body; i++) {
      const same = name ? container.querySelectorAll('input[name="' + CSS.escape(name) + '"]').length : 1;
      const all = container.querySelectorAll('input[type="radio"],input[type="checkbox"]').length;
      if (all >= 2 || (name && same >= 2)) break;
      container = container.parentElement;
    }
    if (!container) return '';
    const all = container.querySelectorAll('input[type="radio"],input[type="checkbox"]').length;
    if (all < 2) return '';
    // Text inside the group, before its first option ("Degree completed? (o) Yes (o) No")
    let child = container.querySelector('input[type="radio"],input[type="checkbox"]');
    while (child && child.parentElement !== container) child = child.parentElement;
    const inner = child ? directTextBefore(container, child) : '';
    if (inner && inner.length <= 300) return inner;
    const before = labelFor(container);
    if (before) return before;
    if (fs) { const lg = fs.querySelector('legend'); if (lg) return textOf(lg); }
    return '';
  }

  /* ------------------------------------------------------------------ */
  /* Main pass                                                           */
  /* ------------------------------------------------------------------ */
  let DONE = new WeakMap(); // element -> status
  let REPORT = [];

  function record(f, status, value, note) {
    REPORT.push({ label: f.label.slice(0, 140), status, value: value == null ? '' : String(value).slice(0, 160), note: note || '', el: f.el, required: f.required });
  }

  function currentValueEmpty(el) {
    if (el.tagName === 'SELECT') {
      if (el.multiple) return Array.from(el.selectedOptions).every((o) => o.value === '' || PLACEHOLDER_OPT.test(o.text.trim()));
      const o = el.options[el.selectedIndex];
      return !o || o.value === '' || PLACEHOLDER_OPT.test(o.text.trim());
    }
    if (el.type === 'checkbox' || el.type === 'radio') return !el.checked;
    return !String(el.value || '').trim();
  }

  function matchRule(f, P, O) {
    O = O || {};
    for (const c of P.customAnswers || []) {
      if (!c || !c.match || c.match === '^$') continue;
      try { if (new RegExp(c.match, 'i').test(f.t)) return { rule: { id: 'custom', review: false }, value: c.value }; } catch (e) { /* bad regex */ }
    }
    for (const r of RULES) {
      let ok = false;
      try { ok = r.test(f); } catch (e) { ok = false; }
      if (!ok) continue;
      let v = null;
      try { v = r.val(P, f, O); } catch (e) { v = null; }
      if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
        return { rule: r, value: { missing: r.id } };
      }
      return { rule: r, value: v, alt: r.alt ? (() => { try { return r.alt(P, f, O); } catch (e) { return null; } })() : null };
    }
    return null;
  }

  async function applyValue(f, m, P, opts) {
    const el = f.el;
    let v = m.value;
    const review = !!m.rule.review;
    if (v && v.skip) { record(f, v.skip === 'empty-ok' ? 'none' : 'skipped', '', v.skip); return; }
    if (v && v.missing) { record(f, 'missing', '', 'Add to profile: ' + v.missing); return; }
    if (!opts.overwrite && !currentValueEmpty(el) && f.type !== 'radio' && f.type !== 'checkbox') { record(f, 'kept', el.value, 'already filled'); return; }

    // Resolve special values to text
    if (v && v.phone) {
      const p = P.contact;
      const ml = parseInt(el.getAttribute('maxlength') || '0', 10);
      const ph = (el.placeholder || '') + ' ' + f.H;
      v = (ml && ml <= 12) || /^\d{6,}$/.test(ph.trim()) ? p.phoneNational : p.phone;
      if (/\+\d+\//.test(ph)) v = p.phoneCountryCode + '/' + p.phoneNational;
    }
    let dateNote = '';
    if (v && v.date) {
      const wantsYear = /\byear\b/.test(f.t) && !/\b(month|date|day|dd|mm)\b/.test(f.t) && !['date', 'month'].includes(f.type);
      if (f.isChoice || wantsYear) { v = v.date.slice(0, 4); }
      else {
        const fmt = dateFormatFor(el, f.H);
        let iso = v.date;
        if (fmt && /DD|\bD\b/.test(fmt) && iso.length === 7) iso = iso + '-01';
        const r = formatDate(iso, fmt);
        v = r.text; if (!r.sure) dateNote = 'date format guessed';
      }
    }
    if (v && v.datePart) {
      const [Y, M, D] = v.iso.split('-');
      const part = /day|dd|tag/.test(v.datePart) ? 'd' : /month|mm|monat/.test(v.datePart) ? 'm' : 'y';
      if (f.isSelect) {
        const options = Array.from(el.options).map((o) => ({ text: o.text, value: o.value }));
        let idx = -1;
        if (part === 'm') idx = options.findIndex((o) => +o.value === +M || +o.text === +M || norm(o.text).startsWith(MONTHS[+M - 1].slice(0, 3)));
        else { const want = part === 'd' ? +D : +Y; idx = options.findIndex((o) => +o.value === want || +o.text === want); }
        if (idx >= 0) { if (!opts.dryRun) chooseSelect(el, idx); record(f, 'filled', options[idx].text); }
        else record(f, 'todo', '', 'could not match date part');
        return;
      }
      v = part === 'd' ? D : part === 'm' ? M : Y;
    }
    if (v && v.institution) {
      const wanted = [v.primary, ...v.alts.filter((a) => a !== v.primary)];
      if (f.isSelect) {
        const options = Array.from(el.options).map((o) => ({ text: o.text, value: o.value }));
        let best = null; for (const w of wanted) { best = bestChoice(options, w); if (best) break; }
        if (best) { if (!opts.dryRun) chooseSelect(el, best.index); record(f, 'review', options[best.index].text, 'institution picked from list'); return; }
        if (!opts.dryRun && await select2Search(el, wanted)) { record(f, 'review', wanted[0], 'picked from search results'); return; }
        record(f, 'todo', wanted[0], 'pick the institution in the list'); return;
      }
      const looksAuto = el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') || el.getAttribute('list') ||
        /autocomplete|typeahead|tt-input|ui-autocomplete-input|awesomplete|search/.test(el.className + ' ' + (el.getAttribute('data-provide') || '')) || /dropdown/.test(f.H);
      if (opts.dryRun) { record(f, 'preview', wanted[0]); return; }
      if (looksAuto) {
        const how = await typeahead(el, wanted);
        record(f, 'review', el.value || wanted[0], how === 'picked' ? 'picked from suggestions - check it' : 'typed; choose from the dropdown if one appears');
      } else { typeText(el, wanted[0]); record(f, 'filled', wanted[0]); }
      return;
    }

    // Choice-type elements
    if (f.type === 'checkbox') {
      const want = v === true || /^(yes|true|y)$/i.test(String(v));
      if (el.checked !== want) { if (!opts.dryRun) clickEl(el); }
      record(f, review ? 'review' : 'filled', want ? 'ticked' : 'left unticked');
      return;
    }
    if (f.type === 'radio') {
      const name = el.name;
      const radios = name ? Array.from(document.querySelectorAll('input[type="radio"][name="' + CSS.escape(name) + '"]')) : [el];
      const options = radios.map((r) => ({ text: labelFor(r) || r.value, value: r.value }));
      const best = bestChoice(options, v) || (m.alt != null && bestChoice(options, m.alt));
      radios.forEach((r) => DONE.set(r, 'group'));
      if (best) { if (!opts.dryRun) { clickEl(radios[best.index]); if (!radios[best.index].checked) { radios[best.index].checked = true; fire(radios[best.index], ['change']); } } record(f, review || best.score < 80 ? 'review' : 'filled', options[best.index].text); }
      else record(f, 'todo', String(v), 'no matching option');
      return;
    }
    if (f.isSelect) {
      const options = Array.from(el.options).map((o) => ({ text: o.text, value: o.value }));
      let best = bestChoice(options, v);
      if (!best && m.alt != null) best = bestChoice(options, m.alt);
      if (!best && m.rule.needOption) { record(f, 'skipped', '', 'no matching option'); return; }
      if (best) { if (!opts.dryRun) chooseSelect(el, best.index); record(f, review || best.score < 80 ? 'review' : 'filled', options[best.index].text, best.score < 80 ? 'closest option' : ''); }
      else record(f, 'todo', String(v), 'no matching option - choose manually');
      return;
    }

    // Text-like
    let text = typeof v === 'boolean' ? yesno(v) : String(v);
    if (f.type === 'number') text = text.replace(/[^0-9.\-]/g, '');
    const ml = parseInt(el.getAttribute('maxlength') || '0', 10);
    if (ml > 0 && text.length > ml) text = text.slice(0, ml);
    if (opts.dryRun) { record(f, 'preview', text); return; }
    typeText(el, text);
    record(f, review || dateNote ? 'review' : 'filled', text, dateNote);
  }

  async function pass(P, opts) {
    collectHeadings();
    const els = Array.from(document.querySelectorAll(FIELD_SEL)).filter((el) => !DONE.has(el) && usable(el));
    let acted = 0, prevQ = '', prevAddr = null;
    for (const el of els) {
      if (DONE.has(el)) continue;
      const f = describe(el, prevQ, prevAddr);
      prevQ = f.L.split(' :: ')[0];
      if (/\b(address|street|city|town|postal|zip|pin|state|province|country)\b/.test(f.L) && !f.level) prevAddr = f.addr;
      else if (!/\b(address|street|city|town|postal|zip|pin|state|province|country)\b/.test(f.L)) prevAddr = null;
      DONE.set(el, 'seen');
      // Open questions: draft an answer in the chosen style if asked to.
      const essayish = (f.isTextarea || f.long || ((f.type === 'text' || f.type === 'search') && ESSAY.test(f.t) && f.t.length > 18)) &&
        !f.isRef && !['file', 'password', 'email', 'tel', 'number', 'date', 'url', 'month'].includes(f.type);
      // Questions the profile already answers word for word keep that answer.
      const pre = essayish ? matchRule(f, P, opts) : null;
      const profileText = pre && ['internshipText', 'labExpText', 'pubsText', 'awardsText', 'scholarships', 'skills', 'languages', 'englishProf', 'otherApps', 'addrLine1', 'progLangs', 'custom', 'upload', 'referee', 'consent'].includes(pre.rule.id);
      if (opts.write && essayish && !profileText && window.__ccWriter) {
        let d = null;
        try {
          d = window.__ccWriter.draft(f.label + (f.L.includes(' :: ') ? ' ' + f.L.split(' :: ')[1] : ''), P, {
            tone: opts.tone, mode: opts.mode, role: opts.role, org: opts.org, page: PAGE,
            hint: f.rawHint, maxlength: parseInt(el.getAttribute('maxlength') || '0', 10), isLong: f.isTextarea || f.long,
          });
        } catch (e) { d = null; }
        if (d && d.text) { if (applyDraft(f, d, opts)) acted++; continue; }
        if (d && d.skip) { record(f, f.required ? 'todo' : 'skipped', '', d.skip); continue; }
      }
      let m = matchRule(f, P, opts);
      if (!m && f.isTextarea || (!m && f.long)) { record(f, f.required ? 'todo' : 'skipped', '', ESSAY.test(f.t) ? (opts.write ? 'open question the drafter does not cover - write it yourself' : 'essay/statement - write it yourself (or turn on drafting)') : 'not recognised'); continue; }
      if (!m) {
        if (f.type === 'checkbox' || f.type === 'radio') { if (f.required) record(f, 'todo', '', 'not recognised'); continue; }
        if (currentValueEmpty(el)) record(f, f.required ? 'todo' : 'unknown', '', 'not recognised');
        continue;
      }
      if (f.long && !['skills', 'labExpText', 'awardsText', 'otherApps', 'englishProf', 'languages', 'pubsText', 'internshipText', 'custom', 'upload', 'referee', 'consent', 'researchChoice', 'howHeard', 'visited', 'addrLine1', 'scholarships', 'olympiad', 'awardsOther', 'awardsThesis', 'progLangs', 'referral', 'eeo'].includes(m.rule.id)) {
        record(f, f.required ? 'todo' : 'skipped', '', 'essay/statement - write it yourself'); continue;
      }
      const before = REPORT.length;
      await applyValue(f, m, P, opts);
      const last = REPORT[REPORT.length - 1];
      if (REPORT.length > before && last && ['filled', 'review'].includes(last.status)) acted++;
      if (!opts.dryRun && (f.isChoice || f.type === 'checkbox')) await sleep(120);
    }
    // Google Forms / Microsoft Forms style questions built from ARIA widgets.
    for (const a of ariaFields()) {
      if (DONE.has(a.el)) continue;
      DONE.set(a.el, 'seen');
      const f = describeAria(a);
      const m = matchRule(f, P, opts);
      if (!m) { if (f.required) record(f, 'todo', '', 'not recognised'); continue; }
      const before = REPORT.length;
      await applyAria(f, m, P, opts);
      const last = REPORT[REPORT.length - 1];
      if (REPORT.length > before && last && ['filled', 'review'].includes(last.status)) acted++;
      if (!opts.dryRun) await sleep(120);
    }
    return acted;
  }

  function wordCount(s) { return (String(s).trim().match(/\S+/g) || []).length; }
  function applyDraft(f, d, opts) {
    const el = f.el;
    if (!opts.overwrite && !currentValueEmpty(el)) { record(f, 'kept', el.value, 'already filled'); return false; }
    if (opts.dryRun) { record(f, 'preview', d.text, 'draft (' + d.tone + ')'); return false; }
    typeText(el, d.text);
    const notes = ['draft in ' + d.tone + ' style - read and edit before submitting'];
    if (d.cut) notes.push('shortened to fit the limit');
    if (d.minWords && wordCount(d.text) < d.minWords) notes.push('shorter than the ' + d.minWords + '-word minimum - add to it');
    record(f, 'review', d.text, notes.join('; '));
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* ARIA widgets (Google Forms, Microsoft Forms, custom portals)        */
  /* ------------------------------------------------------------------ */
  const optText = (o) => (o.getAttribute('aria-label') || o.getAttribute('data-value') || o.getAttribute('data-answer-value') || textOf(o) || '').trim();
  function ariaQuestion(el) {
    const lb = el.getAttribute('aria-labelledby');
    if (lb) { const t = lb.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map(textOf).join(' '); if (t) return t; }
    if (el.getAttribute('role') !== 'checkbox') { const al = el.getAttribute('aria-label'); if (al && al.trim()) return al.trim(); }
    const item = el.closest('[role="listitem"], fieldset, [data-params]');
    if (item) { const h = item.querySelector('[role="heading"], legend'); if (h) return textOf(h); }
    return labelFor(el);
  }
  function ariaFields() {
    const out = [];
    document.querySelectorAll('[role="radiogroup"]').forEach((g) => {
      if (DONE.has(g) || isOurUi(g) || !isVisible(g) || g.querySelector('input[type="radio"]')) return;
      const o = Array.from(g.querySelectorAll('[role="radio"]'));
      if (o.length) out.push({ kind: 'radio', el: g, opts: o });
    });
    document.querySelectorAll('[role="listbox"]').forEach((lb) => {
      if (DONE.has(lb) || isOurUi(lb) || !isVisible(lb) || lb.tagName === 'SELECT' || lb.closest('select') || lb.closest(WIDGET_INTERNALS)) return;
      const o = Array.from(lb.querySelectorAll('[role="option"]'));
      if (o.length) out.push({ kind: 'select', el: lb, opts: o });
    });
    document.querySelectorAll('[role="checkbox"]').forEach((cb) => {
      if (DONE.has(cb) || isOurUi(cb) || cb.tagName === 'INPUT' || !isVisible(cb)) return;
      out.push({ kind: 'checkbox', el: cb, opts: [] });
    });
    return out;
  }
  function describeAria(a) {
    const el = a.el;
    let q, opt = '';
    if (a.kind === 'checkbox') {
      opt = optText(el);
      const grp = el.closest('[role="group"], [role="list"], [role="listitem"], fieldset');
      q = grp ? ariaQuestion(grp) : '';
    } else q = ariaQuestion(el);
    const Lq = norm(q), O = norm(opt);
    const L = a.kind === 'checkbox' ? (Lq ? Lq + ' :: ' + O : O) : Lq;
    const heads = headingsBefore(el);
    const ctx = norm(heads.join(' | '));
    let level = levelOf([Lq, norm(heads[0] || '')]), levelGuessed = false;
    if (!level && EDU_Q.test(Lq) && !RX.school12.test(Lq) && !RX.school10.test(Lq) && !NOT_EDU.test(Lq)) { level = 'masters'; levelGuessed = true; }
    return {
      el, aria: a.kind, ariaOpts: a.opts, type: a.kind, t: L, L, H: '', A: '', opt: O, ctx, level, levelGuessed,
      isRef: RX.referee.test(L + ' | ' + norm(heads[0] || '')), addr: 'current', long: false,
      isSelect: a.kind === 'select', isTextarea: false, isChoice: a.kind !== 'checkbox', ac: '', G: '',
      required: el.getAttribute('aria-required') === 'true' || /\*\s*$/.test(q),
      label: (a.kind === 'checkbox' ? (q ? q + ' :: ' + opt : opt) : q) || '(unlabelled question)',
    };
  }
  async function applyAria(f, m, P, opts) {
    let v = m.value; const review = !!m.rule.review;
    if (v && v.skip) { record(f, v.skip === 'empty-ok' ? 'none' : 'skipped', '', v.skip); return; }
    if (v && v.missing) { record(f, 'missing', '', 'Add to profile: ' + v.missing); return; }
    if (v && v.date) v = v.date.slice(0, 4);
    if (v && v.institution) v = v.primary;
    if (v && v.phone) v = P.contact.phone;
    if (f.aria === 'checkbox') {
      const want = v === true || /^(yes|true|y)$/i.test(String(v));
      const on = f.el.getAttribute('aria-checked') === 'true';
      if (on !== want && !opts.dryRun) clickEl(f.el);
      record(f, review ? 'review' : 'filled', want ? 'ticked' : 'left unticked');
      return;
    }
    const options = f.ariaOpts.map((o) => ({ text: optText(o), value: o.getAttribute('data-value') || '' }));
    const best = bestChoice(options, v) || (m.alt != null && bestChoice(options, m.alt));
    if (!best) { record(f, 'todo', String(v), 'no matching option - choose manually'); return; }
    const chosen = options[best.index];
    if (opts.dryRun) { record(f, 'preview', chosen.text); return; }
    if (f.aria === 'radio') {
      clickEl(f.ariaOpts[best.index]);
    } else {
      clickEl(f.el);
      await sleep(250);
      const vis = Array.from(document.querySelectorAll('[role="option"]')).filter((o) => !isOurUi(o) && isVisible(o) && (optText(o) === chosen.text || (chosen.value && o.getAttribute('data-value') === chosen.value)));
      const target = vis.find((o) => !f.el.contains(o)) || vis[0] || f.ariaOpts[best.index];
      clickEl(target);
      await sleep(150);
    }
    record(f, review || best.score < 80 ? 'review' : 'filled', chosen.text);
  }

  // What organisation and role is this page for? (prefills the popup)
  let PAGE = '';
  function detectContext() {
    const meta = (n) => { const m = document.querySelector('meta[property="' + n + '"],meta[name="' + n + '"]'); return m ? (m.getAttribute('content') || '').trim() : ''; };
    const title = (document.title || '').trim();
    const h1el = document.querySelector('h1, [role="heading"][aria-level="1"]');
    const h1 = h1el ? textOf(h1el).trim() : '';
    let org = meta('og:site_name') || meta('application-name') || '', role = '';
    const ROLEY = /\b(intern(ship)?|position|program(me)?|fellow(ship)?|role|job|opening|engineer|scientist|analyst|developer|researcher|assistant|trainee)\b/i;
    const pats = [/job application for (.+?) at (.+)$/i, /^apply(?: now)?(?: for| to)?:? (.+?) (?:at|@) (.+)$/i, /^(.+?) (?:at|@) (.+?)(?:\s+[-|].*)?$/i];
    for (const src of [h1, title]) {
      for (const rx of pats) { const mm = src.match(rx); if (mm) { role = mm[1].trim(); org = org || mm[2].trim(); break; } }
      if (role) break;
    }
    if (!role) {
      const mm = (title || h1).match(/^(.+?)\s+[-|]\s+(.+)$/);
      if (mm) { const a = mm[1].trim(), b = mm[2].trim(); if (ROLEY.test(a) && !ROLEY.test(b)) { role = a; org = org || b; } else { org = org || a; role = b; } }
    }
    if (!role && h1 && h1.length <= 90) role = h1;
    if (/google|forms|microsoft/i.test(org)) org = '';
    return { org: org.slice(0, 80), role: role.replace(/\s+(application( form)?|form)$/i, '').slice(0, 90), title };
  }

  /* ------------------------------------------------------------------ */
  /* On-page report                                                      */
  /* ------------------------------------------------------------------ */
  const COLORS = { filled: '#2e9e5b', review: '#e0a100', todo: '#d64545', missing: '#d64545', skipped: '#8a94a6', preview: '#3b7ddd', kept: '#2e9e5b' };
  const SAVED = new WeakMap();
  function mark(entry) {
    const c = COLORS[entry.status]; if (!c) return;
    const target = enhancedProxy(entry.el) || (entry.el.type === 'radio' || entry.el.type === 'checkbox' ? (entry.el.closest('label') || entry.el) : entry.el);
    if (!SAVED.has(target)) SAVED.set(target, { outline: target.style.outline, offset: target.style.outlineOffset });
    target.style.outline = '2px ' + (entry.status === 'todo' || entry.status === 'missing' ? 'dashed ' : 'solid ') + c;
    target.style.outlineOffset = '2px';
    target.setAttribute('data-cc-af-mark', entry.status);
  }
  function clearMarks() {
    document.querySelectorAll('[data-cc-af-mark]').forEach((t) => {
      const s = SAVED.get(t); t.style.outline = s ? s.outline : ''; t.style.outlineOffset = s ? s.offset : ''; t.removeAttribute('data-cc-af-mark');
    });
    const p = document.querySelector('[' + UI_ATTR + '="panel"]'); if (p) p.remove();
  }

  function panel(report) {
    if (window.top !== window) return;
    const old = document.querySelector('[' + UI_ATTR + '="panel"]'); if (old) old.remove();
    const host = document.createElement('div');
    host.setAttribute(UI_ATTR, 'panel');
    host.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'open' });
    const groups = [
      ['todo', 'Left for you', report.filter((r) => r.status === 'todo' || r.status === 'missing' || (r.status === 'skipped' && r.required && r.note !== 'referee' && r.note !== 'upload'))],
      ['review', 'Filled - please check', report.filter((r) => r.status === 'review')],
      ['filled', 'Filled', report.filter((r) => r.status === 'filled' || r.status === 'kept')],
      ['skipped', 'Not touched (uploads, referees, essays, consent)', report.filter((r) => r.status === 'skipped' && !(r.required && r.note !== 'referee' && r.note !== 'upload'))],
      ['preview', 'Would fill (preview)', report.filter((r) => r.status === 'preview')],
    ].filter((g) => g[2].length);
    root.innerHTML = '<style>' +
      '.box{font:13px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#fff;color:#1d2433;width:330px;max-height:70vh;overflow:auto;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.25);border:1px solid #d9dee8}' +
      '.hd{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:#344D80;color:#fff;border-radius:10px 10px 0 0;position:sticky;top:0}' +
      '.hd b{font-size:13px}.x{cursor:pointer;background:none;border:0;color:#fff;font-size:16px}' +
      '.g{padding:6px 12px 8px;border-top:1px solid #eef1f6}.gt{font-weight:600;margin:4px 0}' +
      '.it{display:block;padding:3px 6px;margin:2px 0;border-left:3px solid;border-radius:3px;cursor:pointer;background:#f7f9fc;font-size:12px}' +
      '.it:hover{background:#eef3fb}.v{color:#5b6473}.n{color:#a3620a}.ft{padding:8px 12px;color:#5b6473;font-size:11px;border-top:1px solid #eef1f6}' +
      '</style><div class="box"><div class="hd"><b>Autofill</b><button class="x" title="Close and clear marks">×</button></div></div>';
    const box = root.querySelector('.box');
    groups.forEach(([key, title, items]) => {
      const g = document.createElement('div'); g.className = 'g';
      g.innerHTML = '<div class="gt">' + title + ' (' + items.length + ')</div>';
      items.forEach((r) => {
        const a = document.createElement('span'); a.className = 'it'; a.style.borderColor = COLORS[r.status] || '#8a94a6';
        a.textContent = r.label.replace(/\s*\*\s*$/, '');
        if (r.value) { const s = document.createElement('div'); s.className = 'v'; s.textContent = '→ ' + r.value; a.appendChild(s); }
        if (r.note && r.note !== 'empty-ok') { const s = document.createElement('div'); s.className = 'n'; s.textContent = r.note; a.appendChild(s); }
        a.addEventListener('click', () => { const t = enhancedProxy(r.el) || r.el; t.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
        g.appendChild(a);
      });
      box.appendChild(g);
    });
    const ft = document.createElement('div'); ft.className = 'ft';
    ft.textContent = 'Nothing was saved or submitted. Amber fields (including drafted answers) need your check, red ones need you. Then press the page\'s own Save/Next/Submit. On the next page, run the autofill again.';
    box.appendChild(ft);
    root.querySelector('.x').addEventListener('click', clearMarks);
    document.documentElement.appendChild(host);
  }

  /* ------------------------------------------------------------------ */
  async function run(P, opts) {
    opts = Object.assign({ overwrite: false, dryRun: false, maxPasses: 4 }, opts || {});
    REPORT = [];
    DONE = new WeakMap();
    clearMarks();
    try { const c = detectContext(); PAGE = [c.title, c.role, c.org, (document.querySelector('meta[name="description"]') || {}).content || ''].join(' '); } catch (e) { PAGE = document.title || ''; }
    for (let i = 0; i < opts.maxPasses; i++) {
      const acted = await pass(P, opts);
      if (opts.dryRun || acted === 0) break;
      await sleep(600); // let the page reveal follow-up questions
    }
    // de-duplicate radio-group entries
    const seen = new Set();
    REPORT = REPORT.filter((r) => { const k = r.el.type === 'radio' ? 'r:' + r.el.name : r.el; if (seen.has(k)) return false; seen.add(k); return true; });
    REPORT.forEach(mark);
    panel(REPORT);
    const count = (s) => REPORT.filter((r) => s.includes(r.status)).length;
    return {
      url: location.href, frame: window.top === window ? 'top' : 'frame',
      filled: count(['filled', 'kept']), review: count(['review']), todo: count(['todo', 'missing']), skipped: count(['skipped']), preview: count(['preview']),
      items: REPORT.filter((r) => r.status !== 'none' && r.status !== 'unknown').map((r) => ({ label: r.label, status: r.status, value: r.value, note: r.note })),
    };
  }

  // Lets tests and the popup inspect how a field is understood.
  function explain(el) { collectHeadings(); const f = describe(el, ''); return { t: f.t, level: f.level, ctx: f.ctx, addr: f.addr, isRef: f.isRef, H: f.H }; }

  window.__ccAutofill = {
    version: VERSION,
    run,
    clear: () => { clearMarks(); },
    reset: () => { clearMarks(); },
    explain,
    detectContext,
  };
})();
