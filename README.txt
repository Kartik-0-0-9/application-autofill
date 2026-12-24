APPLICATION AUTOFILL 2.1  (Chrome / Edge / Brave extension)
PhD applications, research internships, industry internships and jobs
=====================================================================

What it does
------------
On any application page, one click fills the repetitive fields from your
profile:
- Personal details: name, date of birth, age, gender, nationality.
- Contact details: email, phone, address, LinkedIn, GitHub, website.
- Education: college, degree and branch, CGPA, graduation year, year of
  study, and the full degree blocks on PhD forms.
- Internship and job questions: role applied for, available from and until,
  duration, hours per week, full- or part-time, expected stipend, notice
  period, willingness to relocate, preferred location, work authorisation
  (where the question names a country), programming languages, CV link and
  roll number.

It works on ordinary web forms, company job portals (Greenhouse, Lever and
similar) and Google Forms. On Google Forms this includes the special radio
buttons, dropdowns and tick boxes.

New in 2.0: it can also DRAFT short open answers in the style you pick:
- Formal: polished and professional.
- Academic: research-focused and precise.
- Informal: friendly and first-person, with contractions.

It drafts these kinds of question:
- Why do you want this role or internship?
- Why should we hire you? What can you bring?
- Tell us about yourself.
- Describe a project, your experience or your research.
- A technical challenge you overcame; teamwork or leadership.
- Career goals and what you hope to learn.
- Your skills, your availability, and "anything else?".
- Cover letters.

Each draft is built only from the facts in the profile's "story" section:
who you are and your focus, two to six highlights of your work, your
strengths, goals, leadership and one challenge. It fills in the organisation and role names and picks the projects that best
match the role: research work for research internships, software work for
industry roles. It keeps to stated word or character limits ("max 150
words", "600 characters", maxlength). Every draft is outlined AMBER: read it,
make it your own, then submit. It runs offline: no AI service, no account, no
network.

What it never does
------------------
- upload files (CV, transcripts, letters)
- touch referee / recommender sections
- write statements of purpose, research proposals, motivation letters, answers
  over ~400 words, "choose a paper" questions or coding/assessment tasks
- choose research groups, professors, supervisors or projects
- answer race / ethnicity / veteran / referral questions
- tick consent / declaration / privacy boxes
- type passwords or click Save, Next or Submit

Install
-------
From the Chrome Web Store: open its page and press "Add to Chrome".
From a zip: unzip it somewhere permanent, open chrome://extensions, turn on
"Developer mode", click "Load unpacked" and choose the unzipped folder.

Set up your profile (once)
--------------------------
The profile page opens by itself after installing (or click the icon, then
"Edit profile"). Either:
- press "Import a profile file" if you have one (a .json file someone made
  for you, or your own backup), or
- fill in the blank profile: personal, contact and education first, then the
  "story" section that the drafted answers use. Press Save.
Until the profile has a name in it, the popup asks you to set it up.

Use it
------
1. Open the application page and log in.
2. Click the extension icon and check the four boxes at the top:
     Form type      PhD / master's, Research internship, or Industry / job
     Writing style  Formal, Academic or Informal
     Organisation   read from the page; correct it if it is wrong
     Role           read from the page; correct it if it is wrong
   Tick or untick "Draft answers to open questions". Form type, style and the
   tick box are remembered for next time.
3. Click "Fill this page" (or press Alt+Shift+F, which uses the remembered
   form type and style).
4. A panel appears on the page:
     red dashed  = left for you (missing profile values, statements, uploads)
     amber       = filled or drafted, please check
     green       = filled
   Click any item in the panel to jump to that field.
5. Fix anything amber or red, then press the page's own Save / Next / Submit.
6. On the next page of the form, click "Fill this page" again.

"Preview only" shows what it would fill without typing anything.
"Overwrite" lets it replace text already in a field. It is off by default, so
it never overwrites what you typed yourself.

Before the first internship form
--------------------------------
Open "Edit profile" and fill the "internship" section:
- availableFrom / availableUntil (YYYY-MM-DD)
- durationText (e.g. "8 weeks")
- hoursPerWeek and fullOrPartTime
- canJoinImmediately (true or false)
- resumeUrl: a Drive link to the CV PDF, shared as "Anyone with the link can
  view"

These are left empty on purpose. Until they are filled, forms that ask show
"Add to profile" in red instead of guessing.

Also check expectedStipend, willingToRelocate, preferredLocations and
workMode say what you want. To change what the drafts say, edit the "story"
section: keep it true and specific.

To teach it a new recurring question, add a rule under "customAnswers", e.g.
  { "match": "how many years of research experience", "value": "1" }
'match' is tested against the question text in lower case.

Privacy: the profile stays in this browser (chrome.storage.local). Nothing is
sent anywhere: no account, no server, no analytics. The extension reads a page
only when you click its icon or press the shortcut. See PRIVACY.md.
