const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { setTimeout: wait } = require('node:timers/promises');

// 仅在测试进程中转发实际 FLV 数据，控制第一路的传输中断和 EOF。
async function verifyResync({ page, js, until, click, select }) {
  const streams = [];
  let blocked = false;
  let endStream = null;
  const server = createServer(async (request, response) => {
    const stream = streams.find((item) => request.url === item.path);
    if (!stream || stream.used) return response.writeHead(404).end();
    stream.used = true;
    const controller = new AbortController();
    const { signal } = controller;
    response.once('close', () => controller.abort());
    try {
      const upstream = await fetch(stream.url, { signal });
      response.writeHead(upstream.status, {
        'Content-Type': 'video/x-flv',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      });
      for await (const chunk of upstream.body) {
        while (blocked && stream !== streams[1]) await wait(20, undefined, { signal });
        if (stream === endStream) break;
        if (!response.write(chunk)) await once(response, 'drain', { signal });
      }
      response.end();
    } catch (error) {
      if (!signal.aborted) {
        console.error('FLV 转发失败', error.name);
        response.destroy();
      }
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { webRequest } = page.session;
  const local = 'http://127.0.0.1:' + server.address().port;
  const stall = async () => {
    blocked = true;
    try {
      await until('document.querySelector(".player-card video").readyState <= 2');
      await wait(900);
    } finally {
      blocked = false;
    }
    await until('document.querySelector(".player-card video").readyState >= 3');
  };
  const active = 'document.querySelector(".player-card video")';
  const playing =
    'document.querySelectorAll(".player-card video").length === 2 && ' +
    '[...document.querySelectorAll(".player-card video")].every(v => v.currentTime > 0.5 && !v.paused)';
  try {
    webRequest.onBeforeRequest({ urls: ['https://*/*.flv*'] }, ({ url }, callback) => {
      const path = '/' + crypto.randomUUID() + '.flv';
      streams.push({ url, path, used: false });
      callback({ redirectURL: local + path });
    });
    await until('document.querySelectorAll(".station-row").length >= 2');
    await select(0);
    await until(active + '?.currentTime > 0.5');
    await select(1);
    await until(playing);
    await click('.titlebar-switch');
    await click('.player-card:first-child .video-solo-button');
    await wait(3000);
    await js('window.originalVideos = [...document.querySelectorAll(".player-card video")]');
    const audio = () =>
      js('[...document.querySelectorAll(".player-card video")].map(v => [v.muted, v.volume])');
    const before = await audio();
    const secondTime = await js('originalVideos[1].currentTime');
    assert.deepEqual(
      before.map(([muted]) => muted),
      [false, true],
    );
    assert.equal(streams.length, 2);

    await stall();
    await until('!originalVideos[0].isConnected && ' + playing);
    assert.equal(streams.length, 3);
    assert.ok(streams[2].url !== streams[0].url, '重新解析应取得新地址');
    assert.deepEqual(await audio(), before);
    await js('window.recoveredVideo = ' + active);
    await wait(2800);
    await stall();
    await wait(2200);
    assert.equal(streams.length, 3, '冷却期间应保留当前连接');

    endStream = streams[2];
    await until('!recoveredVideo.isConnected && ' + playing);
    assert.equal(streams.length, 4);
    assert.ok(streams[3].url !== streams[2].url, '连接结束后应直接重新解析');
    assert.deepEqual(await audio(), before);
    assert.ok(
      await js('originalVideos[1].isConnected && originalVideos[1].currentTime > ' + secondTime),
    );
    console.log('直播缓冲后换流、重复缓冲限频、断流恢复及独听保持通过');
  } finally {
    webRequest.onBeforeRequest(null);
    server.close();
    server.closeAllConnections();
  }
}

module.exports = { verifyResync };
