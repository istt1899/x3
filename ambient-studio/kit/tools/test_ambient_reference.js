'use strict';
// Supply the clean Ambient Config checkout at 60ffd3c80c311d6ac410754f258725816cb76b67.
// Run with the upstream fake car, never with a vehicle transport.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.resolve(process.argv[2]);
const rev = require('child_process').execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
assert.strictEqual(rev, '60ffd3c80c311d6ac410754f258725816cb76b67');
const source = fs.readFileSync(path.join(root, 'kit/tools/test_ambient_strobe.js'), 'utf8');
const fixture = source.slice(source.indexOf('const hex ='), source.indexOf('const log ='));
const fakeCar = require('vm').runInNewContext(fixture + '\nfakeCar', {setImmediate});
const { Strobe } = require(path.join(root, 'apps/ambient_config/strobe'));
const { headlightTest } = require('../../dist/marku_ambient_studio/source/javascript/headlight-test');
const log = { info() {}, warn() {} };
async function verify(kind, options) {
    const clock = {t: 0}, now = () => clock.t;
    const diag = fakeCar(kind, options, clock);
    const ref = new Strobe({ diag, log, now, sleep: async ms => { clock.t += ms; }, allowed: () => null });
    assert.strictEqual(await ref.find(), kind);
    await ref.start({pattern:'both', lights:'high', flashMs:80, every:500});
    const car = fakeCar(kind, options, clock);
    const test = headlightTest({ log, now, available: () => '', hold: async () => {},
        wait: async ms => { clock.t += ms; test.updateSpeed(0); },
        diag: { physical: async (target, sid, data, timeout, accept, opts) => {
            opts.beforeSend();
            const r = await car.physical(target, sid, data);
            test.updateSpeed(0);
            return r;
        } }
    });
    test.updateSpeed(0);
    test.updateGear('gearbox', 'P');
    await test.prepare();
    assert(car.sent.every(x => / 22 /.test(x)));
    await test.start({ mode: 0, flashMs: 80, every: 500, source: 'lever' });
    const commands = d => Array.from(d.sent).filter(x => /^40 (10|2E|2F) /.test(x));
    const a = commands(diag), b = commands(car);
    assert(b.length > 4 && test.status().returned && !test.status().fault, JSON.stringify(test.status()));
    assert.deepStrictEqual(b.slice(0, 3), a.slice(0, 3));
    const n = kind === 'fn' ? 2 : 5;
    assert.deepStrictEqual(b.slice(-n), a.slice(-n));
    assert.deepStrictEqual(Object.keys(car.out), []);
    console.log('PASS upstream fixture, first commands and release', kind, JSON.stringify(options));
}
(async () => {
    for (const kind of ['fn','bdc','g05']) await verify(kind, {});
    for (const fnBusyNrc of [null, 0x21, 0x78]) await verify('fn', {fnBusy:8, fnBusyNrc});
})().catch(err => { console.error(err); process.exitCode = 1; });

