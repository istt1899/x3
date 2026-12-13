'use strict';
// Run after: python3 kit/tools/build.py --store --language ru marku_ambient_studio
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
process.env.MGU_RENDERER = 'software';
const { headUnit } = require('./hu-stub');
const stage = path.resolve(__dirname, '../../dist/marku_ambient_studio');
const app = path.join(stage, 'source/javascript');
const manifest = JSON.parse(fs.readFileSync(path.join(stage, 'source/manifest.json'), 'utf8'));
assert.strictEqual(manifest.proxies['de.bmw.infrastructure.VehicleInformation'].attributes.statusGearboxDrive, 's',
    'The Store must accept a selector field with a notifier and no getter');
assert.strictEqual(manifest.proxies['de.bmw.infotainment.vehicle.Vehicle2'].attributes.statusLightStatus, 'rs');
const appVersion = require('../../apps/marku_ambient_studio/app.json').version;
const packageFile = stage + '@' + appVersion + '.tgz';
const pkg = JSON.parse(execFileSync('tar', ['-xzOf', packageFile, 'package.json'], { encoding: 'utf8' }));
assert.strictEqual(pkg.mguAppStartType, 'autostart');
const { watchLever } = require(path.join(app, 'strobe-lever'));
const { headlightTest } = require(path.join(app, 'headlight-test'));
const { lightStudio } = require(path.join(app, 'light-studio'));
const { previewCabin } = require(path.join(app, 'preview-cabin'));
const { Recorder } = require(path.join(app, 'kit/record'));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ambient-studio-'));
const settingsFile = path.join(dataDir, 'settings.json');

function open(vehicle, dir = dataDir) {
    const { ctx } = headUnit(stage, { dataDir: dir });
    const { lights, control } = previewCabin(ctx);
    const captions = [];
    const cv = new Recorder(1600, 520);
    cv.own = true;
    const text = cv.text.bind(cv);
    cv.text = (s, ...args) => { captions.push(s); return text(s, ...args); };
    let selectedPage = null;
    const page = lightStudio(ctx, control, lights, draw, (n) => { selectedPage = n; }, vehicle);
    function draw() {
        cv.reset();
        captions.length = 0;
        page(cv, ctx.theme());
    }
    const target = (key) => cv.targets.find((r) => r.key === 'studio-' + key);
    function press(key) {
        const button = target(key);
        assert(button, 'missing button: ' + key);
        button.run();
    }
    draw();
    return { captions, draw, press, target, leave: page.leave, settings: ctx.settings, control, page: () => selectedPage };
}

function verifyFramePreview() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ambient-strobe-frames-'));
    const file = path.join(dir, 'settings.json');
    const realNow = Date.now;
    let now = 10000, busy = false;
    const commands = [];
    const headlights = {
        status: () => ({ busy, note: '', blocked: '' }),
        start: () => commands.push('start'),
        stop: () => commands.push('stop'),
        checkBMW: () => commands.push('check'),
        recover: () => commands.push('recover'),
    };
    Date.now = () => now;
    try {
        const ui = open({ headlights }, dir);
        const prev = 'strobe-prev-frame', next = 'strobe-next-frame';
        ui.press('strobe-toggle');
        assert(!ui.target(prev) && ui.target(next), 'Idle preview can only open the first frame');
        ui.press('strobe-bmw');
        assert(ui.captions.includes('Подтвердить запуск'));
        ui.press(next);
        assert(ui.captions.includes('Обе включены'));
        assert(ui.captions.includes('Кадр 1 из 4 · 80 мс'));
        assert(ui.captions.includes('Запустить фары'), 'Stepping clears physical launch confirmation');
        assert(!ui.target(prev), 'The first frame cannot go backward');
        ui.press(next);
        assert(ui.captions.includes('Обе выключены'));
        assert(ui.captions.includes('Кадр 2 из 4 · 420 мс'));
        now += 60000;
        ui.draw();
        assert(ui.captions.includes('Кадр 2 из 4 · 420 мс'), 'A manual frame remains selected after playback would have ended');
        ui.press(next);
        ui.press(next);
        assert(ui.captions.includes('Кадр 4 из 4 · 420 мс'));
        assert(!ui.target(next), 'The last frame cannot loop');
        ui.press(prev);
        assert(ui.captions.includes('Кадр 3 из 4 · 80 мс'));

        ui.press('strobe-play');
        assert(ui.captions.includes('Кадр 1 из 4 · 80 мс'), 'Timed preview restarts at the first frame');
        now += 320;
        ui.draw();
        assert(ui.captions.includes('Кадр 2 из 4 · 420 мс'), 'Timed preview advances automatically');
        ui.press('strobe-play');
        assert(!ui.target(prev) && ui.target(next), 'Stopping timed preview restores idle controls');
        ui.press(next);
        ui.press(next);
        busy = true;
        ui.draw();
        assert(!ui.target(prev) && !ui.target(next) && !ui.target('strobe-play'), 'Physical activity disables preview controls');
        busy = false;
        ui.draw();
        assert(!ui.target(prev) && ui.target(next), 'Manual preview does not resume after physical activity');
        assert.deepStrictEqual(commands, [], 'Screen preview never invokes vehicle controls');
        assert(!fs.existsSync(file), 'Screen preview does not save settings');

        ui.press(next);
        ui.press(next);
        ui.press('strobe-mode1');
        assert(!ui.target(prev) && ui.target(next), 'Changing modes clears the manual preview');
        ui.press(next);
        ui.press(next);
        ui.press('strobe-guide');
        assert(!ui.target(prev) && !ui.target(next), 'The guide hides frame controls');
        ui.press('strobe-guide');
        assert(!ui.target(prev) && ui.target(next), 'Returning from the guide starts with an idle preview');
        ui.press('strobe-mode0');
        ui.press('strobe-play');
        const expectAt = (ms, caption) => {
            now += ms;
            ui.draw();
            assert(ui.captions.includes(caption), caption + ' after ' + ms);
        };
        expectAt(79, 'Обе включены');
        expectAt(1, 'Обе выключены');
        ui.press('strobe-flash');
        expectAt(99, 'Обе включены');
        expectAt(1, 'Обе выключены');
        ui.press('strobe-rate');
        ui.press('strobe-lamps');
        expectAt(332, 'Обе выключены');
        expectAt(1, 'Противотуманки');
        ui.press('strobe-scale');
        expectAt(399, 'Обе включены');
        expectAt(1, 'Обе выключены');
        ui.press('strobe-scale');
        ui.press('strobe-mode2');
        expectAt(333, 'Обе включены');
        expectAt(982, 'Обе выключены');
        expectAt(1, 'Обе включены');
        ui.press('strobe-burst');
        expectAt(666, 'Обе включены');
        expectAt(7334, 'Экранный тест завершён');
        ui.press(next);
        ui.press('strobe-flash');
        expectAt(8000, 'Кадр 1 из 12 · 150 мс');
        assert.deepStrictEqual(commands, [], 'Live edits, frame steps and rescaling are local only');
    } finally {
        Date.now = realNow;
        if (fs.existsSync(file)) fs.unlinkSync(file);
        fs.rmdirSync(dir);
    }
}

