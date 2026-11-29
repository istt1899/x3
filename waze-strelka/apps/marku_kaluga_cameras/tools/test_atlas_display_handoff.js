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
console.log('PASS Mayak display handoff: layer negotiation, viewport and input ownership, stale foreground, interrupted frame, gestures and socket priority');
