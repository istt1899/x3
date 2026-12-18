// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const net = require('net');
const { Stage, width, height, targets } = require('../src/atlas-stage.js');
const home = require('../src/atlas-home.js');

const kit = '../' + require('../mgu-app.json').tree + '/javascript/atlas-kit/';
const { RenderClient } = require(kit + 'renderd');

class Display extends EventEmitter {
    static available() { return true; }
    constructor() {
        super();
        this.info = {layer: true, touch: true, controller: true, frontGate: true};
        this.native = this.touch = true;
        this.screen = {w: 1920, h: 720};
        this.commands = [];
    }
    connect() { this.ready = true; this.emit('ready'); }
    close() { this.ready = false; }
    place(box) { this.commands.push('place'); this.box = box; }
    show(on) { this.commands.push(on ? 'show' : 'hide'); this.visible = on; }
    claim(rects) { this.commands.push(rects.length ? 'claim' : 'unclaim'); this.rects = rects; }
    grab(on) { this.commands.push(on ? 'grab' : 'ungrab'); this.grabbing = on; }
    frame(recorder) { this.commands.push('frame'); this.recorder = recorder; }
    state(onScreen, front = onScreen) { this.emit('state', {onScreen, front}); }
    resize(w, h) { this.screen = {w, h}; this.emit('ready'); }
    point(phase, target) {
        this.emit('touch', phase, (target.x + 8) * this.screen.w / width, (target.y + 8) * this.screen.h / height);
    }
    tap(target) { this.point(1, target); this.point(3, target); }
}

const {create} = require('./ui_harness.js');
const HOME_STATE = 'ST_OnlineApps_StrelkaTrip';
const CAMERA_STATE = 'ST_OnlineApps_StrelkaCamera';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function stayClosed(hardwareBack) {
    const h = create(), app = h.app, stage = app._atlasStage;
    stage.driver = Display;
    h.rhmi.openEntryState = () => h.enter(HOME_STATE);
    try {
        await app._setupRhmi();
        await app._onEntryPointExecute('mayak');
        const display = stage.gpu;
        display.state(true);
        assert(stage.isInteractive());
        if (hardwareBack) {
            await h.back();
            app.emit('changeVisibility', {visible:false});
            h.rhmi.emit('applicationStackChanged', {OTHER_APP:1});
            await wait(850);
        } else {
            await app._atlasAction('atlasExit');
        }
        const opened = h.rhmi.opened.length;
        h.setState({enabled:true, gpsFix:{speedKmh:44}});
        app._gpsBridge.emit('change');
        h.rhmi.emit('restoreHmi');
        display.state(true);
        app.emit('changeVisibility', {visible:true});
        h.byName[CAMERA_STATE].emit('visible', {visible:true});
        h.byName[HOME_STATE].emit('visible', {visible:true});
        h.rhmi.emit('applicationStackChanged', {ROOT_APP:1});
        await wait(0);
        assert(!app._visible && !stage.page && !stage.isInteractive() && !display.visible,
            'late RHMI and display events must leave the completed visit closed');
        assert.strictEqual(h.rhmi.opened.length, opened);
        await app._onEntryPointExecute('mayak');
        assert.strictEqual(app._shownPage, 'trip');
        assert(app._visible && stage.page === 'trip');
    } finally { stage.close(); h.close(); }
}

async function immediateHandoff() {
    const h = create(), app = h.app, stage = app._atlasStage;
    stage.driver = Display;
    h.rhmi.openEntryState = () => h.enter(HOME_STATE);
    try {
        await app._setupRhmi();
        await app._onEntryPointExecute('mayak');
        const display = stage.gpu;
        display.state(true);
        assert(stage.isInteractive());
        h.byName[HOME_STATE].emit('visible', {visible:false});
        assert(!display.grabbing && !display.rects.length, 'return input to BMW before the page settle timer');
        display.state(true);
        display.emit('tick');
        assert(!display.grabbing && !display.rects.length, 'late frame cannot take back input');
        h.byName[HOME_STATE].emit('visible', {visible:true});
        display.state(true);
        assert(stage.isInteractive() && display.rects.length, 'reacquire on genuine page return');
    } finally { stage.close(); h.close(); }
}

async function shortOverlay() {
    const h = create(), app = h.app, stage = app._atlasStage;
    stage.driver = {available:() => false};
    h.rhmi.openEntryState = () => h.enter(HOME_STATE);
    try {
        await app._setupRhmi();
        await app._onEntryPointExecute('mayak');
        h.byName[HOME_STATE].emit('visible', {visible:false});
        h.rhmi.emit('applicationStackChanged', {OTHER_APP:1});
        app.emit('changeVisibility', {visible:true});
        h.byName[CAMERA_STATE].emit('visible', {visible:true});
        assert(!app._visible && !stage.page, 'a page echo cannot override a foreign foreground');
        h.rhmi.emit('applicationStackChanged', {ROOT_APP:1});
        await wait(850);
        assert(app._visible && stage.page === 'trip', 'quick overlay recovery cancels a pending root exit');
    } finally { stage.close(); h.close(); }
}