function verifyPlayback() {
    const realNow = Date.now;
    let now = 10000, starts = [], stops = 0, checks = 0, recoveries = 0, state = {};
    const headlights = {
        status: () => Object.assign({ busy: false, note: '', blocked: '' }, state),
        start: (program) => { starts.push(program); },
        stop: () => { stops++; },
        stopManual: () => { stops++; },
        leverStatus: { signal: () => false },
        checkBMW: () => { checks++; },
        recover: () => { recoveries++; },
    };
    Date.now = () => now;
    try {
        const ui = open({ headlights });
        assert(ui.captions.includes('Стробоскоп'));
        ui.press('play');
        assert(ui.captions.includes('Левая включена'));
        now += 1100;
        ui.draw();
        assert(ui.captions.includes('Правая включена'), 'Test follows the actual timeline');
        now += 3000;
        ui.draw();
        assert(ui.captions.includes('Тест завершён'));
        assert(ui.captions.includes('Обе выключены'));
        ui.press('strobe-toggle');
        assert(ui.captions.includes('Рычаг · Выкл'));
        const settingsPath = ui.settings.file;
        ui.settings.file = path.join(settingsPath, 'settings.json');
        ui.press('strobe-lever');
        assert(ui.captions.includes('Рычаг · Выкл'), 'A failed write must not arm the trigger');
        assert(ui.captions.includes('Настройка стробоскопа не сохранилась'));
        ui.settings.file = settingsPath;
        ui.press('strobe-lever');
        assert(ui.captions.includes('Рычаг · Вкл'));
        ui.settings.file = path.join(settingsPath, 'settings.json');
        ui.press('strobe-lever');
        assert(ui.captions.includes('Рычаг · Выкл'), 'A failed write must still disarm the live trigger');
        assert(ui.captions.includes('Рычаг выключен до перезапуска · ошибка сохранения'));
        ui.settings.file = settingsPath;
        ui.press('strobe-lever');
        ui.press('strobe-lever');
        ui.press('strobe-mode1');
        ui.press('strobe-play');
        assert(ui.captions.includes('Левая включена'));
        now += 500;
        ui.draw();
        assert(ui.captions.includes('Правая включена'));
        ui.press('strobe-play');
        assert(ui.captions.includes('Обе выключены'));
        assert.strictEqual(starts.length, 0, 'No hardware command from a preview');
        ui.press('strobe-bmw');
        assert(ui.captions.includes('Подтвердить запуск'));
        assert.strictEqual(starts.length, 0, 'The first tap only requests confirmation');
        now += 10001;
        ui.draw();
        assert(ui.captions.includes('Запустить фары'));
        ui.press('strobe-mode3');
        assert(ui.captions.includes('Световое шоу доступно на экране'));
        assert.throws(() => ui.press('strobe-bmw'), /missing button/);
        ui.press('strobe-mode2');
        ui.press('strobe-rate');
        ui.press('strobe-burst');
        ui.press('strobe-bmw');
        ui.press('strobe-bmw');
        assert.deepStrictEqual(starts, [{ mode: 2, flashMs: 80, every: 333, burst: 3, fog: false }]);
        ui.leave();
        ui.draw();
        assert.strictEqual(stops, 1);
        assert(ui.captions.includes('Стробоскоп'));
        ui.press('section2');
        ui.press('check-headlights');
        assert(ui.captions.includes('Как включить фары'));
        ui.press('strobe-check');
        assert.strictEqual(checks, 1);
        assert.strictEqual(starts.length, 1, 'Checking BMW never starts the lamps');
        ui.press('strobe-default');
        assert(ui.captions.includes('Дальний свет'));
        ui.press('strobe-bmw');
        ui.press('strobe-bmw');
        assert.deepStrictEqual(starts[1], { mode: 0, flashMs: 80, every: 500, burst: 3, fog: false });

        state = { fault: true, note: 'BMW не открыла сеанс управления фарами',
            detail: 'STB-SESSION · NRC 22', recovery: 'STB-RETURN · Сеанс BMW · нет ответа' };
        ui.draw();
        assert.throws(() => ui.press('strobe-bmw'), /missing button/);
        assert(ui.captions.includes(state.note));
        ui.press('strobe-guide');
        assert(ui.captions.includes(state.recovery));
        ui.press('strobe-check');
        assert.strictEqual(recoveries, 1);
        assert.strictEqual(checks, 1);
        assert.throws(() => ui.press('strobe-default'), /missing button/);
    } finally { Date.now = realNow; }
}

