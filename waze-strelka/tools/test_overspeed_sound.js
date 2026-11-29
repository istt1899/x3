'use strict';
// 0.8.7 overspeed sound: owner's scenario — camera 60, GPS 90, threshold +20
// must ring; 75 must not; repeat on the interval; 3 km/h hysteresis; unknown
// limit and disabled sound stay silent; a camera-appearance signal is optional.
const assert = require('assert');
const policy = require('../native/marku-kaluga-cameras/files/warning-policy');
const { createAudio } = require('../native/marku-kaluga-cameras/files/warning-audio');
function defer() { var a, b, p = new Promise((x, y) => { a = x; b = y; }); return { promise: p, resolve: a, reject: b }; }
function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
const now = 200000;
function fix(t, s) { return { lat: 54, lon: 36, accuracyM: 5, timeMs: t, motionTimeMs: t, speedKmh: s }; }
function alert(id, extra) { return Object.assign({ id: id, sign: 1, roadConfirmed: true, limitKmh: 60, distanceM: 250 }, extra || {}); }

// Policy: the boundary arithmetic and eligibility.
const road = alert('a');
assert.strictEqual(policy.evaluate(road, fix(now, 90), now, {}).soundExceeded, true, '60 +20: 90 rings');
assert.strictEqual(policy.evaluate(road, fix(now, 80), now, {}).soundExceeded, false, 'exactly the boundary is silent');
assert.strictEqual(policy.evaluate(road, fix(now, 75), now, {}).soundExceeded, false, '75 is below the threshold');
assert.strictEqual(policy.evaluate(road, fix(now, 90), now, { soundEnabled: false }).soundExceeded, false, 'disabled sound never rings');
assert.strictEqual(policy.evaluate(alert('b', { limitKmh: null }), fix(now, 90), now, {}).soundExceeded, false, 'unknown limit → no sound');
// The owner's scenario works for an honest nearby notice with a known reference.
const nearby = alert('n', { roadConfirmed: false, limitKmh: null, limitReference: { state: 'known', valueKmh: 60 } });
const nr = policy.evaluate(nearby, fix(now, 90), now, {});
assert.strictEqual(nr.soundEligible, true, 'nearby with a known reference limit is sound-eligible');
assert.strictEqual(nr.soundExceeded, true);
assert.strictEqual(nr.reason, 'ROAD_UNCONFIRMED', 'visual semantics stay honest for nearby');
// Control distance: beyond it — silent.
assert.strictEqual(policy.evaluate(alert('far', { distanceM: 900 }), fix(now, 90), now, {}).soundExceeded, false, 'beyond the control distance no sound');
assert.strictEqual(policy.evaluate(alert('in', { distanceM: 300 }), fix(now, 90), now, { soundDistanceM: 200 }).soundExceeded, false, 'a tighter control distance applies');
assert.strictEqual(policy.evaluate(alert('in', { distanceM: 150 }), fix(now, 90), now, { soundDistanceM: 200 }).soundExceeded, true);

