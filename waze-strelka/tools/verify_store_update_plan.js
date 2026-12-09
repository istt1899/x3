// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

// Exercise the upstream MGU Updater against an in-memory ID7 installation.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const APP = 'marku_kaluga_cameras';
const SERVICE = 'marku-kaluga-cameras';
const MAPS = 'robertn_waze_cluster';
const MAP_SERVICE = 'waze-on-cluster';
const RENDERER = 'cluster-render';
const DEPLOY = 'mgu-deploy';
const ORIGINAL_IDS = [MAPS, MAP_SERVICE, RENDERER];
const STRELKA_IDS = [APP, SERVICE];

function loadUpdater(root) {
    const dir = [root, path.join(root, 'js'), path.join(root, 'native', 'mgu-updater', 'js')]
        .map(candidate => path.resolve(candidate))
        .find(candidate => fs.existsSync(path.join(candidate, 'updater.js')) &&
            fs.existsSync(path.join(candidate, 'catalog.js')));
    assert(dir, 'Expected the upstream mgu-updater source directory in --updater-root');
    const deployFile = path.resolve(dir, '../../../deploy/component.json');
    const deploy = fs.existsSync(deployFile) ? JSON.parse(fs.readFileSync(deployFile, 'utf8')) : null;
    return {
        Updater: require(path.join(dir, 'updater.js')).Updater,
        catalog: require(path.join(dir, 'catalog.js')),
        deployVersion: deploy && deploy.id === DEPLOY ? deploy.version : null
    };
}

function readCatalog(file, catalog) {
    const text = fs.readFileSync(file, 'utf8');
    const raw = JSON.parse(text);
    const parsed = catalog.parse(text);
    return {
        headers: Object.assign({}, raw, { components: null }),
        raw: new Map(raw.components.map(entry => [entry.id, entry])),
        entries: new Map(parsed.components.map(entry => [entry.id, entry]))
    };
}

function checkCatalogChanges(previous, candidate) {
    assert.deepStrictEqual(candidate.headers, previous.headers, 'Shared catalog metadata changed');
    const ids = new Set([...previous.raw.keys(), ...candidate.raw.keys()]);
    ids.forEach(id => {
        if (STRELKA_IDS.indexOf(id) === -1) {
            assert.deepStrictEqual(candidate.raw.get(id), previous.raw.get(id), 'Unrelated shared entry changed: ' + id);
        }
    });
    [previous, candidate].forEach(release => {
        assert(release.entries.has(APP) && release.entries.has(SERVICE), 'Shared catalog lacks a Strelka component');
    });
    assert.strictEqual(candidate.entries.get(APP).kind, 'app', 'Strelka app must be an app');
    assert.strictEqual(candidate.entries.get(APP).build, 'unit', 'Strelka app must be built on the unit');
    assert.strictEqual(candidate.entries.get(SERVICE).kind, 'tool', 'Strelka service must be a tool');
}

function minimumDeployVersion(original, catalog) {
    const floors = ORIGINAL_IDS.map(id => original.get(id).requires[DEPLOY]).filter(Boolean);
    assert(floors.length, 'Official Maps package set has no deploy-tool floor');
    const minimum = floors.reduce((highest, floor) => catalog.compareVersions(floor, highest) > 0 ? floor : highest);
    const current = original.get(DEPLOY);
    assert(!current || catalog.compareVersions(current.version, minimum) >= 0,
        'Official catalog deploy-tool version is below the Maps dependency floor');
    return minimum;
}

function simulatedUpdater(Updater, candidate, original, installed, sourceOrder) {
    const def = {
        x3: { id: 'x3', type: 'github', repo: 'istt1899/x3' },
        original: { id: 'original', type: 'github', repo: 'robertnisipeanu/idrive-apps' }
    };
    const source = (id, entries) => ({ def: def[id], components: Array.from(entries.values()), reader: { network: true } });
    const updater = Object.create(Updater.prototype);
    Object.assign(updater, {
        conf: { deploy_tool: DEPLOY, store_app: 'robertn_mgu_store' },
        stored: sourceOrder.map(id => def[id]),
        usb: [],
        src: new Map([['x3', source('x3', candidate)], ['original', source('original', original)]]),
        aliases: {},
        origins: {},
        unit: { hmi: 'ID7' },
        providers: {},
        installedOf(id) { return installed.get(id); },
        unlisted() { return []; }
    });
    installed.forEach((entry, id) => {
        if (STRELKA_IDS.indexOf(id) !== -1) updater.origins[id] = { source: 'x3' };
        else if (original.has(id)) updater.origins[id] = { source: 'original' };
    });
    return updater;
}

