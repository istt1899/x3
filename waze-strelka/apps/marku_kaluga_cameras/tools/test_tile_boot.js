// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const {create} = require('./ui_harness');
const HOME = 'ST_OnlineApps_StrelkaTrip';
const tick = () => new Promise(resolve => setImmediate(resolve));

async function boot(mode) {
    const h = create(), app = h.app, rhmi = h.rhmi;
    const desc = require('../' + h.manifest.tree + '/rhmiData/application.json');
    const tile = desc.application.entryPoints[0];
    const events = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    app._atlasStage.driver = {available: () => false};
    app.getAppId = () => h.manifest.id;
    app.startReason = ['no-uuid','mapping-error'].includes(mode) ? 'ENTRY_POINT' : 'BACKGROUND';
    app._profiles.start = app._gpsBridge.start = app._speedBridge.start = () => {};
    app._navigationBridge.start = app._holdBridge.start = app._gongPlayer.probe = () => {};
    app._setupLanguage = () => {};
    app._cameras.link = 'down';
    app.appDescription = desc;
    app.getEntryPoints = () => [{
        getDescription: () => tile,
        init: () => gate,
        entryPoint: {setText: () => events.push('text'), setIcon: () => events.push('icon')},
        setAvailability: value => events.push(value)
    }];
    rhmi.mapEntryState = (id, state) => {
        assert.strictEqual(id, tile.uuid);
        assert.strictEqual(state, h.byName[HOME]);
        events.push('mapped');
        if (mode === 'mapping-error') throw new Error('mapping unavailable');
    };
    app.initialized = () => events.push('ready');
    rhmi.openEntryState = id => {
        assert.strictEqual(id, tile.uuid);
        events.push('open');
        return h.enter(HOME);
    };
    try {
        if (mode === 'late-screen') app.rhmiApplication = null;
        const starting = app._appInitialized();
        await tick();
        if (mode === 'early' || mode === 'cancel') {
            app.emit('entryPointExecute', tile.uuid);
            await tick();
            assert(!events.includes('open'), 'opened before mapping and initialized()');
            if (mode === 'cancel') app.emit('changeVisibility', {visible:false});
        }
        release();
        await starting;
        if (mode === 'late-screen') {
            app.rhmiApplication = rhmi;
            app.emit('entryPointExecute', tile.uuid);
        }
        await tick();
        if (mode === 'cancel') {
            assert(!app._visible && !h.current(), 'hidden startup must stay closed');
            app.emit('entryPointExecute', tile.uuid);
            await tick();
        }
        assert.deepStrictEqual(rhmi.opened, [HOME], 'one actual BMW home state');
        assert(events.indexOf('mapped') >= 0 && events.indexOf('ENABLED') > events.indexOf('mapped'));
        if (mode === 'mapping-error') assert(!events.includes('open'));
        assert(!events.includes('text') && !events.includes('icon'), 'manager owns public tile resources');
        assert(app._visible && app._shownPage === 'trip' && h.byName.atlasSection13.visible);
        await app._atlasAction('tripCamera');
        assert.strictEqual(app._shownPage, 'cameraDetail');
        await h.back();
        assert.strictEqual(h.current(), HOME);
        await app._atlasAction('atlasExit');
        assert(!app._visible);
        app.emit('entryPointExecute', tile.uuid);
        await tick();
        assert.strictEqual(h.current(), HOME);
    } finally { release(); app._atlasStage.close(); h.close(); }
}

(async () => {
    for (const mode of ['no-uuid','early','cancel','late-screen','mapping-error']) {
        try { await boot(mode); console.log('PASS tile startup', mode); }
        catch (err) { console.error(mode, err); process.exitCode = 1; }
    }
})();
