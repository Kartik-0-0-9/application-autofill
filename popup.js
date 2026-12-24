const $ = (id) => document.getElementById(id);
const COLORS = { filled: '#2e9e5b', kept: '#2e9e5b', review: '#e0a100', todo: '#d64545', missing: '#d64545', skipped: '#8a94a6', preview: '#3b7ddd' };

async function activeTab() { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); return t; }

function render(results) {
  const out = $('out'); out.innerHTML = '';
  if (!results.length) { out.innerHTML = '<p class="err">No form fields found on this page.</p>'; return; }
  const tot = { filled: 0, review: 0, todo: 0, skipped: 0, preview: 0 }; const items = [];
  results.forEach((r) => { Object.keys(tot).forEach((k) => (tot[k] += r[k] || 0)); items.push(...r.items); });
  const sum = document.createElement('div'); sum.className = 'sum';
  [['Filled', tot.filled + tot.preview], ['Check', tot.review], ['For you', tot.todo], ['Skipped', tot.skipped]]
    .forEach(([k, v]) => { const c = document.createElement('div'); c.className = 'c'; c.innerHTML = '<b>' + v + '</b>' + k; sum.appendChild(c); });
  out.appendChild(sum);
  const show = [['review', 'Please check'], ['todo', 'Left for you'], ['missing', 'Add to profile']];
  show.forEach(([st, title]) => {
    const list = items.filter((i) => i.status === st); if (!list.length) return;
    const g = document.createElement('div'); g.className = 'g'; g.textContent = title + ' (' + list.length + ')'; out.appendChild(g);
    list.forEach((i) => { const d = document.createElement('div'); d.className = 'it'; d.style.borderColor = COLORS[st];
      d.textContent = i.label.replace(/\s*\*\s*$/, '') + (i.value ? ' → ' + i.value.slice(0, 90) + (i.value.length > 90 ? '…' : '') : '');
      if (i.note) { const n = document.createElement('div'); n.className = 'n'; n.textContent = i.note; d.appendChild(n); }
      out.appendChild(d); });
  });
}

async function persist() {
  await saveSettings({ mode: $('mode').value, tone: $('tone').value, write: $('write').checked });
}
async function go(extra) {
  $('out').innerHTML = '<p>Working…</p>';
  await persist();
  const opts = Object.assign({ mode: $('mode').value, tone: $('tone').value, write: $('write').checked, org: $('org').value.trim(), role: $('role').value.trim() }, extra);
  try { const t = await activeTab(); render(await fillTab(t.id, opts)); }
  catch (e) { $('out').innerHTML = '<p class="err">Could not run on this page: ' + (e.message || e) + '</p>'; }
}

(async function init() {
  const m = chrome.runtime.getManifest();
  $('name').textContent = m.short_name || m.name;
  if (isBlank(await loadProfile())) { $('setup').hidden = false; $('fill').disabled = true; $('preview').disabled = true; }
  const s = await loadSettings();
  $('mode').value = s.mode; $('tone').value = s.tone; $('write').checked = !!s.write;
  ['mode', 'tone', 'write'].forEach((id) => $(id).addEventListener('change', persist));
  try { const t = await activeTab(); const c = await detectTab(t.id); $('org').value = c.org || ''; $('role').value = c.role || ''; } catch (e) { /* page we can't read, e.g. chrome:// */ }
})();
$('fill').onclick = () => go({ overwrite: $('overwrite').checked });
$('preview').onclick = () => go({ dryRun: true });
$('clear').onclick = async () => { const t = await activeTab(); await clearTab(t.id); $('out').innerHTML = ''; };
$('setupbtn').onclick = () => chrome.runtime.openOptionsPage();
$('opts').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
