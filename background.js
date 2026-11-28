// 后台：负责调用用户配置的 OpenAI 兼容接口。
// 放在这里而不是页面里，是因为扩展的后台有 host_permissions，不受网页跨域限制。
// 接口地址和模型名都由使用者在面板「设置」里配置，代码里不写死。
'use strict';

const SYSTEM_PROMPT =
  '你是答题助手。用户会给你一道题（含选项）。只输出一个 JSON 对象，格式：' +
  '{"answer":"选项字母，多选就写 AB 这样连起来；判断题写 对 或 错；填空/简答写简短答案文字；如果题干或选项是乱码、生僻字堆砌、无法正常阅读，必须写 GARBLED","reason":"一句话理由"}。' +
  '不要输出任何其他内容，不要用代码块包裹。';

function extractJson(text) {
  if (!text) return null;
  // 先按单对象试
  const m = text.match(/\{[\s\S]*\}/);
  if (m) {
    try { return JSON.parse(m[0]); } catch (e) { /* 可能是多个对象粘在一起 */ }
  }
  // 模型一次答了多题时会输出多个 JSON：逐个捞，用第一个带 answer 的
  const all = text.match(/\{[^{}]*\}/g);
  if (all) {
    for (const s of all) {
      try {
        const o = JSON.parse(s);
        if (o && o.answer) return o;
      } catch (e) {}
    }
  }
  return null;
}

function friendly(statusText, body) {
  let msg = 'HTTP ' + statusText;
  if (statusText === 401) msg = '401：key 没审批或被禁用';
  else if (statusText === 402) msg = '402：额度不足';
  else if (statusText === 403) msg = '403：IP 不在白名单';
  else if (statusText === 429) msg = '429：请求太快，等会儿再问';
  else if (statusText === 503 || statusText === 504) msg = '上游切换中，重试即可';
  return msg + ' — ' + String(body || '').slice(0, 200);
}

async function callGateway(question, key, withThinkingFlag, apiUrl, model) {
  const body = {
    model: model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: question }
    ],
    temperature: 0.2,
    max_tokens: 400
  };
  if (withThinkingFlag) body.chat_template_kwargs = { enable_thinking: false };

  const res = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + key
    },
    body: JSON.stringify(body)
  });

  const text = await res.text();

  if (res.status === 400 && withThinkingFlag &&
      /chat_template_kwargs|UnsupportedParams|unsupported/i.test(text)) {
    // 网关不认这个开关，退回去再试一次
    return callGateway(question, key, false, apiUrl, model);
  }

  if (!res.ok) {
    return { status: 'error', raw: friendly(res.status, text) };
  }

  let parsed;
  try { parsed = JSON.parse(text); } catch (e) {
    return { status: 'error', raw: '返回不是 JSON：' + text.slice(0, 200) };
  }

  const content = parsed && parsed.choices && parsed.choices[0] &&
                  parsed.choices[0].message && parsed.choices[0].message.content;
  const obj = extractJson(content);
  if (obj && obj.answer) {
    return { status: 'done', answer: String(obj.answer), reason: String(obj.reason || '') };
  }
  return { status: 'done', answer: String(content || '').slice(0, 300), reason: '' };
}

async function transcribeImage(dataUrl, key, apiUrl, model) {
  const body = {
    model: model,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: '请逐字转录这张图片里的题目文字（含选项字母 A/B/C/D）。只输出转录的题目内容，不要解释、不要答题。' },
        { type: 'image_url', image_url: { url: dataUrl } }
      ]
    }],
    temperature: 0,
    max_tokens: 1000
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000); // 最多等 60 秒，别无限挂着
  let res;
  try {
    res = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key
      },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
  } catch (e) {
    clearTimeout(timer);
    return { status: 'error', raw: '请求失败或超时：' + (e && e.message ? e.message : e) };
  }
  clearTimeout(timer);
  const text = await res.text();
  if (!res.ok) {
    return { status: 'error', raw: friendly(res.status, text) };
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) {
    return { status: 'error', raw: '返回不是 JSON：' + text.slice(0, 200) };
  }
  const content = parsed && parsed.choices && parsed.choices[0] &&
                  parsed.choices[0].message && parsed.choices[0].message.content;
  if (content) return { status: 'done', answer: String(content).slice(0, 1500) };
  return { status: 'error', raw: '没有返回内容' };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || (msg.type !== 'ask' && msg.type !== 'transcribe')) return false;
  if (!msg.key || !msg.url || !msg.model) {
    sendResponse({ status: 'error', raw: '还没完成配置，点面板右上角「设置」填接口地址、模型和 key' });
    return false;
  }
  if (msg.type === 'transcribe') {
    transcribeImage(String(msg.image || ''), msg.key, String(msg.url), String(msg.model))
      .then(sendResponse)
      .catch((e) => sendResponse({ status: 'error', raw: '请求失败：' + (e && e.message ? e.message : e) }));
    return true; // 异步
  }
  callGateway(String(msg.question || '').slice(0, 3000), msg.key, true, String(msg.url), String(msg.model))
    .then(sendResponse)
    .catch((e) => sendResponse({ status: 'error', raw: '请求失败：' + (e && e.message ? e.message : e) }));
  return true; // 异步
});
