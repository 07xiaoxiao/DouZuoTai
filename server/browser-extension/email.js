const origins = ['https://accountscenter.meta.com/*'];
const read = document.querySelector('#read');
const confirm = document.querySelector('#confirm');
const skip = document.querySelector('#skip');
const email = document.querySelector('#email');
const status = document.querySelector('#status');
const buttons = [read, confirm, skip];

async function run(message, pending, onResult) {
  for (const button of buttons) button.disabled = true;
  status.textContent = pending;
  try {
    const result = await chrome.runtime.sendMessage({ type: message });
    if (result?.expired) status.textContent = '登录请求已失效，请回到 FrameDock 重新发起。';
    else onResult(result);
  } catch {
    status.textContent = '未能完成操作，请重试。';
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

function lookup() {
  return run('framedock:read-email', '正在读取邮箱…', (result) => {
    email.textContent = result?.email || '';
    email.hidden = confirm.hidden = !result?.email;
    status.textContent = result?.email ? '请核对这是本次登录 Muse 的邮箱。' : '没有找到唯一的 Meta 邮箱。可以仅导入 Muse 会话。';
  });
}

function save(message) {
  return run(message, '正在导入…', (result) => {
    if (!result?.ok) status.textContent = '导入未确认，请回 FrameDock 核对账号列表。';
  });
}

read.addEventListener('click', async () => {
  try {
    if (await chrome.permissions.request({ origins })) await lookup();
    else status.textContent = '未授权读取邮箱。可以仅导入 Muse 会话。';
  } catch {
    status.textContent = '无法读取邮箱。可以仅导入 Muse 会话。';
  }
});
confirm.addEventListener('click', () => void save('framedock:confirm-email'));
skip.addEventListener('click', () => void save('framedock:skip-email'));
void chrome.permissions.contains({ origins }).then(granted => { if (granted) return lookup(); });
