const $ = (id) => document.getElementById(id);
const ALL = { origins: ['<all_urls>'] };
function msg(text, ok) { $('msg').className = ok ? 'ok' : 'bad'; $('msg').textContent = text; }
function showTodo(p) {
  const list = (p._confirm || []).map((t) => '<li>' + String(t).replace(/</g, '&lt;') + '</li>').join('');
  $('todo').innerHTML = list ? '<b>' + (isBlank(p) ? 'To fill in' : 'One-time checks') + '</b><ul>' + list + '</ul>' : '';
  $('start').hidden = !isBlank(p);
}
async function init() {
  const p = await loadProfile();
  $('json').value = JSON.stringify(p, null, 2); showTodo(p);
  $('frames').checked = await chrome.permissions.contains(ALL);
}
function check(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('the file is not a profile');
  if (!p.personal || !p.contact) throw new Error('a profile needs at least "personal" and "contact" sections');
  return p;
}
$('save').onclick = async () => {
  try { const p = check(JSON.parse($('json').value)); await saveProfile(p); showTodo(p); msg('Saved.', true); }
  catch (e) { msg('Not saved: ' + e.message); }
};
$('imp').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const p = check(JSON.parse(await f.text()));
    await saveProfile(p); $('json').value = JSON.stringify(p, null, 2); showTodo(p);
    msg('Imported ' + f.name + (p.personal.fullName ? ' (' + p.personal.fullName + ')' : '') + '.', true);
  } catch (err) { msg('Not imported: ' + err.message); }
  e.target.value = '';
};
$('reset').onclick = async () => {
  if (!confirm('Replace the saved profile with the bundled one? Download a copy first if you want to keep it.')) return;
  await chrome.storage.local.remove('profile'); await init(); msg('Reset.', true);
};
$('export').onclick = () => {
  let name = 'autofill-profile.json';
  try { const p = JSON.parse($('json').value); if (p.personal && p.personal.lastName) name = p.personal.lastName.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-autofill-profile.json'; } catch (e) { /* keep the default */ }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([$('json').value], { type: 'application/json' }));
  a.download = name; a.click();
};
$('frames').onchange = async () => {
  if ($('frames').checked) $('frames').checked = await chrome.permissions.request(ALL);
  else await chrome.permissions.remove(ALL);
};
$('h').textContent = (chrome.runtime.getManifest().short_name || 'Your') + ' profile';
init();
