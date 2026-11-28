const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { JSDOM } = require('jsdom');
const script = readFileSync(require('node:path').join(__dirname, '../iwara-plus.user.js'), 'utf8');
const markup = `<div class="content"><div class="container-fluid"><div class="col-12">
<div class="page-video__player"><video></video><div class="vjs-control-bar"><div class="vjs-progress-control"></div><button class="vjs-fullscreen-control"></button></div><li class="vjs-menu-item resolution-Source"></li></div>
<div class="page-video__details"><h1 class="text--h1"></h1><div class="page-video__byline"><span class="username" title="Alice"></span></div><div class="page-video__byline__actions"><button id="follow"><i class="fa-check"></i></button></div><div class="page-video__actions"><button id="like"><i class="fa-heart"></i></button></div><div class="stats"><div class="stats__number"><i class="fa-heart"></i><span id="likes-count">428</span></div><div class="stats__number"><i class="fa-eye"></i>6,744</div></div><a href="https://files.iwara.tv/example.mp4">Source</a></div>
</div></div></div>`;
async function setup({ fail = false, saved, deferred = false, createdAt = '2024-06-15T12:00:00Z',
  url = 'https://www.iwara.tv/video/first/title' } = {}) {
  const dom = new JSDOM(markup, { url, runScripts: 'outside-only' });
  const w = dom.window;
  w.localStorage.setItem('locale', 'zh');
  w.document.querySelector('h1').textContent = '<title>: test?';
  const counts = { source: 0, download: 0, like: 0, follow: 0 };
  w.document.querySelector('.resolution-Source').onclick = () => counts.source++;
  w.document.querySelector('a').onclick = e => { e.preventDefault(); counts.download++; };
  for (const kind of ['like', 'follow']) w.document.getElementById(kind).onclick = () => counts[kind]++;
  w.GM_getValue = (_, fallback) => saved || { theatre: false };
  w.GM_setValue = (_, value) => { counts.saved = value; };
  w.GM_setClipboard = text => { counts.copied = text; };
  w.fetch = () => deferred ? new Promise(() => {}) : fail ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true, json: async () => ({ createdAt }) });
  w.eval(script);
  await tick();
  const click = async label => {
    if (!['影院模式', '退出影院'].includes(label) && w.document.querySelector('#iwp-extras')?.hasAttribute('inert')) {
      w.document.querySelector('#iwp-expand').click();
      await tick();
    }
    const button = ['影院模式', '退出影院'].includes(label) ? w.document.querySelector('.iwp-theatre-toggle') : [...w.document.querySelectorAll('#iwp-toolbar button')].find(b => b.textContent === label);
    assert.ok(button, `button ${label}`); button.click(); await tick();
  };
  return { dom, w, counts, click };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
