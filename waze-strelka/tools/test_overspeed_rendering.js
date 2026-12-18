'use strict';
const assert = require('assert');
const card = require('../native/marku-kaluga-cameras/files/alert-card');
const policy = require('../native/marku-kaluga-cameras/files/warning-policy');
const capture = require('../native/marku-kaluga-cameras/files/capture-data');

const now = Date.UTC(2026, 10, 8, 12);
const alert = { id: 'render-warning', roadConfirmed: true, limitKmh: 60, distanceM: 70, controls: ['speed', 'redlight'] };
const known = Object.assign({}, alert, { limitKmh: 40, distanceM: 180, speedKmh: 35 });
const geometry = {
    limit: {x: 14, y: 33, w: 54, h: 63},
    distance: {x: 78, y: 33, w: 103, h: 29},
    speed: {x: 227, y: 33, w: 81, h: 29},
    header: {x: 198, y: 5, w: 109, h: 25},
    sign: [42, 37],
    vehicle: [199, 43],
    nose: [202, 41],
    tail: [202, 65],
    frontCamera: [218, 33],
    rearCamera: [218, 71],
    bright: [244, 247, 250, 255],
    accent: [128, 220, 209, 255]
};

function facingAlert(bearings, course) {
    const field = { side: 'unknown', facingDeg: bearings[0], flowDeg: null, source: 'osm-direction', verified: true };
    const geometry = { state: 'mapped', bearingsDeg: bearings };
    return Object.assign({}, known, { capture: field, cameraFacing: geometry, captureClass: capture.classify(field, course, geometry) });
}

function sample(speedKmh, time, options) {
    const fix = { lat: 54, lon: 36, accuracyM: 5, timeMs: time, motionTimeMs: time, speedKmh };
    const decision = policy.evaluate(alert, fix, time, options);
    return Object.assign({}, alert, { speedKmh, overspeed: decision.overspeed, speedWarning: decision });
}
function crop(frame, area) {
    const rows = [];
    for (let y = area.y; y < area.y + area.h; y++) {
        const offset = (y * card.width + area.x) * 4;
        rows.push(frame.subarray(offset, offset + area.w * 4));
    }
    return Buffer.concat(rows);
}
function pixel(frame, x, y) {
    const offset = (y * card.width + x) * 4;
    return Array.from(frame.subarray(offset, offset + 4));
}

const a = sample(80.1, now);
const b = sample(80.1, now + 500);
const model = card.presentation(a);
assert.strictEqual(model.limit, 60);
assert.strictEqual(model.speedText, '>80');
assert.strictEqual(model.overspeed, true);
assert.strictEqual(model.flashActive, true);
assert.notStrictEqual(model.flashPhase, card.presentation(b).flashPhase);

const unknownLimit = Object.assign({}, known, { limitKmh: null });
const referenceOnly = Object.assign({}, unknownLimit, { cameraLimitKmh: 60, limitReference: { state: 'known', valueKmh: 70 }, overspeed: true });
const postedOnly = Object.assign({}, referenceOnly, { postedApproachLimitKmh: 40 });
const stop = Object.assign({}, known, { displayDistanceM: 180, distanceM: 195, speedKmh: 0 });
const held = Object.assign({}, stop, { gpsHeld: true, speedKmh: null });
assert.strictEqual(card.presentation(stop).distance, 180);
assert.strictEqual(card.presentation(stop).speedText, '0');
assert.strictEqual(card.presentation(held).distance, null);
assert.strictEqual(card.presentation(held).distanceStale, true);
assert.strictEqual(card.presentation(referenceOnly).limit, null);
assert.strictEqual(card.presentation(Object.assign({}, known, { limitKmh: 0.1 })).limit, null);
assert.strictEqual(card.presentation(referenceOnly).overspeed, false);
assert.strictEqual(card.presentation(postedOnly).limitScope, 'posted');
assert.strictEqual(card.presentation(postedOnly).overspeed, false);
assert.strictEqual(card.presentation(Object.assign({}, postedOnly, { limitKmh: 50 })).limitScope, "conflict");

