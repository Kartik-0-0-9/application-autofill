// Shared by popup, options and background.
async function loadProfile() {
  const { profile } = await chrome.storage.local.get('profile');
  if (profile) return profile;
  const res = await fetch(chrome.runtime.getURL('profile.default.json'));
  return res.json();
}
async function saveProfile(p) { await chrome.storage.local.set({ profile: p }); }

// Popup choices that persist between uses.
const DEFAULT_SETTINGS = { mode: 'research', tone: 'formal', write: true };
async function loadSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return Object.assign({}, DEFAULT_SETTINGS, settings || {});
}
async function saveSettings(s) { await chrome.storage.local.set({ settings: s }); }

// A profile with no name in it is the blank template: the popup asks to set it up first.
function isBlank(p) { return !p || !p.personal || !(p.personal.firstName || p.personal.fullName); }

// Forms inside frames from other sites (an embedded Google Form, say) need the optional
// "all sites" permission; without it only the page itself and same-site frames are filled.
async function run(tabId, spec) {
  try { return await chrome.scripting.executeScript(Object.assign({}, spec, { target: { tabId, allFrames: true } })); }
  catch (e) { return chrome.scripting.executeScript(Object.assign({}, spec, { target: { tabId } })); }
}
async function inject(tabId) {
  await run(tabId, { files: ['writer.js', 'filler.js'], world: 'MAIN' });
}
async function fillTab(tabId, opts) {
  const profile = await loadProfile();
  const s = await loadSettings();
  opts = Object.assign({ mode: s.mode, tone: s.tone, write: s.write }, opts || {});
  await inject(tabId);
  const results = await run(tabId, {
    world: 'MAIN',
    func: (p, o) => (window.__ccAutofill ? window.__ccAutofill.run(p, o) : null),
    args: [profile, opts],
  });
  return results.map((r) => r.result).filter(Boolean);
}
async function detectTab(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['writer.js', 'filler.js'], world: 'MAIN' });
  const [r] = await chrome.scripting.executeScript({
    target: { tabId }, world: 'MAIN',
    func: () => (window.__ccAutofill && window.__ccAutofill.detectContext ? window.__ccAutofill.detectContext() : null),
  });
  return (r && r.result) || { org: '', role: '' };
}
async function clearTab(tabId) {
  await run(tabId, { world: 'MAIN', func: () => window.__ccAutofill && window.__ccAutofill.clear() });
}