function verifyStoreUpdatePlan(options) {
    const upstream = loadUpdater(options.updaterRoot);
    const { Updater, catalog } = upstream;
    const previous = readCatalog(options.previousCatalog, catalog);
    const candidate = readCatalog(options.candidateCatalog, catalog);
    const original = readCatalog(options.originalCatalog, catalog).entries;
    checkCatalogChanges(previous, candidate);
    STRELKA_IDS.forEach(id => {
        const old = previous.entries.get(id);
        const next = candidate.entries.get(id);
        if (catalog.compareVersions(next.version, old.version) <= 0) {
            assert.deepStrictEqual(candidate.raw.get(id), previous.raw.get(id),
                'Changed Strelka entry must increase its version: ' + id);
        }
    });
    const changedApp = candidate.entries.get(APP).version !== previous.entries.get(APP).version;

    const officialKinds = ['app', 'tool', 'tool'];
    ORIGINAL_IDS.forEach((id, i) => {
        assert(original.has(id), 'Original catalog lacks ' + id);
        assert.strictEqual(original.get(id).kind, officialKinds[i], 'Unexpected original component kind: ' + id);
    });
    assert(original.get(MAPS).requires[MAP_SERVICE] && original.get(MAP_SERVICE).requires[RENDERER],
        'Official Maps dependency chain changed');
    const deployFloor = minimumDeployVersion(original, catalog);
    const deployVersions = new Set([deployFloor]);
    const officialDeploy = original.get(DEPLOY);
    [upstream.deployVersion, officialDeploy && officialDeploy.version].filter(Boolean).forEach(version => {
        if (catalog.compareVersions(version, deployFloor) >= 0) deployVersions.add(version);
    });
    const plans = [];
    for (const deployVersion of deployVersions) {
        const originalInstalled = new Map(ORIGINAL_IDS.map(id => [id, original.get(id)]));
        originalInstalled.set(DEPLOY, { id: DEPLOY, kind: 'tool', version: deployVersion });
        for (const sourceOrder of [['x3', 'original'], ['original', 'x3']]) {
            for (const upgrade of [true, false]) {
                const installed = new Map(originalInstalled);
                if (upgrade) STRELKA_IDS.forEach(id => installed.set(id, previous.entries.get(id)));
                const updater = simulatedUpdater(Updater, candidate.entries, original, installed, sourceOrder);
                const rows = updater.resolved();
                const states = new Map(catalog.plan(Array.from(rows.values()), Array.from(installed.values()))
                    .map(row => [row.id, row.status]));
                ORIGINAL_IDS.forEach(id => {
                    const row = rows.get(id);
                    assert(row && row.source === 'original' && states.get(id) === 'installed' &&
                        row.entry.version === original.get(id).version,
                        'Original installation would lose its own Store entry: ' + id);
                });
                const app = rows.get(APP);
                const service = rows.get(SERVICE);
                assert(app && service && app.source === 'x3' && service.source === 'x3', 'Strelka must resolve to x3');
                [app, service].forEach(row => {
                    const entry = row.entry;
                    assert(!entry.blocked && !entry.unlisted && !updater.incompatible(entry) &&
                        (entry.mguNeeds || []).every(capability => updater.providerIds(capability).length),
                        'Strelka package cannot be requested on ID7: ' + entry.id);
                });
                const expectedStatus = upgrade ? (changedApp ? 'update' : 'installed') : 'available';
                assert.strictEqual(states.get(APP), expectedStatus, 'Wrong Store status for Strelka');

                const serviceFloor = app.entry.requires[SERVICE];
                assert(serviceFloor, 'Strelka app does not declare its service dependency');
                assert(catalog.compareVersions(service.entry.version, serviceFloor) >= 0,
                    'Candidate Strelka service is older than the app requires');
                const needService = !upgrade || catalog.compareVersions(installed.get(SERVICE).version, serviceFloor) < 0;
                const serviceStep = { id: SERVICE, source: 'x3' };
                const expected = (needService ? [serviceStep] : []).concat([{ id: APP, source: 'x3' }]);
                const appPlan = updater.installPlan(app, []);
                assert.deepStrictEqual(appPlan, expected, 'Unexpected Strelka app plan');
                assert.deepStrictEqual(updater.installPlan(service, []), [serviceStep], 'Unexpected Strelka service plan');
                assert.deepStrictEqual(updater.installPlan(rows.get(MAPS), []), [{ id: MAPS, source: 'original' }],
                    'Original Maps install plan would change its already-installed dependencies');
                plans.push({ scenario: expectedStatus, sourceOrder, deployVersion, appPlan });
            }
        }
    }
    const originalVersions = {};
    ORIGINAL_IDS.forEach(id => { originalVersions[id] = original.get(id).version; });
    return { previous: previous.entries.get(APP).version, candidate: candidate.entries.get(APP).version,
        original: originalVersions, plans };
}

function main(argv) {
    const names = new Map([['--previous-catalog', 'previousCatalog'], ['--candidate-catalog', 'candidateCatalog'],
        ['--original-catalog', 'originalCatalog'], ['--updater-root', 'updaterRoot']]);
    const options = {};
    for (let i = 0; i < argv.length; i += 2) {
        const field = names.get(argv[i]);
        assert(field && argv[i + 1] && !argv[i + 1].startsWith('--') && !options[field],
            'Expected --previous-catalog FILE --candidate-catalog FILE --original-catalog FILE --updater-root DIR');
        options[field] = argv[i + 1];
    }
    assert.strictEqual(Object.keys(options).length, names.size, 'All four Store plan inputs are required');
    console.log(JSON.stringify(verifyStoreUpdatePlan(options), null, 2));
}

if (require.main === module) {
    try {
        main(process.argv.slice(2));
    } catch (error) {
        console.error('Store update plan: ' + error.message);
        process.exitCode = 1;
    }
}

module.exports = { verifyStoreUpdatePlan };