const sideAlert = direction => Object.assign({}, known, {captureDirection: direction, captureDirectionVerified: true});
const lens = facingAlert([270], 90);
const bothLenses = facingAlert([90, 270], 90);
const flowEstimate = {side: 'unknown', facingDeg: 270, flowDeg: 90, source: 'osm-relation', verified: false};
const inferred = Object.assign({}, known, {capture: flowEstimate, captureClass: capture.classify(flowEstimate, 90)});
assert.strictEqual(inferred.captureClass, 'front');
assert.strictEqual(card.presentation(inferred).direction, 'unknown');
assert.deepStrictEqual(card.presentation(inferred).orientation, {kind: 'flow', bearingsDeg: [90]});
assert.strictEqual(card.presentation(lens).direction, 'unknown');
assert.deepStrictEqual(card.presentation(lens).orientation, {kind: 'lens', bearingsDeg: [270]});
assert.deepStrictEqual(card.presentation(bothLenses).orientation.bearingsDeg, [90, 270]);
assert.strictEqual(card.presentation(Object.assign({}, known, {captureClass: 'rear'})).direction, 'unknown');
const official = Object.assign({}, known, {controlScope: 'enforcement-location',
    capture: {side: 'both', source: 'gibdd-text', verified: true}, captureClass: 'both'});
assert.strictEqual(card.presentation(official).direction, 'unknown');
assert.deepStrictEqual(card.presentation(official).orientation, {kind: 'traffic', side: 'both', bearingsDeg: []});
const next = {id: 'next', distanceM: 240, type: 'belt'};
assert.deepStrictEqual(card.presentation(Object.assign({}, known, {nextCamera: next})).nextCamera, {distanceM: 240, type: 'belt'});
assert.strictEqual(card.presentation(Object.assign({}, known, {nextCamera: next, gpsHeld: true})).nextCamera, null);
assert.strictEqual(card.presentation(Object.assign({}, known, {nextCamera: next, roadConfirmed: false})).nextCamera, null);

