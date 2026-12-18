// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('./ui_harness.js');
const home = require('../src/atlas-home.js');

async function main() {
    const h = create();
    const { app, byName, rhmi } = h;
    const trip = 'ST_OnlineApps_StrelkaTrip';
    const map = 'ST_OnlineApps_MayakCameraMap';
    const frame = byName.atlasFrame13;
    const asset = path.join(__dirname, '..', h.manifest.tree, 'rhmiData/variantGroups/Common/images/atlas_entry.png');
    const resources = fs.mkdtempSync(path.join(os.tmpdir(), 'strelka-mayak-map-'));
    const handles = new Set();
    const bundle = {
        createResourceHandles(files) {
            files.forEach(file => handles.add(file));
            return Promise.resolve();
        },
        getResourceHandle(file) {
            return handles.has(file) ? {asset: file} : null;
        },
        destroyResourceHandles(files) {
            files.forEach(file => handles.delete(file));
            return Promise.resolve();
        }
    };
    const nextGraphic = async () => {
        while (app._tripImage.rendering) await app._tripImage.rendering;
        const mapFrame = byName.atlasFrame18;
        assert(mapFrame.visible, 'RHMI fallback displays the real camera map after upload');
        const bytes = fs.readFileSync(mapFrame.cells['0:Graphic'].asset);
        assert.strictEqual(bytes.toString('ascii', 1, 4), 'PNG');
        assert.strictEqual(bytes.readUInt32BE(16), 1600);
        assert.strictEqual(bytes.readUInt32BE(20), 240);
        return bytes;
    };
    try {
        rhmi.flush = () => Promise.resolve();
        app._atlasStage.driver = {available: () => false};
        await app._setupRhmi();
        assert(!fs.existsSync(asset), 'the release has no static sign-in screen with fake controls');
        await h.enter(trip);
        assert.strictEqual(h.current(), trip);
        assert.strictEqual(frame.visible, false, 'an unrendered graphic cannot cover the controls');
        assert.strictEqual(byName.atlasSection13.visible, true);
        const configured = h.ui.containers['113'].components;
        assert.strictEqual(configured['7263'].properties.Visible.value, 0);
        assert.strictEqual(configured['22260'].properties.Visible.value, 0, 'the selector is hidden before the first live frame');
        assert.strictEqual(configured['7264'].properties.Visible.value, 1);
        app._atlasResources = resources;
        rhmi.getResourceBundle = () => bundle;

        h.setState({ atlasMap: { origin: {lat: 54.51, lon: 36.23} } });
        byName.atlasSection13.pick(home.railTargets('trip').findIndex(entry => entry.destination === 'geo'));
        assert.strictEqual(h.current(), map);
        assert.strictEqual(app._atlasStage.view.fix, null, 'RHMI fallback excludes live location');
        assert.strictEqual(app._atlasStage.view.selected, -1);
        const initialMap = await nextGraphic();
        byName.atlasKey18_0.press();
        assert.strictEqual(app._atlasStage.view.selected, 0);
        assert(app._atlasStage.view.lead.includes('Камера 01'));
        byName.atlasKey18_5.press();
        assert.strictEqual(app._atlasStage.view.zoom, 1);
        assert(!(await nextGraphic()).equals(initialMap), 'selection and zoom redraw the actual map');
        assert.strictEqual(h.commands.length, 0, 'local map interactions do not write shared navigation settings');
        await h.back();
        assert.strictEqual(h.current(), trip);
    } finally {
        app._atlasStage.close();
        h.close();
        if (app._tripImage.rendering) await app._tripImage.rendering;
        fs.readdirSync(resources).forEach(file => fs.unlinkSync(path.join(resources, file)));
        fs.rmdirSync(resources);
    }
    console.log('PASS Mayak: first-entry RHMI left routing, offline map selection and zoom, unchanged shared preferences');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