async function verifyHardware() {
    const acceptTimed = ([sid, , , , , , ticks]) => sid === 0x2E && ticks > 0;
    function rig({ controller = 'timed', beforeSend, onWait, onRequest, onHold, keepSpeed = true, beamSignal, loadFlm, saveFlm, loadPending, savePending } = {}) {
        let now = 10000;
        const calls = [], holds = [], times = [], addresses = [];
        const outputs = Array(9).fill(0);
        const test = headlightTest({
            available: () => '', beamSignal, loadFlm, saveFlm, loadPending, savePending,
            hold: async (on) => { holds.push(on); if (onHold) onHold(test, on); },
            now: () => now, log: { warn() {} },
            wait: async (ms) => {
                now += ms;
                if (keepSpeed) test.updateSpeed(0);
                if (onWait) onWait(test, calls);
            },
            diag: { physical: async (address, sid, data, _ms, accept, options) => {
                assert([0x40, 0x43, 0x44].includes(address));
                assert.strictEqual(options.maxRetries, 0, 'All retries pass through the stationary guard');
                if (sid === 0x2F) {
                    assert(!accept([0x6F, data[0], data[1], data[2] ^ 3]),
                        'Ignore an acknowledgment for a different control subfunction');
                }
                if (beforeSend) beforeSend(sid, data, test, (ms) => { now += ms; });
                if (options.beforeSend) options.beforeSend();
                calls.push([sid, ...data]);
                times.push(now);
                addresses.push(address);
                const forced = onRequest && onRequest(sid, data, test, address);
                if (forced !== undefined) return forced;
                if (sid === 0x22) {
                    if (['timed', 'dual'].includes(controller) && data[0] === 0xD5) return [0x62, ...data];
                    if (['g05', 'dual'].includes(controller) && data[0] === 0xE3) return [0x62, ...data, ...outputs];
                    if (controller === 'bdc' && data[0] === 0x45) return [0x62, ...data, ...outputs];
                    return [0x7F, sid, 0x31];
                }
                if (sid === 0x2F && (['g05', 'dual', 'bdc'].includes(controller))) {
                    assert.strictEqual(data[0], controller === 'bdc' ? 0x45 : 0xE3);
                    outputs[data[3]] = data[4];
                }
                return [sid + 0x40, ...data.slice(0, { 0x10: 1, 0x2E: 2, 0x2F: 3, 0x31: 3 }[sid])];
            } },
        });
        const parked = () => { test.updateSpeed(0); test.updateGear('gearbox', 'P'); };
        return { test, parked, calls, holds, times, addresses, advance: (ms) => { now += ms; } };
    }
    const program = { mode: 2, flashMs: 150, every: 500, burst: 2 };
    const ok = rig();
    await ok.test.start(program);
    assert.deepStrictEqual(ok.calls, []);
    ok.parked();
    ok.test.updateGear('powertrain', 'N');
    await ok.test.start(program);
    assert.deepStrictEqual(ok.calls, [], 'Conflicting selector reading blocks a launch');
    ok.test.updateGear('powertrain', undefined);
    ok.advance(18000);
    ok.test.updateSpeed(0);
    await ok.test.start(program);
    assert.deepStrictEqual(ok.calls.slice(0, 2), [[0x22, 0xD5, 0x42], [0x10, 3]]);
    assert.deepStrictEqual(ok.calls.slice(-2), [[0x2E, 0xD5, 0x42, 0, 5, 0, 0], [0x10, 1]]);
    assert(ok.calls.filter(acceptTimed).length > 3);
    assert(ok.calls.filter(acceptTimed).every((pulse) => pulse[6] === 15));
    assert.deepStrictEqual(ok.times.slice(2, 6).map((at) => at - ok.times[2]), [0, 500, 1650, 2150]);
    assert.deepStrictEqual(ok.holds, [true, false]);
    assert.strictEqual(ok.test.status().note, 'Цикл фар завершён');
    const completed = ok.calls.length;
    await ok.test.start(program);
    assert.strictEqual(ok.calls.length, completed, 'Enforce the pause between runs');

    for (const invalidate of [
        (test) => test.updateSpeed(1), (test) => test.clearGear(),
        (test) => test.updateGear('gearbox', 'D'), (test) => test.stop(),
        (test) => test.updateGear('gearbox', undefined),
    ]) {
        const invalid = rig({ onWait: (test) => invalidate(test) });
        invalid.parked();
        await invalid.test.start(program);
        assert.strictEqual(invalid.calls.filter(acceptTimed).length, 1);
        assert.deepStrictEqual(invalid.calls.slice(-2), [[0x2E, 0xD5, 0x42, 0, 5, 0, 0], [0x10, 1]]);
        assert(invalid.test.status().note.startsWith('Фары остановлены'));
    }
    const cancelled = rig({ onHold: (test, on) => { if (on) test.stop(); } });
    cancelled.parked();
    await cancelled.test.start(program);
    assert.deepStrictEqual(cancelled.calls, [], 'Stop during a pending hold prevents every diagnostic request');
    assert.deepStrictEqual(cancelled.holds, [true, false]);

    for (const controller of ['bdc', 'g05', 'dual']) {
        const legacy = rig({ controller });
        legacy.parked();
        await legacy.test.start({ mode: 1, flashMs: 80, every: 1000 });
        const writes = legacy.calls.filter(([sid, , , mode, , on]) => sid === 0x2F && mode === 3 && on === 1);
        assert.deepStrictEqual(writes.map((write) => write[4]), [7, 8, 7, 8, 7, 8, 7, 8]);
        assert.deepStrictEqual(legacy.calls.filter(([sid, , , mode]) => sid === 0x2F && mode === 0)
            .map((write) => write[4]), [7, 8]);
        assert.deepStrictEqual(legacy.calls.slice(-1)[0], [0x10, 1]);
    }
    const alternate = rig();
    alternate.parked();
    await alternate.test.start({ mode: 1 });
    assert(alternate.calls.every(([sid]) => sid === 0x22), 'Unsupported alternation must not switch on both headlights');
    assert(alternate.test.status().fault);
    const fog = rig();
    fog.parked();
    await fog.test.start({ mode: 0, fog: true });
    assert.deepStrictEqual(fog.calls.filter(acceptTimed).slice(0, 4).map((pulse) => pulse[4]), [5, 8, 5, 8]);

    const refused = rig({ onRequest: (sid, data) => sid === 0x2E && data[5] > 0 ? [0x7F, sid, 0x31] : undefined });
    refused.parked();
    await refused.test.start(program);
    assert.strictEqual(refused.calls.filter(acceptTimed).length, 1);
    assert.deepStrictEqual(refused.calls.slice(-1)[0], [0x10, 1]);
    assert(refused.test.status().fault);
    assert.deepStrictEqual(refused.holds, [true, false]);

    // Original Ambient Config #218: silence, busy or pending eight times.
    for (const nrc of [null, 0x21, 0x78]) {
        let reads = 0;
        const delayed = rig({ controller: 'dual', onRequest: (sid, data) => {
            if (sid === 0x22 && data[0] === 0xD5 && ++reads <= 8) return nrc ? [0x7F, sid, nrc] : null;
        } });
        delayed.parked();
        await delayed.test.start({ ...program, source: 'lever' });
        assert(delayed.calls.some(acceptTimed) && !delayed.calls.some(([sid]) => sid === 0x2F));
    }
    const ready = rig({ controller: 'g05' });
    ready.parked();
    await ready.test.prepare();
    const warmed = ready.calls.length;
    await ready.test.prepare();
    assert(warmed && ready.calls.length === warmed && ready.calls.every(([sid]) => sid === 0x22));
    await ready.test.start({ mode: 0, source: 'lever' });
    assert(ready.addresses.slice(warmed).every(id => id === 0x40));
    assert(ready.calls.some(([sid]) => sid === 0x2F));
    ready.test.clearGear();
    ready.parked();
    const wake = ready.calls.length;
    await ready.test.prepare();
    assert(ready.addresses.slice(wake).includes(0x44));
    const highOn = rig({ beamSignal: () => true });
    highOn.parked();
    await highOn.test.start(program);
    assert(highOn.calls.every(([sid]) => sid === 0x22));
    let initial = true;
    const lastRead = rig({ controller: 'dual', onRequest: (sid, data) => {
        if (sid === 0x22 && data[0] === 0xD5 && initial) { initial = false; return [0x7F, sid, 0x31]; }
    } });
    lastRead.parked();
    await lastRead.test.start(program);
    assert(lastRead.calls.some(acceptTimed) && !lastRead.calls.some(([sid]) => sid === 0x2F));
    const silent = rig({ controller: 'g05', onRequest: (sid, data) => {
        if (sid === 0x22 && data[0] === 0xD5) return null;
    } });
    silent.parked();
    await silent.test.start(program);
    assert(silent.calls.every(([sid]) => sid === 0x22));
    for (const paired of [false, true]) {
        const cold = rig({ controller: 'g05', onRequest: (sid, data, t, target) => {
            if (sid === 0x22 && data[1] === 0xDB && (target === 0x43 || paired)) return [0x62, ...data, ...Array(75).fill(0)];
        } });
        cold.parked();
        await cold.test.start(program);
        assert.strictEqual(cold.test.status().detail, paired ? 'STB-LEARN' : 'STB-MODULE');
        assert(cold.calls.every(([sid]) => sid === 0x22));
    }
    for (const offConfirmed of [true, false]) {
        let record = null, refusedOn = false;
        const storage = { loadPending: () => record, savePending: value => { record = value; return true; } };
        const x6 = rig({ controller: 'g05', ...storage, onRequest: (sid, data) => {
            if (sid === 0x2F) {
                assert(record && record.lamps.includes(7));
                refusedOn = true;
                return [0x7F, sid, data[2] ? 0x13 : 0x22];
            }
            if (sid === 0x22 && refusedOn && !offConfirmed) return null;
        } });
        x6.parked();
        await x6.test.start({ mode: 0, flashMs: 80, every: 500 });
        assert.strictEqual(x6.test.status().detail, 'STB-FLASH · NRC 13');
        assert(x6.test.status().note.includes('Вкл. Л'));
        assert.deepStrictEqual(x6.calls.slice(-1), [[0x10, 1]]);
        if (offConfirmed) {
            assert.strictEqual(record, null);
            assert.strictEqual(x6.calls.filter(([sid]) => sid === 0x2F).length, 1);
            assert.strictEqual(x6.test.status().recovery, null);
        } else {
            assert(x6.test.status().recovery.includes('NRC 22'));
            const next = rig({ controller: 'g05', ...storage });
            next.parked();
            await next.test.start(program);
            assert.deepStrictEqual(next.calls, []);
            await next.test.recover();
            assert.deepStrictEqual(next.calls, [[0x2F, 0xE3, 0xB5, 0, 7, 0], [0x10, 1]]);
            assert.strictEqual(record, null);
        }
    }
    const readonly = rig({ savePending: () => false });
    readonly.parked();
    await readonly.test.start(program);
    assert(readonly.calls.every(([sid]) => sid === 0x22));
    let cleanupRefused = true;
    const mixed = rig({ controller: 'g05', onRequest: (sid, data) => {
        if (!cleanupRefused || sid !== 0x2F) return undefined;
        if (data[4] && data[3] === 8) return [0x7F, sid, 0x22];
        if (!data[4] && data[3] === 7) return null;
        return undefined;
    } });
    mixed.parked();
    await mixed.test.start(program);
    assert.strictEqual(mixed.test.status().detail, 'STB-FLASH · NRC 22');
    assert.strictEqual(mixed.test.status().recovery, 'STB-RETURN · Возврат выхода · нет ответа');
    assert.deepStrictEqual(mixed.calls.slice(-5), [
        [0x2F, 0xE3, 0xB5, 3, 7, 0], [0x2F, 0xE3, 0xB5, 0, 7, 0],
        [0x2F, 0xE3, 0xB5, 3, 8, 0], [0x2F, 0xE3, 0xB5, 0, 8, 0], [0x10, 1],
    ], 'A missing off acknowledgment must not prevent either light or the session from being released');
    mixed.advance(15000);
    mixed.parked();
    const beforeRecovery = mixed.calls.length;
    await mixed.test.start(program);
    assert.strictEqual(mixed.calls.length, beforeRecovery, 'Pause expiry cannot unlock unresolved restoration');
    cleanupRefused = false;
    await mixed.test.recover();
    assert.deepStrictEqual(mixed.calls.slice(beforeRecovery), [[0x2F, 0xE3, 0xB5, 0, 7, 0], [0x10, 1]]);
    assert.strictEqual(mixed.test.status().recovery, null);
    assert(mixed.test.status().returned);
    assert.deepStrictEqual(mixed.holds, [true, false]);

    let busyCount = 0;
    const busy = rig({ onRequest: (sid, data) => {
        if (sid === 0x10 && data[0] === 3 && busyCount++ === 0)
            throw new Error('transport refused: APP_REQUEST_TEMPORARILY_NOT_ACCEPTED');
        return undefined;
    } });
    busy.parked();
    await busy.test.start(program);
    assert.strictEqual(busyCount, 2);
    assert(busy.calls.some(acceptTimed));

    const headModules = rig({ controller: 'none', onRequest: (sid, data, test, address) => {
        if (address === 0x40) return undefined;
        if (address === 0x44) return [0x7F, sid, 0x31];
        return data[1] === 0xDB ? [0x62, ...data, ...Array(75).fill(0)] : null;
    } });
    headModules.parked();
    await headModules.test.checkBMW();
    assert(headModules.calls.length > 3 && headModules.calls.every(([sid]) => sid === 0x22));
    assert.strictEqual(headModules.test.status().profile, 'FLM02');
    assert.strictEqual(headModules.test.status().detail, 'STB-MODULE');

    let beam = false, learned = null, refuseReturn = false;
    const direct = rig({ controller: 'g05',
        beamSignal: () => beam,
        loadFlm: () => learned,
        saveFlm: (value) => { learned = value; },
        onWait: (running) => {
            const note = running.status().note;
            if (note.startsWith('Включите штатный')) beam = true;
            if (note.startsWith('Теперь выключите')) beam = false;
        },
        onRequest: (sid, data, running, address) => {
            if (address === 0x40) return undefined;
            if (sid === 0x22) {
                if (data[1] !== 0xDB) return [0x7F, sid, 0x31];
                const slots = Array(75).fill(0);
                const offset = address === 0x43 ? 5 : 20;
                slots[40] = 35; slots[42] = 10; // Another light is on throughout learning.
                if (beam) {
                    slots[offset] = address === 0x43 ? 72 : 67;
                    slots[offset + 2] = 50;
                }
                return [0x62, ...data, ...slots];
            }
            if (sid === 0x10 && data[0] === 1 && address === 0x44 && refuseReturn) return null;
            return undefined;
        },
    });
    direct.parked();
    await direct.test.checkBMW();
    assert(direct.test.status().canLearnFlm);
    await direct.test.start(program);
    assert(direct.calls.every(([sid]) => sid === 0x22), 'Require a paired profile before sending to FLM02');
    await direct.test.learnFlm();
    assert.deepStrictEqual(learned, [[{ channel: 2, pwm: 72 }], [{ channel: 5, pwm: 67 }]]);
    assert(direct.calls.every(([sid]) => sid === 0x22), 'Learning does not send lamp or session commands');
    refuseReturn = true;
    await direct.test.start({ ...program, mode: 1 });
    const directWrites = direct.calls.map((call, i) => [direct.addresses[i], ...call])
        .filter((call) => call[1] === 0x31 && call[6] > 0);
    assert.deepStrictEqual(directWrites.slice(0, 2), [
        [0x43, 0x31, 1, 0xA5, 0x4B, 2, 72, 2], [0x44, 0x31, 1, 0xA5, 0x4B, 5, 67, 2],
    ]);
    assert(direct.test.status().recovery.includes('Правая FLM02'));
    refuseReturn = false;
    const recoveryAt = direct.calls.length;
    await direct.test.recover();
    assert.deepStrictEqual(direct.addresses.slice(recoveryAt), [0x44]);
    assert.deepStrictEqual(direct.calls.slice(recoveryAt), [[0x10, 1]]);
    assert.strictEqual(direct.test.status().recovery, null);

    const queue = rig({ beforeSend: (sid, data, test) => {
        if (sid === 0x2E && data[5] > 0) test.clearGear();
    } });
    queue.parked();
    await queue.test.start(program);
    assert.strictEqual(queue.calls.filter(acceptTimed).length, 0, 'Provider loss in the send queue prevents activation');
    assert.deepStrictEqual(queue.calls.slice(-1)[0], [0x10, 1], 'Queued activation cancellation still closes its session');
    const overrun = rig({ beforeSend: (sid, data, test, advance) => {
        if (sid === 0x2E && data[5] > 0) { advance(8100); test.updateSpeed(0); }
    } });
    overrun.parked();
    await overrun.test.start(program);
    assert.strictEqual(overrun.calls.filter(acceptTimed).length, 0, 'Do not send activation after the cycle deadline');

    const noController = rig({ controller: 'none' });
    noController.parked();
    await noController.test.start(program);
    assert(noController.calls.every(([sid]) => sid === 0x22));
    assert(noController.test.status().fault);
    const coldStart = rig();
    coldStart.test.updateGear('gearbox', 'P');
    coldStart.test.updateSpeed(65535);
    await coldStart.test.start(program);
    assert.deepStrictEqual(coldStart.calls, [], 'An invalid speed sample still blocks a parked car');
    coldStart.test.updateSpeed(0);
    await coldStart.test.start(program);
    assert(coldStart.calls.filter(acceptTimed).length > 0, 'A valid zero restores the P already received from the notifier');

    const noSelector = rig();
    noSelector.test.updateSpeed(0);
    noSelector.test.updateGear('powertrain', undefined);
    await noSelector.test.start(program);
    assert.deepStrictEqual(noSelector.calls, [], 'Ambiguous N/P and zero speed cannot authorize the lights');
    const motion = rig();
    motion.parked();
    motion.test.updateSpeed(1);
    motion.test.updateSpeed(0);
    await motion.test.start(program);
    assert.deepStrictEqual(motion.calls, [], 'A stop after movement must receive a new P');
    motion.test.updateGear('gearbox', 'P');
    motion.advance(3000);
    motion.test.updateSpeed(0, 10000);
    await motion.test.start(program);
    assert.deepStrictEqual(motion.calls, [], 'A slow read must retain its original sample time');

    const stale = rig({ keepSpeed: false });
    stale.parked();
    await stale.test.start(program);
    assert(stale.test.status().note.startsWith('Фары остановлены'), 'A missing speed update stops while operating');
    stale.advance(10000);
    const previous = stale.calls.length;
    await stale.test.start(program);
    assert.strictEqual(stale.calls.length, previous, 'Stale speed also blocks a new launch');
}

