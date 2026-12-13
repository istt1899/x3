'use strict';
process.env.MGU_RENDERER = 'software';
// Start the packaged background with no screen. Only the signal providers,
// cabin hardware, clock, and the final handoff to the lamps are substitutes.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const EventEmitter = require('events');
const { headUnit } = require('./hu-stub');
const stage = path.resolve(__dirname, '../../dist/marku_ambient_studio');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-boot-'));
const settings = () => headUnit(stage, { dataDir }).ctx.settings;
const log = { info() {}, warn() {}, error() {} };
const flush = () => new Promise(resolve => setImmediate(resolve));
class Peripheral extends EventEmitter {
    constructor() { super(); this.lights = []; }
    start() { return this; }
    hold() {}
    away(v) { this._away = v; }
    init() { return { available: true, physical: async (target, sid, data) => {
        assert.strictEqual(sid, 0x22);
        return [0x62, ...data];
    } }; }
}
const mock = {
    './kit/mgu': { run: impl => { background = impl.background; } },
    './ambient': { Ambient: Peripheral }, './others': { Others: Peripheral },
    './control': { Control: Peripheral }, './lights': { Lights: Peripheral },
    './kit/diag': { Diag: Peripheral },
};
const load = Module._load;
let background;
try {
    Module._load = function (id) { return mock[id] || load.apply(this, arguments); };
    require(path.join(stage, 'source/javascript/app.js'));
} finally { Module._load = load; }

async function verify() {
    const saved = settings();
    saved.set('studioLever', true);
    saved.set('studioStrobe', { mode: 0, rate: 1, flash: 1 });
    const h = {}, calls = [];
    let attempts = 0, stale, shutdown = 0, now = 10000;
    const signals = { watch: async (name, id, fields) => {
        if (fields.statusLightStatus && ++attempts === 1) {
            stale = fields.statusLightStatus;
            return { error: 'starting', shutdown: () => { shutdown++; } };
        }
        Object.assign(h, fields);
        return { shutdown: () => { shutdown++; } };
    } };
    Date.now = () => now;
    global.setInterval = () => {};
    global.setTimeout = (fn, ms) => { if (ms === 1000) setImmediate(fn); };
    const boot = async () => {
        const { headlights } = await background({ log, signals, settings: settings() });
        headlights.start = program => calls.push(program);
        await headlights.leverStatus.watching;
        await flush();
    };
    const park = handler => handler({ statusActualStageDrive: 'P' });
    const speed = () => h.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 }, now);
    const gesture = (handler = h.statusLightStatus) => {
        speed();
        for (const [ms, value] of [[0,0],[1100,1],[100,0],[100,1],[100,0],[100,1],[100,0]]) {
            now += ms;
            handler({ statusMainBeam_headlightFlasher: value }, now, true);
        }
    };
    await boot();
    assert.strictEqual(attempts, 2);
    const first = h.statusGearboxDrive;
    park(first);
    speed();
    await flush();
    gesture(stale);
    assert.strictEqual(calls.length, 0);
    gesture();
    assert.deepStrictEqual(calls, [{ mode: 0, flashMs: 80, every: 500, burst: 2, fog: false, source: 'lever' }]);
    h.VehicleCondition({ statusConditionVehicle: 2 });
    park(first);
    h.VehicleCondition({ statusConditionVehicle: 10 });
    await flush();
    assert.strictEqual(shutdown, 2);
    assert.notStrictEqual(h.statusGearboxDrive, first);
    park(first);
    gesture();
    assert.strictEqual(calls.length, 1, 'No stale P after wake');
    park(h.statusGearboxDrive);
    speed();
    await flush();
    gesture();
    assert.strictEqual(calls.length, 2);
    saved.set('studioLever', false);
    await boot();
    park(h.statusGearboxDrive);
    speed();
    await flush();
    gesture();
    assert.strictEqual(calls.length, 2, 'Disarmed setting survives another cold start');
    let retry, count = 0;
    const { vehicleWatch } = require(path.join(stage, 'source/javascript/strobe-lever'));
    global.setTimeout = (fn, ms) => { if (ms === 30000) retry = fn; else setImmediate(fn); };
    const delayed = vehicleWatch({ watch: async () => ++count < 5 ? { error: 'asleep' } : {} },
        'delayed', {}, log, { onAvailability() {} });
    await delayed.restart();
    assert.strictEqual(count, 4);
    retry();
    await flush();
    assert.strictEqual(count, 5);
    console.log('Packaged background: cold boot, retry, sleep, restored selector, stale events, disarm passed');
}
verify().catch(e => { console.error(e); process.exitCode = 1; }).then(() => {
    fs.unlinkSync(path.join(dataDir, 'settings.json'));
    fs.rmdirSync(dataDir);
});