test('playlist can replace the inline player after loading and switch videos in theatre', async () => {
  const url = 'https://www.iwara.tv/video/0zzlmfjgaczazeag?playlist=8c7936af-63ac-4f8f-8e5b-b35c4717defa';
  const { dom, w, click } = await setup({ url, saved: { theatre: true } });
  try {
    const doc = w.document;
    const main = doc.querySelector('.container-fluid');
    const column = main.querySelector('.col-12');
    const inline = doc.querySelector('.page-video__player');
    column.removeChild(inline);
    const player = inline.cloneNode(true);
    player.querySelectorAll('.iwp-autoplay,.iwp-theatre-toggle').forEach(control => control.remove());
    const queue = doc.createElement('div');
    player.append(queue);
    main.prepend(player);
    await tick();
    await click('退出影院');
    await click('影院模式');
    w.history.pushState({}, '', '/video/second' + w.location.search);
    w.dispatchEvent(new w.PopStateEvent('popstate'));
    await tick();
    assert.equal(player.parentNode, main);
    assert.equal(queue.parentNode, player);
    assert.equal(doc.querySelectorAll('#iwp-toolbar').length, 1);
    for (const selector of ['.iwp-autoplay', '.iwp-theatre-toggle']) {
      assert.equal(player.querySelectorAll(selector).length, 1);
    }
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('UI does not wait for metadata and filenames are plain text and Windows safe', async () => {
  const { dom, w, counts, click } = await setup({ deferred: true });
  try {
    await click('复制名字');
    assert.equal(counts.copied, 'Alice - title test');
    assert.equal(w.document.querySelectorAll('#iwp-toolbar').length, 1);
    assert.equal(counts.source, 1);
    w.eval(script); await tick();
    assert.equal(w.document.querySelectorAll('#iwp-toolbar').length, 1);
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('theatre restores exact player position and has one accessible control', async () => {
  const { dom, w, click } = await setup();
  try {
    const player = w.document.querySelector('.page-video__player');
    const parent = player.parentNode;
    await click('影院模式');
    assert.equal(player.parentNode.className, 'iwp-theatre-stage');
    assert.ok(player.parentNode.parentNode.classList.contains('container-fluid'));
    assert.equal(w.document.querySelector('.content').className, 'content');
    assert.equal(w.document.querySelectorAll('.iwp-theatre-toggle').length, 1);
    const control = w.document.querySelector('.iwp-theatre-toggle');
    assert.equal(control.parentNode.className, 'vjs-control-bar');
    assert.equal(control.previousElementSibling.getAttribute('aria-label'), '自动播放');
    assert.equal(control.previousElementSibling.previousElementSibling.className, 'vjs-progress-control');
    assert.ok(control.nextElementSibling.classList.contains('iwp-web-fullscreen-toggle'));
    assert.equal(control.nextElementSibling.nextElementSibling.className, 'vjs-fullscreen-control');
    assert.equal(w.document.querySelector('#iwp-toolbar .iwp-theatre-toggle'), null);
    assert.ok(control.querySelector('svg rect'));
    await click('退出影院');
    assert.equal(player.parentNode, parent);
    assert.equal(player.nextElementSibling.id, 'iwp-toolbar');
    assert.equal(w.document.querySelector('.iwp-theatre-parent'), null);
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('displayed names equal copied names and update with format and current page text', async () => {
  const { dom, w, counts, click } = await setup();
  try {
    const select = w.document.querySelector('select');
    assert.equal(w.document.querySelector('#iwp-name'), null);
    assert.equal(select.options[0].textContent, 'Alice - title test');
    assert.ok(!select.options[3].disabled);
    select.value = 'date3'; select.dispatchEvent(new w.Event('change'));
    assert.match(select.selectedOptions[0].textContent, /^240615 - Alice - title test$/);
    await click('复制名字');
    assert.equal(counts.copied, select.selectedOptions[0].textContent);
    w.document.querySelector('h1').firstChild.data = 'New: title?';
    w.document.querySelector('.username').setAttribute('title', 'Bob');
    await tick();
    assert.equal(select.selectedOptions[0].textContent, '240615 - Bob - New title');
    await click('复制名字');
    assert.equal(counts.copied, select.selectedOptions[0].textContent);
    assert.ok([...w.document.querySelectorAll('#iwp-extras > button')].every(b => b.classList.contains('button--primary') && b.querySelector('.text--small')));
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('enhancements start collapsed, arrows toggle, and original counts remain outside the panel', async () => {
  const { dom, w } = await setup();
  try {
    const doc = w.document;
    const extras = doc.querySelector('#iwp-extras');
    const expand = doc.querySelector('#iwp-expand');
    const actions = doc.querySelector('.page-video__actions');
    const stats = doc.querySelector('.stats');
    assert.equal(extras.hasAttribute('inert'), true);
    assert.equal(extras.getAttribute('aria-hidden'), 'true');
    assert.equal(doc.querySelector('#iwp-reveal').nextElementSibling, expand.parentNode);
    assert.equal(expand.getAttribute('aria-expanded'), 'false');
    assert.equal(expand.querySelector('svg polyline').getAttribute('points'), '4,5 20,19 36,5');
    assert.equal(expand.querySelector('svg').getAttribute('aria-hidden'), 'true');
    assert.equal(expand.parentNode.id, 'iwp-collapse-row');
    assert.equal(stats.parentNode.id, 'iwp-video-data');
    assert.equal(stats.parentNode.parentNode, actions);
    assert.equal(doc.querySelector('#iwp-quality').parentNode, stats.parentNode);
    assert.equal(doc.querySelector('#iwp-quality').className, stats.querySelector('.stats__number').className);
    assert.equal(extras.contains(doc.querySelector('#iwp-quality')), false);
    assert.equal(extras.contains(stats), false);
    assert.equal(doc.querySelector('#iwp-name'), null);
    expand.click(); await tick();
    assert.equal(extras.hasAttribute('inert'), false);
    assert.equal(doc.querySelector('#iwp-reveal').dataset.expanded, 'true');
    assert.equal(extras.getAttribute('aria-hidden'), 'false');
    assert.equal(expand.getAttribute('aria-label'), '收起增强功能');
    assert.equal(expand.getAttribute('aria-expanded'), 'true');
    doc.querySelector('#likes-count').textContent = '429'; await tick();
    assert.equal(doc.querySelectorAll('.stats').length, 1);
    assert.ok(stats.textContent.includes('429'));
    expand.click(); await tick();
    assert.equal(extras.hasAttribute('inert'), true);
    assert.equal(doc.querySelector('#iwp-reveal').dataset.expanded, 'false');
    assert.equal(expand.getAttribute('aria-label'), '展开增强功能');
    expand.click();
    w.history.pushState({}, '', '/video/second/title'); w.dispatchEvent(new w.PopStateEvent('popstate')); await tick();
    assert.equal(doc.querySelector('#iwp-extras').hasAttribute('inert'), true);
    assert.equal(doc.querySelectorAll('.stats').length, 1);
    w.dispatchEvent(new w.Event('pagehide'));
    assert.equal(stats.parentNode.className, 'page-video__details');
    assert.equal(stats.previousElementSibling, actions);
    assert.equal(doc.querySelector('#iwp-quality'), null);
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('one-click skips already liked or followed states', async () => {
  const { dom, w, counts, click } = await setup();
  try {
    w.document.querySelector('#like i').className = 'fa-heart-crack';
    w.document.querySelector('#follow').setAttribute('aria-pressed', 'true');
    await click('复制＋喜欢＋关注＋下载');
    assert.equal(counts.like, 0); assert.equal(counts.follow, 0); assert.equal(counts.download, 1);
    w.document.querySelector('#like i').className = 'fa-heart';
    w.document.querySelector('#follow').removeAttribute('aria-pressed');
    await click('复制＋喜欢＋关注＋下载');
    assert.equal(counts.like, 1); assert.equal(counts.follow, 1);
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('replacing details and nesting the fullscreen button preserves working controls', async () => {
  const { dom, w } = await setup();
  try {
    const doc = w.document;
    const replacement = doc.createElement('div');
    replacement.className = 'page-video__details';
    replacement.innerHTML = '<h1 class="text--h1">Second</h1><div class="page-video__actions"><button>New actions</button></div>';
    doc.querySelector('.page-video__details').replaceWith(replacement);
    doc.querySelector('.vjs-control-bar').innerHTML = '<span><button class="vjs-fullscreen-control"></button></span>';
    await tick();
    assert.equal(doc.querySelectorAll('.page-video__actions').length, 1);
    assert.equal(doc.querySelector('#iwp-toolbar .page-video__actions').textContent.includes('New actions'), true);
    assert.equal(replacement.previousElementSibling.id, 'iwp-toolbar');
    assert.equal(doc.querySelectorAll('.vjs-control-bar .iwp-theatre-toggle').length, 1);
    assert.ok(doc.querySelector('.iwp-theatre-toggle + .iwp-web-fullscreen-toggle + span > .vjs-fullscreen-control'));
  } finally { w.dispatchEvent(new w.Event('pagehide')); w.close(); }
});
test('statistics arriving after the action row moved are also aligned and restored', async () => {
  const { dom, w } = await setup();
  try {
    const doc = w.document;
    doc.querySelector('.stats').remove();
    const late = doc.createElement('div'); late.className = 'stats';
    late.innerHTML = '<div class="stats__number"><i class="fa-heart"></i>500</div><div class="stats__number"><i class="fa-eye"></i>7000</div>';
    doc.querySelector('.page-video__details').append(late); await tick();
    assert.equal(late.parentNode.id, 'iwp-video-data');
    assert.equal(doc.querySelector('#iwp-extras').hasAttribute('inert'), true);
    w.dispatchEvent(new w.Event('pagehide'));
    assert.equal(late.parentNode.className, 'page-video__details');
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('replacing actions and stats in the same details container retires old buttons', async () => {
  const { dom, w, counts, click } = await setup();
  try {
    const d = w.document;
    const old = d.querySelector('.page-video__actions');
    const oldStats = d.querySelector('.stats');
    d.querySelector('.page-video__details').parentElement.classList.add('page-video__bottom');
    d.querySelector('.page-video__details').insertAdjacentHTML('beforeend',
      '<div class="page-video__actions"><button id="like"><i class="fa-heart"></i></button></div>');
    const replacementStats = oldStats.cloneNode(true);
    replacementStats.classList.remove('iwp-native-stats');
    d.querySelector('.page-video__details .page-video__actions').append(replacementStats);
    const replacement = d.querySelector('.page-video__details #like');
    let likes = 0;
    replacement.onclick = () => likes++;
    await click('复制＋喜欢＋关注＋下载');
    assert.equal(likes, 1);
    assert.equal(counts.like, 0);
    assert.equal(counts.download, 1);
    assert.equal(old.isConnected, false);
    assert.equal(oldStats.isConnected, false);
    assert.equal(d.querySelectorAll('.page-video__actions').length, 1);
    assert.equal(d.querySelectorAll('.stats').length, 1);
    assert.equal(replacementStats.parentElement.id, 'iwp-video-data');
    assert.deepEqual([...d.querySelector('.iwp-native-actions').children].map(node => node.id), ['like', 'iwp-video-data']);
  } finally { w.dispatchEvent(new w.Event('pagehide')); dom.window.close(); }
});
test('playlist controls ignore late responses after sidebar removal and bind to its replacement', async () => {
  const { dom, w } = await setup({ url: 'https://www.iwara.tv/video/first?playlist=list' });
  try {
    const d = w.document;
    const player = d.querySelector('.page-video__player');
    const surface = d.createElement('div');
    surface.className = 'videoPlayer';
    surface.append(...player.childNodes);
    player.append(surface);
    let resolveOld, oldSignal, calls = 0;
    const data = { ok: true, json: async () => ({
      page: 0, limit: 2, count: 2, results: [{ id: 'first', title: 'One' }, { id: 'next', title: 'Two' }],
    }) };
    w.fetch = (_, { signal }) => calls++ === 0
      ? new Promise(resolve => { oldSignal = signal; resolveOld = resolve; })
      : Promise.resolve(data);
    const sidebar = d.createElement('div');
    sidebar.className = 'playlist';
    sidebar.innerHTML = '<div class="playlist__header"></div><div class="playlist__items"></div>';
    player.append(sidebar);
    await tick();
    assert.equal(calls, 1);
    sidebar.remove();
    await tick();
    assert.equal(oldSignal.aborted, true);
    assert.equal(d.querySelector('.iwp-queue-toggle, .iwp-queue-nav'), null);
    resolveOld(data);
    await tick();
    assert.equal(d.querySelector('.iwp-queue-toggle, .iwp-queue-nav'), null);
    w.sessionStorage.setItem('iwp-order:list', '1');
    player.append(sidebar);
    await tick();
    await tick();
    assert.equal(calls, 2);
    assert.ok(d.querySelector('.iwp-queue-nav a:first-child[href]'));
    assert.equal(d.querySelector('.iwp-queue-nav a:last-child').getAttribute('aria-disabled'), 'true');
    let ended = 0;
    const video = d.querySelector('video');
    video.addEventListener('ended', () => ended++);
    video.dispatchEvent(new w.Event('ended'));
    assert.equal(ended, 1);
  } finally { w.dispatchEvent(new w.Event('pagehide')); dom.window.close(); }
});
test('empty and invalid upload dates disable only dated filenames', async () => {
  for (const createdAt of [null, '', 'unknown']) {
    const { dom, w } = await setup({ createdAt });
    try {
      const options = [...w.document.querySelectorAll('#iwp-extras option')];
      assert.deepEqual(options.map(option => option.disabled), [false, true, true, true, true]);
    } finally { w.dispatchEvent(new w.Event('pagehide')); dom.window.close(); }
  }
});
test('missing Source prevents partial one-click actions', async () => {
  const { dom, w, counts, click } = await setup();
  try {
    w.document.querySelector('a').remove();
    await click('复制＋喜欢＋关注＋下载');
    assert.equal(counts.like, 0); assert.equal(counts.follow, 0); assert.equal(counts.copied, undefined);
    assert.match(w.document.querySelector('#iwp-status').textContent, /未找到 Source/);
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('metadata failure leaves copying and theatre functional', async () => {
  const { dom, w, counts, click } = await setup({ fail: true });
  try {
    await click('复制名字'); assert.ok(counts.copied);
    await click('影院模式'); assert.ok(w.document.querySelector('.iwp-theatre'));
    const select = w.document.querySelector('select'); select.value = 'date1'; select.dispatchEvent(new w.Event('change'));
    await click('复制名字'); assert.match(w.document.querySelector('#iwp-status').textContent, /上传日期尚未加载/);
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('SPA navigation cleans up theatre, controls, and toolbar then remounts', async () => {
  const { dom, w, click } = await setup();
  try {
    await click('影院模式');
    w.history.pushState({}, '', '/videos'); w.dispatchEvent(new w.PopStateEvent('popstate')); await tick();
    assert.equal(w.document.querySelector('#iwp-toolbar'), null);
    assert.equal(w.document.querySelector('.iwp-theatre'), null);
    assert.equal(w.document.querySelector('.iwp-theatre-toggle'), null);
    w.history.pushState({}, '', '/video/second/title'); w.dispatchEvent(new w.PopStateEvent('popstate')); await tick();
    assert.equal(w.document.querySelectorAll('#iwp-toolbar').length, 1);
    assert.ok(w.document.querySelector('.iwp-theatre'));
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('portrait resolution is correctly marked and late video replacement is handled', async () => {
  const { dom, w } = await setup();
  try {
    const video = w.document.querySelector('video');
    Object.defineProperties(video, { videoWidth: { value: 1080 }, videoHeight: { value: 1920 } });
    video.dispatchEvent(new w.Event('loadedmetadata'));
    assert.equal(w.document.querySelector('#iwp-quality').dataset.low, 'false');
    const replacement = w.document.createElement('video');
    Object.defineProperties(replacement, { videoWidth: { value: 1280 }, videoHeight: { value: 720 } });
    video.replaceWith(replacement); await tick();
    assert.match(w.document.querySelector('#iwp-quality').textContent, /1280 × 720/);
    assert.equal(w.document.querySelector('#iwp-quality').dataset.low, 'true');
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});
test('diagram layout keeps full-width player above original two columns and actions above title', async () => {
  const { dom, w } = await setup({ saved: { theatre: true } });
  try {
    const doc = w.document;
    const main = doc.querySelector('.container-fluid');
    const sidebar = doc.createElement('aside'); sidebar.textContent = '点赞用户';
    main.append(sidebar);
    const toolbar = doc.querySelector('#iwp-toolbar');
    const actions = doc.querySelector('.page-video__actions');
    assert.equal(doc.querySelector('.page-video__player').parentNode.parentNode, main);
    assert.equal(toolbar.nextElementSibling.className, 'page-video__details');
    assert.equal(actions.parentNode, toolbar);
    assert.equal(sidebar.parentNode, main);
    w.dispatchEvent(new w.Event('pagehide'));
    assert.equal(actions.parentNode.className, 'page-video__details');
    w.dispatchEvent(new w.Event('pageshow')); await tick();
    assert.equal(doc.querySelectorAll('#iwp-toolbar').length, 1);
    assert.equal(actions.parentNode.id, 'iwp-toolbar');
    assert.equal(sidebar.parentNode, main);
  } finally { dom.window.dispatchEvent(new dom.window.Event('pagehide')); dom.window.close(); }
});