async function verifyBootGesture() {
    const bootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ambient-boot-'));
    const reopen = () => open({}, bootDir).settings;
    const firstSettings = reopen();
    firstSettings.set('studioLever', true);
    firstSettings.set('studioStrobe', { mode: 2, burst: 3, flash: 1, rate: 2 });
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(bootDir, 'settings.json'), 'utf8')).studioLever, true);
    const calls = [];
    let now = 20000, receive, canPoll, available, blocked = 'Нет скорости', flashing = false;
    function boot(settings) {
        return watchLever({
            settings,
            now: () => now,
            signals: { watch: async (iface, _id, callbacks, _log, opts) => {
                assert(iface.endsWith('Vehicle2'));
                assert.strictEqual(opts.pollMs, 100);
                receive = callbacks.statusLightStatus;
                canPoll = opts.pollWhen;
                available = opts.onAvailability;
            } },
            headlights: {
                status: () => ({ blocked, flashing, busy: flashing }),
                start: (program) => { calls.push(program); },
                stop: () => { calls.push('stop'); },
            },
            log: { info() {}, warn() {} },
        });
    }
    const settings = reopen();
    const lever = boot(settings);
    await lever.watching;
    assert(canPoll());
    const sample = (value, delay = 100, notifies) => {
        now += delay;
        receive({ statusMainBeam_headlightFlasher: value }, now, notifies);
    };
    const off = () => { for (let i = 0; i < 12; i++) sample(0); };
    const pull = () => { sample(1); sample(0); };
    off(); pull(); pull(); pull();
    assert.deepStrictEqual(calls, [], 'Starting in the background cannot light the headlights without Park');
    blocked = '';
    off(); pull(); pull();
    assert.deepStrictEqual(calls, []);
    available(false);
    off(); pull(); pull();
    assert.deepStrictEqual(calls, [], 'A provider reconnect discards a partial gesture');
    pull();
    assert.deepStrictEqual(calls, [{ mode: 2, flashMs: 80, every: 333, burst: 3, fog: false, source: 'lever' }]);
    flashing = true;
    const pulse = () => { sample(1, 100, true); sample(0, 100, true); };
    pulse(); pulse(); pulse();
    assert.strictEqual(calls.length, 1, 'The flashes themselves cannot start another run or stop this one');
    sample(1, 100, true);
    for (let i = 0; i < 20; i++) sample(1, 100, true);
    assert.deepStrictEqual(calls.slice(1), ['stop'], 'Holding the flasher during a run asks for a clean stop');
    flashing = false;
    sample(0, 100, true);
    pulse(); pulse(); pulse();
    assert.strictEqual(calls.length, 2, 'The last flashes are ignored after a run');

    available(false);
    assert.strictEqual(lever.signal(), null);
    sample(0, 100, true);
    sample(1, 1100, true); sample(0, 100, true);
    sample(1, 750, true); sample(0, 100, true);
    sample(1, 750, true); sample(0, 100, true);
    assert.deepStrictEqual(calls[2], calls[0], 'Notifier-only firmware starts the saved mode after quiet gaps');

    available(false);
    sample(0, 100);
    sample(1, 1100); sample(0);
    sample(1, 750); sample(0);
    sample(1, 750); sample(0);
    assert.strictEqual(calls.length, 3, 'A stalled getter without notifications never completes a gesture');
    settings.set('studioLever', false);
    assert(!canPoll());
    assert.strictEqual(calls[3], 'stop');
    assert.strictEqual(reopen().get('studioLever'), false);
    const restarted = boot(reopen());
    await restarted.watching;
    off(); pull(); pull(); pull();
    assert(!canPoll());
    assert.strictEqual(calls.length, 4, 'A disabled trigger stays off after reopening settings');
    fs.unlinkSync(path.join(bootDir, 'settings.json'));
    fs.rmdirSync(bootDir);
}

