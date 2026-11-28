// 页面侧：视频播完自动打开章节测验 + 抓题 + 面板 + 自动填写。请求转发给 background.js。
// 默认不自动提交；题干疑似乱码（字体加密）的题会跳过不填。
(function () {
  'use strict';

  if (document.contentType && document.contentType.indexOf('html') === -1) return;

  var IS_TOP = window.top === window.self;
  var TAG = '[题面助手]';

  var memKey = '';
  var memApiUrl = '';
  var memModel = '';
  var memAuto = true;
  var memFolded = false;
  var memFill = true;
  var memSubmit = false;
  var memAutoQuiz = true;
  var memAutoNext = true;
  var memAutoResume = true;

  // ==================================================================
  // 所有 frame 通用：监听视频播完 → 打开「章节测验」标签
  // ==================================================================

  function broadcast(msg, skipWindow) {
    var frames = document.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) {
      var w = frames[i].contentWindow;
      if (!w || w === skipWindow) continue;
      try { w.postMessage(msg, '*'); } catch (e) {}
    }
  }

  // 找并点击顶部的「章节测验」标签（如「2 章节测验」）。找不到返回 false。
  function clickQuizTab() {
    var cands = document.querySelectorAll('a, button, span, div, li, em, i, p');
    for (var i = 0; i < cands.length; i++) {
      var el = cands[i];
      var t = (el.textContent || '').replace(/\s+/g, '');
      if (!/^\d{0,2}章节(测验|测试).{0,4}$/.test(t)) continue; // 允许带「已完成」等小尾巴
      if (el.offsetParent === null) continue;
      // 取最小匹配块，避免点到包了整栏的父容器
      var inner = el.querySelectorAll('*');
      var hasInner = false;
      for (var k = 0; k < inner.length; k++) {
        var it = (inner[k].textContent || '').replace(/\s+/g, '');
        if (/^\d{0,2}章节(测验|测试).{0,4}$/.test(it)) { hasInner = true; break; }
      }
      if (hasInner) continue;
      el.click();
      return true;
    }
    return false;
  }

  var quizAck = false;

  // 找并点击「下一节」按钮（交卷后的成绩页右下）。找不到返回 false。
  function clickNext() {
    var texts = ['下一节', '下一章', '下一个', '下一集', '下一节>>'];
    var cands = document.querySelectorAll('a, button, span, div, li');
    for (var i = 0; i < cands.length; i++) {
      var el = cands[i];
      var t = (el.textContent || '').replace(/\s+/g, '');
      if (texts.indexOf(t) === -1) continue;
      if (el.offsetParent === null) continue;
      var inner = el.querySelectorAll('*'), hasInner = false;
      for (var k = 0; k < inner.length; k++) {
        if (texts.indexOf((inner[k].textContent || '').replace(/\s+/g, '')) !== -1) { hasInner = true; break; }
      }
      if (hasInner) continue;
      el.click();
      return true;
    }
    return false;
  }

  function markJustSubmitted() {
    try { sessionStorage.setItem('xt.quizSubmittedAt', String(Date.now())); } catch (e) {}
  }

  // 他手动点「提交/确定」也记一笔：万一交卷后整页刷新，刷新完还能接上「下一节」
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t) return;
    var txt = ((t.tagName === 'INPUT' ? t.value : t.textContent) || '').replace(/\s+/g, '');
    if (/^(提交|确认提交|交卷|确定|确认)$/.test(txt)) markJustSubmitted();
  }, true);

  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.__xt !== 1) return;
    if (d.type === 'quiz-done') {
      quizAck = true;
      if (IS_TOP) setChain('视频播完 → 已打开章节测验');
      return;
    }
    if (d.type === 'playing' && IS_TOP) { nextScheduled = false; return; }
    if (d.type === 'gonext') {
      if (!clickNext()) broadcast(d, ev.source);
      return;
    }
    if (d.type === 'quiz') {
      if (clickQuizTab()) {
        console.log(TAG, '已打开「章节测验」');
        try { window.top.postMessage({ __xt: 1, type: 'quiz-done' }, '*'); } catch (e) {}
      } else {
        broadcast(d, ev.source);
      }
      return;
    }
    if (d.type === 'ended' && IS_TOP) {
      setTimeout(function () {
        if (memAutoQuiz) {
          quizAck = false;
          if (clickQuizTab()) { setChain('视频播完 → 已打开章节测验'); return; }
          broadcast({ __xt: 1, type: 'quiz' });
          setTimeout(function () {
            if (quizAck) return;
            // 断链点修复：这节没有测验，直接接下一节，别让链条断在这
            setChain('这节没有章节测验 → 直接接下一节');
            if (memAutoNext && !clickNext()) broadcast({ __xt: 1, type: 'gonext' });
          }, 2000);
        } else if (memAutoNext) {
          setChain('视频播完 → 接下一节');
          if (!clickNext()) broadcast({ __xt: 1, type: 'gonext' });
        }
      }, 1200);
    }
  });

  // 在本 frame 里挂视频「播完」监听（比轮询准），播完知会顶层
  var seenVideos = new WeakSet();
  function attachVideos() {
    var vids = document.querySelectorAll('video');
    for (var i = 0; i < vids.length; i++) {
      var v = vids[i];
      if (seenVideos.has(v)) continue;
      seenVideos.add(v);
      v.addEventListener('ended', function (ev) {
        var vv = ev.target;
        // 只认正片（≥60 秒）：预览/广告小视频的 ended 不算播完
        if (!vv.duration || vv.duration < 60) return;
        try { window.top.postMessage({ __xt: 1, type: 'ended' }, '*'); } catch (e) {}
      });
      // 新视频开始播 = 已经进入新的一节，解开「接下一节」的一次性锁
      v.addEventListener('play', function () {
        try { window.top.postMessage({ __xt: 1, type: 'playing' }, '*'); } catch (e) {}
      });
      console.log(TAG, '已挂上视频监听', v.id || '(无 id)');
    }
  }
  setInterval(attachVideos, 2000);
  attachVideos();

  // ---------------- 视频暂停自动续播 ----------------
  // 他自己在页面里点过东西后 15 秒内不打扰（比如故意按了暂停）
  var lastClickAt = 0;
  document.addEventListener('click', function () { lastClickAt = Date.now(); }, true);

  function tryPlay(v) {
    var p;
    try { p = v.play(); } catch (e) { return; }
    if (p && p.catch) {
      p.catch(function (err) {
        // 浏览器不允许带声音自动播放时，静音再试一次
        if (err && err.name === 'NotAllowedError' && !v.muted) {
          v.muted = true;
          try { var p2 = v.play(); if (p2 && p2.catch) p2.catch(function () {}); } catch (e) {}
          console.log(TAG, '浏览器拦了有声播放，已静音续播');
        }
      });
    }
  }

  function resumePausedVideos() {
    if (!memAutoResume) return;
    if (Date.now() - lastClickAt < 15000) return;
    var vids = document.querySelectorAll('video');
    if (!vids.length) {
      // 视频还没造出来（封面/大播放按钮状态）：直接点播放器的播放按钮
      // （只用 video.js 的明确选择器，宽泛的 class 匹配会点到无关元素）
      var btn = document.querySelector('.vjs-big-play-button, .vjs-poster');
      if (btn && btn.offsetParent !== null) {
        btn.click();
        console.log(TAG, '点了播放器的大播放按钮');
      }
      return;
    }
    for (var i = 0; i < vids.length; i++) {
      var v = vids[i];
      // 不要求 readyState：没加载时 play() 会顺带触发加载
      if (v.paused && !v.ended) {
        tryPlay(v);
        console.log(TAG, '视频暂停了，已自动继续播放');
      }
    }
  }

  setInterval(resumePausedVideos, 3000);

  // 面板只在顶层建一份
  if (!IS_TOP) return;

  // 登录/门户等非课程页不建面板、不轮询：
  // 那是密码管理器（Bitwarden 等）干活的地方，我们不抢输入框和浮层，也省资源
  if (!/studentstudy|mycourse|knowledge|mooc-visit|work|exam|chapter/i.test(location.pathname + location.search)) return;

  // ==================================================================
  // 顶层：抓题 + 问模型 + 自动填写
  // ==================================================================

  var questions = [];   // [{ text, key, el, textClear? }]
  var results = {};     // key -> { status, answer, reason, raw }
  var fillState = {};   // key -> { ok:true } | { skip:'原因' }
  var decodedCache = {}; // key -> 转录后的清晰题目文字（防止 4 秒轮询重建 questions 后丢失）
  var queue = [];
  var busy = false;
  var ui = null;
  var lastSelection = '';
  var submittedSig = '';

  // ---------------------------------------------------------------- 抓题

  function clean(s) {
    return (s || '')
      .replace(/\r/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function looksLikeQuestion(t) {
    if (t.length < 10 || t.length > 3000) return false;
    // 任务点说明、观看须知这类页面文字不是题
    if (/完成条件|观看时长需|不可拖拽|任务点/.test(t)) return false;
    // 题号：支持「1.」「1、」样式，也支持章节详情页的「1【多选题】」样式
    var hasNo = /【[^】]{1,8}题】/.test(t) || /(^|[（(\n])\s*\d{1,3}\s*[.、．)）]/.test(t);
    if (!hasNo) return false;
    // 无选项题型（判断/填空/简答等）直接认
    if (/【[^】]*(判断|填空|简答|名词|问答|论述)/.test(t)) return true;
    // 选项字母：支持「A.」「A、」，也支持字母独占一行（字母在小方框里的新版样式）
    return /[A-E][.、．)）]/.test(t) || /(^|\n)\s*[A-E]\s*(\n|$)/.test(t);
  }

  function collectDocs() {
    var docs = [];
    (function walk(d, depth) {
      if (!d || depth > 3) return;
      docs.push(d);
      var frames = d.querySelectorAll('iframe');
      for (var i = 0; i < frames.length; i++) {
        try {
          var fd = frames[i].contentDocument;
          if (fd && fd.body) walk(fd, depth + 1);
        } catch (e) { /* 跨域 iframe 跳过 */ }
      }
    })(document, 0);
    return docs;
  }

  function guessBlocks(doc) {
    var all = doc.querySelectorAll('div, li, section, article');
    var sat = [];
    for (var i = 0; i < all.length; i++) {
      var t = clean(all[i].innerText);
      if (looksLikeQuestion(t)) sat.push(all[i]);
    }
    if (!sat.length) return [];
    var set = new Set(sat);
    var minimal = [];
    for (var j = 0; j < sat.length; j++) {
      var el = sat[j];
      var kids = el.querySelectorAll('*');
      var hasInner = false;
      for (var k = 0; k < kids.length; k++) {
        if (set.has(kids[k])) { hasInner = true; break; }
      }
      if (!hasInner) minimal.push(el);
    }
    return minimal;
  }

  // 数一段文字里有几道题（【题型】标记或「1.」式题号）
  function qMarkers(t) {
    var m = t.match(/【[^】]{1,8}题】/g);
    if (m) return m.length;
    var m2 = t.match(/(^|\n)\s*\d{1,3}\s*[.、．)）]\s*\S/g);
    return m2 ? m2.length : 0;
  }

  // 一个块里有多道题时，拆成「恰好含一道题」的最小子孙块
  function splitIfMulti(block) {
    var t = clean(block.innerText);
    if (qMarkers(t) < 2) return [block];
    var all = block.querySelectorAll('div, li, section, article');
    var singles = [];
    for (var i = 0; i < all.length; i++) {
      var tt = clean(all[i].innerText);
      if (tt.length >= 10 && qMarkers(tt) === 1) singles.push(all[i]);
    }
    if (singles.length < 2) return [block];
    var out = [];
    for (var j = 0; j < singles.length; j++) {
      var contained = false;
      for (var k = 0; k < singles.length; k++) {
        if (j !== k && singles[j].contains(singles[k])) { contained = true; break; }
      }
      if (!contained) out.push(singles[j]);
    }
    return out.length >= 2 ? out : [block];
  }

  function collectQuestions(verbose) {
    var out = [];
    var seen = new Set();
    var docs = collectDocs();

    for (var i = 0; i < docs.length; i++) {
      var doc = docs[i];
      var blocks = doc.querySelectorAll('.TiMu, .tiMu, .questionLi, .mark_item, .ans-cc, .mark_item_box, .subject, .questionBox, .questionContent, [class*="TiMu"], [class*="tiMu"]');
      var list = blocks.length ? Array.prototype.slice.call(blocks) : guessBlocks(doc);

      // ① 同一列表里父块包含子块时只留子块
      var minimal = [];
      for (var mi = 0; mi < list.length; mi++) {
        var hasInner2 = false;
        for (var mj = 0; mj < list.length; mj++) {
          if (mi !== mj && list[mi].contains(list[mj])) { hasInner2 = true; break; }
        }
        if (!hasInner2) minimal.push(list[mi]);
      }
      if (minimal.length) list = minimal;

      // ② 一个块吞了多道题的，拆开
      var split = [];
      for (var si = 0; si < list.length; si++) {
        var parts = splitIfMulti(list[si]);
        for (var sp = 0; sp < parts.length; sp++) split.push(parts[sp]);
      }
      list = split;

      for (var j = 0; j < list.length; j++) {
        // 隐藏的题目不答：「章节测验」标签没点开时题在 DOM 里但不可见，
        // 不能没看视频就提前答了交
        var rect = list[j].getBoundingClientRect();
        if ((rect.width === 0 && rect.height === 0) || list[j].offsetParent === null) continue;
        var t = clean(list[j].innerText);
        if (!t || t.length < 10) continue;
        if (t.length > 3000) t = t.slice(0, 3000);
        // 任务点说明这类页面文字不是题（选择器路径也要拦一次）
        if (/完成条件|观看时长需|不可拖拽/.test(t)) continue;
        var key = t.slice(0, 80);
        if (seen.has(key)) continue;
        // 去重②：同一道题被大小两层元素各抓一次时，文字会互相包含，只留先抓到的
        var dup = false;
        for (var d = 0; d < out.length; d++) {
          var et = out[d].text;
          if (et === t || et.indexOf(t) !== -1 || t.indexOf(et) !== -1) { dup = true; break; }
        }
        if (dup) continue;
        seen.add(key);
        out.push({ text: t, key: key, el: list[j] });
      }
    }
    if (verbose) {
      console.log(TAG, '扫描文档 ' + docs.length + ' 个，抓到题目 ' + out.length + ' 个');
      for (var v = 0; v < docs.length; v++) {
        try { console.log(TAG, '文档' + v + '：' + docs[v].location.href); } catch (e) {}
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- 问模型

  function getKey() { return memKey; }
  function configured() { return !!(memKey && memApiUrl && memModel); }
  function isAuto() { return memAuto; }

  function requestModel(questionText, onDone) {
    if (!memKey || !memApiUrl || !memModel) {
      onDone({ status: 'error', raw: '还没完成配置，点右上角「设置」' });
      return;
    }
    chrome.runtime.sendMessage({
      type: 'ask',
      question: questionText,
      key: memKey,
      url: memApiUrl,
      model: memModel
    }, function (res) {
      if (chrome.runtime.lastError) {
        onDone({ status: 'error', raw: '后台没响应：' + chrome.runtime.lastError.message });
        return;
      }
      onDone(res || { status: 'error', raw: '没有返回内容' });
    });
  }

  function pump() {
    if (busy || !queue.length) return;
    busy = true;
    var idx = queue.shift();
    askOne(idx, function () {
      busy = false;
      setTimeout(pump, 350);
    });
  }

  function askOne(idx, after) {
    var q = questions[idx];
    if (!q) { after && after(); return; }
    var r = results[q.key];
    if (r && r.status === 'loading') { after && after(); return; }

    results[q.key] = { status: 'loading' };
    renderList();
    if (!configured()) {
      results[q.key] = { status: 'error', raw: '还没完成配置，点右上角「设置」填一下' };
      renderList();
      after && after();
      return;
    }
    console.log(TAG, '问第 ' + (idx + 1) + ' 题：', q.text.slice(0, 40));

    var finish = function (res) {
      res.at = Date.now();
      results[q.key] = res;
      // 答案一到就顺手填（开了自动填的话）
      if (memFill && !fillState[q.key]) {
        var fr2 = tryFill(q, res);
        fr2.at = Date.now();
        fillState[q.key] = fr2;
        maybeAutoSubmit();
      }
      renderList();
      after && after();
    };

    // 乱码题：先用页面自己的字体画成图，发给视觉模型转录成正常文字再答
    if (looksGarbled(q.text, q.el) && !q.textClear) {
      setChain('第 ' + (idx + 1) + ' 题是乱码，画图转录中…');
      var attempts = 0;
      var tryTranscribe = function () {
        attempts++;
        transcribeBlock(q, function (clearText) {
          if (clearText) {
            q.textClear = clearText;
            decodedCache[q.key] = clearText;
            console.log(TAG, '乱码转录成功：', clearText.slice(0, 50));
            renderList();
            requestModel(clearText, finish);
            return;
          }
          if (attempts < 2) {
            setChain('第 ' + (idx + 1) + ' 题转录失败，10 秒后重试…');
            setTimeout(tryTranscribe, 10000);
            return;
          }
          results[q.key] = { status: 'error', raw: '乱码转录失败（试了 2 次），请截图发给我', at: Date.now() };
          renderList();
          maybeAutoSubmit(); // 让状态行把出错原因亮出来
          after && after();
        });
      };
      tryTranscribe();
      return;
    }
    requestModel(q.textClear || q.text, finish);
  }

  // ---------------------------------------------------------------- 乱码转录
  // 取巧路：页面显示是正常的，说明它自己的加密字体能把乱码"画"成正确的字。
  // 那就用这个字体把题目画到 canvas 上导出图片，发给学校网关的视觉模型读出来。

  // 元素可能在 iframe 里，getComputedStyle 要用它自己 document 的 window 来调
  function compStyle(el) {
    var w = el && el.ownerDocument && el.ownerDocument.defaultView;
    return (w || window).getComputedStyle(el);
  }

  function findSecretFont(el) {
    if (!el || !el.querySelectorAll) return null;
    var nodes = el.querySelectorAll('[class*="secret"], [class*="font-"], [style*="font-family"]');
    for (var i = 0; i < nodes.length; i++) {
      var ff = '';
      try { ff = compStyle(nodes[i]).fontFamily || ''; } catch (e) {}
      if (/secret|encrypt|cxfont/i.test((nodes[i].className || '') + ' ' + ff)) return ff;
    }
    return null;
  }

  function transcribeBlock(q, onDone) {
    try {
      var el = q.el;
      if (!el || !el.ownerDocument || !configured()) { onDone(null); return; }
      var doc = el.ownerDocument; // 注意：要用题目所在的 document，它的 fonts 里才有那个加密字体
      var ff = findSecretFont(el);
      if (!ff) { try { ff = compStyle(el).fontFamily; } catch (e) {} }
      if (!ff) ff = 'sans-serif';
      var fontSpec = '28px ' + ff;
      var text = q.text;
      var canvas = doc.createElement('canvas');
      var ctx = canvas.getContext('2d');
      var maxW = 900, pad = 20, lineH = 44;

      var draw = function () {
        ctx.font = fontSpec;
        // 已有换行 + 按宽度折行
        var lines = [];
        var rawLines = text.split('\n');
        for (var i = 0; i < rawLines.length; i++) {
          var cur = '', line = rawLines[i];
          for (var j = 0; j < line.length; j++) {
            var ch = line[j];
            if (cur && ctx.measureText(cur + ch).width > maxW - pad * 2) { lines.push(cur); cur = ch; }
            else cur += ch;
          }
          lines.push(cur);
        }
        if (lines.length > 40) lines = lines.slice(0, 40);
        canvas.width = maxW;
        canvas.height = pad * 2 + lines.length * lineH;
        ctx = canvas.getContext('2d'); // 改尺寸后上下文会重置，重设一遍
        ctx.font = fontSpec;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#000000';
        ctx.textBaseline = 'top';
        for (var k = 0; k < lines.length; k++) {
          ctx.fillText(lines[k], pad, pad + k * lineH);
        }
        var url;
        try { url = canvas.toDataURL('image/png'); } catch (e) { onDone(null); return; }
        chrome.runtime.sendMessage({ type: 'transcribe', image: url, key: memKey, url: memApiUrl, model: memModel }, function (res) {
          if (chrome.runtime.lastError || !res || res.status !== 'done' || !res.answer) { onDone(null); return; }
          onDone(res.answer);
        });
      };

      // 先确保加密字体加载完再画
      var p;
      try { p = doc.fonts && doc.fonts.load(fontSpec, text); } catch (e) { p = null; }
      if (p && p.then) { p.then(draw, draw); } else { draw(); }
    } catch (e) { onDone(null); }
  }

  // 字体加密识别：①CJK 扩展 A 区生僻字 ②学习通给乱码文字套的自定义字体（class/字体名带 secret 等）
  function looksGarbled(t, el) {
    var m = String(t).slice(0, 200).match(/[\u3400-\u4DBF]/g);
    if (m && m.length >= 2) return true;
    if (el && el.querySelectorAll) {
      var nodes = el.querySelectorAll('[class*="secret"], [class*="font-"], [style*="font-family"]');
      for (var i = 0; i < nodes.length; i++) {
        var probe = (nodes[i].className || '') + ' ';
        try { probe += compStyle(nodes[i]).fontFamily || ''; } catch (e) {}
        if (/secret|encrypt|cxfont/i.test(probe)) return true;
      }
    }
    return false;
  }

  function rowLetter(row) {
    // 新版样式：字母独占一个小元素（小方框）
    var kids = row.querySelectorAll('*');
    for (var i = 0; i < kids.length; i++) {
      var t = (kids[i].textContent || '').trim();
      if (/^[A-E]$/.test(t)) {
        var inner = kids[i].querySelectorAll('*'), deep = false;
        for (var j = 0; j < inner.length; j++) {
          if (/^[A-E]$/.test((inner[j].textContent || '').trim())) { deep = true; break; }
        }
        if (!deep) return t;
      }
    }
    var text = clean(row.innerText);
    var m = text.match(/^\s*([A-E])\s*[.、．)）:：]/);
    if (m) return m[1];
    m = text.match(/^\s*([A-E])\s{2,}/);
    if (m) return m[1];
    return '';
  }

  // 找「最小的单字母元素」（字母小方块 A/B/C/D 的锚点）
  function letterMarks(root) {
    var all = root.querySelectorAll('*');
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var t = (all[i].textContent || '').trim();
      if (!/^[A-E]$/.test(t)) continue;
      var inner = all[i].querySelectorAll('*'), deep = false;
      for (var j = 0; j < inner.length; j++) {
        if (/^[A-E]$/.test((inner[j].textContent || '').trim())) { deep = true; break; }
      }
      if (!deep) out.push(all[i]);
    }
    return out;
  }

  // 从锚点元素向上爬，找到「只含一个字母标记、文本不太长」的行为单位（圆形/方形自定义控件通用）
  function rowOf(anchor, root) {
    var el = anchor, best = anchor;
    while (el.parentElement && el.parentElement !== root && root.contains(el.parentElement)) {
      var p = el.parentElement;
      var t = clean(p.innerText);
      if (t.length > 300) break;
      if (letterMarks(p).length > 1) break;
      best = p;
      el = p;
      if (/^(li|label|tr)$/i.test(p.tagName)) break;
    }
    return best;
  }

  function findOptionRows(root) {
    var rows = [], i;
    // 锚点①：真实 radio/checkbox 输入框（圆形/方形控件大多包着它）
    var inps = root.querySelectorAll('input[type="radio"], input[type="checkbox"]');
    for (i = 0; i < inps.length; i++) {
      var r = rowOf(inps[i], root);
      if (rows.indexOf(r) === -1) rows.push(r);
    }
    if (rows.length) return rows;
    // 锚点②：字母小方块
    var marks = letterMarks(root);
    for (i = 0; i < marks.length; i++) {
      var r2 = rowOf(marks[i], root);
      if (rows.indexOf(r2) === -1) rows.push(r2);
    }
    if (rows.length) return rows;
    // 锚点③：老选择器（文字版选项）
    var raw = root.querySelectorAll(
      'li, label, .ans-cc, .answerBg > div, .answerList > *, ' +
      '[class*="option"], [class*="Option"], .choose, .selectLi'
    );
    var rows3 = [];
    for (i = 0; i < raw.length; i++) {
      var rr = raw[i];
      var t = clean(rr.innerText);
      if (!t || t.length > 300) continue;
      var hasInput = !!rr.querySelector('input[type="radio"], input[type="checkbox"]');
      if (!hasInput && !rowLetter(rr) && !/^(对|错|正确|错误|√|×)/.test(t)) continue;
      rows3.push(rr);
    }
    var out = [];
    for (var j = 0; j < rows3.length; j++) {
      var contained = false;
      for (var k = 0; k < rows3.length; k++) {
        if (j !== k && rows3[j].contains(rows3[k])) { contained = true; break; }
      }
      if (!contained) out.push(rows3[j]);
    }
    return out;
  }

  // 去掉行首字母后剩下的文字（判断题的新版行是「字母框 + 对/错」）
  function judgeRowText(row) {
    return clean(row.innerText).replace(/^[A-E]\s*/, '').replace(/[\s.、．)）]/g, '');
  }

  function looksJudge(rows) {
    if (!rows.length || rows.length > 3) return false;
    for (var i = 0; i < rows.length; i++) {
      if (!/^(对|错|正确|错误|是|否|√|×|✓|✗|T|F)$/.test(judgeRowText(rows[i]))) return false;
    }
    return true;
  }

  function judgePolarity(ans) {
    var s = String(ans).trim();
    if (/^(对|正确|是|√|✓|T|TRUE)/i.test(s)) return true;
    if (/^(错|错误|否|×|✗|F|FALSE)/i.test(s)) return false;
    if (/^A\b/.test(s)) return true;   // 学习通判断题 A 通常是「对」
    if (/^B\b/.test(s)) return false;
    return null;
  }

  function desiredLetters(ans) {
    var s = String(ans).toUpperCase()
      .replace(/答案|选项|应选|选择|是|为|：|:/g, '')
      .replace(/[\s,，、.．;；]+/g, '');
    return /^[A-E]{1,5}$/.test(s) ? s.split('') : null;
  }

  function clickRow(row) {
    if (row.__xtClicked) return false; // 我们点过它：绝不再点第二次，防止把选中给点没了
    var inp = row.querySelector('input[type="radio"], input[type="checkbox"]');
    if (inp) {
      if (inp.checked) { row.__xtClicked = true; return false; } // 已选中，作数但不点
      inp.click();
      row.__xtClicked = true;
      return true;
    }
    if (/\b(on|cur|active|checked|selected)\b/i.test(row.className || '')) { row.__xtClicked = true; return false; }
    row.click();
    row.__xtClicked = true;
    return true;
  }

  function setInputValue(inp, val) {
    try { inp.focus(); } catch (e) {}
    inp.value = val;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    try { inp.blur(); } catch (e) {}
  }

  // ---------------------------------------------------------------- 自动填写

  // 返回 { ok:true } 或 { skip:'原因' }
  function tryFill(q, res) {
    try {
      // 已转录的乱码题可以正常填（答案是从清晰文字算出来的）
      if (!q.textClear && looksGarbled(q.text, q.el)) return { skip: '题干疑似乱码（字体加密），不敢乱填' };
      var el = q.el;
      if (!el || !el.ownerDocument || !el.ownerDocument.contains(el)) {
        return { skip: '页面里的题目元素找不到了' };
      }
      var ans = String(res.answer || '').trim();
      if (!ans) return { skip: '没有答案' };
      if (/^GARBLED$/i.test(ans)) return { skip: '题干乱码，模型读不出来（截图发给我）' };

      var rows = findOptionRows(el);
      if (rows.length) {
        if (looksJudge(rows)) {
          var pol = judgePolarity(ans);
          if (pol === null) return { skip: '判断题答案没看懂：' + ans.slice(0, 20) };
          for (var i = 0; i < rows.length; i++) {
            var t = judgeRowText(rows[i]);
            var positive = /^(对|正确|是|√|✓|T)$/.test(t);
            var negative = /^(错|错误|否|×|✗|F)$/.test(t);
            if ((pol && positive) || (!pol && negative)) {
              var was = clickRow(rows[i]);
              var inp2 = rows[i].querySelector('input[type="radio"], input[type="checkbox"]');
              if (was || (inp2 && inp2.checked) || rows[i].__xtClicked) {
                console.log(TAG, '判断题已选：' + t);
                return { ok: true };
              }
              return { skip: '判断题点了没点上（' + t + '）' };
            }
          }
          return { skip: '没找到对/错选项' };
        }
        var letters = desiredLetters(ans);
        if (!letters) {
          // 兜底：判断题行没被认出来时，按对/错文字直接匹配
          var pol2 = judgePolarity(ans);
          if (pol2 !== null) {
            for (var jr = 0; jr < rows.length; jr++) {
              var jt = judgeRowText(rows[jr]);
              if ((pol2 && /对|正确|是|√|✓/.test(jt)) || (!pol2 && /错|错误|否|×|✗/.test(jt))) {
                var w2 = clickRow(rows[jr]);
                var i3 = rows[jr].querySelector('input[type="radio"], input[type="checkbox"]');
                if (w2 || (i3 && i3.checked) || rows[jr].__xtClicked) return { ok: true };
                return { skip: '点了没点上（' + jt.slice(0, 10) + '）' };
              }
            }
            // 文字是乱码/认不出：按学习通惯例「A=对、B=错」直接按字母位置点
            var wantL = pol2 ? 'A' : 'B';
            for (var jr2 = 0; jr2 < rows.length; jr2++) {
              if (rowLetter(rows[jr2]) === wantL) {
                var w3 = clickRow(rows[jr2]);
                var i4 = rows[jr2].querySelector('input[type="radio"], input[type="checkbox"]');
                if (w3 || (i4 && i4.checked) || rows[jr2].__xtClicked) {
                  console.log(TAG, '判断题按位置已选：' + wantL);
                  return { ok: true };
                }
                return { skip: '点了没点上（' + wantL + '）' };
              }
            }
            return { skip: '判断题没找到 A/B 选项行' };
          }
          return { skip: '答案不是选项字母：' + ans.slice(0, 20) };
        }
        var clicked = 0, already = 0;
        for (var j = 0; j < rows.length; j++) {
          var L = rowLetter(rows[j]);
          if (L && letters.indexOf(L) !== -1) {
            if (clickRow(rows[j])) { clicked++; }
            else if (rows[j].__xtClicked ||
                     rows[j].querySelector('input[type="radio"]:checked, input[type="checkbox"]:checked')) {
              already++; // 之前就选上了（比如它的分身卡填过一次），也算数
            }
          }
        }
        if (clicked || already >= letters.length) { console.log(TAG, '选择题已选：' + letters.join('')); return { ok: true }; }
        return { skip: '没匹配到选项 ' + letters.join('') };
      }

      var inputs = el.querySelectorAll('textarea, input[type="text"], input:not([type])');
      var usable = [];
      for (var k = 0; k < inputs.length; k++) {
        var inp = inputs[k];
        if (inp.type === 'hidden' || inp.readOnly || inp.disabled) continue;
        usable.push(inp);
      }
      if (usable.length) {
        var parts = ans.split(/[;；\n]/).map(function (s) { return s.trim(); }).filter(Boolean);
        for (var u = 0; u < usable.length; u++) {
          setInputValue(usable[u], parts[u] !== undefined ? parts[u] : (parts[0] || ans));
        }
        console.log(TAG, '填空/简答已写入');
        return { ok: true };
      }
      return { skip: '没找到能填的控件' };
    } catch (e) {
      return { skip: '填的时候出错：' + e.message };
    }
  }

  function tryFillAll() {
    if (!memFill) return;
    var changed = false;
    for (var i = 0; i < questions.length; i++) {
      var q = questions[i];
      var fs = fillState[q.key];
      if (fs) {
        // 临时性失败 30 秒后重填一次（页面重渲染/结构晚加载都会好）；
        // 乱码、模型读不出这类硬性失败不自动重试，等人工
        var hard = fs.skip && /乱码|GARBLED|截图/.test(fs.skip);
        if (fs.ok || hard || Date.now() - (fs.at || 0) < 30000) continue;
        delete fillState[q.key];
      }
      var r = results[q.key];
      if (!r || r.status !== 'done') continue;
      var fr = tryFill(q, r);
      fr.at = Date.now();
      fillState[q.key] = fr;
      changed = true;
    }
    if (changed) renderList();
    maybeAutoSubmit();
  }

  // ---------------------------------------------------------------- 自动提交（默认关）

  // 提交前自检：页面上真的看到选中/写入了才算数（防止 DOM 重渲染后"以为填了其实没填"）
  function verifyFilled(q) {
    try {
      var el = q.el;
      if (!el || !el.ownerDocument || !el.ownerDocument.contains(el)) return false;
      var rows = findOptionRows(el);
      for (var j = 0; j < rows.length; j++) {
        if (rows[j].__xtClicked) return true; // 我们自己点过的，没重渲染就作数
        var inp = rows[j].querySelector('input[type="radio"], input[type="checkbox"]');
        if (inp && inp.checked) return true;
        if (/\b(on|cur|active|checked|selected)\b/i.test(rows[j].className || '')) return true;
      }
      if (el.querySelector('input[type="radio"]:checked, input[type="checkbox"]:checked')) return true;
      var inputs = el.querySelectorAll('textarea, input[type="text"], input:not([type])');
      for (var i = 0; i < inputs.length; i++) {
        if (inputs[i].value && inputs[i].value.trim()) return true;
      }
      return false;
    } catch (e) { return false; }
  }

  var lastBlockMsg = '';
  function maybeAutoSubmit(verbose) {
    if (!memSubmit || !questions.length) return false;
    for (var i = 0; i < questions.length; i++) {
      var k = questions[i].key;
      var r = results[k], f = fillState[k];
      var block = null, showAlways = false;
      // 闸门铁律：任何一题没确认答好填好，一律 return false，绝不放行。
      // 「还没问/还在问」只是不刷屏，闸照样落下。
      if (!r) {
        block = '第 ' + (i + 1) + ' 题还没问答案';
      } else if (r.status === 'loading') {
        block = '第 ' + (i + 1) + ' 题还在问答案';
      } else if (r.status === 'error') {
        block = '第 ' + (i + 1) + ' 题问答案时出错（' + String(r.raw || '').slice(0, 30) + '）';
        showAlways = true;
      } else if (!f || !f.ok) {
        block = '第 ' + (i + 1) + ' 题没填上（' + (f && f.skip ? f.skip : '还没填') + '）';
        showAlways = true;
      } else if (!verifyFilled(questions[i])) {
        // 记录说填了，页面上却没有选中——DOM 可能重渲染过，清掉重填一次
        delete fillState[k];
        var ref = tryFill(questions[i], r);
        fillState[k] = ref;
        renderList();
        if (!ref.ok || !verifyFilled(questions[i])) {
          block = '第 ' + (i + 1) + ' 题自检没通过（页面上没看到选中项）';
          showAlways = true;
        }
      }
      if (block) {
        if ((verbose || showAlways) && block !== lastBlockMsg) {
          lastBlockMsg = block;
          setChain('自动提交已拦住：' + block + (showAlways ? '，处理后可点「去提交」' : ''));
        }
        return false;
      }
    }
    lastBlockMsg = '';
    submitQuiz();
    return true;
  }

  function minimalWithText(el, t) {
    var inner = el.querySelectorAll('*');
    for (var k = 0; k < inner.length; k++) {
      var it = ((inner[k].tagName === 'INPUT' ? inner[k].value : inner[k].textContent) || '').replace(/\s+/g, '');
      if (it === t) return false;
    }
    return true;
  }

  function submitQuiz(force) {
    var sig = questions.map(function (q) { return q.key; }).join('|').slice(0, 200);
    if (!force && submittedSig === sig) return;
    var docs = collectDocs();
    for (var i = 0; i < docs.length; i++) {
      var btns = docs[i].querySelectorAll('button, a, input[type="button"], input[type="submit"], span, div');
      for (var j = 0; j < btns.length; j++) {
        var el = btns[j];
        var t = (el.tagName === 'INPUT' ? el.value : el.textContent || '').replace(/\s+/g, '');
        if (t !== '提交' && t !== '确认提交' && t !== '交卷') continue;
        if (el.offsetParent === null) continue;
        if (!minimalWithText(el, t)) continue;
        submittedSig = sig;
        markJustSubmitted();
        el.click();
        setChain('已点「' + t + '」，处理确认框中…');
        // 确认框的按钮就叫「提交」：点中了才接下一节；点不中成绩页轮询会兜底
        var tries = 0;
        var confirmAndNext = function () {
          tries++;
          var hit = clickDialogButton(['确定', '确认', '是', '确认提交', '提交']);
          if (hit) {
            setChain('已点确认框「' + hit + '」');
            setTimeout(scheduleNext, 1500);
            return;
          }
          if (tries < 8) { setTimeout(confirmAndNext, 1500); }
          else { setChain('确认框没处理掉，请手动点一下「提交」'); }
        };
        setTimeout(confirmAndNext, 1000);
        return;
      }
    }
    setChain('没找到提交按钮，请手动提交');
  }

  // ---------------------------------------------------------------- 交卷后接下一节

  var nextScheduled = false;

  function justSubmitted() {
    try {
      var at = Number(sessionStorage.getItem('xt.quizSubmittedAt') || 0);
      return at > 0 && Date.now() - at < 5 * 60 * 1000;
    } catch (e) { return false; }
  }

  function clearJustSubmitted() {
    try { sessionStorage.removeItem('xt.quizSubmittedAt'); } catch (e) {}
  }

  // 成绩页特征：出现「我的答案」
  function quizFinishedVisible() {
    var docs = collectDocs();
    for (var i = 0; i < docs.length; i++) {
      try {
        var b = docs[i].body;
        if (b && (b.innerText || '').indexOf('我的答案') !== -1) return true;
      } catch (e) {}
    }
    return false;
  }

  function scheduleNext() {
    if (nextScheduled || !memAutoNext) return;
    nextScheduled = true;
    setChain('已交卷 → 2 秒后接下一节');
    setTimeout(function () {
      if (clickNext()) { setChain('已接「下一节」'); }
      else { broadcast({ __xt: 1, type: 'gonext' }); setChain('已接「下一节」（子帧执行）'); }
      // 平台可能弹「还有任务点未完成，是否去完成？」：对话框里的「下一节」也替它点了
      setTimeout(function () {
        var hit = clickDialogButton(['下一节']);
        if (hit) setChain('已点提示框「下一节」');
      }, 1500);
    }, 2000);
  }

  var resultWasVisible = null;
  function pollQuizResult() {
    var vis = quizFinishedVisible();
    if (resultWasVisible === null) {
      resultWasVisible = vis;
      // 整页刷新后一进来就是成绩页：如果是刚交完卷刷新的，直接接下一节；
      // 只是回来看旧成绩的（没刚交过卷）不动
      if (vis && justSubmitted()) { clearJustSubmitted(); scheduleNext(); }
      return;
    }
    if (!resultWasVisible && vis) {
      resultWasVisible = true;
      clearJustSubmitted();
      scheduleNext();
      return;
    }
    resultWasVisible = vis;
  }

  // 判断元素是不是在「悬浮层」里（祖先有 fixed/absolute 定位）——弹窗按钮的特征
  function isInFloatingLayer(el) {
    var p = el;
    var doc = el.ownerDocument;
    while (p && p !== doc.body && p !== doc.documentElement) {
      try {
        var pos = compStyle(p).position;
        if (pos === 'fixed' || pos === 'absolute') return true;
      } catch (e) {}
      p = p.parentElement;
    }
    return false;
  }

  // 点弹窗按钮：不看容器类名，按「文字匹配 + 在悬浮层里」认。返回点到的文字，没点到返回 ''。
  function clickDialogButton(wants) {
    var docs = collectDocs();
    var cands = [];
    for (var i = 0; i < docs.length; i++) {
      var btns = docs[i].querySelectorAll('button, a, span, div, input[type="button"], input[type="submit"]');
      for (var j = 0; j < btns.length; j++) {
        var el = btns[j];
        var t = (el.tagName === 'INPUT' ? el.value : el.textContent || '').replace(/\s+/g, '');
        if (wants.indexOf(t) === -1) continue;
        if (el.offsetParent === null) continue;
        if (!minimalWithText(el, t)) continue;
        cands.push(el);
      }
    }
    if (!cands.length) return '';
    var labelOf = function (el) {
      return (el.tagName === 'INPUT' ? el.value : el.textContent || '').replace(/\s+/g, '');
    };
    // 优先点悬浮层里的（弹窗）；都不在悬浮层就点第一个（主提交再点一次也无妨，顶多再弹一次框）
    for (var k = 0; k < cands.length; k++) {
      if (isInFloatingLayer(cands[k])) {
        cands[k].click();
        return labelOf(cands[k]);
      }
    }
    cands[0].click();
    return labelOf(cands[0]);
  }

  // ---------------------------------------------------------------- 面板

  function refreshQuestions(silent, verbose) {
    var fresh = collectQuestions(verbose);
    var changed = fresh.length !== questions.length ||
      fresh.some(function (q, i) { return !questions[i] || questions[i].key !== q.key; });
    // 不管变没变都把最新的元素引用换上（页面可能重渲染过），变了才重绘
    for (var ri = 0; ri < fresh.length; ri++) {
      var dk = decodedCache[fresh[ri].key];
      if (dk) fresh[ri].textClear = dk;
    }
    questions = fresh;
    if (changed || !silent) renderList();
    updateHint();
    if (isAuto() && configured()) autoEnqueue();
    if (memFill) tryFillAll();
    return fresh.length;
  }

  function autoEnqueue() {
    var added = false;
    for (var i = 0; i < questions.length; i++) {
      var k = questions[i].key;
      var r = results[k];
      if (r) {
        // 出错的题 30 秒后重问一次（网关抖动/429 不该让这题永远死掉）
        if (r.status === 'error' && Date.now() - (r.at || 0) > 30000) delete results[k];
        else continue;
      }
      if (queue.indexOf(i) !== -1) continue;
      queue.push(i);
      added = true;
    }
    if (added) pump();
  }

  function setChain(text) {
    console.log(TAG, text);
    if (ui && ui.chain) ui.chain.textContent = '🔗 ' + text;
  }

  function updateHint() {
    if (!ui) return;
    var n = questions.length;
    if (!memKey || !memApiUrl || !memModel) {
      var miss = [];
      if (!memApiUrl) miss.push('接口地址');
      if (!memModel) miss.push('模型');
      if (!memKey) miss.push('key');
      ui.hint.textContent = '还差「' + miss.join('、') + '」—— 点右上角「设置」补齐（只存在本机）。';
      ui.hint.className = 'hint warn';
    } else if (n === 0) {
      ui.hint.textContent = '没抓到题目。可以手动选中题干文字，再点「用选中的文字」。';
      ui.hint.className = 'hint warn';
    } else {
      ui.hint.textContent = '抓到 ' + n + ' 道题。答案只是参考，自动填完核一眼再提交。';
      ui.hint.className = 'hint';
    }
  }

  function renderList() {
    if (!ui) return;
    var keepScroll = ui.list.scrollTop;
    ui.list.textContent = '';

    if (!questions.length) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '还没有题目。';
      ui.list.appendChild(empty);
      ui.list.scrollTop = keepScroll;
      return;
    }

    questions.forEach(function (q, idx) {
      var card = document.createElement('div');
      card.className = 'q';

      var qt = document.createElement('div');
      qt.className = 'qt';
      qt.textContent = (idx + 1) + '. ' + (q.textClear ? '【已转录】' + q.textClear : q.text);
      card.appendChild(qt);

      var bar = document.createElement('div');
      bar.className = 'qbar';
      var btn = document.createElement('button');
      btn.className = 'ask';
      btn.textContent = '问一下';
      btn.addEventListener('click', function () {
        if (queue.indexOf(idx) === -1) queue.push(idx);
        pump();
      });
      bar.appendChild(btn);

      var res = results[q.key];
      if (res && res.status === 'done') {
        var fb = document.createElement('button');
        fb.className = 'ask';
        fb.textContent = '填到页面';
        fb.addEventListener('click', function () {
          fillState[q.key] = tryFill(q, res);
          renderList();
          maybeAutoSubmit();
        });
        bar.appendChild(fb);
      }
      card.appendChild(bar);

      if (res) {
        var box = document.createElement('div');
        if (res.status === 'loading') {
          box.className = 'res load';
          box.textContent = '问着呢…';
        } else if (res.status === 'error') {
          box.className = 'res err';
          box.textContent = res.raw || '出错';
        } else {
          box.className = 'res ok';
          var a = document.createElement('div');
          a.className = 'ansline';
          a.textContent = '答案：' + res.answer;
          box.appendChild(a);
          if (res.reason) {
            var rd = document.createElement('div');
            rd.className = 'reason';
            rd.textContent = res.reason;
            box.appendChild(rd);
          }
        }
        card.appendChild(box);
      }

      var fs = fillState[q.key];
      if (fs) {
        var fd = document.createElement('div');
        fd.className = 'fs ' + (fs.ok ? 'ok' : 'skip');
        fd.textContent = fs.ok ? '✓ 已填到页面' : '⊘ 未填：' + fs.skip;
        card.appendChild(fd);
      }

      ui.list.appendChild(card);
    });

    ui.list.scrollTop = keepScroll;
  }

  function setupPanel() {
    if (document.getElementById('xt-ans-host')) return;

    var host = document.createElement('div');
    host.id = 'xt-ans-host';
    host.style.cssText = 'all:initial;';
    (document.body || document.documentElement).appendChild(host);

    var root = host.attachShadow({ mode: 'open' });
    root.innerHTML = [
      '<style>',
      '*{box-sizing:border-box}',
      '.wrap{position:fixed;right:0;top:0;height:100vh;width:350px;background:#14161b;color:#e6e8ec;',
      ' border-left:1px solid #2a2e37;box-shadow:-6px 0 24px rgba(0,0,0,.3);z-index:2147483646;',
      ' font:13px/1.6 system-ui,-apple-system,"Microsoft YaHei",sans-serif;display:flex;flex-direction:column}',
      '.head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #242833;flex:none}',
      '.head b{font-size:13px;color:#fff;letter-spacing:.3px}',
      '.spacer{flex:1}',
      '.ico{min-width:26px;height:26px;padding:0 8px;border-radius:7px;border:1px solid #333846;background:#1d2029;color:#c8cdd8;',
      ' cursor:pointer;font-size:12px;font-family:inherit;line-height:1;display:flex;align-items:center;justify-content:center}',
      '.ico:hover{background:#262b36}',
      '.bar{display:flex;gap:6px;padding:10px 12px;flex:none;flex-wrap:wrap}',
      '.bar button{flex:1;min-width:88px;padding:6px 8px;border-radius:8px;border:1px solid #333846;',
      ' background:#1d2029;color:#cdd2dc;cursor:pointer;font-size:12px;font-family:inherit}',
      '.bar button:hover{background:#262b36}',
      '.sw{display:flex;align-items:center;gap:7px;padding:0 12px 8px;font-size:12px;color:#a8aebc;',
      ' cursor:pointer;flex:none}',
      '.sw input{accent-color:#3ecf8e}',
      '.hint{padding:0 12px 8px;font-size:11px;color:#7c8291;line-height:1.5;flex:none}',
      '.chain{padding:0 12px 8px;font-size:11px;color:#7fa8d9;flex:none;',
      ' white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.hint.warn{color:#e0a94a}',
      '.list{flex:1;overflow:auto;padding:0 12px 16px}',
      '.q{background:#1a1d24;border:1px solid #262b36;border-radius:10px;padding:10px;margin-bottom:10px}',
      '.qt{white-space:pre-wrap;word-break:break-word;color:#d7dbe4;max-height:210px;overflow:auto;font-size:12.5px}',
      '.qbar{margin-top:8px;display:flex;gap:6px}',
      '.ask{padding:5px 12px;border-radius:7px;border:1px solid #3a4356;background:#232833;color:#dfe3ea;',
      ' cursor:pointer;font-size:12px;font-family:inherit}',
      '.ask:hover{background:#2b3240}',
      '.res{margin-top:8px;border-radius:8px;padding:8px 10px;font-size:12.5px;white-space:pre-wrap;word-break:break-word}',
      '.res.load{background:#20242e;color:#8b91a1}',
      '.res.err{background:#2a1e1e;color:#e08a8a}',
      '.res.ok{background:#16241d;border:1px solid #23503a}',
      '.ansline{color:#7ee0b8;font-weight:600;font-size:14px}',
      '.reason{margin-top:4px;color:#9aa3b2;font-size:12px}',
      '.fs{margin-top:6px;font-size:11.5px}',
      '.fs.ok{color:#7ee0b8}',
      '.fs.skip{color:#e0a94a}',
      '.empty{color:#6f7584;text-align:center;padding:24px 0;font-size:12px}',
      '.handle{position:fixed;right:0;top:38%;width:30px;height:110px;background:#14161b;color:#cdd2dc;',
      ' border:1px solid #2a2e37;border-right:none;border-radius:10px 0 0 10px;cursor:pointer;z-index:2147483645;',
      ' display:none;align-items:center;justify-content:center;',
      ' font:15px/1 system-ui,sans-serif;writing-mode:vertical-rl}',
      ':host(.folded) .wrap{display:none}',
      ':host(.folded) .handle{display:flex}',
      '</style>',
      '<div class="wrap">',
      '  <div class="head">',
      '    <b>题面助手</b>',
      '    <span class="spacer"></span>',
      '    <button class="ico" id="ping" title="测一测接口通不通">测</button>',
      '    <button class="ico" id="gear" title="设置接口地址、模型和 key">设置</button>',
      '    <button class="ico" id="fold" title="收起">›</button>',
      '  </div>',
      '  <div class="bar">',
      '    <button id="rescan">重新抓取</button>',
      '    <button id="fromSel">用选中的文字</button>',
      '    <button id="askAll">全部问</button>',
      '    <button id="fillNow">填到页面</button>',
      '    <button id="goSubmit">去提交</button>',
      '  </div>',
      '  <label class="sw"><input type="checkbox" id="auto"> 抓到题目就自动问</label>',
      '  <label class="sw"><input type="checkbox" id="autoquiz"> 视频播完自动打开章节测验</label>',
      '  <label class="sw"><input type="checkbox" id="autofill"> 答案出来就自动填到页面</label>',
      '  <label class="sw"><input type="checkbox" id="autosubmit"> 全部填完自动提交（先确认填得准再开）</label>',
      '  <label class="sw"><input type="checkbox" id="autonext"> 交卷后自动接下一节</label>',
      '  <label class="sw"><input type="checkbox" id="autoresume"> 视频暂停后自动继续播放</label>',
      '  <div class="hint"></div>',
      '  <div class="chain" title="链路状态：最后一步走到哪了"></div>',
      '  <div class="list"></div>',
      '</div>',
      '<div class="handle" id="handle">题面助手</div>'
    ].join('\n');

    ui = {
      host: host,
      root: root,
      hint: root.querySelector('.hint'),
      chain: root.querySelector('.chain'),
      list: root.querySelector('.list'),
      wrap: root.querySelector('.wrap')
    };

    if (memFolded) host.classList.add('folded');

    root.querySelector('#fold').addEventListener('click', function () {
      host.classList.add('folded');
      chrome.storage.local.set({ xtAnsFolded: true });
    });
    root.querySelector('#handle').addEventListener('click', function () {
      host.classList.remove('folded');
      chrome.storage.local.set({ xtAnsFolded: false });
    });

    root.querySelector('#ping').addEventListener('click', function () {
      if (!configured()) { setChain('先点「设置」补齐配置再测'); return; }
      setChain('接口测试中…');
      requestModel('只回答两个字：正常', function (res) {
        if (res && res.status === 'done') setChain('接口通了 ✓（' + String(res.answer || '').slice(0, 20) + '）');
        else setChain('接口不通：' + String((res && res.raw) || '无返回').slice(0, 80));
      });
    });

    root.querySelector('#gear').addEventListener('click', function () {
      var u = window.prompt(
        '① 接口地址（OpenAI 兼容的 /v1/chat/completions 完整地址）：',
        memApiUrl || ''
      );
      if (u === null) return;
      var m = window.prompt(
        '② 模型名（乱码转录需要支持读图的模型）：',
        memModel || ''
      );
      if (m === null) return;
      var k = window.prompt(
        '③ API key（只存在浏览器本地，不会写进扩展文件）：',
        memKey ? '(已配置，粘贴新的可覆盖)' : ''
      );
      if (k === null) return;
      u = u.trim(); m = m.trim(); k = k.trim();
      if (u) memApiUrl = u;
      if (m) memModel = m;
      if (k && k.indexOf('(已配置') !== 0) memKey = k;
      chrome.storage.local.set({ xtApiUrl: memApiUrl, xtModel: memModel, xtAnsKey: memKey }, function () {
        updateHint();
        renderList();
        if (isAuto()) autoEnqueue();
      });
    });

    var autoBox = root.querySelector('#auto');
    autoBox.checked = isAuto();
    autoBox.addEventListener('change', function () {
      memAuto = autoBox.checked;
      chrome.storage.local.set({ xtAnsAuto: memAuto });
      if (memAuto) autoEnqueue();
    });

    var quizBox = root.querySelector('#autoquiz');
    quizBox.checked = memAutoQuiz;
    quizBox.addEventListener('change', function () {
      memAutoQuiz = quizBox.checked;
      chrome.storage.local.set({ xtAutoQuiz: memAutoQuiz });
    });

    var fillBox = root.querySelector('#autofill');
    fillBox.checked = memFill;
    fillBox.addEventListener('change', function () {
      memFill = fillBox.checked;
      chrome.storage.local.set({ xtAnsFill: memFill });
      if (memFill) tryFillAll();
    });

    var submitBox = root.querySelector('#autosubmit');
    submitBox.checked = memSubmit;
    submitBox.addEventListener('change', function () {
      memSubmit = submitBox.checked;
      chrome.storage.local.set({ xtAnsSubmit: memSubmit });
      if (memSubmit) maybeAutoSubmit(true);
    });

    var nextBox = root.querySelector('#autonext');
    nextBox.checked = memAutoNext;
    nextBox.addEventListener('change', function () {
      memAutoNext = nextBox.checked;
      chrome.storage.local.set({ xtAutoNext: memAutoNext });
    });

    var resumeBox = root.querySelector('#autoresume');
    resumeBox.checked = memAutoResume;
    resumeBox.addEventListener('change', function () {
      memAutoResume = resumeBox.checked;
      chrome.storage.local.set({ xtAutoResume: memAutoResume });
    });

    root.querySelector('#rescan').addEventListener('click', function () {
      refreshQuestions(false, true);
    });

    root.querySelector('#fromSel').addEventListener('click', function () {
      var text = clean(lastSelection);
      if (!text) {
        window.alert('先在页面上选中题干文字，再点这个按钮。');
        return;
      }
      var key = text.slice(0, 80);
      if (!questions.some(function (q) { return q.key === key; })) {
        questions.push({ text: text, key: key, el: null });
      }
      renderList();
      updateHint();
      if (isAuto() && configured()) autoEnqueue();
    });

    root.querySelector('#askAll').addEventListener('click', function () {
      if (!questions.length) { window.alert('还没抓到题目。'); return; }
      if (!configured()) { window.alert('先点右上角「设置」完成配置。'); return; }
      for (var i = 0; i < questions.length; i++) {
        var r = results[questions[i].key];
        if (!r || (r.status !== 'done' && r.status !== 'loading')) {
          if (queue.indexOf(i) === -1) queue.push(i);
        }
      }
      pump();
    });

    root.querySelector('#fillNow').addEventListener('click', function () {
      tryFillAll();
    });

    root.querySelector('#goSubmit').addEventListener('click', function () {
      if (!questions.length) { setChain('还没抓到题目'); return; }
      for (var i = 0; i < questions.length; i++) {
        var k = questions[i].key, r = results[k], f = fillState[k];
        if (!r || r.status !== 'done') { setChain('第 ' + (i + 1) + ' 题还没答案，先点「全部问」'); return; }
        if (!f || !f.ok) { setChain('第 ' + (i + 1) + ' 题没填上，先点「填到页面」'); return; }
        if (!verifyFilled(questions[i])) { setChain('第 ' + (i + 1) + ' 题页面上没看到选中，先点「填到页面」'); return; }
      }
      setChain('手动触发提交…');
      submitQuiz(true);
    });

    refreshQuestions(true);
    updateHint();
    renderList();
    console.log(TAG, '面板已就绪，抓到 ' + questions.length + ' 道题。');
  }

  // ---------------------------------------------------------------- 选区与启动

  function rememberSelection() {
    try {
      var s = String(window.getSelection() || '');
      if (s && s.trim().length > 5) { lastSelection = s; return; }
      var frames = document.querySelectorAll('iframe');
      for (var i = 0; i < frames.length; i++) {
        try {
          var d = frames[i].contentDocument;
          if (!d) continue;
          var t = String(d.getSelection() || '');
          if (t && t.trim().length > 5) { lastSelection = t; return; }
        } catch (e) {}
      }
    } catch (e) {}
  }

  function boot() {
    if (!document.body) { setTimeout(boot, 300); return; }
    setupPanel();
    setInterval(function () {
      // 页面把面板吞了（整页重渲染）就自己重建
      if (!document.getElementById('xt-ans-host')) setupPanel();
      refreshQuestions(true);
    }, 4000);
    setInterval(rememberSelection, 500);
    setInterval(pollQuizResult, 2500);
    pollQuizResult();
  }

  chrome.storage.local.get(
    ['xtAnsKey', 'xtApiUrl', 'xtModel', 'xtAnsAuto', 'xtAnsFolded', 'xtAnsFill', 'xtAnsSubmit', 'xtAutoQuiz', 'xtAutoNext', 'xtAutoResume'],
    function (o) {
      o = o || {};
      memKey = o.xtAnsKey || '';
      memApiUrl = o.xtApiUrl || '';
      memModel = o.xtModel || '';
      memAuto = !(o.xtAnsAuto === false);
      memFolded = !!o.xtAnsFolded;
      memFill = !(o.xtAnsFill === false);
      memSubmit = !!o.xtAnsSubmit;
      memAutoQuiz = !(o.xtAutoQuiz === false);
      memAutoNext = !(o.xtAutoNext === false);
      memAutoResume = !(o.xtAutoResume === false);
      console.log(TAG, '本地配置已读：key=' + (memKey ? '有(' + memKey.length + '字符)' : '无') +
        '，自动问=' + memAuto + '，自动填=' + memFill + '，自动提交=' + memSubmit +
        '，自动开测验=' + memAutoQuiz + '，自动接下一节=' + memAutoNext);
      boot();
    }
  );
})();
