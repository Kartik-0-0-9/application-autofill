importScripts('common.js');
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'fill-page') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) { if (isBlank(await loadProfile())) { chrome.runtime.openOptionsPage(); return; } try { await fillTab(tab.id, {}); } catch (e) { console.warn('Autofill failed', e); } }
});

chrome.runtime.onInstalled.addListener(async (d) => {
  if (d.reason === 'install' && isBlank(await loadProfile())) chrome.runtime.openOptionsPage();
});