// Scheduler: repeat on the interval, hysteresis 3 km/h, appear signal.
(async () => {
    const calls = [], queue = [];
    const a = createAudio({ play: q => { calls.push(q); const d = defer(); queue.push(d); return d.promise; } }, { timeoutMs: 30 });
    a.configure({ soundEnabled: true, soundOffsetKmh: 20, soundRepeatSec: 3, soundOnCameraAppear: false });
    a.update(alert('A'), fix(now, 90), now); await wait(1);
    assert.strictEqual(calls.length, 1, 'first overspeed rings once');
    queue[0].resolve({ played: true }); await wait(1);
    a.update(alert('A'), fix(now + 1000, 90), now + 1000); await wait(1);
    assert.strictEqual(calls.length, 1, 'inside the interval no repeat');
    a.update(alert('A'), fix(now + 3100, 90), now + 3100); await wait(1);
    assert.strictEqual(calls.length, 2, 'the repeat fires on the 3 s interval');
    queue[1].resolve({ played: true }); await wait(1);
    // Hysteresis: 79 (boundary 80) keeps the latch; 77 (boundary-3) drops it.
    a.update(alert('A'), fix(now + 3200, 79), now + 3200); await wait(1);
    a.update(alert('A'), fix(now + 3300, 82), now + 3300); await wait(1);
    assert.strictEqual(calls.length, 2, 'no new episode above boundary-3');
    a.update(alert('A'), fix(now + 3400, 77), now + 3400); await wait(1);
    a.update(alert('A'), fix(now + 3500, 82), now + 3500); await wait(1);
    assert.strictEqual(calls.length, 3, 'below boundary-3 re-arms a new episode');
    queue[2].resolve({ played: true }); await wait(1);
    // Appearance signal: enabling it rings once when a new camera appears,
    // regardless of overspeed.
    const appearanceSettings = { soundEnabled: true, soundOffsetKmh: 20, soundRepeatSec: 3, soundOnCameraAppear: true };
    a.configure(Object.assign({ soundDistanceM: 200 }, appearanceSettings));
    const alias = alert('B-source', { displayId: 'B', distanceM: 800 });
    a.update(alias, fix(now + 4000, 40), now + 4000);
    a.configure(Object.assign({ soundDistanceM: 600 }, appearanceSettings));
    await wait(1);
    assert.strictEqual(calls.length, 4, 'a new display alias rings once outside the overspeed sound distance');
    assert.strictEqual(calls[3].kind, 'appear');
    queue[3].resolve({ played: true }); await wait(1);
    a.update(alias, null, now + 4250, true); await wait(1);
    const promoted = alert('B-road', { displayId: 'B' });
    a.update(promoted, fix(now + 4500, 40), now + 4500); await wait(1);
    a.update(promoted, fix(now + 18500, 40), now + 18500); await wait(1);
    assert.strictEqual(calls.length, 4, 'the same display ID stays silent after a hold and road promotion');
    a.close();
    // Unknown limit through the scheduler: no ring.
    const silent = [];
    const b = createAudio({ play: q => { silent.push(q); return Promise.resolve({ played: true }); } });
    b.configure({ soundEnabled: true, soundOffsetKmh: 20, soundRepeatSec: 5, soundOnCameraAppear: false });
    b.update(alert('U', { limitKmh: null }), fix(now, 90), now); await wait(1);
    assert.strictEqual(silent.length, 0, 'unknown limit stays silent end to end');
    b.close();

    // Each case has a fresh scheduler so global quarantine cannot mask the boundary.
    for (const row of [
        { name: '200 m boundary', distance: 200, range: 200, rings: true },
        { name: 'past 200 m', distance: 201, range: 200, rings: false },
        { name: '600 m with reference limit', distance: 600, range: 600, nearby: true, rings: true },
        { name: 'past 600 m', distance: 601, range: 600, rings: false },
        { name: 'unknown limit within 600 m', distance: 200, range: 600, unknown: true, rings: false },
        { name: 'default 400 m boundary', distance: 400, rings: true },
        { name: 'past default 400 m', distance: 401, rings: false },
        { name: 'invalid range uses default', distance: 401, range: 225, rings: false },
        { name: 'legacy boolean uses default', distance: 400, legacy: true, rings: true },
        { name: 'disabled sound inside range', distance: 200, range: 600, disabled: true, rings: false }
    ]) {
        const sounds = [];
        const audio = createAudio({ play: request => { sounds.push(request.kind); return { played: true }; } });
        if (row.legacy) audio.configure(true, 20);
        else audio.configure({ soundEnabled: !row.disabled, soundDistanceM: row.range });
        const active = alert('distance', { distanceM: row.distance });
        if (row.nearby) Object.assign(active, nearby, { distanceM: row.distance });
        if (row.unknown) active.limitKmh = null;
        audio.update(active, fix(now, 90), now); await wait(1);
        assert.deepStrictEqual(sounds, row.rings ? ['overspeed'] : [], row.name);
        audio.close();
    }

    const liveSounds = [];
    const live = createAudio({ play: request => { liveSounds.push(request.kind); return { played: true }; } });
    const far = alert('far', { distanceM: 450 });
    for (const step of [
        { range: 200, offset: 0, count: 0 },
        { range: 600, offset: 1000, count: 1 },
        { range: 200, offset: 6000, count: 1 },
        { range: 600, offset: 7000, count: 2 }
    ]) {
        live.configure({ soundEnabled: true, soundDistanceM: step.range });
        const t = now + step.offset;
        live.update(far, fix(t, 90), t); await wait(1);
        assert.strictEqual(liveSounds.length, step.count, 'updated sound distance applies to the current camera');
    }
    live.close();

    const cancelled = [];
    const pending = createAudio({ play: request => { cancelled.push(request.kind); return { played: true }; } });
    pending.configure({ soundEnabled: true, soundDistanceM: 600 });
    pending.update(far, fix(now, 90), now);
    assert.strictEqual(pending.status().pending, true, 'the wider range admitted a pending sound');
    pending.configure({ soundEnabled: true, soundDistanceM: 200 });
    pending.update(far, fix(now + 1, 90), now + 1); await wait(1);
    assert.deepStrictEqual(cancelled, [], 'a range-only update cancels an overspeed request before adapter dispatch');
    pending.close();
    console.log('PASS overspeed sound: 60/+20 rings at 90 not at 75, nearby reference limit, control distance and live changes, 3 s repeat, 3 km/h hysteresis, aliased appearance signal, unknown limit silent; policy + scheduler');
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