async function staleNavigation(rejectPrevious) {
    const h = create(), app = h.app, stage = app._atlasStage;
    stage.driver = {available:() => false};
    h.rhmi.openEntryState = () => h.enter(HOME_STATE);
    try {
        await app._setupRhmi();
        await app._onEntryPointExecute('mayak');
        const open = h.rhmi.openState;
        const pending = [];
        h.rhmi.openState = name => name === CAMERA_STATE
            ? new Promise((resolve, reject) => pending.push({resolve, reject})) : open(name);
        const first = app._navigateAtlas('cameraDetail', false);
        await app._atlasAction('atlasExit');
        await app._onEntryPointExecute('mayak');
        const second = app._navigateAtlas('cameraDetail', false);
        assert.strictEqual(pending.length, 2);
        if (rejectPrevious) pending[0].reject(new Error('previous visit'));
        else pending[0].resolve();
        assert.strictEqual(await first, false);
        assert.strictEqual(stage.page, 'trip');
        assert.strictEqual(app._atlasRequested, 'cameraDetail', 'only the current request may finish');
        pending[1].resolve();
        assert.strictEqual(await second, true);
        assert.strictEqual(stage.page, 'cameraDetail');
    } finally { stage.close(); h.close(); }
}

async function backgroundLaunch() {
    const h = create(), app = h.app, stage = app._atlasStage;
    stage.driver = {available:() => false};
    app.startReason = 'BACKGROUND';
    app.getAppId = () => h.manifest.id;
    app.getLastExecutedEntryPointUuid = () => 'previous-tile';
    app._profiles.start = app._gpsBridge.start = app._speedBridge.start = () => {};
    app._navigationBridge.start = app._holdBridge.start = app._gongPlayer.probe = () => {};
    app._setupLanguage = app._registerEntryPoints = app.initialized = () => Promise.resolve();
    h.rhmi.openEntryState = () => h.enter(HOME_STATE);
    try {
        await app._appInitialized();
        h.rhmi.emit('applicationStackChanged', {ROOT_APP:1});
        h.byName[HOME_STATE].emit('visible', {visible:true});
        await wait(0);
        assert(!app._visible && !stage.page && h.rhmi.opened.length === 0,
            'a background launch cannot replay a tile UUID saved by the manager');
        app.emit('entryPointExecute', 'fresh-tile');
        await wait(0);
        assert(app._visible && stage.page === 'trip' && h.rhmi.opened.length === 1);
    } finally { stage.close(); h.close(); }
}

async function smoothHome() {
    const h=create({parked:false}), app=h.app, stage=app._atlasStage;
    stage.driver=Display;
    h.rhmi.openEntryState=()=>h.enter(HOME_STATE);
    try {
        stage.prepareHome();
        const d=stage.gpu;
        assert(d && d.ready && !d.commands.length,'handshake alone cannot show or claim a page');
        await app._setupRhmi();
        await app._onEntryPointExecute('mayak');
        assert.strictEqual(d,stage.gpu);
        assert.strictEqual(d.commands.filter(c=>c==='frame').length,1,'one frame on entry');
        assert(!h.byName.atlasSection13.visible);
        d.state(true);
        assert(stage.isInteractive());
        const opens=h.rhmi.opened.length;
        app.emit('entryPointExecute','mayak');
        assert.strictEqual(h.rhmi.opened.length,opens,'no duplicate tile reset');
        const hides=d.commands.filter(c=>c==='hide').length;
        for(let i=0;i<5;i++){
            d.state(false,true);
            assert(!d.grabbing && !d.rects.length && !stage.isInteractive());
            h.setState({enabled:true,vehicleMotion:{code:'READY',speedKmh:96},
                alert:{id:'camera',distanceM:545-i,limitKmh:90,roadConfirmed:true}});
            assert(!d.rects.length && !stage.renderDeadline);
            d.state(true,true);
            assert(stage.isInteractive() && d.rects.length && !h.byName.atlasSection13.visible);
        }
        assert.strictEqual(d.commands.filter(c=>c==='hide').length,hides);
        assert.strictEqual(stage.gpu,d);
    } finally {stage.close();h.close();}
}