async function verifyQueuedTransport() {
    const { Diag, replyTo } = require(path.join(app, 'kit/diag'));
    const signals = require(path.join(app, 'kit/signals'));
    const log = { info() {}, warn() {} };
    {
        const diag = new Diag(signals, log);
        const sid = 0x22, data = [0xD5, 0x42];
        let release, entered;
        const blockerEntered = new Promise((resolve) => { entered = resolve; });
        const blocker = signals.call({ callMethod: () => new Promise((resolve) => { release = resolve; entered(); }) }, 'blocker');
        await blockerEntered;
        diag.p = { async callMethod() {
            diag.emit('frame', { ecu: 0x40, uds: [0x62, ...data, 8] });
            return 'NO_ERROR';
        } };
        const reply = diag.physical(0x40, sid, data, 20, replyTo(sid, data),
            { beforeSend() {}, hardTimeoutMs: 20, maxRetries: 0 });
        diag.emit('frame', { ecu: 0x40, uds: [0x62, ...data, 7] });
        await new Promise((resolve) => setTimeout(resolve, 60));
        release();
        await blocker;
        assert.deepStrictEqual(await reply, [0x62, ...data, 8], 'Only the reply from actual dispatch may satisfy the request');
    }
    for (const cancel of [(run) => run.stop(), (run) => run.clearGear()]) {
        const sent = [];
        const diag = new Diag(signals, log);
        let unblock, entered;
        const blocked = new Promise((resolve) => { entered = resolve; });
        const blocker = { callMethod: () => new Promise((resolve) => { unblock = resolve; entered(); }) };
        diag.p = { async callMethod(method, params) {
            assert.strictEqual(method, 'sendTasuRequest');
            const sid = params.serviceID, data = Array.from(params.udsData);
            sent.push([sid, ...data]);
            if (sid === 0x10 && data[0] === 3) void signals.call(blocker, 'queue-blocker');
            diag.emit('frame', { ecu: 0x40, uds: [sid + 0x40, ...data.slice(0, sid === 0x10 ? 1 : 2)] });
            return 'NO_ERROR';
        } };
        const headlights = headlightTest({ diag, hold: async () => {}, available: () => '', log });
        headlights.updateSpeed(0);
        headlights.updateGear('gearbox', 'P');
        const run = headlights.start({ mode: 0 });
        await blocked;
        cancel(headlights);
        unblock();
        await run;
        assert(!sent.some((frame) => frame[0] === 0x2E && frame[6] > 0), 'Cancel queued activation before the native call');
        assert.deepStrictEqual(sent[sent.length - 1], [0x10, 1], 'The actual transport can send cleanup after cancellation');
    }
}

