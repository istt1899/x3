// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The renderer and RHMI report independently of the app manager. Exercise
// all three with the real Strelka app. This is not a steering-wheel emulator.
const assert = require('assert');
const EventEmitter = require('events');
const {create} = require('./ui_harness.js');
const HOME = 'ST_OnlineApps_StrelkaTrip';
class Display extends EventEmitter {
    static available() { return true; }
    constructor() {
        super();
        this.info = {layer:true, touch:true, controller:true, frontGate:true};
        this.native = this.touch = true;
        this.screen = {w:1920, h:720};
        this.grabs = 0;
    }
    connect() { this.ready = true; this.emit('ready'); }
    close() { this.ready = false; }
    place() {}
    frame() {}
    claim(rects) { this.rects = rects; }
    show(on) { this.visible = on; }
    grab(on) { this.grabbing = on; if (on) this.grabs++; }
    front(on) { this.emit('state', {onScreen:on, front:on}); }
}

async function check(mode) {
    const h = create(), app = h.app, stage = app._atlasStage;
    stage.driver = Display;
    try {
        await app._setupRhmi();
        h.rhmi.emit('applicationStackChanged', {});
        await h.enter(HOME);
        const first = stage.gpu;
        first.front(true);
        assert(stage.isInteractive(), 'startup with an empty stack must work');
        h.rhmi.emit('applicationStackChanged', {ROOT_APP:1});
        if (mode === 'empty') {
            h.rhmi.emit('applicationStackChanged', null);
            h.rhmi.emit('applicationStackChanged', []);
            assert(stage.isInteractive(), 'malformed events must have no effect');
            h.rhmi.emit('applicationStackChanged', {});
            assert(!app._visible && !first.grabbing && !first.visible && !first.rects.length,
                'lost ROOT_APP but the controller or touch layer is still held');
            first.front(false);
            h.byName[HOME].emit('visible', {visible:true});
            first.front(true);
            assert(!app._visible && !first.grabbing, 'hidden app revived by a late page');
            first.front(false);
            h.rhmi.emit('applicationStackChanged', {ROOT_APP:1});
        } else {
            // A frame is awaiting TICK. Overlay release drops the old socket
            // before the app manager can report that this visit is hidden.
            first.waiting = true;
            h.rhmi.emit('applicationStackChanged', {OTHER_APP:1});
            assert(!stage.gpu && !first.grabbing, 'expected a disconnected renderer');
            app.emit('changeVisibility', {visible:false});
            h.rhmi.emit('applicationStackChanged', {ROOT_APP:1});
            h.byName[HOME].emit('visible', {visible:true});
            first.front(true);
            if (stage.gpu) stage.gpu.front(true);
            assert(!stage.isInteractive() && !app._visible && !stage.page,
                'late page reconnected and reclaimed the controller while hidden');
            app.emit('changeVisibility', {visible:true});
        }
        assert(stage.gpu, 'renderer unavailable after genuine return');
        stage.gpu.front(true);
        assert(stage.isInteractive() && app._visible, 'genuine return must recover input');
    } finally { stage.close(); h.close(); }
}

(async () => {
    for (const mode of ['empty', 'disconnect']) {
        try {
            await check(mode);
            console.log('PASS', mode);
        } catch (error) {
            console.error('FAIL', mode, error.stack);
            process.exitCode = 1;
        }
    }
})().catch(err => { console.error(err); process.exitCode = 1; });
