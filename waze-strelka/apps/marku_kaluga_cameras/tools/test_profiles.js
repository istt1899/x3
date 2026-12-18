// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Robert Nisipeanu
'use strict';
/**
 * profile_sync against the fake patch daemon (which keeps the map settings
 * per driver profile as patchd does) and the fake render: a profile is told
 * to patchd once two reads agree; one without its own settings gets the
 * shared ones; ticked, it keeps a copy that changes on its own; a switch
 * puts the other profile's settings on the render (through a short
 * connection while the page is closed, through the page's own while it is
 * open, a display turned on first); Off as a profile's own, the render on
 * neither for it and back on the cluster for another; the HUD map kept shown
 * over BMW's pop-ups as a profile's own, and not told to the render by a
 * patchd before it; unticked, the shared ones back; a
 * tick patchd refuses (another profile in effect) tells the profile again;
 * a read naming another profile greys the checkbox until that one counts;
 * no profile (no proxy or field): patchd told none, the checkbox greyed;
 * reads with nothing to go by change nothing; a patchd before profiles: the
 * checkbox greyed, asked again later; patchd not running: asked at the next
 * read. The SessionManager reader: the field's id; none for good without
 * the proxy or the field; a value that is not an id, a read that fails, and
 * a proxy slow to set up or failing to start rejected (nothing changes), the
 * proxy set up again later.
 *
 *   node tools/test_profiles.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ProfileSync, sessionReader, IFACE, INSTANCE, FIELD } = require('../src/profile_sync.js');
const { WazeClusterControl } = require('../src/waze_cluster_control.js');
const { FakeRender, FakePatch } = require('./fakes.js');

function testPath(name) { return process.platform === 'win32' && /\.sock$/.test(name) ? '\\\\.\\pipe\\' + name : name; }
const RSOCK = testPath(`woc-sr-${process.pid}.sock`);
const PSOCK = testPath(`woc-sp-${process.pid}.sock`);
const POLL = 30;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function until(what, check, ms) {
    const deadline = Date.now() + (ms || 2000);
    return new Promise((resolve, reject) => {
        const poll = () => {
            if (check()) resolve();
            else if (Date.now() > deadline) reject(new Error(`timed out waiting for ${what}`));
            else setTimeout(poll, 10);
        };
        poll();
    });
}
/* keep left out: a patchd before hud_keep_shown */
const settings = (cluster, hud, pct, x, y, keep) => Object.assign({ cluster, hud, hud_width_pct: pct, hud_offset_x: x, hud_offset_y: y },
    keep === undefined ? {} : { hud_keep_shown: keep });

let passed = 0;
async function check(name, fn) {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
}

/* A fake typed proxy factory: the field's value from value(), or a proxy
 * shaped by opts (no field, a build that fails, a read that fails; the
 * first builds that never answer, inits that never answer or fail). */
function builders(value, opts) {
    const o = opts || {};
    const b = { built: [], reads: 0 };
    b.buildTypedProxy = (iface, instance) => {
        b.built.push(`${iface} ${instance}`);
        if (o.buildFails) return Promise.reject(new Error('no interface configuration'));
        if (b.built.length <= (o.buildUnavailable || 0)) return Promise.reject(new Error('service setup in progress'));
        if (b.built.length <= (o.buildHangs || 0)) return new Promise(() => {});
        const slow = b.built.length <= (o.initHangs || 0), fails = b.built.length <= (o.initFails || 0);
        const proxy = { init: () => (slow ? new Promise(() => {}) : fails ? Promise.reject(new Error('not offered')) : Promise.resolve()),
            waitUntilAvailable: () => Promise.resolve() };
        if (!o.noField) {
            proxy[FIELD] = { getValue: () => { b.reads++; return o.readFails ? Promise.reject(new Error('timeout')) : Promise.resolve(value()); } };
        }
        return Promise.resolve(proxy);
    };
    return b;
}
const quiet = () => {
    const l = { lines: [] };
    l.info = (m) => l.lines.push(`info: ${m}`);
    l.warn = (m) => l.lines.push(`warn: ${m}`);
    return l;
};