for (const target of ['map', 'hud']) {
    const g = geometry, {limit,distance,speed,header} = g;
    const draw = value => card.card(value, target);
    const on = draw(a), off = draw(b);
    function hasRedDigits(input) {
        const pixels = crop(draw(input), speed);
        for (let i=0; i<pixels.length; i+=4) {
            if (pixels[i]===255 && pixels[i+1]<=90 && pixels[i+2]<=88 && pixels[i+3]===255) return true;
        }
        return false;
    }
    for (const time of [now,now+500]) {
        for (const flash of [false,true]) {
            for (const v of [60,61,80,80.49,80.5,81,100,80]) {
                const input=sample(v,time,{soundEnabled:false,visualFlash:flash,soundOffsetKmh:0,visualOffsetKmh:0});
                assert.strictEqual(hasRedDigits(input),Math.round(v)>=81, target+' speed '+v+' phase '+time);
            }
        }
        const high=sample(100,time);
        const bmw=Object.assign({},sample(5126/64,time),{speedSource:'BMW'});
        assert.strictEqual(card.presentation(bmw).speedText,'>80');
        assert(!hasRedDigits(bmw));
        assert(hasRedDigits(Object.assign({},high,{limitKmh:null,postedApproachLimitKmh:60})));
        assert(!hasRedDigits(Object.assign({},high,{limitKmh:80})));
        assert(hasRedDigits(Object.assign({},high,{limitKmh:79})));
        for(const patch of [{gpsHeld:true},{calibration:true},{test:true},{filterMatched:false},
            {limitKmh:null},{limitKmh:null,limitReference:{state:'known',valueKmh:60,records:[{valueKmh:60}]}},
            {roadConfirmed:false},{postedApproachLimitKmh:70},{speedWarning:{speedUsable:false}}]) {
            assert(!hasRedDigits(Object.assign({},high,patch)),JSON.stringify(patch));
        }
    }
    assert.strictEqual(on.length, 320 * 96 * 4);
    assert.strictEqual(off.length, on.length);
    let changes = 0;
    for (let y = 0; y < card.height; y++) {
        for (let x = 0; x < card.width; x++) {
            const offset = (y * card.width + x) * 4;
            assert.strictEqual(on[offset + 3], off[offset + 3], 'Flash never alters alpha');
            if (on[offset] === off[offset] && on[offset + 1] === off[offset + 1] && on[offset + 2] === off[offset + 2]) continue;
            changes++;
            assert(x >= speed.x && x < speed.x + speed.w && y >= speed.y && y < speed.y + speed.h, 'Only current speed digits may flash');
        }
    }
    assert(changes > 0);

    const neutral = draw(known);
    for (const [input, side, nose, tail] of [
        [sideAlert('front'), 'front', true, false], [sideAlert('rear'), 'rear', false, true],
        [sideAlert('both'), 'both', true, true], [known, 'unknown', false, false]
    ]) {
        assert.strictEqual(card.presentation(input).direction, side);
        const picture = draw(input);
        assert.deepStrictEqual(pixel(picture,...g.vehicle), g.bright, 'Vehicle stays nose-up for all four states');
        assert.deepStrictEqual(pixel(picture,...g.nose), nose ? g.accent : pixel(neutral,...g.nose), 'Front arrow ends at the front bumper');
        assert.deepStrictEqual(pixel(picture,...g.tail), tail ? g.accent : pixel(neutral,...g.tail), 'Rear arrow ends at the rear bumper');
        assert.deepStrictEqual(pixel(picture,...g.frontCamera), nose ? g.accent : pixel(neutral,...g.frontCamera), 'Front arrow starts at its camera');
        assert.deepStrictEqual(pixel(picture,...g.rearCamera), tail ? g.accent : pixel(neutral,...g.rearCamera), 'Rear arrow starts at its camera');
        assert(crop(picture, limit).equals(crop(neutral, limit)), 'Changing the lens leaves the approach limit intact');
    }
    assert(!draw(lens).equals(neutral) && !draw(inferred).equals(neutral), 'Evidence draws distinct compass arrows without bumper claims');
    assert(!draw(official).equals(neutral), 'An official flow designation draws traffic arrows');
    const withNext = draw(Object.assign({}, known, {nextCamera: next}));
    assert(!crop(withNext, header).equals(crop(neutral, header)), 'Next site changes the header');
    assert(crop(withNext, limit).equals(crop(neutral, limit)), 'Next site does not affect the current limit');
    assert(draw(Object.assign({}, known, {controls: ['belt']})).equals(draw(Object.assign({}, known, {
        controls: ['belt'], seatbelt: 'unbuckled', opticsFrame: 3
    }))), 'Unsupported belt telemetry cannot trigger any flash');

    const approaching = draw(known), stopped = draw(stop), waiting = draw(held);
    assert.deepStrictEqual(pixel(approaching, 10, 50), [12, 17, 24, 218]);
    assert.deepStrictEqual(pixel(approaching, ...g.sign), [255, 90, 88, 255], 'Confirmed number has a red sign');
    assert.deepStrictEqual(pixel(draw(referenceOnly), ...g.sign), [12, 17, 24, 218], 'Unknown limit has no numeric sign');
    assert.deepStrictEqual(pixel(draw(postedOnly), ...g.sign), [255, 90, 88, 255], 'Verified posted sign has a red border');
    assert(crop(approaching, limit).equals(crop(stopped, limit)));
    assert(crop(stopped, limit).equals(crop(waiting, limit)), 'GPS hold keeps the current sign and camera card');
    assert(crop(draw(unknownLimit), limit).equals(crop(draw(referenceOnly), limit)), 'Database-only values cannot occupy the sign');
    assert(crop(approaching, distance).equals(crop(stopped, distance)), 'Last confirmed distance stays intact on a stop');
    assert(crop(waiting, distance).equals(crop(draw(Object.assign({}, known, { distanceM: null })), distance)), 'During GPS hold the distance shows a dash');
    assert(!crop(waiting, header).equals(crop(stopped, header)), 'GPS hold marks the header');
    assert(!crop(approaching, speed).equals(crop(stopped, speed)), 'Fresh stationary speed is drawn as zero');
    const tested = draw(Object.assign({}, stop, { test: true }));
    assert(!crop(tested, header).equals(crop(stopped, header)), 'Stationary test carries a visible label');
    assert(crop(tested, limit).equals(crop(stopped, limit)) && crop(tested, distance).equals(crop(stopped, distance)) && crop(tested, speed).equals(crop(stopped, speed)), 'Test label never covers the three numeric slots');
}
const staticA = sample(81, now, { visualFlash: false });
const staticB = sample(81, now + 500, { visualFlash: false });
assert(card.card(staticA, 'map').equals(card.card(staticB, 'map')));
assert(card.presentation(staticA).overspeed);
assert.strictEqual(card.presentation(sample(60.1, now)).speedText, '>60');
assert.strictEqual(card.presentation(sample(80, now)).speedText, '80');
assert.strictEqual(card.presentation(sample(81, now)).speedText, '81');
const highAlert = Object.assign({}, a, { limitKmh: 300, speedKmh: 330.1, speedWarning: { displayBoundaryKmh: 330 } });
assert.strictEqual(card.presentation(highAlert).speedText, '>330');
const badReference = Object.assign({}, a, { roadConfirmed: false, limitKmh: null, cameraLimitKmh: 60 });
assert.strictEqual(card.presentation(badReference).overspeed, false);
assert.strictEqual(card.presentation(badReference).flashActive, false);
const hudSample = require('../native/marku-kaluga-cameras/files/camera-layers').layoutSample;
for (const input of [hudSample, unknownLimit, lens, official, a, held, {test:true,calibration:true}]) {
    assert(card.card(input, 'hud').equals(card.card(input, 'map')), 'Both outputs use the same raster before independent profile styling');
}
console.log('PASS unified camera raster, separate flow and optics, evidence-scoped limit, next site and speed-only flash');
