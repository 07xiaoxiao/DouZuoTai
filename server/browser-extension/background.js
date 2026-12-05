const frameDockOrigin = 'https://muse.acctt.top';
const museOrigin = 'https://muse.ai';
const metaOrigin = 'https://accountscenter.meta.com';
const emailPage = chrome.runtime.getURL('email.html');
const importEndpoint = frameDockOrigin + '/api/local-admin/muse-extension-import';
const allowedCookies = new Set(['hatch_sess', 'hatch_vml', 'hatch_gw']);
const jobKey = 'activeMuseImport';
let active = Promise.resolve();

function serialize(operation) {
  const result = active.then(operation);
  active = result.catch(() => undefined);
  return result;
}

async function readJob() {
  return (await chrome.storage.session.get(jobKey))[jobKey];
}

async function submit(job, data) {
  return fetch(importEndpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket: job.ticket, ...data }), cache: 'no-store', redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
}

async function finish(job, closeWindow) {
  await chrome.storage.session.remove(jobKey);
  await chrome.alarms.clear(jobKey);
  if (closeWindow) await chrome.windows.remove(job.windowId).catch(() => undefined);
}

async function inspectLogin() {
  const job = await readJob();
  if (!job) return;
  if (Date.now() >= job.expiresAt) return finish(job, false);
  if (job.session) return;
  const tab = await chrome.tabs.get(job.tabId).catch(() => undefined);
  if (!tab?.url || tab.status !== 'complete' || new URL(tab.url).origin !== museOrigin) return;
  const store = (await chrome.cookies.getAllCookieStores()).find((candidate) => candidate.tabIds.includes(job.tabId));
  if (!store) return;
  const values = await chrome.cookies.getAll({ url: museOrigin + '/api/session', storeId: store.id });
  const cookies = {};
  const expires = {};
  for (const cookie of values) {
    if (!allowedCookies.has(cookie.name) || !cookie.value || cookies[cookie.name]) continue;
    cookies[cookie.name] = cookie.value;
    if (cookie.expirationDate) expires[cookie.name] = Math.floor(cookie.expirationDate);
  }
  if (!cookies.hatch_sess) return;
  await chrome.storage.session.set({ [jobKey]: { ...job, session: { cookies, expires } } });
  try {
    await chrome.tabs.update(job.tabId, { url: emailPage });
  } catch {
    await chrome.storage.session.set({ [jobKey]: job });
  }
}

async function readMetaEmail() {
  if (!await chrome.permissions.contains({ origins: [metaOrigin + '/*'] })) return '';
  const window = await chrome.windows.create({ url: metaOrigin + '/manage/', type: 'popup', focused: false });
  try {
    const tabId = window.tabs?.[0]?.id;
    if (tabId === undefined) return '';
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === 'complete' && tab.url) {
        const url = new URL(tab.url);
        if (url.origin !== metaOrigin || !/^\/manage\/?$/.test(url.pathname)) return '';
        const [page] = await chrome.scripting.executeScript({ target: { tabId }, func: () => {
          if (location.origin !== 'https://accountscenter.meta.com' || !/^\/manage\/?$/.test(location.pathname)) return [];
          const profiles = new Map();
          for (const link of document.querySelectorAll('a[href]')) {
            if (!link.getClientRects().length || link.closest('[aria-hidden="true"]')) continue;
            const target = new URL(link.href);
            if (target.origin !== location.origin || !/^\/manage\/\d+\/?$/.test(target.pathname) ||
                target.searchParams.get('accountType') !== 'FRL') continue;
            const label = link.getAttribute('aria-label') || link.innerText;
            const emails = label.match(/[^\s<>"(),;:@]+@[^\s<>"(),;:@.]+(?:\.[^\s<>"(),;:@.]+)+/g) || [];
            const profile = target.pathname.replace(/\/$/, '');
            if (!profiles.has(profile)) profiles.set(profile, new Set());
            for (const email of emails) profiles.get(profile).add(email);
          }
          return [...profiles.values()].map(emails => [...emails]);
        }});
        const profiles = page?.result || [];
        if (profiles.length > 1 || profiles[0]?.length > 1) return '';
        if (profiles[0]?.length === 1) return profiles[0][0];
      }
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    return '';
  } finally {
    if (window.id !== undefined) await chrome.windows.remove(window.id).catch(() => undefined);
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== emailPage || sender.frameId !== 0 ||
      !['framedock:read-email', 'framedock:confirm-email', 'framedock:skip-email'].includes(message?.type)) return;
  void serialize(async () => {
    const job = await readJob();
    if (!job?.session || job.tabId !== sender.tab?.id || Date.now() >= job.expiresAt) return { expired: true };
    if (message.type === 'framedock:read-email') {
      const email = await readMetaEmail().catch(() => '');
      await chrome.storage.session.set({ [jobKey]: { ...job, email } });
      return { email };
    }
    const useEmail = message.type === 'framedock:confirm-email';
    if (useEmail && !job.email) return { ok: false };
    const result = await submit(job, { ...job.session, ...(useEmail ? { metaEmail: job.email } : {}) }).catch(() => null);
    if (result?.ok) await finish(job, true);
    return { ok: result?.ok === true };
  }).then(respond, () => respond({ ok: false }));
  return true;
});

chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  if (sender.origin !== frameDockOrigin || sender.frameId !== 0 || !sender.url ||
      new URL(sender.url).origin !== frameDockOrigin || !/^\/?admin\/accounts\/?$/.test(new URL(sender.url).pathname)) return;
  if (message?.type === 'framedock:ping') {
    respond({ ready: true });
    return;
  }
  if (message?.type !== 'framedock:open-muse' && message?.type !== 'framedock:cancel-muse') return;
  void serialize(async () => {
    const previous = await readJob();
    if (message.type === 'framedock:cancel-muse') {
      if (previous) await finish(previous, true);
      return { ready: true };
    }
    if (!/^[a-f0-9]{64}$/.test(message.ticket) || !Number.isSafeInteger(message.expiresAt) ||
        message.expiresAt <= Date.now() || message.expiresAt > Date.now() + 600000) return { ready: false };
    if (previous) await finish(previous, false);
    const popup = await chrome.windows.create({ url: museOrigin + '/', type: 'popup', focused: true, width: 1120, height: 820 });
    if (popup.id === undefined || popup.tabs?.[0]?.id === undefined) return { ready: false };
    await chrome.storage.session.set({ [jobKey]: {
      ticket: message.ticket, expiresAt: message.expiresAt, windowId: popup.id, tabId: popup.tabs[0].id,
    } });
    await chrome.alarms.create(jobKey, { periodInMinutes: 0.5 });
    return { ready: true };
  }).then(respond, () => respond({ ready: false }));
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, changes) => {
  if (changes.status !== 'complete') return;
  void serialize(async () => {
    if ((await readJob())?.tabId === tabId) await inspectLogin();
  }).catch(() => undefined);
});
chrome.cookies.onChanged.addListener(({ cookie, removed }) => {
  if (!removed && allowedCookies.has(cookie.name) && cookie.domain.replace(/^\./, '') === 'muse.ai') {
    void serialize(inspectLogin).catch(() => undefined);
  }
});
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === jobKey) void serialize(inspectLogin).catch(() => undefined);
});
chrome.windows.onRemoved.addListener((windowId) => {
  void serialize(async () => {
    const job = await readJob();
    if (job?.windowId !== windowId) return;
    await submit(job, { canceled: true }).catch(() => undefined);
    await finish(job, false);
  }).catch(() => undefined);
});
