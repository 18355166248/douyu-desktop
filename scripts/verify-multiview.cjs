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
    assert.ok(rooms.length >= 7 && rooms.length <= 47);
    const env = { ...process.env, MULTIVIEW_TEST_DIR: dir, MULTIVIEW_ROOMS: JSON.stringify(rooms) };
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
    platform: 'douyu',
    name: '房间 ' + roomId,
    title: roomId,
    addedAt: Date.now() - index,
  }));
  for (const platform of ['bilibili', 'huya']) {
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
  setTimeout(() => fail('测试超时'), 120000);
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
  require('../out/main/index.js');
}

async function verify(win, page, rooms) {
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
