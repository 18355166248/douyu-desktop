const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: wait } = require('node:timers/promises');

// 依赖生产构建和真实直播。可在命令行传入七个正在直播的斗鱼房间号。
if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multiview-e2e-'));
  try {
    const args = process.argv.slice(2);
    const resync = args[0] === '--resync';
    const bili = args[0] === '--replay-bili';
    const hls = args[0] === '--replay-hls' || bili;
    const replay = hls || args[0] === '--replay';
    if (resync || replay) args.shift();
    if (resync && !args.length) args.push('138243', '317422');
    if (replay && !args.length) args.push(bili ? '6' : hls ? '660000' : '9999');
    const rooms = args.length
      ? args
      : [
          '9999',
          '288016',
          '138243',
          '5526219',
          '317422',
          '593392',
          '844947',
          '475252',
          '8682569',
          '261947',
          '12306',
          '3487376',
        ];
    assert.equal(new Set(rooms).size, rooms.length);
    if (resync) assert.equal(rooms.length, 2, '请指定两个正在直播的斗鱼房间号');
    else assert.ok(rooms.length >= (replay ? 1 : 7) && rooms.length <= 47);
    const env = {
      ...process.env,
      MULTIVIEW_TEST_DIR: dir,
      MULTIVIEW_PLATFORM: bili ? 'bilibili' : hls ? 'huya' : 'douyu',
      MULTIVIEW_REPLAY: hls ? 'hls' : replay ? 'flv' : '',
      MULTIVIEW_RESYNC: resync ? '1' : '',
      MULTIVIEW_ROOMS: JSON.stringify(rooms),
    };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_RENDERER_URL;
    let runtime = require('electron');
    const launch = { cwd: dir, env, windowsHide: true };
    // 部分 Windows 工作目录下 Electron 在加载应用前以 STATUS_BREAKPOINT 退出。
    if (
      process.platform === 'win32' &&
      spawnSync(runtime, ['--version'], launch).status === 0x80000003
    ) {
      const copy = path.join(dir, 'runtime');
      fs.cpSync(path.dirname(runtime), copy, { recursive: true });
      runtime = path.join(copy, path.basename(runtime));
    }
    const run = spawnSync(runtime, [__filename, '--user-data-dir=' + dir, '--mute-audio'], {
      ...launch,
      stdio: 'inherit',
    });
    if (run.error) throw run.error;
    assert.equal(run.status, 0, 'Electron 多屏测试失败');
    assert.ok(fs.existsSync(path.join(dir, 'passed')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
} else {
  const { app } = require('electron');
  const dir = process.env.MULTIVIEW_TEST_DIR;
  const rooms = JSON.parse(process.env.MULTIVIEW_ROOMS);
  for (const key of ['home', 'appData', 'userData', 'sessionData']) {
    const isolated = path.join(dir, key);
    fs.mkdirSync(isolated);
    app.setPath(key, isolated);
    assert.equal(app.getPath(key), isolated);
  }
  fs.writeFileSync(path.join(app.getPath('userData'), 'legacy-dev-history-migrated.v1.json'), '{}');
  const store = path.join(app.getPath('home'), '.douyu-desktop');
  fs.mkdirSync(store);
  const entries = [...rooms, '99999999999'].map((roomId, index) => ({
    roomId,
    platform: process.env.MULTIVIEW_PLATFORM,
    name: '房间 ' + roomId,
    title: roomId,
    addedAt: Date.now() - index,
  }));
  for (const platform of ['douyu', 'bilibili', 'huya']) {
    if (platform === entries[0].platform) continue;
    entries.push({ ...entries[0], platform, addedAt: Date.now() - 60000 });
  }
  fs.writeFileSync(
    path.join(store, 'special-follows.json'),
    JSON.stringify({ version: 1, entries }),
  );
  const fail = (error) => {
    console.error(error);
    app.exit(1);
  };
  setTimeout(() => fail('测试超时'), 225000);
  app.once('browser-window-created', (_, win) => {
    const page = win.webContents;
    page.setAudioMuted(true);
    page.once('did-finish-load', () =>
      verify(win, page, rooms).then(() => {
        fs.writeFileSync(path.join(dir, 'passed'), '');
        app.exit(0);
      }, fail),
    );
  });
  app.commandLine.appendSwitch('proxy-server', 'http://127.0.0.1:1');
  require('../out/main/index.js');
}

async function verify(win, page, rooms) {
  const { session } = require('electron');
  for (const client of [page.session, session.fromPartition('persist:direct-test')]) {
    for (const url of ['https://www.douyu.com/', 'wss://danmuproxy.douyu.com:8502/']) {
      assert.equal(await client.resolveProxy(url), 'DIRECT', url);
    }
  }
  const js = (code) => page.executeJavaScript(code, true);
  async function until(condition) {
    for (let i = 0; i < 100; i++) {
      if (await js(condition)) return;
      await wait(150);
    }
    throw new Error('等待超时 ' + condition);
  }
  async function click(selector) {
    await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await wait(120);
  }
  async function press(keyCode) {
    for (const type of ['keyDown', 'keyUp']) page.sendInputEvent({ type, keyCode });
    await wait(150);
  }
  async function select(index) {
    await js(`document.querySelectorAll('.station-row')[${index}].click()`);
    await wait(200);
    await until('!document.querySelector(".station-row:disabled")');
  }
  async function doubleClick() {
    const point = await js(`(()=>{
     const r=document.querySelector('.player-card:nth-child(2) .video-media').getBoundingClientRect();
     return {x:Math.floor(r.x+r.width/2),y:Math.floor(r.y+r.height/2)};
   })()`);
    for (const clickCount of [1, 2]) {
      for (const type of ['mouseDown', 'mouseUp'])
        page.sendInputEvent({ type, button: 'left', ...point, clickCount });
    }
    await wait(200);
  }
  const cards = () => js('[...document.querySelectorAll(".player-card")].map(c=>c.dataset.room)');
  const audio = () => js('[...document.querySelectorAll(".player-card video")].map(v=>v.muted)');
  const zoomed = () => js('document.querySelectorAll(".player-card[hidden]").length');
  const preference = (n) =>
    click('.playback-preferences:first-of-type label:nth-of-type(' + n + ') input');
  await until('!!document.querySelector("#live-tab")');
  await click('#live-tab');
  await click('.titlebar-switch');
  if (process.env.MULTIVIEW_RESYNC) {
    const { verifyResync } = require('./verify-resync.cjs');
    return verifyResync({ page, js, until, click, select });
  }
  if (process.env.MULTIVIEW_REPLAY) {
    await until('!!document.querySelector(".station-row")');
    for (let i = 0; i < rooms.length; i++) {
      await select(i);
      if (await js('!!document.querySelector(".video-hls")')) break;
      console.log(rooms[i], await js('document.querySelector(".toast-card")?.textContent'));
    }
    await click('.titlebar-switch');
    await until('!!document.querySelector(".video-hls")');
    if (process.env.MULTIVIEW_PLATFORM === 'bilibili') {
      await click('.video-hls');
      await until('document.querySelector(".video-hls").title.includes("当前 HLS")');
    }
    const format = await js('document.querySelector(".video-hls").title');
    console.log(format);
    assert.ok(format.includes('当前 ' + process.env.MULTIVIEW_REPLAY.toUpperCase()));
    return verifyReplay(page, js, click, press);
  }
  const listed = `document.querySelectorAll('.station-row').length===${rooms.length + 3}`;
  await until(listed);
  await js('document.querySelector(".station-search input").focus()');
  await page.insertText('虎牙');
  await until('document.querySelectorAll(".station-row").length===1');
  assert.ok(await js('document.querySelector(".station-row").innerText.includes("虎牙")'));
  await press('B');
  assert.ok(await js('!!document.querySelector(".quick-switch")'));
  await js('document.activeElement.blur()');
  await press('Tab');
  assert.ok(await js('!document.querySelector(".quick-switch")'));
  await press('Tab');
  await until(listed);
  await select(0);
  await select(1);
  assert.equal((await cards()).length, 2, '请核对测试房间的开播状态');
  await until('[...document.querySelectorAll("video")].filter(v=>v.currentTime>0).length===2');
  await select(1);
  assert.equal((await cards()).length, 2);
  for (const width of [1100, 1251, 1350, 1440]) {
    win.setSize(width, 800);
    await wait(160);
    assert.ok(
      await js(
        `document.querySelector('.titlebar-clear').getBoundingClientRect().right<=document.querySelector('.titlebar-scenes').getBoundingClientRect().left && document.querySelector('.room-field').offsetWidth>90`,
      ),
      '顶栏宽度 ' + width,
    );
  }
  await click('.layout-switch button:last-child');
  await until('document.querySelector(".player-card:first-child video").currentTime > 2');
  await js('document.activeElement.blur()');
  await press('Left');
  await until('!!document.querySelector(".player-card:first-child .replay-live.is-behind")');
  await click('.main-room-button');
  assert.ok(
    await js('!document.querySelector(".player-card:first-child .danmaku-layer.is-hidden")'),
  );
  assert.ok(await js('!document.querySelector(".player-card:first-child .replay-controls")'));
  await click('.main-room-button');
  await click('[aria-label="设置"]');
  await click('.settings-layout nav button:nth-child(2)');
  await preference(1);
  await preference(2);
  await preference(3);
  await preference(4);
  await click('.settings-close');
  assert.deepEqual(await audio(), [false, true]);
  await click('.main-room-button');
  assert.deepEqual(await audio(), [true, false]);
  assert.ok(
    await js('!!document.querySelector(".player-card:first-child .danmaku-layer.is-hidden")'),
  );
  await until('document.querySelector(".player-card:first-child .video-select").value==="3"');
  await click('.main-room-button');
  await until('document.querySelector(".player-card:nth-child(2) .video-select").value==="3"');
  await until(
    'document.querySelectorAll(".player-card video").length===2 && [...document.querySelectorAll(".player-card video")].every(v=>v.currentTime>0)',
  );
  await press('Escape');
  await js('window.initialVideos=[...document.querySelectorAll(".video-media video")]');
  await doubleClick();
  assert.equal(await zoomed(), 1);
  assert.deepEqual(await audio(), [true, false]);
  assert.ok(
    await js(
      '!!document.querySelector(".player-card:nth-child(2) .danmaku-layer:not(.is-hidden)")',
    ),
  );
  await doubleClick();
  assert.equal(await zoomed(), 0);
  assert.deepEqual(await audio(), [false, true]);
  await doubleClick();
  await press('Escape');
  assert.equal(await zoomed(), 0);
  assert.ok(await js('initialVideos.every(v=>v.isConnected)'));
  console.log('双击、Esc、主画面声音、弹幕和画质联动通过');
  await click('.layout-switch button:first-child');
  await until('document.querySelector(".player-card:nth-child(2) .video-select").value==="0"');
  await press('B');
  await until('!!document.querySelector(".station-row")');
  await click('.video-solo-button');
  const before = await cards();
  await js(`(()=>{
   const from=document.querySelectorAll('.station-row')[2];
   const to=document.querySelectorAll('.player-card')[1];
   const dataTransfer=new DataTransfer();
   for(const type of ['dragstart','dragover','drop','dragend']){
     const target=type==='dragstart'||type==='dragend'?from:to;
     target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
   }
 })()`);
  await until(
    `document.querySelectorAll('.player-card')[1].dataset.room !== ${JSON.stringify(before[1])}`,
  );
  assert.notEqual((await cards())[1], before[1]);
  assert.ok(
    await js('document.querySelector(".video-solo-button").getAttribute("aria-pressed")==="true"'),
  );
  await click('.video-solo-button');
  for (let i = 3; i < rooms.length; i++) {
    const count = (await cards()).length;
    if (count === 6) break;
    await select(i);
    if ((await cards()).length === count)
      console.log(
        '未加入房间',
        rooms[i],
        await js('document.querySelector(".toast-card")?.textContent'),
      );
  }
  const full = await cards();
  assert.equal(full.length, 6, '请核对七个测试房间的开播状态');
  await select(rooms.length);
  await until('!!document.querySelector("[aria-label=返回换台列表]")');
  await select(0);
  assert.deepEqual(await cards(), full);
  await press('Escape');
  await select(1);
  await until('!!document.querySelector("[aria-label=返回换台列表]")');
  await select(0);
  assert.deepEqual(await cards(), [before[1], ...full.slice(1)]);
  console.log('抽屉添加、重复定位、拖拽、独听、六路替换与失败保留通过');
}

async function verifyReplay(page, js, click, press) {
  const probe = () =>
    js(`(()=>{
    const v=document.querySelector('.video-media video');
    const b=v.buffered;
    return {time:v.currentTime, start:b.length&&b.start(b.length-1), end:b.length&&b.end(b.length-1),
      replay:document.querySelector('.replay-live')?.innerText, paused:v.paused,
      hidden:document.querySelector('.danmaku-layer')?.classList.contains('is-hidden')};
  })()`);
  // 首帧超时 20 秒后播放器会自动重试一次。
  for (let i = 0; i < 40; i++) {
    if (await js('document.querySelector("video")?.currentTime>1')) break;
    if (i === 20)
      console.log('等待首帧恢复', await js('document.querySelector(".video-shell")?.innerText'));
    await wait(1000);
  }
  assert.ok(
    (await probe()).time > 1,
    await js('document.querySelector(".video-shell")?.innerText'),
  );
  await js('document.activeElement.blur()');
  await press('Left');
  await wait(450);
  console.log('不足 10 秒时回退', await probe());
  await press('End');
  for (let i = 0; i < 25; i++) {
    const current = await probe();
    if (current.time <= current.end && current.time - current.start > 11) break;
    if (i % 5 === 0) console.log('等待积累可回看画面', current);
    await wait(1000);
  }
  const live = await probe();
  assert.ok(live.time <= live.end && live.time - live.start > 11, JSON.stringify(live));
  await press('Left');
  await wait(1700);
  const back = await probe();
  console.log('快退前后', live, back);
  assert.ok(live.time - back.time > 7 && live.time - back.time < 10.5 && back.hidden);
  await press('K');
  const paused = await probe();
  assert.ok(paused.paused);
  await wait(1000);
  await press('K');
  await wait(1000);
  const resumed = await probe();
  assert.ok(resumed.time > paused.time && resumed.time - paused.time < 2);
  console.log('暂停后继续回看', resumed);
  const clip = path.join(process.env.MULTIVIEW_TEST_DIR, 'clip.webm');
  const downloaded = new Promise((resolve) =>
    page.session.once('will-download', (_, item) => {
      item.setSavePath(clip);
      item.once('done', (_, result) => resolve(result));
    }),
  );
  await click('.replay-record');
  await wait(2700);
  assert.ok(
    await js('!!document.querySelector(".replay-record.is-recording")'),
    await js('document.querySelector(".toast-card")?.textContent'),
  );
  await click('.replay-record');
  assert.equal(await Promise.race([downloaded, wait(8000).then(() => 'timeout')]), 'completed');
  assert.ok(fs.statSync(clip).size > 10000);
  const check = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name', '-of', 'json', clip],
    { encoding: 'utf8', windowsHide: true },
  );
  if (check.error) throw check.error;
  assert.equal(check.status, 0, check.stderr);
  const { streams } = JSON.parse(check.stdout);
  console.log('下载片段', fs.statSync(clip).size, streams);
  assert.ok(streams.some((track) => track.codec_type === 'video'));
  assert.ok(streams.some((track) => track.codec_type === 'audio'));
  const recorded = await probe();
  await press('End');
  const current = await probe();
  console.log('回到直播', current);
  assert.ok(current.time >= recorded.end - 3 && !current.hidden);
  let previousStart = current.start;
  for (let i = 0; i < 135; i++) {
    const range = await probe();
    if (range.start !== previousStart) {
      console.log(
        '连续缓存起点变化',
        await js(
          `(()=>{const b=document.querySelector('video').buffered;return Array.from({length:b.length},(_,i)=>[b.start(i),b.end(i)])})()`,
        ),
      );
      previousStart = range.start;
    }
    if (range.time <= range.end && range.time - range.start >= 61) break;
    await wait(1000);
  }
  const full = await probe();
  console.log('一分钟缓存', full);
  assert.ok(full.time <= full.end && full.time - full.start >= 60);
  await press('Left');
  await wait(200);
  const point = await js(
    `(()=>{const r=document.querySelector('.replay-track').getBoundingClientRect();return {x:Math.ceil(r.x+1),y:Math.floor(r.y+r.height/2)}})()`,
  );
  for (const type of ['mouseDown', 'mouseUp'])
    page.sendInputEvent({ type, button: 'left', ...point, clickCount: 1 });
  await wait(1000);
  const oldest = await probe();
  console.log('拖动至最早缓存', oldest);
  assert.ok(full.time - oldest.time > 56 && full.time - oldest.time <= 61 && oldest.hidden);
  await js('document.activeElement.blur()');
  await press('Right');
  const advanced = await probe();
  console.log('向前跳转 10 秒', advanced);
  assert.ok(advanced.time - oldest.time > 9 && advanced.time - oldest.time < 11 && advanced.hidden);
  await click('.replay-live');
  await wait(600);
  const latest = await probe();
  assert.ok(latest.time > oldest.time + 55 && !latest.hidden);
  console.log('60 秒回看、拖动和返回直播通过', latest);
}
