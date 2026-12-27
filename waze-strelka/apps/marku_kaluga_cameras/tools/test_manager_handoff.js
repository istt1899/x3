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

async function check(hidden, echo) {
    const h = create(), app = h.app, stage = app._atlasStage;
    stage.driver = Display;
    try {
        await app._setupRhmi();
        await h.enter(HOME);
        const display = stage.gpu;
        display.front(true);
        assert(stage.isInteractive(), 'test must start with controller ownership');
        const before = display.grabs;
        app.emit('changeVisibility', {visible:hidden});
        assert(!app._visible && !display.visible && !display.grabbing && !display.rects.length,
            'manager hide did not release controller and touch');
        display.front(false);
        if (echo === 'stack') h.rhmi.emit('applicationStackChanged', {ROOT_APP:1});
        else h.byName[HOME].emit('visible', {visible:true});
        display.front(true);
        await new Promise(resolve => setImmediate(resolve));
        assert.strictEqual(display.grabs, before, 'stale ' + echo + ' reclaimed input while hidden');
        assert(!app._visible && !stage.page && !stage.isInteractive() && !display.visible &&
            !display.grabbing && !display.rects.length, 'stale ' + echo + ' restored a hidden app');
        // A genuine return must still work without tapping the tile again.
        display.front(false);
        app.emit('changeVisibility', {visible:true});
        display.front(true);
        assert(stage.isInteractive() && app._visible, 'genuine manager return lost controller');
        app.emit('changeVisibility', {visible:false});
        h.rhmi.openEntryState = () => h.enter(HOME);
        await app._onEntryPointExecute('mayak');
        assert(app._visible && stage.page === 'trip', 'tile launch must clear hidden state');
    } finally { stage.close(); h.close(); }
}

(async () => {
    for (const hidden of [false, 0, '0', 'false']) {
        for (const echo of ['stack','page']) {
            try {
                await check(hidden, echo);
                console.log('PASS', JSON.stringify(hidden), echo);
            } catch (e) {
                console.error('FAIL', JSON.stringify(hidden), echo, e.message);
                process.exitCode = 1;
            }
        }
    }
})().catch(err => { console.error(err); process.exitCode = 1; });
