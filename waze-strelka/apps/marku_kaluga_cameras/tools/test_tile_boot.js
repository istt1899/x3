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
        assert(app._visible && app._shownPage === 'trip' && h.byName.atlasStatus13.visible);
        await new Promise(resolve=>setTimeout(resolve,480));
        assert(h.byName.atlasSection13.visible,'fallback after a missing renderer');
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

// Keep these concurrent so each scenario runs with the production timeouts.
async function stalled(stage) {
    const h = create(), app = h.app, rhmi = h.rhmi;
    delete app._render;
    delete app._renderLogs;
    app._atlasStage.driver = {available: () => false};
    app.getAppId = () => h.manifest.id;
    app._profiles.start = app._gpsBridge.start = app._speedBridge.start = () => {};
    app._navigationBridge.start = app._holdBridge.start = app._gongPlayer.probe = () => {};
    app._setupLanguage = () => {};
    app.appDescription = require('../' + h.manifest.tree + '/rhmiData/application.json');
    const tile = app.appDescription.application.entryPoints[0];
    const late = stage === 'late-rhmi', hidden = stage === 'hidden', wake = stage === 'wake';
    app.startReason = late || wake ? 'BACKGROUND' : 'ENTRY_POINT';
    const calls = [];
    let release, writes = 0, firstOpen;
    const pending = new Promise(resolve => { release = resolve; });
    const step = name => {
        calls.push(name);
        return stage === name || (hidden && name === 'open') ? pending : Promise.resolve();
    };
    Object.keys(h.byName).forEach(name => {
        const widget = h.byName[name];
        ['setValue','setProperty','setEnabled','setVisible','updateResources'].forEach(method => {
            const original = widget[method];
            if (original) widget[method] = function() { writes++; return original.apply(this, arguments); };
        });
    });
    app.getEntryPoints = () => [{
        getDescription: () => tile, init: () => step('init'), setAvailability: () => step('available')
    }];
    rhmi.mapEntryState = () => step('map');
    app.initialized = () => step('ready');
    const enter = rhmi.openState;
    rhmi.openState = name => {
        if (firstOpen === undefined) firstOpen = writes;
        return enter(name);
    };
    rhmi.openEntryState = () => {
        firstOpen = writes;
        if (stage === 'open' || hidden) return step('open');
        return enter(HOME);
    };
    try {
        if (late) app.rhmiApplication = null;
        const booting = app._appInitialized();
        await tick();
        if (hidden) app.emit('changeVisibility', {visible:false});
        if (wake) app.emit('changeVisibility', {visible:true,reason:'ENTRY_POINT'});
        if (late) {
            app.emit('entryPointExecute', tile.uuid);
            app.rhmiApplication = rhmi;
        }
        await new Promise(resolve => setTimeout(resolve, 2450));
        assert(calls.includes('ready') && !app._screenStarting, stage + ' blocked startup');
        assert.strictEqual(firstOpen, 0, stage + ' widget traffic preceded OPEN');
        assert.deepStrictEqual(rhmi.opened, hidden ? [] : [HOME], stage);
        release();
        await booting;
        await tick();
        assert.deepStrictEqual(rhmi.opened, hidden ? [] : [HOME], 'late reply ' + stage);
        if (!hidden) {
            assert(writes > 0 && h.byName.atlasSection13.visible);
            await app._atlasAction('tripCamera');
            assert.strictEqual(app._shownPage, 'cameraDetail');
        }
        console.log('PASS bounded startup', stage);
    } finally { release(); app._atlasStage.close(); h.close(); }
}

(async () => {
    await Promise.all(['init','map','available','ready','open','hidden','late-rhmi','wake'].map(stalled));
    for (const mode of ['no-uuid','early','cancel','late-screen','mapping-error']) {
        try { await boot(mode); console.log('PASS tile startup', mode); }
        catch (err) { console.error(mode, err); process.exitCode = 1; }
    }
})().catch(err => { console.error(err); process.exitCode = 1; });
