// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const assert=require('assert');
const {BmwParkingBridge,PARK_ONLY,PARK_UNKNOWN}=require('../src/bmw_parking_bridge');
const {defaultLayouts}=require('../../../native/marku-kaluga-cameras/files/card-layout');
const {create}=require('./ui_harness');

async function gearSignals() {
    const listeners=new Map();
    let availability, closed=0;
    const proxy={
        init(){},
        _someIpProxy:{
            subscribeToAvailability(fn){availability=fn;},
            isAvailable(){return true;},
            shutdown(){closed++;}
        },
        statusGearboxDrive:{subscribe(fn){listeners.set('statusGearboxDrive',fn);}},
        DataPowerTrain2:{subscribe(fn){listeners.set('DataPowerTrain2',fn);}}
    };
    const bridge=new BmwParkingBridge({buildTypedProxy(iface,instance){
        assert.strictEqual(iface,'de.bmw.infrastructure.VehicleInformation');
        assert.strictEqual(instance,'1');
        return proxy;
    }});
    assert.strictEqual(bridge.reason(),PARK_UNKNOWN);
    bridge.start();
    await bridge.session.ready;
    assert.strictEqual(bridge.reason(),PARK_UNKNOWN,'availability is not selector evidence');
    const actual=raw=>listeners.get('statusGearboxDrive')({statusActualStageDrive:raw});
    const powertrain=raw=>listeners.get('DataPowerTrain2')({statusGearSelectionDrive:raw});
    actual(1);
    assert.strictEqual(bridge.reason(),'');
    powertrain(1);
    assert.strictEqual(bridge.reason(),PARK_ONLY,'secondary N differs from primary P');
    powertrain('NP');
    assert.strictEqual(bridge.reason(),PARK_UNKNOWN);
    powertrain(3);
    assert.strictEqual(bridge.reason(),'');
    actual(3);
    assert.strictEqual(bridge.reason(),PARK_ONLY,'primary N differs from secondary P');
    actual('P');
    assert.strictEqual(bridge.reason(),'');
    availability(false);
    actual('P');
    assert.strictEqual(bridge.reason(),PARK_UNKNOWN);
    availability(1);
    assert.strictEqual(bridge.reason(),PARK_UNKNOWN,'reconnect cannot reuse previously confirmed P');
    actual('D');
    assert.strictEqual(bridge.reason(),PARK_ONLY);
    bridge.stop();
    actual('P');
    await bridge.cleanup;
    assert.strictEqual(bridge.reason(),PARK_UNKNOWN);
    assert.strictEqual(closed,1);

    delete proxy._someIpProxy;
    listeners.clear();
    bridge.start();
    await bridge.session.ready;
    assert.strictEqual(bridge.reason(),PARK_UNKNOWN);
    assert.strictEqual(listeners.size,0,'selector cannot be trusted without availability monitoring');
    bridge.stop();
    await bridge.cleanup;
}

async function editor() {
    const h=create({parked:null}), app=h.app, stage=app._atlasStage;
    const allowed={allowed:true};
    const state={enabled:true,outputs:{hud:true,cluster:true},cardLayout:defaultLayouts(),
        capabilities:{layoutPreview:true,outputs:true},actions:{displayTest:allowed,cardLayout:allowed},
        storage:{persistent:true}};
    const act=name=>{delete app._lastPress[name];return app._atlasAction(name);};
    const button=name=>stage.view.buttons.find(b=>b.command===name);
    const starts=()=>h.commands.filter(m=>m.cmd==='layout-preview-start');
    const targetCount=()=>h.commands.filter(m=>m.cmd==='card-layout').length;
    try {
        await app._setupRhmi();
        h.setState(state);
        await h.enter(h.ui.containers[113].name);
        assert.strictEqual(starts().length,0);
        h.setParking(false);
        act('tripCamera');
        act('atlasCameraOpen');
        assert.strictEqual(stage.view.parkingReason,PARK_ONLY);
        assert.strictEqual(starts().length,0,'stationary D cannot start preview');
        act('atlasPreviewHud');
        assert.strictEqual(stage.page,'calibration');
        assert.strictEqual(button('atlasEdit:cameraCardX').enabled,false);
        assert.strictEqual(stage.view.feedback,PARK_ONLY);
        act('atlasValue:cameraCardX:100');
        assert.strictEqual(targetCount(),0);
        const opened=h.rhmi.opened.length;
        h.setParking(true);
        assert.strictEqual(starts().length,1,'shifting to P starts preview immediately');
        assert(button('atlasEdit:cameraCardX').enabled);
        const first=starts()[0];
        assert.strictEqual(h.rhmi.opened.length,opened);
        state.layoutPreview={session:first.session,revision:0,scalePct:null};
        h.setState(state);
        act('atlasValue:cameraCardX:111');
        assert.deepStrictEqual(h.commands.filter(m=>m.cmd==='card-layout').map(m=>[m.target,m.x]),[['hud',555]]);
        act('atlasCalibrationTarget');
        assert.strictEqual(app._cameraCardTarget,'map');
        assert.strictEqual(h.rhmi.opened.length,opened);
        assert.strictEqual(starts().length,1,'changing output does not restart preview');

        stage.nudgeSlider(button('atlasEdit:cameraCardX'),1);
        assert(stage.nudge,'the iDrive nudge is queued');
        h.setParking(false);
        act('atlasValue:cameraCardX:112');
        await new Promise(resolve=>setTimeout(resolve,200));
        assert.strictEqual(targetCount(),1,'queued and late input cannot edit after leaving P');
        assert(h.commands.some(m=>m.cmd==='layout-preview-cancel'&&m.session===first.session));
        assert.strictEqual(stage.view.feedback,PARK_ONLY);
        assert.strictEqual(h.rhmi.opened.length,opened);
        h.setParking(null);
        assert.strictEqual(stage.view.feedback,PARK_UNKNOWN);
        h.setParking(true);
        assert.strictEqual(starts().length,2);
        assert.notStrictEqual(starts()[1].session,first.session);
        assert.strictEqual(stage.page,'calibration');
        state.alert={id:'road-warning',roadConfirmed:true};
        h.setState(state);
        assert(h.commands.some(m=>m.cmd==='layout-preview-cancel'&&m.session===starts()[1].session));
        act('cameraCardSave');
        assert.strictEqual(stage.page,'cameraDetail');
        assert.strictEqual(starts().length,2,'a road warning takes priority over preview');
        await h.back();
        await h.back();
        assert.strictEqual(stage.page,'trip');
    } finally {stage.close();h.close();}
}

(async()=>{
    await gearSignals();
    await editor();
    console.log('PASS physical P gating, automatic preview, debounce cancellation and return paths');
})().catch(err=>{console.error(err.stack);process.exitCode=1;});