function stageHandoff() {
    const actions = [];
    const stages = [];
    const stage = new Stage(null, action => actions.push(action), () => stages.push(stage.isInteractive()), Display);
    const model = home.model(null);
    const target = targets('trip', model)[0];
    try {
        stage.set('trip', model, 'home');
        const display = stage.gpu;
        assert.strictEqual(stage.owns(), true);
        assert.deepStrictEqual(display.commands.slice(0, 4), ['place', 'frame', 'claim', 'show']);
        assert.strictEqual(stage.isInteractive(), false, 'socket readiness preserves RHMI input');
        display.emit('tick');
        assert.strictEqual(stage.isInteractive(), false, 'an unsolicited TICK proves no ownership');
        display.state(false, true);
        display.tap(target);
        assert.deepStrictEqual(actions, [], 'foreground alone does not deliver touch');
        display.state(true);
        assert.strictEqual(stage.isInteractive(), true);
        display.tap(target);
        assert.deepStrictEqual(actions, [target.command]);

        display.point(1, target);
        display.commands.length = 0;
        display.resize(1440, 540);
        assert.strictEqual(stage.isInteractive(), false, 'the previous viewport loses input on resize');
        assert.strictEqual(stages[stages.length - 1], false, 'RHMI gets the fallback immediately after resize');
        assert.deepStrictEqual(display.commands.slice(0, 7), ['ungrab', 'unclaim', 'hide', 'place', 'frame', 'claim', 'show']);
        assert.deepStrictEqual(display.box, {x: 0, y: 0, w: 1440, h: 540, scale: 1, ox: 0, oy: 0});
        assert.deepStrictEqual(display.rects, [{x: 0, y: 0, w: 1440, h: 540}]);
        assert.deepStrictEqual([display.recorder.w, display.recorder.h], [1440, 540]);
        display.state(true);
        display.tap(target);
        assert.strictEqual(actions.length, 1, 'a delayed positive state cannot confirm the resized viewport');
        display.state(false, true);
        display.state(true);
        display.point(3, target);
        assert.strictEqual(actions.length, 1, 'a finger released after resize cannot activate an old hit target');
        display.tap(target);
        assert.strictEqual(actions.length, 2, 'a complete new gesture uses the same size as the new frame');

        stage.forgetForeground();
        stage.set(null, null, null);
        stage.forgetForeground(); // duplicate app-hidden callback before the renderer responds
        display.state(true);
        stage.set('trip', model, 'reopen');
        display.state(true);
        assert.strictEqual(stage.isInteractive(), false, 'old confirmation cannot take input on re-entry');
        display.state(false);
        display.state(true);
        assert.strictEqual(stage.isInteractive(), true);

        display.resize(4097, 720);
        assert.strictEqual(stage.owns(), false, 'rejected PLACE dimensions cannot claim input');
        assert.strictEqual(stage.isInteractive(), false);
        assert.deepStrictEqual(display.rects, []);
    } finally {
        stage.close();
    }
}


async function foregroundFlapping() {
    const changes = [];
    const stage = new Stage(null, () => {}, () => changes.push(stage.isInteractive()), Display);
    const model = home.model(null);
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    try {
        stage.set('trip', model, 'initial');
        const original = stage.gpu;
        original.state(true);
        assert(stage.isInteractive());
        const focused = stage.selected(targets('trip', model));
        stage.focus.trip = focused.focusKey || focused.command;

        original.state(false, false);
        assert(!stage.isInteractive(), 'iDrive receives input immediately on foreground loss');
        original.state(true);
        assert(!stage.isInteractive(), 'a short return of the old surface cannot take input');
        await pause(40);
        original.state(false, false);
        original.state(true);
        original.state(false, false);
        await pause(300);
        assert.strictEqual(stage.gpu, original, 'foreground jitter must not reconnect in the background');
        assert.deepStrictEqual(changes.filter(Boolean), [true], 'fallback is not replaced on each pulse');

        original.state(false, true);
        await pause(325);
        const reopened = stage.gpu;
        assert.notStrictEqual(reopened, original, 'stable foreground creates a connection with a fresh frame');
        assert(reopened.commands.includes('frame'));
        original.state(true);
        assert(!stage.isInteractive(), 'retired connection cannot show the old frame');
        reopened.state(true);
        assert(stage.isInteractive());
        assert.strictEqual(stage.focus.trip, focused.focusKey || focused.command, 'logical focus survives the handoff');

        reopened.state(false, true);
        stage.set(null, null, null);
        await pause(325);
        assert(!stage.isInteractive());
        assert.strictEqual(stage.gpu, reopened, 'leaving the page cancels pending recovery');
    } finally {
        stage.close();
    }
}

function packet(type, words) {
    const buffer = Buffer.alloc(8 + words.length * 4);
    buffer.writeUInt32LE(type, 0);
    buffer.writeUInt32LE(words.length * 4, 4);
    words.forEach((word, i) => buffer.writeUInt32LE(word, 8 + i * 4));
    return buffer;
}