try {
    verifyPlayback();
    verifyFramePreview();
    let ui = open();
    assert(ui.captions.includes('Левая включена'));
    ui.press('section2');
    ui.press('check');
    assert.strictEqual(ui.captions.filter((s) => s === 'Пройдено').length, 3, 'Fresh settings can use defaults');
    ui.press('section0');
    ui.press('seq1');
    ui.press('frame2');
    ui.press('left');
    assert.deepStrictEqual(ui.settings.get('studioFrames'), [1, 0, 3, 0]);
    ui.press('hold');
    assert.deepStrictEqual(ui.settings.get('studioTimes'), [1000, 1000, 1500, 1000]);
    assert(ui.captions.includes('Длина сцены · 4,5 с'));
    ui.press('seq0');
    assert(ui.captions.includes('Длина сцены · 4 с'));
    ui.press('seq3');
    ui.press('frame2');
    assert(ui.captions.includes('Обе включены'));

    ui.press('section1');
    ui.press('preset1');
    assert.deepStrictEqual(ui.control.look().upper.rgb, [80, 186, 242]);
    assert.deepStrictEqual(ui.control.look().lower.rgb, [54, 100, 220]);
    ui.press('save');
    ui.press('save');
    assert.strictEqual(ui.control.favs().length, 1);
    ui.press('stock');
    assert.strictEqual(ui.control.on(), false);
    ui.press('colour');
    assert.strictEqual(ui.page(), 0);

    ui = open();
    assert.strictEqual(ui.settings.get('studioSequence'), 3);
    assert(ui.captions.includes('Длина сцены · 4,5 с'));
    assert.strictEqual(ui.control.favs().length, 1);
    ui.press('section2');
    ui.press('check');
    assert.strictEqual(ui.captions.filter((s) => s === 'Пройдено').length, 3);
    const saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    saved.studioTimes = [1000, 1000, 750, 1000];
    fs.writeFileSync(settingsFile, JSON.stringify(saved));
    ui = open();
    ui.press('section2');
    ui.press('check');
    assert.strictEqual(ui.captions.filter((s) => s === 'Пройдено').length, 2);
    assert.strictEqual(ui.captions.filter((s) => s === 'Ошибка').length, 1, 'Self-check must report invalid saved durations');
    ui.press('section0');
    ui.press('left');
    ui.press('section2');
    ui.press('check');
    assert.strictEqual(ui.captions.filter((s) => s === 'Пройдено').length, 3, 'Editing repairs invalid saved durations');
    console.log('Ambient Studio: editing, timing, presets, favorites, persistence, navigation and self-check with valid, invalid and repaired settings passed');
} finally {
    if (fs.existsSync(settingsFile)) fs.unlinkSync(settingsFile);
    fs.rmdirSync(dataDir);
}

verifyHardware().then(verifyBootGesture).then(verifyQueuedTransport).then(() => {
    console.log('Headlight strobe: confirmation, parked interlock, BDC, FLM02, autostart gesture and settings, stop, cleanup and ECU refusals passed');
    execFileSync(process.execPath, [path.join(__dirname, 'test_ambient_native_ui.js')], { stdio: 'inherit' });
}).catch((error) => { console.error(error); process.exitCode = 1; });
