/*
 * Application Autofill - answer writer.
 * Drafts short free-text answers ("Why this internship?", "Tell us about yourself",
 * "Describe a project", cover letters...) from the facts in the profile, in one of
 * three styles: formal, academic or informal. Offline, no AI service, no network.
 *
 * Every draft is returned for the filler to mark amber ("check this"). It does not
 * draft long statements of purpose, research proposals, essays over ~400 words,
 * coding/assessment tasks, or questions it cannot place; those stay with the person.
 */
(function () {
  'use strict';
  const VERSION = '2.0.0';
  if (window.__ccWriter && window.__ccWriter.version === VERSION) return;

  const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
  const filled = (v) => v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '');
  const words = (s) => (String(s).trim().match(/\S+/g) || []).length;
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const lowerFirst = (s) => (s && !/^[A-Z]{2}|^I\b|^[A-Z][a-z]+-[A-Z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
  const both = (a, b) => (!b ? a : a + (/\band\b/.test(a + ' ' + b) ? ', as well as ' : ' and ') + b);
  // "I am working on X" for current work, "I built X" for finished work.
  function did(h, tone, lead, also) {
    if (!h) return '';
    const v = (h.verb || 'worked on') + ' ';
    const a = also ? 'also ' : '';
    if (h.current) return (tone === 'informal' ? (lead && !also ? "Right now I'm working on " : "I'm " + a + 'working on ') : (lead && !also ? 'I am currently working on ' : 'I am ' + a + 'working on ')) + h.short;
    return (tone === 'informal' ? "I've " : 'I have ') + a + v + h.short;
  }
  const aOrAn = (w) => (/^[aeiou]/i.test(w) && !/^(uni|use|eu)/i.test(w) ? 'an' : 'a');
  const informalize = (s) => s
    .replace(/\bI am\b/g, "I'm").replace(/\bI have\b/g, "I've").replace(/\bI would\b/g, "I'd")
    .replace(/\bdo not\b/g, "don't").replace(/\bIt is\b/g, "It's").replace(/\bit is\b/g, "it's")
    .replace(/\bthat is\b/g, "that's").replace(/\bI will\b/g, "I'll").replace(/\bcannot\b/g, "can't");

  /* ------------------------------------------------------------------ */
  /* What kind of question is it?                                        */
  /* ------------------------------------------------------------------ */
  // Order matters: the first match wins.
  const CATEGORIES = [
    ['cover', /\bcover(ing)? letter\b/],
    ['hire', /\bwhy should (we|you be) (hire|select|choose|pick|shortlist)|why (are you|would you be|you are) (a |the )?(good|great|strong|right|best|ideal|suitable) (fit|candidate|match|person)|what makes you (a |the )?(good|suitable|right|strong|ideal|best)|what (can|will|would) you (bring|offer|contribute)|why (should we consider|you\b)/],
    ['why', /\bwhy (do you want|are you (interested|applying)|would you like|do you wish|this (role|internship|position|company|organi[sz]ation|program\w*|opportunity|lab|team|project)|us\b|our\b|join)|what (interests|excites|attracts|motivates) you|\bmotivation\b|reasons? (for|behind) (applying|your application)|interest in (this|the|our|joining)|statement of interest/],
    ['about', /\btell (us|me) (a bit |a little )?about yourself|introduce yourself|about yourself|describe yourself|(short|brief) (bio|biography|introduction|intro|summary)|who are you|profile summary|summary of (your )?(profile|background)|your background/],
    ['research', /\bresearch (interests?|experience|background|focus|areas?)\b|describe your research|current research/],
    ['challenge', /\b(challeng\w*|difficult\w*|obstacle|setback|failure|problem you (solved|faced|overcame)|overc[oa]me)\b/],
    ['team', /\b(team ?work|worked (in|with|as part of) a team|leadership|led (a|an|the)|lead (a|an|the)|collaborat\w*|conflict)\b/],
    ['experience', /\b(describe|tell us about|share|explain|summari[sz]e|walk us through)\b.*\b(project|experience|work|accomplishment|achievement)|\b(relevant|previous|prior|past|technical|work|industry|research|internship) experience\b|projects? (you('ve| have)|that you) (worked|built|done|completed|led)|most (significant|relevant|challenging|proud|interesting|impactful) (project|work|accomplishment|achievement)|tell us about (a|one|your) project|portfolio of work/],
    ['goals', /\b(career (goals?|plans?|aspirations?|objectives?)|long[- ]term (goals?|plans?)|short[- ]term goals?|where do you see yourself|future plans|what do you (hope|want|expect|wish|aim) to (learn|gain|achieve|get)|learning (goals|objectives|outcomes)|what will you gain|expectations? from (this|the) (internship|role|program\w*))\b/],
    ['skills', /\b(what|which|describe|list|mention|summari[sz]e|key|relevant|technical)\b.*\bskills?\b|\bskills? (you have|relevant)/],
    ['availability', /\b(availability|available|when can you (start|join))\b/],
    ['additional', /\b(anything else|additional (information|comments|details|remarks)|other (comments|information|remarks)|is there anything|any (other )?(comments|questions) for us)\b/],
  ];

  // Left for the person, whatever the style.
  const NEVER = /\b(statement of purpose|personal statement|research (proposal|plan|statement)|motivation letter|letter of motivation|essay|assignment|assessment|solve|write (a|the) (code|function|program|query)|algorithm|puzzle|case study|explain (the|how) .* works|paper by|critique|summari[sz]e (the|this|a) (paper|article)|diversity statement|which (research )?groups?|research groups? (you|that|of interest)|affiliat\w* (with|to) (a )?(research )?group|academic home|which (professors?|faculty|supervisors?|advisors?|labs?)|potential (supervisors?|advisors?|mentors?)|faculty members? (you|whose))\b/;

  function classify(q) {
    const t = norm(q);
    if (!t) return null;
    if (NEVER.test(t)) return 'never';
    for (const [cat, rx] of CATEGORIES) if (rx.test(t)) return cat;
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Limits                                                              */
  /* ------------------------------------------------------------------ */
  function limitsFor(q, hint, maxlength, isLong) {
    const s = norm(q + ' ' + hint);
    let maxWords = 0, maxChars = 0;
    let m = s.match(/(?:max(?:imum)?|up to|not (?:more|exceed\w*) than|no more than|within|limit(?:ed)? to|word limit:?|in|under|less than|at most)\s*(?:of\s*)?(\d{2,4})\s*words?/) ||
            s.match(/(\d{2,4})\s*words?\s*(?:max(?:imum)?|or (?:less|fewer)|limit)/) ||
            s.match(/\((\d{2,4})\s*words?\)/) || s.match(/(\d{2,4})\s*-\s*word/);
    if (m) maxWords = parseInt(m[1], 10);
    m = s.match(/(?:max(?:imum)?|up to|not (?:more|exceed\w*) than|no more than|within|limit(?:ed)? to|in|under|less than|at most)\s*(?:of\s*)?(\d{2,5})\s*char/) || s.match(/(\d{2,5})\s*char\w*\s*(?:max|limit|or less)/) || s.match(/\((\d{2,5})\s*char/);
    if (m) maxChars = parseInt(m[1], 10);
    if (maxlength > 0) maxChars = maxChars ? Math.min(maxChars, maxlength) : maxlength;
    const minWords = (s.match(/(?:min(?:imum)?|at least)\s*(?:of\s*)?(\d{2,4})\s*words?/) || [])[1];
    // No stated limit: a paragraph for big boxes, a sentence or two for small ones.
    const soft = isLong ? 170 : 45;
    return { maxWords, maxChars, minWords: minWords ? parseInt(minWords, 10) : 0, soft };
  }

  /* ------------------------------------------------------------------ */
  /* Which projects to talk about                                        */
  /* ------------------------------------------------------------------ */
  const MODE_TAGS = {
    phd: ['research', 'bayesian', 'statistics', 'uncertainty', 'gaussian process'],
    research: ['research', 'bayesian', 'statistics', 'uncertainty', 'gaussian process', 'ml'],
    industry: ['software', 'engineering', 'python', 'product', 'open source', 'deep learning', 'pytorch', 'data science', 'ml'],
  };
  function pickHighlights(P, ctx, n) {
    const hl = ((P.story && P.story.highlights) || []).filter((h) => h && filled(h.short));
    const text = norm([ctx.role, ctx.org, ctx.page, ctx.q].join(' '));
    const bias = MODE_TAGS[ctx.mode] || MODE_TAGS.research;
    const scored = hl.map((h, i) => {
      let s = 0;
      (h.tags || []).forEach((tg) => { if (text.includes(norm(tg))) s += 3; if (bias.includes(tg)) s += 1; });
      if (/\b(ml|machine learning|ai|data)\b/.test(text) && (h.tags || []).includes('ml')) s += 2;
      return { h, s: s - i * 0.01 };
    });
    scored.sort((a, b) => b.s - a.s);
    return scored.slice(0, n).map((x) => x.h);
  }

  /* ------------------------------------------------------------------ */
  /* The three styles                                                    */
  /* ------------------------------------------------------------------ */
  // Each builder returns sentences as [text, priority]; priority 1 is kept first.
  function build(cat, tone, c) {
    const S = c.S, P = c.P, h1 = c.hl[0], h2 = c.hl[1], h3 = c.hl[2];
    const role = c.role, org = c.org;
    const roleIsProg = /\b(internship|programme|program|fellowship|school|scheme|cohort|initiative|position|role|post|opening)\b/i.test(role);
    const roleTxt = role ? (roleIsProg ? role : role + ' role') : (c.mode === 'phd' ? 'programme' : c.mode === 'industry' ? 'role' : 'internship');
    const atOrg = org ? ' at ' + org : '';
    const theTeam = org ? org : (c.mode === 'phd' ? 'your group' : 'your team');
    const isProgramme = /\b(internship|programme|program|fellowship|school|scheme|cohort|initiative)\b/i.test(role);
    const joinAs = role ? (isProgramme ? ' through the ' + role : ' as ' + aOrAn(role) + ' ' + role) : '';
    const proud = /\b(proud|proudest)\b/.test(norm(c.q));
    const single = proud || /\b(a|one|the|single) (project|piece of work|accomplishment|achievement)\b/.test(norm(c.q));
    const st = S.strengths || [];
    const who = S.whoIAm, focus = S.focus;
    const det = (h) => (h && filled(h.detail) ? h.detail : '');
    const I = (s) => (tone === 'informal' ? informalize(s) : s);
    const out = [];
    const add = (t, p) => { if (t && t.trim()) out.push([I(t.trim()), p]); };

    if (cat === 'why') {
      if (tone === 'formal') {
        add(`I am applying for the ${roleTxt}${atOrg} because it closely matches my work in ${focus}.`, 1);
        if (h1) add(`${cap(did(h1, tone, true))}.`, 1);
        if (h1) add(det(h1), 2);
        if (h2) add(`${cap(did(h2, tone, false, true))}.`, 3);
        add(`This opportunity would allow me to learn ${S.learnHope}, and I could bring my experience in ${st[0] || 'machine learning'}.`, 2);
        add(`I would welcome the chance to join ${theTeam}.`, 3);
      } else if (tone === 'academic') {
        add(`My work centres on ${focus}, and the ${roleTxt}${atOrg} is closely aligned with these interests.`, 1);
        if (h1) add(`This is reflected in ${h1.short}.`, 1);
        if (h1) add(det(h1), 2);
        if (h2) add(`Alongside this, I have worked on ${h2.short}.`, 3);
        add(`I am particularly interested in ${S.learnHope}, and I see this position as an opportunity to test and extend these methods in a new setting.`, 2);
        add(`I would value the opportunity to contribute to ongoing work at ${theTeam}.`, 3);
      } else {
        add(`I'd love to join ${org || 'your team'}${joinAs} because it lines up really well with what I enjoy most: ${focus}.`, 1);
        if (h1) add(`${cap(did(h1, tone, true))}.`, 1);
        if (h1) add(det(h1), 2);
        if (h2) add(`${cap(did(h2, tone, false, true))}.`, 3);
        add(`I'm keen to learn ${S.learnHope} and to bring ${st[0] || 'what I know'} to the team.`, 2);
        add(`It would be great to be part of it!`, 3);
      }
    } else if (cat === 'hire') {
      if (tone === 'formal') {
        add(`I would bring ${both(st[0], st[1])} to the ${roleTxt}${atOrg}.`, 1);
        if (h1) add(`For example, ${did(h1, tone)}.`, 1);
        if (h1) add(det(h1), 2);
        if (h2) add(`${cap(did(h2, tone, false, true))}.`, 3);
        add(`I learn quickly, work carefully, and would be ready to contribute from the first week.`, 2);
      } else if (tone === 'academic') {
        add(`My training combines ${st[2] || 'a quantitative background'} with hands-on experience in ${st[0] || 'machine learning'}.`, 1);
        if (h1) add(`I have put this into practice in ${h1.short}.`, 1);
        if (h1) add(det(h1), 2);
        if (h2) add(`${cap(did(h2, tone, false, true))}.`, 3);
        add(`I would therefore expect to contribute to ${theTeam} both methodologically and in implementation.`, 2);
      } else {
        add(`I think I'd be a good fit because I bring ${both(st[0], st[1])}.`, 1);
        if (h1) add(`For example, ${did(h1, tone)}.`, 1);
        if (h1) add(det(h1), 2);
        if (h2) add(`${cap(did(h2, tone, false, true))}.`, 3);
        add(`I pick things up fast and I'd be ready to get stuck in from day one.`, 2);
      }
    } else if (cat === 'about') {
      if (tone === 'formal') {
        add(`I am ${who}, working in ${focus}.`, 1);
        if (h1) add(`My current work includes ${h1.short}.`, 1);
        if (h2) add(`I have also worked on ${h2.short}.`, 2);
        if (st.length) add(`My strengths are ${both(st[0], st[1])}.`, 2);
        if (S.goals) add(`My aim is ${S.goals}.`, 3);
      } else if (tone === 'academic') {
        add(`I am ${who}. My research interests lie in ${focus}.`, 1);
        if (h1) add(`My current work is ${h1.short}.`, 1);
        if (h1) add(det(h1), 2);
        if (h2) add(`Previously, I worked on ${h2.short}.`, 3);
        if (S.goals) add(`In the longer term, my aim is ${S.goals}.`, 3);
      } else {
        add(`I'm ${who}, and I'm into ${focus}.`, 1);
        if (h1) add(`At the moment I'm working on ${h1.short}.`, 1);
        if (h2) add(`I've also worked on ${h2.short}.`, 2);
        if (st.length) add(`I'm good at ${both(st[0], st[1])}.`, 2);
        if (S.goals) add(`Long term, I want ${S.goals.replace(/^to /, 'to ')}.`, 3);
      }
    } else if (cat === 'experience') {
      const lead = proud
        ? (tone === 'formal' ? 'The project I am most proud of is ' : tone === 'academic' ? 'The piece of work I am most proud of is ' : "The project I'm proudest of is ")
        : single
          ? (tone === 'formal' ? 'One project I would highlight is ' : tone === 'academic' ? 'A representative example of my work is ' : "One project I'd love to tell you about is ")
          : (tone === 'formal' ? 'My most relevant experience is ' : tone === 'academic' ? 'My most relevant work is ' : "The project I'd point to first is ");
      if (h1) add(lead + h1.short + '.', 1);
      if (h1) add(det(h1), 1);
      if (h1 && filled(h1.outcome)) add(h1.outcome, 2);
      if (h1 && single && filled(S.learnHope)) add(tone === 'informal' ? `What I love about it is that it's real work under real uncertainty, which is exactly the kind of problem I want to keep working on.` : `It is the kind of problem I want to keep working on: methods that remain reliable when the data are uncertain.`, 3);
      if (!single) {
        if (h2) add((tone === 'informal' ? "I've also worked on " : 'I have also worked on ') + h2.short + '.', 2);
        if (h2) add(det(h2), 3);
        if (h3) add((tone === 'informal' ? "And I've worked on " : 'In addition, I worked on ') + h3.short + '.', 3);
      }
    } else if (cat === 'research') {
      add((tone === 'informal' ? "I'm most interested in " : 'My research interests lie in ') + focus + '.', 1);
      const rh = c.hl.filter((h) => (h.tags || []).includes('research'));
      const a = rh[0] || h1, b = rh[1] || h2;
      if (a) add((tone === 'informal' ? "Right now I'm working on " : 'Currently, I am working on ') + a.short + '.', 1);
      if (a) add(det(a), 1);
      if (b && b !== a) add((tone === 'informal' ? 'Before that I worked on ' : 'Before this, I worked on ') + b.short + '.', 2);
      if (b && b !== a) add(det(b), 3);
    } else if (cat === 'challenge') {
      if (filled(S.challenge)) {
        add(S.challenge, 1);
        if (filled(S.challengeLesson)) add(S.challengeLesson, 2);
      }
    } else if (cat === 'team') {
      if (filled(S.leadership)) add(S.leadership, 1);
      if (filled(S.teamwork)) add(S.teamwork, 2);
    } else if (cat === 'goals') {
      if (tone === 'formal') {
        add(`My goal is ${S.goals}.`, 1);
        add(`Through this ${roleTxt}, I hope to learn ${S.learnHope}.`, 1);
        if (h1) add(`It would also help me take what I have learned in ${h1.short} further.`, 3);
      } else if (tone === 'academic') {
        add(`In the long term, my aim is ${S.goals}.`, 1);
        add(`From this ${roleTxt}, I hope to gain experience of ${S.learnHope}.`, 1);
        if (h1) add(`This would complement my current work on ${h1.short}.`, 3);
      } else {
        add(`Long term, I want ${S.goals.replace(/^to /, 'to ')}.`, 1);
        add(`From this ${roleTxt} I'm hoping to learn ${S.learnHope}.`, 1);
        if (h1) add(`It'd also help me push my work on ${h1.short} further.`, 3);
      }
    } else if (cat === 'skills') {
      const sk = (P.answers && P.answers.skills) || '';
      if (tone === 'informal') add(`My main skills: ${sk}`, 1);
      else add(`My main skills are ${lowerFirst(sk.replace(/\.$/, ''))}.`, 1);
      if (h1) add((tone === 'informal' ? "I've used them most in " : 'I have applied these most recently in ') + h1.short + '.', 2);
    } else if (cat === 'availability') {
      const A = P.internship || {};
      if (!filled(A.availableFrom) && !filled(A.availabilityText)) return null;
      add(filled(A.availabilityText) ? A.availabilityText : `I am available from ${A.availableFrom}${filled(A.availableUntil) ? ' to ' + A.availableUntil : ''}${filled(A.hoursPerWeek) ? ', ' + A.hoursPerWeek : ''}.`, 1);
    } else if (cat === 'additional') {
      add(tone === 'informal' ? 'Nothing more from me. Thanks for considering my application!' : 'Thank you for considering my application.', 1);
      if (c.links) add((tone === 'informal' ? 'You can see my work at ' : 'My work is available at ') + c.links + '.', 2);
    } else if (cat === 'cover') {
      return coverLetter(tone, c);
    }
    return out;
  }

  function coverLetter(tone, c) {
    const S = c.S, P = c.P, h1 = c.hl[0], h2 = c.hl[1];
    const name = (P.personal && P.personal.fullName) || '';
    const roleTxt = c.role ? (/\b(internship|programme|program|fellowship|school|position|role|post|opening)\b/i.test(c.role) ? c.role : c.role + ' role') : 'internship';
    const atOrg = c.org ? ' at ' + c.org : '';
    const st = S.strengths || [];
    const paras = [];
    if (tone === 'informal') {
      paras.push(`Hi ${c.org ? c.org + ' team' : 'there'},`);
      paras.push(informalize(`I'm ${S.whoIAm}, and I'd love to join you${c.role ? ' as ' + aOrAn(c.role) + ' ' + c.role : ''}. My work is all about ${S.focus}.`));
      if (h1) paras.push(informalize(`${cap(did(h1, 'informal', true))}. ${h1.detail || ''}`.trim()));
      if (h2) paras.push(informalize(`${cap(did(h2, 'informal', false, true))}. I'd bring ${both(st[0], st[1])}, and I'm keen to learn ${S.learnHope}.`));
      paras.push(`Thanks for reading!\n${name}`);
    } else {
      paras.push(tone === 'academic' ? 'Dear Selection Committee,' : 'Dear Hiring Team,');
      paras.push(`I am writing to apply for the ${roleTxt}${atOrg}. I am ${S.whoIAm}, and my work focuses on ${S.focus}.`);
      if (h1) paras.push(`${cap(did(h1, tone, true))}. ${h1.detail || ''}`.trim());
      if (h2) paras.push(`${cap(did(h2, tone, false, true))}. Through this work I have built up experience in ${both(st[0], st[1])}, which I would bring to the role. I am keen to learn ${S.learnHope}.`);
      paras.push(`Thank you for considering my application. I would welcome the opportunity to discuss it further.`);
      paras.push(`${tone === 'academic' ? 'Yours sincerely' : 'Sincerely'},\n${name}`);
    }
    return { paragraphs: paras };
  }

  /* ------------------------------------------------------------------ */
  /* Fitting to a limit                                                  */
  /* ------------------------------------------------------------------ */
  function fit(sentences, lim) {
    const maxW = lim.maxWords || 0, maxC = lim.maxChars || 0;
    const soft = !maxW && !maxC ? lim.soft : 0;
    const ok = (arr) => {
      const txt = arr.map((s) => s[0]).join(' ');
      if (maxW && words(txt) > maxW) return false;
      if (soft && words(txt) > soft) return false;
      if (maxC && txt.length > maxC) return false;
      return true;
    };
    let keep = sentences.slice();
    for (const p of [3, 2]) {
      if (ok(keep)) break;
      // drop the lowest-priority sentences from the end first
      for (let i = keep.length - 1; i >= 0 && !ok(keep); i--) if (keep[i][1] === p) keep.splice(i, 1);
    }
    while (keep.length > 1 && !ok(keep)) keep.pop();
    let txt = keep.map((s) => s[0]).join(' ');
    let cut = false;
    if (maxC && txt.length > maxC) { txt = txt.slice(0, maxC).replace(/\s+\S*$/, '').replace(/[,;:]$/, '') + '.'; cut = true; }
    if (maxW && words(txt) > maxW) { txt = txt.split(/\s+/).slice(0, maxW).join(' ').replace(/[,;:]$/, '') + '.'; cut = true; }
    return { text: txt, cut };
  }

  /* ------------------------------------------------------------------ */
  function draft(q, P, opts) {
    opts = opts || {};
    const cat = classify(q);
    if (!cat) return null;
    if (cat === 'never') return { skip: 'statement of purpose, essay or assessment question - write it yourself' };
    const S = P.story || {};
    if (!filled(S.whoIAm) || !filled(S.focus)) return { skip: 'Add story.whoIAm and story.focus to the profile to draft answers' };
    const tone = ['formal', 'academic', 'informal'].includes(opts.tone) ? opts.tone : 'formal';
    const lim = limitsFor(q, opts.hint || '', opts.maxlength || 0, !!opts.isLong);
    if (lim.maxWords > 400 || /\b(500|600|750|800|1000|1,000|two pages|one page|2 pages|1 page)\b/.test(norm(q + ' ' + (opts.hint || ''))) && /\bwords?|pages?\b/.test(norm(q + ' ' + (opts.hint || '')))) {
      return { skip: 'long answer (over ~400 words) - write it yourself' };
    }
    const c = {
      S, P, tone, mode: opts.mode || 'research',
      role: (opts.role || '').trim(), org: (opts.org || '').trim(),
      hl: pickHighlights(P, { role: opts.role, org: opts.org, page: opts.page, q, mode: opts.mode }, 3),
      links: [P.contact && P.contact.github, P.contact && P.contact.website].filter(filled).join(' and '),
      q,
    };
    const built = build(cat, tone, c);
    if (!built) return { skip: cat === 'availability' ? 'Add internship.availableFrom to the profile' : 'nothing to draft' };
    if (built.paragraphs) {
      // Cover letter: keep whole paragraphs that fit.
      let paras = built.paragraphs.slice();
      const total = () => paras.join('\n\n');
      while (paras.length > 3 && ((lim.maxWords && words(total()) > lim.maxWords) || (lim.maxChars && total().length > lim.maxChars))) paras.splice(paras.length - 3, 1);
      return { text: total(), category: cat, tone };
    }
    if (!built.length) return { skip: cat === 'challenge' ? 'Add story.challenge to the profile to draft this' : cat === 'team' ? 'Add story.leadership to the profile to draft this' : 'nothing to draft' };
    const r = fit(built, lim);
    return { text: r.text, category: cat, tone, cut: r.cut, minWords: lim.minWords };
  }

  window.__ccWriter = { version: VERSION, draft, classify, limitsFor };
})();