function reenterWithFrameWaiting() {
    const outgoing = [];
    class NativeClient extends RenderClient {
        static available() { return true; }
        connect() {
            this.connected = true;
            this._data(Buffer.concat([
                packet(0x4d520101, [1, 1, 7]),
                packet(101, [1, 1920, 720, 1])
            ]));
        }
        _write(buffer) {
            outgoing.push([buffer.readUInt32LE(0), buffer.length < 12 ? null : buffer.readUInt32LE(8)]);
            return true;
        }
    }
    const log = {info() {}, warn() {}};
    const stage = new Stage(log, () => {}, () => {}, NativeClient);
    const model = home.model(null);
    try {
        stage.set('trip', model, 'initial');
        const original = stage.gpu;
        original._data(packet(102, [1, 0]));
        original._data(packet(0x4d520102, [1, 1, 1]));
        assert(stage.isInteractive());

        stage.set('trip', model, 'latest frame');
        assert(original.waiting, 'the latest frame has not received its draw TICK');
        stage.forgetForeground();
        stage.set(null, null, null);
        original._data(packet(0x4d520102, [1, 0, 0]));
        assert(!stage.isInteractive(), 'hiding returns control to iDrive');

        // A native renderer need not acknowledge a dirty frame it never drew.
        // Opening the same viewport must explicitly make the new frame visible.
        const reopenStart = outgoing.length;
        stage.set('trip', model, 'reopened');
        assert(outgoing.slice(reopenStart).some(([type, value]) => type === 3 && value === 1),
            'same-size re-entry must send SHOW before waiting for a new draw TICK');
        assert(!stage.isInteractive(), 'opening still needs fresh on-screen confirmation');

        const reopened = stage.gpu;
        assert.notStrictEqual(reopened, original, 'a draw interrupted by hide retires its connection');
        assert(original.closed, 'the old connection can no longer claim input');
        original._data(packet(0x4d520102, [1, 1, 1]));
        assert(!stage.isInteractive(), 'a retired connection cannot confirm the new frame');
        reopened._data(packet(102, [2, 0]));
        assert(outgoing.slice(reopenStart).some(([type]) => type === 7), 'the reopened page gets a fresh frame');
        reopened._data(packet(0x4d520102, [1, 1, 1]));
        assert(stage.isInteractive());
    } finally {
        stage.close();
    }
}

function layerNegotiation() {
    for (const mode of [0, 1, 2, 3]) {
        const log = { info() {} };
        const client = new RenderClient('test', log, {native: true});
        const sent = [];
        client._write = buffer => sent.push(buffer.readUInt32LE(0));
        client._data(Buffer.concat([packet(0x4d520101, [1, mode, 7]), packet(101, [1, 1920, 720, 1])]));
        assert.strictEqual(client.ready, true);
        assert.strictEqual(client.info.layer, !!(mode & 1));
        assert.deepStrictEqual(sent, mode & 1 ? [0x4d520001] : []);
    }
}

function preferStoreRenderer() {
    const originalStat = fs.statSync;
    const originalConnect = net.createConnection;
    const official = '/run/mgu-render/render.sock';
    const community = '/run/mgu-renderd/renderd.sock';
    function connectToPreferred(expect, available) {
        const socket = new EventEmitter();
        socket.write = () => true;
        socket.destroy = () => {};
        let connected;
        fs.statSync = path => ({isSocket: () => available.indexOf(path) >= 0});
        net.createConnection = path => { connected = path; return socket; };
        const client = new RenderClient('test', {info() {}, warn() {}}, {native: true, socket: null});
        try {
            assert(RenderClient.available());
            client.connect();
            assert.strictEqual(connected, expect);
            socket.emit('connect');
            const ready = packet(101, [1, 1920, 720, 1]);
            socket.emit('data', connected === official ? Buffer.concat([packet(0x4d520101, [1, 1, 7]), ready]) : ready);
            assert(client.ready);
            assert.strictEqual(client.native, expect === official);
        } finally {
            client.close();
            fs.statSync = originalStat;
            net.createConnection = originalConnect;
        }
    }
    connectToPreferred(official, [official, community]);
    connectToPreferred(community, [community]);
}

stageHandoff();
reenterWithFrameWaiting();
layerNegotiation();
if (!process.env.MGU_RENDERD_SOCKET) preferStoreRenderer();
smoothHome().then(foregroundFlapping).then(backgroundLaunch)
    .then(() => stayClosed(false)).then(() => stayClosed(true))
    .then(immediateHandoff).then(shortOverlay).then(() => staleNavigation(false)).then(() => staleNavigation(true)).then(() => {
    console.log('PASS Mayak display handoff, foreground recovery, background launch, exit and stale OPEN callbacks');
}).catch(error => {
    console.error(error.stack || error);
    process.exitCode = 1;
});
