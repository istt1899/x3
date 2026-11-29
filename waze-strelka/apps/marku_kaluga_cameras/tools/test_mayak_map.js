// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { create } = require('./ui_harness.js');
const home = require('../src/atlas-home.js');
const stage = require('../src/atlas-stage.js');

function decodedFrame(png) {
    assert.strictEqual(png.readUInt32BE(16), 1600);
    assert.strictEqual(png.readUInt32BE(20), 520);
    assert.strictEqual(png.toString('ascii', 37, 41), 'IDAT');
    return zlib.inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
}

async function main() {
    const h = create();
    const { app, byName, rhmi } = h;
    const trip = 'ST_OnlineApps_StrelkaTrip';
    const map = 'ST_OnlineApps_MayakCameraMap';
    const frame = byName.atlasFrame13;
    const asset = path.join(__dirname, '..', h.manifest.tree, 'rhmiData/variantGroups/Common/images/atlas_entry.png');
    try {
        rhmi.flush = () => Promise.resolve();
        app._atlasStage.driver = {available: () => false};
        await app._setupRhmi();
        await app._prepareAtlasEntry();
        assert.strictEqual(frame.cells['0:Graphic'], 'atlas_entry.png');
        assert.strictEqual(frame.visible, true);
        const packaged = decodedFrame(fs.readFileSync(asset));
        const live = decodedFrame(stage.drawPng(canvas => stage.scene(canvas, 'trip', home.entryModel(), null, true)));
        assert(packaged.equals(live), 'startup pixels match the native renderer across zlib versions');
        await h.enter(trip);
        assert(app._atlasIntroTimer);
        assert.strictEqual(h.current(), trip);
        app._finishAtlasIntro();
        app._renderAtlas();
        assert.strictEqual(byName.atlasSection13.visible, true);

        h.setState({ atlasMap: { origin: {lat: 54.51, lon: 36.23} } });
        byName.atlasSection13.pick(home.railTargets('trip').findIndex(entry => entry.destination === 'geo'));
        assert.strictEqual(h.current(), map);
        assert.strictEqual(app._atlasStage.view.fix, null, 'RHMI fallback excludes live location');
        assert.strictEqual(app._atlasStage.view.selected, -1);
        byName.atlasKey18_0.press();
        assert.strictEqual(app._atlasStage.view.selected, 0);
        assert(app._atlasStage.view.lead.includes('Камера 01'));
        byName.atlasKey18_5.press();
        assert.strictEqual(app._atlasStage.view.zoom, 1);
        assert.strictEqual(h.commands.length, 0, 'local map interactions do not write shared navigation settings');
        await h.back();
        assert.strictEqual(h.current(), trip);
    } finally {
        app._finishAtlasIntro();
        app._atlasStage.close();
        h.close();
    }
    console.log('PASS Mayak: packaged startup pixel parity, RHMI left routing, offline map selection and zoom, unchanged shared preferences');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