async function main() {
    await check('home preview cannot reserve control or reuse stale, incomplete or future data', async () => {
        const sync = new ProfileSync({renderProbeMs: 30000});
        const data = {cluster:1, hud:0, state:'showing', hud_state:'waiting'};
        assert.strictEqual(sync.mapPreview(), null);
        sync._previewStatus({cluster:1}, Date.now());
        assert.strictEqual(sync.mapPreview(), null);
        sync._previewStatus(data, Date.now() - 31000);
        assert.strictEqual(sync.mapPreview(), null);
        sync._previewStatus(data, Date.now() + 31000);
        assert.strictEqual(sync.mapPreview(), null);
        sync._previewStatus(data, Date.now());
        assert.deepStrictEqual(sync.mapPreview(), {cluster:true, hud:false, clusterState:'showing', hudState:'off'});
    });
    [RSOCK, PSOCK].forEach((p) => { try { fs.unlinkSync(p); } catch (e) { /* none */ } });
    const render = new FakeRender(RSOCK);
    await render.listen();
    const patch = new FakePatch(PSOCK);
    await patch.listen();
    patch.map = settings(1, 0, 0, 0, 0, 0);

    /* ---- the reader ---- */
    await check('the reader: the field\'s id, read-only through the typed SessionManager proxy', async () => {
        let v = 'a1b2c3d4-0000-4000-8000-000000000001';
        const b = builders(() => v);
        const read = sessionReader(b, quiet());
        assert.strictEqual(await read(), v);
        v = 'de.bmw.infotainment.personalization.UserAccountManager.guest';
        assert.strictEqual(await read(), v);
        v = 'x'.repeat(128);
        assert.strictEqual(await read(), v);
        assert.deepStrictEqual(b.built, [`${IFACE} ${INSTANCE}`], 'one proxy, built once');
    });
    await check('the reader: a value that is not a profile id is no information (rejected), warned once', async () => {
        let v = '';
        const log = quiet();
        const read = sessionReader(builders(() => v), log);
        for (v of ['', 'x'.repeat(129), 'a/b', '../x', '__proto__', 42, null, { value: 'A' }, ['A']]) {
            await assert.rejects(read, /no profile id read/, JSON.stringify(v));
        }
        assert.strictEqual(log.lines.filter((l) => /^warn: driver profiles/.test(l)).length, 1, log.lines.join('\n'));
    });
    await check('the reader: no proxy, or no field: none for good', async () => {
        for (const opts of [{ buildFails: true }, { noField: true }]) {
            const log = quiet();
            const b = builders(() => 'A', opts);
            const read = sessionReader(b, log);
            assert.strictEqual(await read(), null);
            assert.strictEqual(await read(), null);
            assert.strictEqual(b.built.length, 1, 'not built again');
            assert(log.lines.some((l) => /^warn: driver profiles: .*; the map settings are shared$/.test(l)), log.lines.join('\n'));
        }
    });
    await check('the reader: a read that fails is rejected (nothing changes)', async () => {
        const read = sessionReader(builders(() => 'A', { readFails: true }), quiet());
        await assert.rejects(read);
    });
    await check('the reader: a proxy slow to set up, or failing to start, is rejected and set up again later, with backoff', async () => {
        const readClock = Date.now;
        let now = 0;
        const wrongClock = Date.parse("2179-06-05T21:03:00Z");
        try {
            for (const opts of [{ buildUnavailable: 2 }, { buildHangs: 2 }, { initHangs: 2 }, { initFails: 2 }]) {
                const b = builders(() => 'driverA', opts);
                Date.now = () => wrongClock;
                const read = sessionReader(b, quiet(), { readMs: 40, retryMs: 200, retryMaxMs: 2000, monotonicNow: () => now });
                await assert.rejects(read, JSON.stringify(opts));
                Date.now = readClock;
                now += 199;
                await assert.rejects(read, /set up again later/, 'not set up again before the backoff');
                assert.strictEqual(b.built.length, 1);
                now += 1;
                await assert.rejects(read, JSON.stringify(opts));
                assert.strictEqual(b.built.length, 2);
                now += 399;
                await assert.rejects(read, /set up again later/, 'the backoff doubled');
                assert.strictEqual(b.built.length, 2);
                now += 1;
                assert.strictEqual(await read(), 'driverA', JSON.stringify(opts));
                assert.strictEqual(b.built.length, 3);
            }
        } finally {
            Date.now = readClock;
        }
    });
    await check('the sync with a proxy slow to set up: nothing told meanwhile, then the profile', async () => {
        const told = patch.count('profile');
        const b = builders(() => 'driverS', { initHangs: 1 });
        const s = new ProfileSync({ readProfile: sessionReader(b, quiet(), { readMs: 40, retryMs: 80 }), patchPath: PSOCK, renderPath: RSOCK,
            pollMs: POLL, log: quiet() });
        s.start();
        await sleep(100);
        assert.strictEqual(patch.count('profile'), told, 'nothing told while it is set up');
        assert.strictEqual(s.canChooseOwn(), false);
        await until('told', () => s.profile === 'driverS');
        assert.strictEqual(patch.count('profile'), told + 1);
        s.stop();
    });

    /* ---- the sync, page closed ---- */
    let id = 'driverA';
    let reads = 0;
    const sync = new ProfileSync({ readProfile: () => { reads++; return Promise.resolve(id); }, patchPath: PSOCK, renderPath: RSOCK,
        pollMs: POLL, retryMs: 300, log: quiet() });
    let changes = 0;
    sync.on('change', () => changes++);
    assert.strictEqual(sync.canChooseOwn(), false, 'greyed before patchd has said');
    sync.start();
    await check('the first profile is told once two reads agree; the shared settings, the render left alone', async () => {
        await until('told', () => sync.profile === 'driverA');
        assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'profile' && m.id !== 'driverS'), [{ cmd: 'profile', id: 'driverA' }]);
        assert(reads >= 2, 'two reads first');
        assert.strictEqual(sync.own, false);
        assert(sync.canChooseOwn(), 'the checkbox acts');
        await sleep(POLL * 4);
        assert.strictEqual(patch.received.filter((m) => m.cmd === 'profile' && m.id === 'driverA').length, 1, 'told once while it stays');
        assert.deepStrictEqual(render.received, []);
    });
    await check('ticked: shown ticked at once; own settings, a copy of the ones in effect; nothing moves', async () => {
        const asked = sync.setOwn(true);
        assert.strictEqual(sync.ownShown(), true, 'ticked as pressed');
        await sync.setOwn(false);
        assert.strictEqual(patch.count('profile-own'), 0, 'a press while one is asked: nothing asked yet');
        await asked;
        assert.strictEqual(sync.own, true);
        assert.deepStrictEqual(patch.received.slice(-1), [{ cmd: 'profile-own', id: 'driverA', on: 1 }]);
        assert.deepStrictEqual(render.received, []);
        await sync.setOwn(true);
        assert.strictEqual(patch.count('profile-own'), 1, 'ticked again: nothing asked');
    });
    /* driver A picks the HUD alone at 60 %, moved left, kept shown over BMW's pop-ups (the page's commands, which patchd saves) */
    patch.map = settings(0, 1, 60, -40, 0, 1);
    id = 'driverB';
    await check('another profile, without its own: the shared settings on the render over a short connection, a display on first', async () => {
        await until('B in effect', () => sync.profile === 'driverB' && sync.own === false);
        await until('render moved', () => render.received.length === 3);
        assert.deepStrictEqual(render.received, [{ cmd: 'cluster', on: '1' }, { cmd: 'hud', on: '0' },
            { cmd: 'hud', hud_width_pct: '0', hud_x: '0', hud_y: '0', hud_keep_shown: '0' }]);
        await until('short connection closed', () => render._clients.size === 0);
    });
    render.received.length = 0;
    id = 'driverA';
    await check('back to A: its own settings on the render, the HUD turned on before the cluster off', async () => {
        await until('A in effect', () => sync.profile === 'driverA' && sync.own === true);
        await until('render moved', () => render.hud === 1 && render.cluster === 0 && render.hudWidth === 60 && render.hudX === -40 &&
            render.hudKeep === 0);
        await until('only the active profile was repaired', () => patch.map.hud_keep_shown === 0);
        assert.strictEqual(patch.shared.hud_keep_shown, 0);
        assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'hud-keep-shown'), [
            { cmd: 'hud-keep-shown', on: 0, profile: 'driverA', own: 1 }
        ]);
        assert.deepStrictEqual(render.received.map((m) => m.cmd + (m.on || '')), ['hud1', 'cluster0', 'hud']);
    });
    /* driver A picks Off (the page turns the render to neither, patchd saves it as A's own) */
    patch.map = settings(0, 0, 60, -40, 0, 0);
    render.hud = 0;
    render.received.length = 0;
    id = 'driverB';
    await check('Off as A\'s own: another profile without its own gets the shared settings, the map back on the cluster', async () => {
        await until('B in effect', () => sync.profile === 'driverB' && sync.own === false);
        await until('render moved', () => render.cluster === 1 && render.hud === 0 && render.hudWidth === 0 && render.hudKeep === 0);
        assert.deepStrictEqual(render.received.map((m) => m.cmd + (m.on || '')), ['cluster1', 'hud0', 'hud']);
    });
    render.received.length = 0;
    id = 'driverA';
    await check('back to A: Off again, the render on neither, its HUD size and place kept', async () => {
        await until('A in effect', () => sync.profile === 'driverA' && sync.own === true);
        await until('render moved', () => render.cluster === 0 && render.hud === 0 && render.hudWidth === 60 && render.hudX === -40);
        assert.deepStrictEqual(render.received.map((m) => m.cmd + (m.on || '')), ['cluster0', 'hud0', 'hud']);
    });

    await check('a tick patchd refuses (another profile in effect): nothing changed, the profile told again, patchd\'s state shown', async () => {
        patch.current = 'driverB';
        const told = patch.count('profile');
        await sync.setOwn(false);
        await until('told again', () => patch.count('profile') === told + 1);
        await until('state re-read', () => sync.profile === 'driverA' && sync.own === true && sync.ownShown() === true);
        assert.strictEqual(patch.own.driverA !== undefined, true, 'A keeps its own settings');
    });
    await check('reads with nothing to go by: nothing told, the profile in effect stays', async () => {
        const told = patch.count('profile');
        const saved = sync._read;
        sync._read = () => Promise.reject(new Error('no profile id read'));
        await sleep(POLL * 5);
        assert.strictEqual(patch.count('profile'), told);
        assert.strictEqual(sync.profile, 'driverA');
        assert(sync.canChooseOwn());
        sync._read = saved;
    });

    await check('a read naming another profile greys the checkbox at once, until it counts or the reads come back', async () => {
        assert(sync.canChooseOwn());
        const saved = sync._read;
        let release = null;
        let n = 0;
        sync._read = () => (n++ === 0 ? Promise.resolve('driverB') : new Promise((resolve) => { release = resolve; }));
        await until('greyed, the next read waiting', () => !sync.canChooseOwn() && release);
        assert.strictEqual(sync.profile, 'driverA', 'driverB not yet told');
        const asked = patch.count('profile-own');
        await sync.setOwn(false);
        assert.strictEqual(patch.count('profile-own'), asked, 'a tick meanwhile asks nothing');
        sync._read = saved;
        release('driverA');
        await until('enabled again', () => sync.canChooseOwn() && sync.profile === 'driverA');
    });

    /* ---- with the page open: its own render connection ---- */
    const c = new WazeClusterControl({ renderPath: RSOCK, patchPath: PSOCK, retryMs: 50 });
    await until('short connection gone', () => render._clients.size === 0);
    const sync2 = new ProfileSync({ control: c, readProfile: () => Promise.resolve(id), patchPath: PSOCK, renderPath: `/tmp/woc-nowhere-${process.pid}.sock`,
        pollMs: POLL, log: quiet() });
    sync.stop();
    c.open();
    await until('page connected', () => c.render.connected());
    render.received.length = 0;
    sync2.start();
    await until('A again', () => sync2.profile === 'driverA' && sync2.own === true);
    await check('unticked with the page open: the shared settings through the page\'s render connection', async () => {
        await sync2.setOwn(false);
        assert.strictEqual(sync2.own, false);
        await until('render moved', () => render.cluster === 1 && render.hud === 0 && render.hudWidth === 0);
        assert.strictEqual(render._clients.size, 1, 'only the page\'s connection');
        assert.deepStrictEqual(patch.own, {}, 'no profile with its own settings');
    });

    /* ---- no profile detected ---- */
    render.received.length = 0;
    id = null;
    await check('no profile (no proxy or field, for good): patchd told none, the shared settings, the checkbox greyed', async () => {
        await until('none', () => sync2.profile === null);
        assert.deepStrictEqual(patch.received.filter((m) => m.cmd === 'profile').slice(-1), [{ cmd: 'profile', id: null }]);
        assert.strictEqual(sync2.canChooseOwn(), false);
        const asked = patch.count('profile-own');
        await sync2.setOwn(true);
        assert.strictEqual(patch.count('profile-own'), asked, 'a greyed tick asks nothing');
    });
    await check('reads that keep changing are not told', async () => {
        const told = patch.count('profile');
        let n = 0;
        const flip = new ProfileSync({ readProfile: () => Promise.resolve(n++ % 2 ? 'driverA' : 'driverB'), patchPath: PSOCK, renderPath: RSOCK,
            pollMs: POLL, log: quiet() });
        flip.start();
        await sleep(POLL * 6);
        flip.stop();
        assert.strictEqual(patch.count('profile'), told);
    });
    await check('a patchd before hud_keep_shown: the render not told it', async () => {
        render.received.length = 0;
        sync2._restoreLayout = true;
        await sync2._restoreOutputs(settings(1, 0, 0, 0, 0), c.mapOutputSnapshot());
        await until('render moved', () => render.received.length === 3);
        assert.deepStrictEqual(render.received[2], { cmd: 'hud', hud_width_pct: '0', hud_x: '0', hud_y: '0' });
    });
    sync2.stop();
    c.close();

    /* ---- a patchd before profiles; none running ---- */
    patch.profileMute = true;
    const log = quiet();
    const sync3 = new ProfileSync({ readProfile: () => Promise.resolve('driverA'), patchPath: PSOCK, renderPath: RSOCK, pollMs: POLL,
        replyMs: 100, retryMs: 400, log });
    sync3.start();
    await check('a patchd that does not answer: the checkbox greyed, asked again after the retry time, not each read', async () => {
        await until('asked', () => log.lines.some((l) => /patchd did not take profile: no answer/.test(l)));
        const asked = patch.count('profile');
        assert.strictEqual(sync3.canChooseOwn(), false);
        await sleep(200);
        assert.strictEqual(patch.count('profile'), asked, 'not asked again before the retry time');
        patch.profileMute = false;
        await until('asked again and taken', () => sync3.profile === 'driverA', 1500);
        assert(sync3.canChooseOwn());
    });
    sync3.stop();
    await patch.close();
    const sync4 = new ProfileSync({ readProfile: () => Promise.resolve('driverB'), patchPath: PSOCK, renderPath: RSOCK, pollMs: POLL,
        retryMs: 60000, log: quiet() });
    sync4.start();
    await sleep(POLL * 4);
    await check('patchd not running: asked at the next read once it runs', async () => {
        assert.strictEqual(sync4.profile, undefined);
        const p2 = new FakePatch(PSOCK);
        await p2.listen();
        await until('taken', () => sync4.profile === 'driverB');
        sync4.stop();
        await p2.close();
    });

    await render.close();
    await check('clock correction after wake retries profile and restores only the saved map destinations', async () => {
        const saved = new FakePatch(PSOCK);
        const renderer = new FakeRender(RSOCK);
        const readClock = Date.now;
        const wrongOffset = Date.parse('2179-06-05T21:03:00Z') - readClock();
        saved.map = settings(1, 0, 0, 0, 0, 0);
        saved.profileMute = true;
        renderer.cluster = 0;
        renderer.hud = 0;
        await saved.listen();
        await renderer.listen();
        const log = quiet();
        const boot = new ProfileSync({ readProfile: () => Promise.resolve('driverClock'),
            patchPath: PSOCK, renderPath: RSOCK, pollMs: POLL, replyMs: 100, retryMs: 200, log });
        try {
            Date.now = () => readClock() + wrongOffset;
            boot.start();
            await until('first timed-out profile', () => log.lines.some((l) => /patchd did not take profile: no answer/.test(l)));
            Date.now = readClock;
            saved.profileMute = false;
            await until('saved cluster restored', () => boot.profile === 'driverClock' && renderer.cluster === 1 && !boot._checkOutputs);
            assert.deepStrictEqual([renderer.cluster, renderer.hud], [1, 0]);
            assert.deepStrictEqual([saved.map.cluster, saved.map.hud], [1, 0], 'the saved choice is preserved');
            assert.deepStrictEqual(renderer.received, [{ cmd: 'cluster', on: '1' }], 'only the saved destination turned on');
        } finally {
            Date.now = readClock;
            boot.stop();
            await renderer.close();
            await saved.close();
        }
    });
    await check('cold start: restores cluster only and BMW HUD priority with a late renderer and phone reconnect', async () => {
        const saved = new FakePatch(PSOCK);
        const late = new FakeRender(RSOCK);
        late.cluster = 0;
        late.hud = 1;
        late.hudKeep = 1;
        await saved.listen();
        const boot = new ProfileSync({ readProfile: () => Promise.resolve('driverB'), patchPath: PSOCK, renderPath: RSOCK, pollMs: POLL });
        boot.start();
        await until('driver loaded without the renderer', () => boot.profile === 'driverB');
        await sleep(POLL * 2);
        await late.listen();
        try {
            await until('stored outputs restored in background', () => late.cluster === 1 && late.hud === 0 && late.hudKeep === 0);
            late.stream(true);
            await until('first map', () => late.state === 'showing');
            late.stream(false);
            late.stream(true);
            await until('map after phone reconnect', () => late.state === 'showing');
            await sleep(POLL * 3);
            const polls = saved.count('profile');
            await sleep(POLL * 3);
            assert.strictEqual(saved.count('profile'), polls, 'startup reconciliation finished');
            assert.deepStrictEqual(late.received, [{ cmd: 'hud', hud_keep_shown: '0' }, { cmd: 'cluster', on: '1' }, { cmd: 'hud', on: '0' }]);
            assert.deepStrictEqual([late.cluster, late.hud], [1, 0]);
        } finally {
            boot.stop();
            await late.close();
            await saved.close();
        }
    });
    await check('a renderer restart restores BMW HUD priority in foreground and background', async () => {
        const saved = new FakePatch(PSOCK);
        saved.map = settings(1, 1, 0, 0, 0, 0);
        const initial = new FakeRender(RSOCK);
        initial.hud = 1;
        let renderer = initial;
        await saved.listen();
        await renderer.listen();
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strelka-media-'));
        const statusFile = path.join(dir, 'status.json');
        fs.writeFileSync(statusFile, '{}');
        const control = new WazeClusterControl({ patchPath: PSOCK, renderPath: RSOCK, retryMs: POLL });
        const sync = new ProfileSync({
            control, readProfile: () => Promise.resolve('driverB'), patchPath: PSOCK, renderPath: RSOCK,
            renderStatusPath: statusFile, pollMs: POLL, replyMs: 150, renderProbeMs: 100
        });
        control.open();
        sync.start();
        try {
            await until('initial driver and renderer agree', () => sync.profile === 'driverB' && sync._checkOutputs === false);
            for (const snapshot of ['live', 'missing', 'stale']) {
                if (snapshot !== 'live') control.close();
                await renderer.close();
                renderer = new FakeRender(RSOCK);
                renderer.hud = 1;
                renderer.hudKeep = 1;
                if (snapshot === 'live') {
                    fs.writeFileSync(statusFile, JSON.stringify(renderer._status()));
                } else if (snapshot === 'missing') {
                    fs.unlinkSync(statusFile);
                } else {
                    fs.writeFileSync(statusFile, JSON.stringify(renderer._status()));
                    fs.utimesSync(statusFile, new Date(0), new Date(0));
                }
                await renderer.listen();
                await until('BMW priority after renderer restart (' + snapshot + ')',
                    () => renderer.hudKeep === 0);
                fs.writeFileSync(statusFile, JSON.stringify(renderer._status()));
                await sleep(POLL * 4);
                assert.deepStrictEqual(renderer.received, [{ cmd: 'hud', hud_keep_shown: '0' }]);
                assert.deepStrictEqual([renderer.cluster, renderer.hud], [1, 1]);
                assert.strictEqual(saved.map.hud_keep_shown, 0);
            }
        } finally {
            sync.stop();
            control.close();
            await renderer.close();
            await saved.close();
            if (fs.existsSync(statusFile)) fs.unlinkSync(statusFile);
            fs.rmdirSync(dir);
        }
    });
    await check('a stable snapshot from the previous process cannot hide lost BMW HUD priority', async () => {
        const patch = new FakePatch(PSOCK);
        patch.map = settings(1, 1, 0, 0, 0, 0);
        let renderer = new FakeRender(RSOCK);
        renderer.hud = 1;
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strelka-priority-'));
        const snapshot = path.join(dir, 'status.json');
        fs.writeFileSync(snapshot, JSON.stringify(renderer._status()));
        const sync = new ProfileSync({
            readProfile: async () => null, patchPath: PSOCK, renderPath: RSOCK,
            renderStatusPath: snapshot, renderProbeMs: 120, pollMs: POLL, replyMs: 150
        });
        await patch.listen();
        await renderer.listen();
        sync.start();
        try {
            await until('initial outputs checked', () => sync.profile === null && sync._checkOutputs === false);
            await renderer.close();
            renderer = new FakeRender(RSOCK);
            renderer.hud = 1;
            renderer.hudKeep = 1;
            await renderer.listen();
            fs.utimesSync(snapshot, new Date(0), new Date(0));

            await until('live HUD yields to BMW again', () => renderer.hudKeep === 0);
            assert.deepStrictEqual(renderer.received, [{ cmd: 'hud', hud_keep_shown: '0' }]);
            assert.deepStrictEqual([renderer.cluster, renderer.hud], [1, 1]);
        } finally {
            sync.stop();
            await renderer.close();
            await patch.close();
            fs.unlinkSync(snapshot);
            fs.rmdirSync(dir);
        }
    });
    await check('live BMW priority is saved after the driver profile becomes readable again', async () => {
        const patch = new FakePatch(PSOCK);
        const renderer = new FakeRender(RSOCK);
        renderer.hudKeep = 0;
        await patch.listen();
        await renderer.listen();
        let profileAvailable = true;
        const sync = new ProfileSync({
            readProfile: () => profileAvailable ? Promise.resolve('driverB') : Promise.reject(new Error('profile unavailable')),
            patchPath: PSOCK, renderPath: RSOCK, pollMs: POLL, replyMs: 150, renderProbeMs: 100
        });
        sync.start();
        try {
            await until('initial profile synchronized', () => sync.profile === 'driverB' && sync._checkOutputs === false);
            profileAvailable = false;
            patch.map.hud_keep_shown = 1;
            renderer.hudKeep = 1;
            await until('live HUD gives way without a driver profile', () => renderer.hudKeep === 0);
            assert.strictEqual(patch.map.hud_keep_shown, 1);
            profileAvailable = true;
            await until('BMW priority saved for the next boot', () => patch.map.hud_keep_shown === 0);
            assert.deepStrictEqual(renderer.received, [{ cmd: 'hud', hud_keep_shown: '0' }]);
        } finally {
            sync.stop();
            await renderer.close();
            await patch.close();
        }
    });
    await check('profile-aware patchd saves map changes for the current driver and rejects a stale driver', async () => {
        const patch = new FakePatch(PSOCK);
        patch.profileWriteGuards = true;
        patch.own.driverB = settings(0, 1, 60, -40, 0, 0);
        const renderer = new FakeRender(RSOCK);
        let driver = 'driverB';
        let afterConfirm = () => {};
        const control = new WazeClusterControl({
            patchPath: PSOCK, renderPath: RSOCK, retryMs: POLL,
            mapWriteTarget: () => sync.mapWriteTarget(),
            confirmMapWrite: async (target) => {
                const confirmed = await sync.confirmMapWrite(target);
                afterConfirm();
                return confirmed;
            }
        });
        const sync = new ProfileSync({
            control, readProfile: () => Promise.resolve(driver), patchPath: PSOCK, renderPath: RSOCK, pollMs: POLL
        });
        control.patch.on('connect', () => sync.invalidatePatchProfile());
        control.on('profile-map-write-refused', () => sync.invalidatePatchProfile());
        await patch.listen();
        await renderer.listen();
        control.open();
        sync.start();
        try {
            await until('driver and HUD ready', () => sync.profile === 'driverB' && control.canChangeHudSize());
            await control.showOn('both');
            await until('both displays saved', () => patch.map.cluster === 1 && patch.map.hud === 1 && renderer.cluster === 1);
            await control.setHudSizeStep(4);
            await control.moveHud('right');
            await until('size and position saved', () => patch.count('hud-size') === 1 && patch.map.hud_offset_x === -30);
            for (const cmd of ['cluster', 'hud', 'hud-size', 'hud-pos']) {
                const write = patch.received.find((m) => m.cmd === cmd);
                assert.strictEqual(write.profile, 'driverB');
                assert.strictEqual(write.own, 1);
            }
            const before = patch.map;
            afterConfirm = () => { patch.current = 'driverA'; };
            await control.showOn('off');
            await until('the refused change is rolled back', () => control.mapSaveError && renderer.cluster === 1 && renderer.hud === 1);
            assert.deepStrictEqual(patch.map, before);
            afterConfirm = () => {};
            patch.current = undefined;
            patch.dropClients();
            await until('an independently restarted patchd knows the driver', () => patch.current === 'driverB' && control.canChangeHudSize());
            driver = 'driverA';
            const writes = patch.count('cluster');
            await control.showOn('off');
            assert.strictEqual(patch.count('cluster'), writes, 'a fresh read refuses a gesture for the previous driver');
            await until('the new driver is in effect', () => sync.profile === 'driverA' && renderer.hud === 0);
            assert.deepStrictEqual(patch.own.driverB, before);
        } finally {
            sync.stop();
            control.close();
            await renderer.close();
            await patch.close();
        }
    });
    await check('shared map controls work without a driver account and quick toggles preserve each output', async () => {
        const patch = new FakePatch(PSOCK);
        patch.profileWriteGuards = true;
        patch.own.driverB = settings(1, 0, 60, -40, 0, 0);
        patch.shared = settings(0, 0, 0, 0, 0, 0);
        patch.map = patch.shared;
        const renderer = new FakeRender(RSOCK);
        renderer.cluster = 0;
        const control = new WazeClusterControl({ patchPath: PSOCK, renderPath: RSOCK, retryMs: POLL,
            mapWriteTarget: () => sync.mapWriteTarget(), confirmMapWrite: (target) => sync.confirmMapWrite(target) });
        const sync = new ProfileSync({ control, readProfile: () => Promise.resolve(null),
            patchPath: PSOCK, renderPath: RSOCK, pollMs: POLL });
        await patch.listen();
        await renderer.listen();
        control.open();
        sync.start();
        try {
            await until('shared profile and renderer connected', () => sync.profile === null && control.clusterOn() === false);
            assert(!sync.canChooseOwn(), 'the absence of an account cannot create a personal profile');
            assert(control.canChooseShownOn(), 'shared output must remain editable');
            await Promise.all([control.setMapOutput('cluster', true), control.setMapOutput('hud', true)]);
            await until('both displays live and saved', () => renderer.cluster === 1 && renderer.hud === 1 && patch.map.cluster === 1 && patch.map.hud === 1);
            const clusterCommands = renderer.received.filter((m) => m.cmd === 'cluster');
            assert.deepStrictEqual(clusterCommands, [{ cmd: 'cluster', on: '1' }]);
            const write = patch.received.find((m) => m.cmd === 'cluster');
            assert.strictEqual(write.profile, null);
            assert.strictEqual(write.own, 0);
            assert.deepStrictEqual(patch.own.driverB, settings(1, 0, 60, -40, 0, 0));
        } finally {
            sync.stop();
            control.close();
            await renderer.close();
            await patch.close();
        }
    });
    await check('both saved displays recover in the background, and an offline change applies after both services reconnect', async () => {
        const patch = new FakePatch(PSOCK);
        patch.profileWriteGuards = true;
        patch.own.driverB = settings(1, 1, 0, 0, 0, 0);
        patch.active = 'driverB';
        patch.map = patch.own.driverB;
        const send = patch._send.bind(patch);
        let heldAck;
        patch._send = (socket, msg) => {
            if (msg.ev === 'cluster-reply' && msg.cluster === 0) heldAck = () => send(socket, msg);
            else send(socket, msg);
        };
        const renderer = new FakeRender(RSOCK);
        renderer.cluster = 0;
        const control = new WazeClusterControl({ patchPath: PSOCK, renderPath: RSOCK, retryMs: POLL,
            mapWriteTarget: () => sync.mapWriteTarget(), confirmMapWrite: (target) => sync.confirmMapWrite(target) });
        const sync = new ProfileSync({ control, readProfile: () => Promise.resolve('driverB'), patchPath: PSOCK,
            renderPath: RSOCK, pollMs: POLL, replyMs: 150 });
        control.patch.on('connect', () => sync.invalidatePatchProfile());
        await patch.listen();
        await renderer.listen();
        sync.start();
        try {
            await until('both outputs restored with the page closed', () => renderer.cluster === 1 && renderer.hud === 1);
            assert(!control.connectedRender(), 'the display page was never opened');
            control.open();
            await until('saved preferences available', () => sync.profile === 'driverB' && control.canSetMapOutput('cluster', false) &&
                control.renderStatus && control.clusterOn() && control.hudOn());
            assert.strictEqual(control.mapOutputState('cluster'), 'waiting-patch', 'saved option is not an active map');
            patch.announce('patched', 'high');
            await until('waits for phone', () => control.mapOutputState('cluster') === 'waiting-phone' &&
                control.mapOutputState('hud') === 'waiting-phone');
            renderer.stream(true);
            await until('both displays show the first phone stream', () => control.mapOutputState('cluster') === 'showing' &&
                control.mapOutputState('hud') === 'showing');
            renderer.hudState = 'showing';
            renderer.announce('unsupported');
            await until('cluster unsupported but HUD still showing', () => control.mapOutputState('cluster') === 'blocked' &&
                control.mapOutputState('hud') === 'showing');
            renderer.hudState = null;
            renderer.stream(false);
            await until('phone stream lost', () => control.mapOutputState('hud') === 'waiting-phone');
            await renderer.close();
            await until('renderer disconnected', () => !control.connectedRender());

            assert.strictEqual(control.clusterOn(), true);
            assert.strictEqual(control.mapOutputState('cluster'), 'waiting-renderer');
            const before = patch.received.length;
            await control.setMapOutput('cluster', false);
            await until('patch received the one display command', () => !!heldAck);
            assert.deepStrictEqual(patch.received.slice(before).filter((msg) => msg.cmd === 'cluster' || msg.cmd === 'hud'),
                [{ cmd: 'cluster', on: 0, profile: 'driverB', own: 1 }]);
            assert(!control.canSetMapOutput('cluster', true), 'one write per output waits for its save acknowledgement');
            assert.strictEqual(control.hudOn(), true);
            heldAck();
            await until('offline choice acknowledged', () => control.clusterOn() === false && control.canSetMapOutput('cluster', true));

            const oldProfiles = patch.count('profile');
            patch.current = undefined;
            patch.dropClients();
            await until('restarted patch daemon received the profile', () => patch.count('profile') > oldProfiles && patch.current === 'driverB');
            renderer.cluster = 1;
            renderer.hud = 0;
            await renderer.listen();
            await until('renderer restored the new choice after its restart', () => renderer.cluster === 0 && renderer.hud === 1);
            renderer.stream(true);
            await until('HUD resumes on phone reconnect and cluster remains off', () => control.mapOutputState('hud') === 'showing' &&
                control.mapOutputState('cluster') === 'off');
        } finally {
            sync.stop();
            control.close();
            await renderer.close();
            await patch.close();
        }
    });
    await check('foreground output drift reloads saved choices without reconnecting the renderer', async () => {
        const patch = new FakePatch(PSOCK);
        patch.map = settings(1, 1, 0, 0, 0, 0);
        const renderer = new FakeRender(RSOCK);
        renderer.hud = 1;
        let connections = 0;
        const sendStatus = renderer._onConnect.bind(renderer);
        renderer._onConnect = (socket) => { connections++; sendStatus(socket); };
        const control = new WazeClusterControl({ patchPath: PSOCK, renderPath: RSOCK, retryMs: POLL });
        const sync = new ProfileSync({ control, readProfile: () => Promise.resolve(null), patchPath: PSOCK,
            renderPath: RSOCK, pollMs: POLL, replyMs: 150 });
        await patch.listen();
        await renderer.listen();
        control.open();
        try {
            await until('foreground renderer connected', () => control.renderStatus !== null);
            sync.start();
            await until('initial outputs confirmed', () => sync._checkOutputs === false);
            renderer.cluster = 0;
            renderer.hud = 0;
            renderer.announce('off');
            await until('both saved outputs restored', () => renderer.received.length === 2 && sync._checkOutputs === false &&
                control.renderStatus.cluster === 1 && control.renderStatus.hud === 1);
            assert.deepStrictEqual(renderer.received, [{ cmd: 'cluster', on: '1' }, { cmd: 'hud', on: '1' }]);

            // A newer saved choice must replace the previously confirmed snapshot.
            patch.map = settings(0, 1, 0, 0, 0, 0);
            renderer.received.length = 0;
            renderer.cluster = 0;
            renderer.hud = 0;
            renderer.announce('off');
            await until('latest saved choice restored', () => sync._checkOutputs === false &&
                control.clusterOn() === false && control.renderStatus.hud === 1);
            assert.deepStrictEqual(renderer.received, [{ cmd: 'hud', on: '1' }]);
            assert.strictEqual(control.renderStatus.cluster, 0);
            assert.strictEqual(connections, 1);
        } finally {
            sync.stop();
            control.close();
            await renderer.close();
            await patch.close();
        }
    });
    await check('a quiet renderer status does not take the control socket from Maps on Cluster', async () => {
        const patch = new FakePatch(PSOCK);
        patch.map = settings(1, 0, 0, 0, 0, 0);
        const renderer = new FakeRender(RSOCK);
        let connections = 0;
        const sendStatus = renderer._onConnect.bind(renderer);
        renderer._onConnect = (socket) => { connections++; sendStatus(socket); };
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strelka-quiet-map-'));
        const statusFile = path.join(dir, 'status.json');
        fs.writeFileSync(statusFile, JSON.stringify(renderer._status()));
        fs.utimesSync(statusFile, new Date(0), new Date(0));
        await patch.listen();
        await renderer.listen();
        const sync = new ProfileSync({ readProfile: () => Promise.resolve('driverB'), patchPath: PSOCK,
            renderPath: RSOCK, renderStatusPath: statusFile, pollMs: POLL, replyMs: 150 });
        sync.start();
        try {
            await until('initial outputs checked', () => sync.profile === 'driverB' && sync._checkOutputs === false);
            const initial = connections;
            await sleep(POLL * 6);
            assert.strictEqual(connections, initial, 'unchanged status is valid even when mtime is old');
            assert.deepStrictEqual(renderer.received, []);
            assert.deepStrictEqual([renderer.cluster, renderer.hud], [1, 0]);
        } finally {
            sync.stop();
            await renderer.close();
            await patch.close();
            fs.unlinkSync(statusFile);
            fs.rmdirSync(dir);
        }
    });
    await check('closing the page promptly checks the cluster in the background without taking an unchanged output', async () => {
        const patch = new FakePatch(PSOCK);
        patch.map = settings(1, 0, 0, 0, 0, 0);
        const renderer = new FakeRender(RSOCK);
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strelka-release-'));
        const statusFile = path.join(dir, 'status.json');
        const writeStatus = () => fs.writeFileSync(statusFile, JSON.stringify(renderer._status()));
        let connections = 0;
        let reads = 0;
        const sendStatus = renderer._onConnect.bind(renderer);
        renderer._onConnect = (socket) => {
            connections++;
            sendStatus(socket);
        };
        const command = renderer._onCommand.bind(renderer);
        renderer._onCommand = (msg) => {
            command(msg);
            writeStatus();
        };
        const control = new WazeClusterControl({ patchPath: PSOCK, renderPath: RSOCK, retryMs: POLL });
        const sync = new ProfileSync({
            control, readProfile: async () => { reads++; return null; }, patchPath: PSOCK,
            renderPath: RSOCK, renderStatusPath: statusFile, pollMs: 60000, replyMs: 150
        });
        await patch.listen();
        await renderer.listen();
        control.open();
        try {
            await until('foreground renderer connected', () => control.renderStatus !== null);
            sync.start();
            await until('initial outputs checked', () => sync._checkOutputs === false && sync._timer !== null);

            renderer.announce('starting', 'holder: stock map');
            writeStatus();
            const originalReads = reads;
            control.close();
            sync.foregroundReleased();
            sync.foregroundReleased();
            await until('coalesced background read', () => reads > originalReads && sync._timer !== null);
            assert.strictEqual(reads, originalReads + 1);
            assert.strictEqual(connections, 1, 'matching output bits do not reopen the render connection');
            assert.deepStrictEqual(renderer.received, []);

            control.open();
            await until('page reconnected', () => control.renderStatus !== null);
            sync.refresh();
            await until('foreground settings revalidated', () => sync._checkOutputs === false);
            control.close();
            renderer.cluster = 0;
            writeStatus();
            sync._nextRenderProbe = Date.now() + 60000;
            sync.foregroundReleased();
            await until('saved cluster switches back on without reopening the page',
                () => renderer.cluster === 1 && sync._checkOutputs === false && sync._timer !== null);
            assert.deepStrictEqual(renderer.received, [{ cmd: 'cluster', on: '1' }]);
            assert.strictEqual(renderer.hud, 0);
            assert(!control.connectedRender());
            await until('background control connection released', () => renderer._clients.size === 0);

            control.open();
            await until('page ready for an explicit choice', () => control.renderStatus !== null && control.connectedPatch());
            sync.refresh();
            await until('old foreground settings confirmed', () => sync._checkOutputs === false);
            const sendReply = patch._send.bind(patch);
            patch._send = (socket, msg) => {
                if (msg.ev !== 'cluster-reply') sendReply(socket, msg);
            };
            await control.setMapOutput('cluster', false);
            await until('patchd saved Off but the foreground has yet to receive the reply', () => patch.map.cluster === 0);
            assert.strictEqual(renderer.cluster, 1);
            control.close();
            sync.foregroundReleased();
            await until('the new saved setting takes effect after exit',
                () => renderer.cluster === 0 && sync._checkOutputs === false && sync._timer !== null);
            assert.deepStrictEqual(renderer.received, [{ cmd: 'cluster', on: '1' }, { cmd: 'cluster', on: '0' }]);

            const beforeStop = reads;
            sync.foregroundReleased();
            sync.stop();
            await new Promise((resolve) => setImmediate(resolve));
            assert.strictEqual(reads, beforeStop, 'stop cancels the queued background check');
        } finally {
            sync.stop();
            control.close();
            await renderer.close();
            await patch.close();
            if (fs.existsSync(statusFile)) fs.unlinkSync(statusFile);
            fs.rmdirSync(dir);
        }
    });
    await check('a hidden restart restores current saved outputs with both patchd reply formats', async () => {
        for (const guarded of [false, true]) {
            const patch = new FakePatch(PSOCK);
            patch.profileWriteGuards = guarded;
            if (guarded) {
                patch.active = 'driverB';
                patch.own.driverB = patch.map;
            }
            let renderer = new FakeRender(RSOCK);
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strelka-hidden-restart-'));
            const statusFile = path.join(dir, 'status.json');
            fs.writeFileSync(statusFile, JSON.stringify(renderer._status()));
            const sync = new ProfileSync({ readProfile: () => Promise.resolve('driverB'), patchPath: PSOCK,
                renderPath: RSOCK, renderStatusPath: statusFile, pollMs: POLL, replyMs: 150 });
            await patch.listen();
            await renderer.listen();
            sync.start();
            try {
                await until('startup settings confirmed', () => sync.profile === 'driverB' && sync._checkOutputs === false);
                // Another app saves a new choice after this instance went into the background.
                patch.map = settings(0, 1, 0, 0, 0, 0);
                await renderer.close();
                renderer = new FakeRender(RSOCK);
                renderer.cluster = 0;
                await renderer.listen();
                fs.writeFileSync(statusFile, JSON.stringify(renderer._status()));
                await until('current patchd choice restored', () => renderer.hud === 1 && sync._checkOutputs === false);
                assert.deepStrictEqual(renderer.received, [{ cmd: 'hud', on: '1' }]);
                assert.strictEqual(renderer.cluster, 0);
            } finally {
                sync.stop();
                await renderer.close();
                await patch.close();
                fs.unlinkSync(statusFile);
                fs.rmdirSync(dir);
            }
        }
    });
    await check('missing renderer fields cannot confirm saved outputs before complete status arrives', async () => {
        const patch = new FakePatch(PSOCK);
        const renderer = new FakeRender(RSOCK);
        renderer.cluster = 0;
        let complete = false;
        const status = renderer._status.bind(renderer);
        renderer._status = () => {
            const message = status();
            if (!complete) delete message.cluster;
            return message;
        };
        await patch.listen();
        await renderer.listen();
        const sync = new ProfileSync({ readProfile: () => Promise.resolve(null), patchPath: PSOCK,
            renderPath: RSOCK, pollMs: POLL, replyMs: 100 });
        sync.start();
        try {
            await until('partial status received', () => patch.count('profile') > 0);
            await sleep(180);
            assert.strictEqual(sync._checkOutputs, true);
            assert.deepStrictEqual(renderer.received, []);
            complete = true;
            await until('complete readback confirmed', () => renderer.cluster === 1 && sync._checkOutputs === false);
            assert.deepStrictEqual(renderer.received, [{ cmd: 'cluster', on: '1' }]);
        } finally {
            sync.stop();
            await renderer.close();
            await patch.close();
        }
    });
    await check('a profile change keeps its layout queued while another app owns the renderer', async () => {
        const patch = new FakePatch(PSOCK);
        patch.profileWriteGuards = true;
        patch.own.driverB = settings(0, 1, 60, -40, 15, 0);
        const renderer = new FakeRender(RSOCK);
        const sendStatus = renderer._onConnect.bind(renderer);
        let driver = 'driverA';
        let busy = false;
        const statusFile = path.join(os.tmpdir(), 'strelka-busy-profile-' + process.pid + '.json');
        fs.writeFileSync(statusFile, JSON.stringify(renderer._status()));
        renderer._onConnect = (socket) => {
            if (busy) socket.end(JSON.stringify({ ev: 'status', state: 'error', reason: 'busy' }) + '\n');
            else sendStatus(socket);
        };
        await patch.listen();
        await renderer.listen();
        const sync = new ProfileSync({ readProfile: () => Promise.resolve(driver), patchPath: PSOCK,
            renderPath: RSOCK, renderStatusPath: statusFile, pollMs: POLL, replyMs: 150 });
        sync.start();
        try {
            await until('initial profile confirmed', () => sync.profile === 'driverA' && sync._checkOutputs === false);
            busy = true;
            driver = 'driverB';
            await until('new driver active in patchd', () => patch.current === 'driverB');
            await sleep(POLL * 2);
            assert.deepStrictEqual(renderer.received, []);
            busy = false;
            await until('saved layout applied', () => renderer.hud === 1 && renderer.cluster === 0 &&
                renderer.hudWidth === 60 && renderer.hudX === -40 && renderer.hudY === 15 && sync._checkOutputs === false);
            assert.deepStrictEqual(renderer.received.map((msg) => msg.cmd + (msg.on || '')), ['hud1', 'cluster0', 'hud']);
        } finally {
            sync.stop();
            await renderer.close();
            await patch.close();
            fs.unlinkSync(statusFile);
        }
    });
    await check('HUD priority recovers after a busy background probe without a driver reply', async () => {
        const renderer = new FakeRender(RSOCK);
        renderer.hudKeep = 1;
        const accept = renderer._onConnect.bind(renderer);
        let attempts = 0;
        renderer._onConnect = socket => {
            if (++attempts === 1) return socket.end(JSON.stringify({ev:'status', state:'error', reason:'busy'}) + '\n');
            accept(socket);
        };
        await renderer.listen();
        const sync = new ProfileSync({renderPath: RSOCK, renderStatusPath: RSOCK + '.missing', replyMs: 150});
        sync._stopped = false;
        try {
            await sync._checkRenderer();
            assert.strictEqual(attempts, 1);
            await sync._checkRenderer(); // next normal poll, not 30 seconds later
            assert.strictEqual(renderer.hudKeep, 0);
            await sync._checkRenderer();
            assert.strictEqual(attempts, 2, 'successful probes leave the control socket free');
            renderer.hudKeep = 1;
            sync._nextRenderProbe = Date.now() + 3600000; // clock corrected after wake
            await sync._checkRenderer();
            assert.strictEqual(renderer.hudKeep, 0);
            assert.deepStrictEqual(renderer.received, [1,2].map(() => ({cmd:'hud', hud_keep_shown:'0'})));
        } finally {
            sync.stop();
            await renderer.close();
        }
    });
    await check('busy renderer is retried after Maps on Cluster releases the control socket', async () => {
        const saved = new FakePatch(PSOCK);
        const renderer = new FakeRender(RSOCK);
        renderer.hudKeep = 1;
        const sendStatus = renderer._onConnect.bind(renderer);
        let owned = true;
        let refusals = 0;
        renderer._onConnect = (socket) => {
            if (!owned) return sendStatus(socket);
            refusals++;
            socket.end(JSON.stringify({ ev: 'status', state: 'error', target: null, page: null, reason: 'busy' }) + '\n');
        };
        await saved.listen();
        await renderer.listen();
        const sync = new ProfileSync({ readProfile: () => Promise.resolve(null), patchPath: PSOCK, renderPath: RSOCK,
            pollMs: POLL, replyMs: 150 });
        sync.start();
        try {
            await until('another app owns the renderer', () => refusals >= 2);
            assert.deepStrictEqual(renderer.received, []);
            owned = false;
            await until('BMW HUD priority confirmed after handoff', () => renderer.hudKeep === 0 && sync._checkOutputs === false);
            assert.deepStrictEqual(renderer.received, [{ cmd: 'hud', hud_keep_shown: '0' }]);
        } finally {
            sync.stop();
            await renderer.close();
            await saved.close();
        }
    });
    [RSOCK, PSOCK].forEach((p) => { try { fs.unlinkSync(p); } catch (e) { /* gone */ } });
    console.log(`${passed}/${passed} passed`);
    assert(changes > 0);
}

main().then(() => process.exit(0), (e) => {
    console.log(`FAIL ${e && e.stack}`);
    process.exit(1);
});
