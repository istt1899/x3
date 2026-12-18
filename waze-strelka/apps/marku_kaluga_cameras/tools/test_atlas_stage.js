// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const EventEmitter = require('events');
const atlas = require('../src/atlas-home.js');
const {Stage, targets, width, height, contentLeft} = require('../src/atlas-stage.js');
const {create} = require('./ui_harness.js');
const kit='../'+require('../mgu-app.json').tree+'/javascript/atlas-kit/';
const {Canvas}=require(kit+'canvas');
const {play}=require(kit+'record');

class Display extends EventEmitter {
    static available() { return true; }
    constructor() {
        super();
        this.screen = {w:1920,h:720};
        this.info = {touch:true,controller:true,frontGate:true};
        this.native = this.touch = true;
        this.frames = 0;
    }
    connect() { this.ready = true; this.emit('ready'); }
    place(rect) { this.rect = rect; }
    show(on) { this.visible = on; }
    claim(rects) { this.rects = rects; }
    grab(on) { this.grabbing = on; }
    frame(recorder) { assert(recorder.words().length > 50); this.frameSent=recorder; this.frames++; }
    front(on,onScreen=on) { this.onScreen=onScreen; this.emit('state',{front:on,onScreen}); }
    knob(counter,button,tilt) {
        this.emit('ccu',{frontRotaryEncoderOperation:counter,frontRotaryEncoderPushButton:button,frontRotaryEncoderDeflection:tilt||0});
    }
    point(phase,x,y) { this.emit('touch',phase,x*this.screen.w/width,y*this.screen.h/height); }
    tap(item) { this.point(1,item.x+8,item.y+8); this.point(3,item.x+8,item.y+8); }
    resize(w,h) { this.screen={w,h}; this.emit('ready',this.screen); }
    close() { this.ready = false; }
}

// Replay the exact command buffer sent to the compositor. A full PLACE with a
// 1600x520 drawing inside it must also fail this check.
function verifyEdges(display) {
    const {w,h}=display.screen;
    assert.deepStrictEqual(display.rect,{x:0,y:0,w,h,scale:1,ox:0,oy:0});
    assert.deepStrictEqual(display.rects,[{x:0,y:0,w,h}]);
    assert.deepStrictEqual([display.frameSent.w,display.frameSent.h],[w,h]);
    const canvas=new Canvas(w,h);
    play(display.frameSent.words(),canvas);
    for(const [x,y] of [[0,0],[w-1,0],[0,h-1],[w-1,h-1],[Math.floor(w*.7),h-1]]){
        assert.strictEqual(canvas.d[4*(y*w+x)+3],255,'unpainted edge at '+[x,y]+' on '+[w,h]);
    }
}
const HOME='ST_OnlineApps_StrelkaTrip';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const sectionRow=destination=>atlas.railTargets('trip').findIndex(item=>item.destination===destination);
function slot(h,command) {
    const app=h.app, prefix='atlasKey'+app._atlasSurface+'_';
    const key=Object.keys(app._atlasKeys).find(name=>name.startsWith(prefix)&&app._atlasKeys[name]&&app._atlasKeys[name].command===command);
    assert(key,'missing '+command+' on '+app._shownPage);
    return h.byName[key];
}
function press(h,command) {
    const component=slot(h,command);
    assert(component.visible && component.enabled,command+' should accept input');
    delete h.app._lastPress[component.desc.name];
    delete h.app._lastPress[command];
    component.press();
    return component;
}
async function lateRenderer() {
    let online=false;
    class LateDisplay extends Display {
        static available() { return online; }
    }
    const stage=new Stage(null,()=>{},()=>{},LateDisplay);
    try {
        stage.set('trip',atlas.entryModel(),'loading');
        assert.strictEqual(stage.gpu,null,'RHMI keeps the entry visible while renderd starts');
        online=true;
        await new Promise(resolve=>setTimeout(resolve,275));
        assert(stage.owns(),'late renderer attaches without GPS or service events');
        verifyEdges(stage.gpu);
    } finally { stage.close(); }
}
async function stalledRenderer() {
    let handshakes=0;
    class StallingDisplay extends Display {
        connect() { handshakes++; super.connect(); }
        frame(recorder) { super.frame(recorder); this.waiting=true; }
        acknowledge() { this.waiting=false; this.emit('tick'); }
    }
    const h=create(), app=h.app, stage=app._atlasStage;
    const waitForFallback=()=>new Promise(resolve=>setTimeout(resolve,1650));
    stage.driver=StallingDisplay;
    try {
        await app._setupRhmi();
        await h.enter(HOME);
        const initial=stage.gpu;
        initial.acknowledge(); // PLACE and SHOW can send TICK before a frame is drawn.
        assert(!slot(h,'tripMaps').visible && !stage.isInteractive(),'single status during cold negotiation');
        await new Promise(resolve=>setTimeout(resolve,370));
        assert(!slot(h,'tripMaps').visible,'no fallback flash after the old 320 ms cutoff');
        await new Promise(resolve=>setTimeout(resolve,950));
        assert(slot(h,'tripMaps').visible,'TICK without the on-screen state preserves native controls');
        await new Promise(resolve=>setTimeout(resolve,300));
        assert.strictEqual(initial.visible,false,'a renderer that never shows the page must yield to RHMI');
        assert.deepStrictEqual(initial.rects,[]);
        assert.strictEqual(initial.ready,false);
        assert(!stage.isInteractive() && slot(h,'tripMaps').visible);

        app._setVisible(false);
        await h.enter(HOME);
        const display=stage.gpu;
        assert.notStrictEqual(display,initial);
        display.acknowledge();
        display.front(true);
        assert(stage.isInteractive());
        stage.present();
        assert(display.waiting);
        await waitForFallback();
        assert.strictEqual(display.visible,false,'a stalled frame must release fullscreen and input');
        assert.deepStrictEqual(display.rects,[]);
        assert.strictEqual(display.grabbing,false);
        assert.strictEqual(display.ready,false);
        display.front(true); // A queued state from the abandoned socket cannot take input.
        display.acknowledge();
        assert(!stage.isInteractive());

        press(h,'tripMaps');
        await tick();
        assert.strictEqual(app._shownPage,'main','controls work immediately in the native fallback');
        assert.strictEqual(handshakes,2,'changing pages does not retry the failed renderer');
        press(h,'atlasBack');
        await tick();
        assert.strictEqual(app._shownPage,'trip');
        assert.strictEqual(handshakes,3,'Back can recover graphics inside the same visit');
        const recovered=stage.gpu;
        display.front(true);
        assert(!stage.isInteractive(),'a retired renderer cannot take the input');
        recovered.acknowledge();
        recovered.front(true);
        assert(stage.isInteractive());
        assert(!slot(h,'tripMaps').visible,'the recovered graphical home owns input');

    } finally {
        stage.close();
        h.close();
    }
}

async function startupEntry() {
    const h=create(), app=h.app, stage=app._atlasStage;
    const frame=h.byName.atlasFrame13, selector=h.byName.atlasSection13, status=h.byName.atlasStatus13;
    let online=false, acknowledge, flushes=0;
    class LateDisplay extends Display {
        static available() { return online; }
    }
    stage.driver=LateDisplay;
    h.rhmi.flush=()=>{flushes++;return Promise.resolve();};
    h.rhmi.openEntryState=()=>new Promise(resolve=>{acknowledge=resolve;});
    try {
        await app._setupRhmi();
        const pending=app._onEntryPointExecute('mayak');
        assert.strictEqual(stage.page,'trip','the tile prepares home before OPEN is acknowledged');
        assert(!selector.visible && status.visible && !frame.visible,'do not flash the selector while the socket starts');
        await new Promise(resolve=>setTimeout(resolve,480));
        assert(selector.visible && status.visible && !frame.visible,'native home remains usable without the renderer');
        assert(!stage.gpu);
        slot(h,'tripMaps').emit('focus',{focus:true});
        assert.strictEqual(stage.focus.trip,'tripMaps');
        await tick();
        assert(acknowledge && flushes>0 && h.byName[HOME].resources>0,
            'native rows reach RHMI without an OPEN response, renderer or PNG');
        h.rhmi.emit('restoreHmi');
        assert(selector.visible && slot(h,'tripCamera').visible,'manager restore keeps home usable');
        h.byName[HOME].emit('visible',{visible:true});
        assert.strictEqual(stage.focus.trip,'tripMaps','the native echo preserves the current focus');

        online=true;
        await new Promise(resolve=>setTimeout(resolve,275));
        const display=stage.gpu;
        verifyEdges(display);
        display.emit('tick');
        assert(selector.visible && status.visible && !display.grabbing,
            'ready and tick leave the native controls active');
        display.front(true);
        assert(!selector.visible && !status.visible && !frame.visible,'confirmed fullscreen takes over');
        assert(display.visible && display.grabbing);
        assert.strictEqual(stage.focus.trip,'tripMaps','fullscreen keeps the native focus');

        display.front(false);
        press(h,'tripCamera');
        assert.strictEqual(app._shownPage,'cameraDetail','the native key works while OPEN is still pending');
        acknowledge();
        await pending;
        assert.strictEqual(app._shownPage,'cameraDetail','a completed OPEN cannot reset later navigation');
    } finally {
        stage.close();
        h.close();
    }
}

async function failedStartupEntry() {
    for (const open of [undefined, () => Promise.reject(new Error('OPEN failed'))]) {
        const h=create(), app=h.app, stage=app._atlasStage;
        stage.driver={available:()=>false};
        h.rhmi.openEntryState=open;
        try {
            await app._setupRhmi();
            const pending=app._onEntryPointExecute('mayak');
            assert(h.byName.atlasStatus13.visible);
            await new Promise(resolve=>setTimeout(resolve,480));
            assert(h.byName.atlasSection13.visible && slot(h,'tripCamera').enabled);
            await pending;
            assert.deepStrictEqual(h.rhmi.opened,[HOME],'the mapped home is opened by name after a failed OPEN');
            h.byName.atlasSection13.pick(sectionRow('diagnostics'));
            assert.strictEqual(app._shownPage,'diagnostics');
        } finally {
            stage.close();
            h.close();
        }
    }
}

async function foregroundStartup() {
    const h=create(), app=h.app, stage=app._atlasStage;
    stage.driver={available:()=>false};
    app.startReason='ENTRY_POINT';
    app.getAppId=()=>h.manifest.id;
    app._profiles.start=app._gpsBridge.start=app._speedBridge.start=()=>{};
    app._navigationBridge.start=app._holdBridge.start=app._gongPlayer.probe=()=>{};
    app._setupLanguage=app._registerEntryPoints=app.initialized=()=>Promise.resolve();
    try {
        await app._appInitialized();
        assert(stage.page==='trip' && slot(h,'tripCamera').visible,
            'a confirmed foreground start without a recorded tile UUID still prepares home');
        press(h,'tripCamera');
        assert.strictEqual(app._shownPage,'cameraDetail');
    } finally {
        stage.close();
        h.close();
    }
}

async function cancelledStartupEntry() {
    const h=create(), app=h.app;
    const stage=app._atlasStage;
    stage.driver={available:()=>false};
    let acknowledge;
    h.rhmi.openEntryState=()=>new Promise(resolve=>{acknowledge=resolve;});
    try {
        await app._setupRhmi();
        const pending=app._onEntryPointExecute('mayak');
        await tick();
        assert(acknowledge && stage.socketProbe,'the native OPEN and renderer discovery have started');
        app.emit('changeVisibility',{visible:false});
        app.emit('changeVisibility',{visible:true});
        h.byName[HOME].emit('visible',{visible:true});
        acknowledge();
        await pending;
        assert(!app._visible && !stage.page && !stage.socketProbe,
            'an old native OPEN cannot restore Mayak or probe the renderer over another BMW app');
        h.byName[HOME].emit('visible',{visible:true});
        assert(!app._visible,'late RHMI visibility after the OPEN acknowledgement is also ignored');

        h.rhmi.openEntryState=()=>Promise.resolve();
        await app._onEntryPointExecute('mayak');
        assert(app._visible && stage.page==='trip' && h.byName.atlasStatus13.visible,
            'explicit re-entry works without a native visibility event');
        app.emit('changeVisibility',{visible:false});
        h.byName[HOME].emit('visible',{visible:true});
        assert(!app._visible && !stage.page,
            'leaving after the OPEN response also invalidates a visibility event still in transit');
    } finally {
        stage.close();
        h.close();
    }
}
async function visibilityRecovery() {
    const h=create(), app=h.app, stage=app._atlasStage;
    const editor='ST_OnlineApps_WazeCluster_AtlasEditor';
    stage.driver=Display;
    try {
        await app._setupRhmi();
        await h.enter(HOME);
        const display=stage.gpu;
        display.front(true);
        assert(stage.isInteractive());

        app.emit('changeVisibility',{visible:false});
        assert(!app._visible && !stage.page && !display.grabbing,
            'leaving for a BMW overlay releases the display and input');
        display.front(false);
        app.emit('changeVisibility',{visible:true});
        assert.strictEqual(stage.page,'trip','app visibility restores the home page without a native state event');
        assert(slot(h,'tripCamera').visible,'RHMI responds until the compositor confirms Mayak');
        display.front(true);
        assert(stage.isInteractive());

        h.byName[HOME].emit('visible',{visible:false});
        h.rhmi.emit('applicationStackChanged',{OTHER_APP:1});
        display.front(false);
        h.rhmi.emit('applicationStackChanged',{ROOT_APP:1});
        assert.strictEqual(stage.page,'trip','app stack restores a native state that stopped being visible');
        press(h,'tripCamera');
        assert.strictEqual(app._shownPage,'cameraDetail','the restored native controls respond to input');

        await h.enter(editor);
        display.front(true);
        assert(stage.isInteractive());
        h.byName[editor].emit('visible',{visible:false});
        h.rhmi.emit('applicationStackChanged',{ROOT_APP:1});
        assert.strictEqual(stage.page,'main');
        assert.strictEqual(app._atlasSurface,'Edit1','returning to the app preserves the current editor');
        display.front(true);
        assert(!stage.isInteractive() && h.byName.atlasSectionEdit1.visible,
            'old compositor confirmation cannot take input from the restored editor fallback');
        display.front(false);
        display.front(true);
        assert(stage.isInteractive(),'fresh compositor confirmation restores fullscreen input');
    } finally {
        stage.close();
        h.close();
    }
}

async function foregroundFlapping() {
    const h=create(), app=h.app, stage=app._atlasStage;
    stage.driver=Display;
    const wait=()=>new Promise(resolve=>setTimeout(resolve,300));
    try {
        await app._setupRhmi();
        await h.enter(HOME);
        const display=stage.gpu;
        display.front(true);
        assert(stage.isInteractive());
        display.knob(0,0);
        display.knob(1,0);
        const selected=stage.focus.trip;

        display.front(false);
        assert(!display.grabbing && !display.visible);
        assert.deepStrictEqual(display.rects,[]);
        assert(slot(h,'tripCamera').visible);
        for(let i=0;i<4;i++){
            // Queued positive reports cannot steal input from the native UI.
            display.front(true);
            stage.present();
            assert(!stage.isInteractive() && !display.visible && slot(h,'tripCamera').visible);
            display.front(false);
        }
        await wait();
        assert(!display.visible,'Mayak stays hidden behind a different app');
        display.front(true,false);
        await wait();
        const restored=stage.gpu;
        assert.notStrictEqual(restored,display,'start a new session to avoid showing a cached old frame');
        display.front(true);
        assert(restored.visible && !restored.grabbing && slot(h,'tripCamera').visible,
            'only the new renderer can confirm its first frame, with RHMI still usable');
        restored.front(true);
        assert(stage.isInteractive() && !slot(h,'tripCamera').visible);
        assert.strictEqual(stage.focus.trip,selected,'the selected Mayak item survives');
        verifyEdges(restored);

        restored.front(true,false);
        assert(restored.visible && !restored.grabbing && !restored.rects.length && !stage.isInteractive(),
            'a covered layer stays submitted but releases all input while BMW is on top');
        app.emit('changeVisibility',{visible:false});
        await wait();
        assert.strictEqual(stage.gpu,restored,'a pending recovery cannot reconnect after the page closes');
        assert(!restored.visible && !restored.grabbing);
    } finally { stage.close(); h.close(); }
}

async function graphics() {
    const h=create(), app=h.app;
    app._atlasStage.driver=Display;
    try {
        await app._setupRhmi();
        await h.enter(HOME);
        const stage=app._atlasStage, display=stage.gpu, menu=atlas.menuTargets();
        const maps=menu.find(item=>item.destination==='main');
        verifyEdges(display);
        assert(!display.grabbing);
        display.tap(maps);
        assert.strictEqual(h.current(),HOME,'background touch discarded');
        display.front(true);
        assert.strictEqual(slot(h,'tripCamera').visible,false);
        slot(h,'tripCamera').press();
        assert.strictEqual(h.current(),HOME,'native duplicate events behind overlay are ignored');
        display.knob(65535,0);
        display.knob(0,0);
        assert.strictEqual(stage.focus.trip,'tripMaps','16-bit rotation wraps');
        display.knob(0,0,10);
        assert.strictEqual(stage.focus.trip,'atlasNav:trip','left tilt opens the section rail from home');
        display.knob(sectionRow('main'),0);
        assert.strictEqual(stage.focus.trip,'atlasNav:main');
        display.knob(sectionRow('main'),1);
        assert.strictEqual(h.current(),'ST_OnlineApps_WazeCluster');
        assert(display.grabbing && stage.front,'page switching retains the last compositor confirmation');
        assert(targets('main',stage.view).every(item=>item.command!=='atlasNative'));
        display.tap({x:298,y:0});
        assert.strictEqual(h.current(),'ST_OnlineApps_WazeCluster','blank space consumes the touch');
        const mapsSection=targets('main',stage.view).find(item=>item.command==='atlasNav:main');
        assert(mapsSection.selected);
        const goAbout=targets('main',stage.view).find(item=>item.command==='atlasNav:about');
        display.tap(goAbout);
        assert.strictEqual(app._shownPage,'about');
        await h.back();
        assert.strictEqual(app._shownPage,'main','quick jump retains the actual opener');
        const back=targets('main',stage.view).find(item=>item.command==='atlasBack');
        display.tap(back);
        assert.strictEqual(h.current(),HOME);
        display.front(true);
        display.point(1,menu[0].x+9,menu[0].y+9);
        display.point(3,menu[4].x+9,menu[4].y+9);
        assert.strictEqual(h.current(),HOME,'cross-row drag cancels');
        display.tap(menu[0]);
        assert.strictEqual(h.current(),'ST_OnlineApps_StrelkaCamera');
        await h.back();
        display.front(true);
        const before=display.frames;
        display.waiting=true;stage.present();stage.present();
        assert.strictEqual(display.frames,before);
        display.waiting=false;display.emit('tick');
        assert.strictEqual(display.frames,before+1,'congested updates coalesce');
        display.front(false);
        display.knob(0,0);display.knob(2,1);
        assert.strictEqual(h.current(),HOME);
        assert(slot(h,'tripCamera').visible);
        press(h,'tripCamera');
        assert.strictEqual(h.current(),'ST_OnlineApps_StrelkaCamera');
        app._setVisible(false);
        assert.strictEqual(display.visible,false);
        assert.strictEqual(stage.page,null);
        await h.enter(HOME);
        display.front(false);
        display.front(true);
        for(const [w,height] of [[1280,480],[1440,540],[1440,720],[1920,720]]){
            display.resize(w,height);
            assert(stage.owns() && !stage.isInteractive() && slot(h,'tripCamera').visible);
            display.front(false);
            display.front(true);
            assert(stage.isInteractive());
            delete app._lastPress[maps.command]; // independent drive cycles within a fast test
            verifyEdges(display);
            display.tap(maps);
            assert.strictEqual(app._shownPage,'main','touch from resized screen opens phone maps');
            verifyEdges(display);
            const next=targets(stage.page,stage.view).find(t=>t.command==='atlasBack');
            display.tap(next);
            assert.strictEqual(app._shownPage,'trip');
        }
        display.point(1,maps.x+8,maps.y+8);
        display.resize(1280,480);
        display.point(3,maps.x+8,maps.y+8);
        assert.strictEqual(app._shownPage,'trip','release after resize discards the old contact');
        display.resize(0,720);
        assert(!stage.owns() && !display.visible && !display.grabbing);
        assert.deepStrictEqual(display.rects,[]);
        assert(slot(h,'tripCamera').visible,'native controls recover on invalid dimensions');
        display.resize(1920,720);
        display.front(false);
        display.front(true);
        assert(stage.isInteractive() && display.grabbing && !slot(h,'tripCamera').visible);
        display.info.controller=false;
        assert.strictEqual(stage.owns(),false);
    } finally {app._atlasStage.close();h.close();}
}
async function continuousNavigation(order) {
    class PendingDisplay extends Display {
        constructor() { super(); this.releases = []; }
        frame(recorder) { super.frame(recorder); this.waiting = true; }
        acknowledge() { assert(this.waiting); this.waiting = false; this.emit('tick'); }
        show(on) { super.show(on); if (!on) this.releases.push('hide'); }
        claim(rects) { super.claim(rects); if (!rects.length) this.releases.push('unclaim'); }
        grab(on) { super.grab(on); if (!on) this.releases.push('ungrab'); }
        close() { super.close(); this.releases.push('close'); }
    }
    const h = create(), app = h.app, stage = app._atlasStage;
    stage.driver = PendingDisplay;
    let foregroundReleases = 0;
    app._profiles.foregroundReleased = () => { foregroundReleases++; };
    try {
        await app._setupRhmi();
        await h.enter(HOME, order);
        const display = stage.gpu;
        display.acknowledge();
        if (display.waiting) display.acknowledge();
        display.front(true);
        assert(stage.isInteractive());
        for (const [page, stem] of [['main', '1'], ['diagnostics', '4']]) {
            if (!display.waiting) stage.present();
            const frames = display.frames;
            const target = targets(stage.page, stage.view).find(item => item.command === 'atlasNav:' + page);
            display.releases.length = 0;
            display.tap(target);
            await tick();
            assert.strictEqual(app._shownPage, page);
            assert(stage.gpu === display, 'internal navigation keeps the compositor connection');
            assert.strictEqual(display.visible, true, 'the last complete frame remains displayed');
            assert.deepStrictEqual(display.releases, [], 'no hide, unclaim, ungrab or close');
            assert.strictEqual(h.byName['atlasSection' + stem].visible, false, 'native rows stay hidden');
            assert.strictEqual(display.frames, frames, 'queue only the newest page while a draw is pending');
            display.tap(targets(page, stage.view).find(item => item.command === 'atlasNav:trip'));
            assert.strictEqual(app._shownPage, page, 'touch coordinates are ignored until the new page is drawn');
            display.acknowledge();
            assert.strictEqual(display.frames, frames + 1, 'TICK sends the newest page');
            display.acknowledge();
            assert(stage.isInteractive());
        }
        await h.back();
        assert(stage.gpu === display, 'BMW Back keeps the graphic surface too');
        assert.strictEqual(foregroundReleases, 0, 'internal navigation keeps the map control open');
        app.emit('changeVisibility', {visible:false});
        assert.strictEqual(foregroundReleases, 1, 'background map check follows actual foreground loss');
        assert.strictEqual(display.visible, false);
        assert.strictEqual(display.grabbing, false);
        assert.strictEqual(stage.page, null, 'leaving Mayak actually releases its display');
    } finally { stage.close(); h.close(); }
}

async function native(order) {
    const h=create(),app=h.app;
    app._atlasStage.driver={available:()=>false};
    try {
        await app._setupRhmi();
        await h.enter(HOME,order);
        for(const id of Object.keys(h.ui.containers).filter(id=>Number(id)>=100)){
            const state=h.ui.containers[id];
            const components=Object.values(state.components);
            assert(components.length && components.every(c=>/^atlas(Title|Status|Frame|Key|Section|Range)/.test(c.name)),state.name);
            assert.strictEqual(components.filter(c=>/^atlasFrame/.test(c.name)).length,1,state.name);
        }
        const currentFrame=app._atlasSurface;
        h.rhmi.flush=()=>Promise.resolve();
        h.rhmi.openEntryState=()=>Promise.resolve(); // active tile: no repeated HMI visible signal
        await app._onEntryPointExecute('native-tile');
        assert.strictEqual(app._atlasSurface,currentFrame);
        assert.strictEqual(h.byName.atlasStatus13.visible,true,'status is visible before a PNG arrives');
        await app._openCameraPage('trip');
        assert.strictEqual(app._atlasRequested,null,'an intentional in-app Home reselect consumes the native confirmation');
        const cam=press(h,'tripCamera');
        h.rhmi.emit('userEvent',{eventType:'ACTION',sourceId:cam.id});
        assert.strictEqual(h.current(),'ST_OnlineApps_StrelkaCamera');
        const picker=h.byName['atlasSection'+app._atlasSurface];
        assert.strictEqual(picker.cells.SelectedItem,sectionRow('cameraDetail'));
        picker.pick(sectionRow('regions'));
        assert.strictEqual(app._shownPage,'regions');
        await h.back();assert.strictEqual(app._shownPage,'cameraDetail');
        press(h,'tripCameraDiagnostics');
        assert.strictEqual(app._shownPage,'diagnostics');
        await h.back();
        assert.strictEqual(h.current(),'ST_OnlineApps_StrelkaCamera','hardware Back retains the actual caller');
        await h.back();
        assert.strictEqual(h.current(),HOME);
        const state={enabled:true,capabilities:{alertPreferences:true,overspeedPreferences:true},
            overspeedPreferences:Object.assign({},require('../src/view_model').OVERSPEED_RECOMMENDED,{soundDistanceM:400})};
        h.setState(state);
        await app._openCameraPage('position');
        const left=slot(h,'cameraCardLeft'),right=slot(h,'cameraCardRight');
        left.emit('focus',{focus:true});
        assert.strictEqual(app._cameraFocusedArrow,'left');
        right.emit('focus',{focus:true});
        left.emit('focus',{focus:false});
        assert.strictEqual(app._cameraFocusedArrow,'right','late focus loss cannot cancel a newly focused direction');
        right.emit('focus',{focus:false});
        assert.strictEqual(app._cameraFocusedArrow,null,'losing arrow focus immediately stops position input');
        await h.back();
        await app._openCameraPage('overspeed');
        press(h,'atlasEdit:cameraSoundDistance');
        assert(h.current().endsWith('_AtlasEditor'));
        assert.strictEqual(app._atlasStage.view.edit.value,'400 м');
        h.byName['atlasSection'+app._atlasSurface].pick(sectionRow('about'));
        assert.strictEqual(app._shownPage,'about');
        await h.back();
        assert(h.current().endsWith('_AtlasEditor'),'a section shortcut preserves the actual editor caller');
        assert.strictEqual(app._atlasStage.view.edit.name,'cameraSoundDistance');
        const button=press(h,'atlasValue:cameraSoundDistance:0');
        h.rhmi.emit('userEvent',{eventType:'ACTION',sourceId:button.id});
        assert.strictEqual(h.commands.filter(command=>command.cmd==='overspeed-preferences').length,1);
        assert.strictEqual(h.commands[h.commands.length-1].soundDistanceM,100);
        h.reset();
        h.setState(Object.assign({},state,{overspeedPreferences:Object.assign({},state.overspeedPreferences,{soundDistanceM:100})}));
        await tick();
        const last=press(h,'atlasValue:cameraSoundDistance:12');
        assert(last.visible);
        assert.strictEqual(h.commands[h.commands.length-1].soundDistanceM,700);
        await h.back();
        assert.strictEqual(app._atlasStage.view.edit,null);
        assert.strictEqual(h.current(),'ST_OnlineApps_CameraOverspeed');
        assert(slot(h,'atlasEdit:cameraSoundDistance').visible);
        await h.back();
        assert.strictEqual(h.current(),HOME);
    } finally {app._atlasStage.close();h.close();}
}
function calibrationState() {
    const layout={x:500,y:820,scalePct:100,brightnessPct:70,opacityPct:70};
    const flags={limit:true,distance:true,types:true,direction:true,speed:true,status:true};
    return {enabled:true,actions:{cardLayout:{allowed:true},displayTest:{allowed:true}},capabilities:{cardComposition:true},
        cardLayout:{hud:layout,map:Object.assign({},layout)},outputs:{hud:true,cluster:true},
        cardComposition:{hud:flags,map:Object.assign({},flags)}};
}
async function slidersAndSections(){
    const h=create(),app=h.app;app._atlasStage.driver=Display;
    try {
        await app._setupRhmi();h.setState(calibrationState());
        await app._openCalibration('hud');
        const stage=app._atlasStage,display=stage.gpu;
        display.front(true);
        let all=targets(stage.page,stage.view);
        let bar=all.find(item=>item.source==='cameraCardScale');
        assert(bar&&bar.kind==='slider'&&bar.enabled);
        const rail=all.filter(item=>item.kind==='section');
        assert.strictEqual(rail.length,8);
        assert(rail.find(item=>item.destination==='cameras').selected);
        assert(all.filter(item=>item.kind!=='section').every(item=>item.x>=contentLeft));
        const start=bar.track.x+bar.track.w/3, top=bar.y+2;
        display.point(1,start,top);
        display.point(2,bar.track.x+bar.track.w,top);
        assert.strictEqual(stage.sliderPreview.step,bar.max,'thick touch area accepts a finger above the painted track');
        assert(!h.commands.some(cmd=>cmd.cmd==='card-layout'));
        display.resize(1280,480);
        assert.strictEqual(stage.sliderPreview,null,'old touch is cancelled when the display changes size');
        display.point(3,bar.track.x+bar.track.w,top);
        assert(!h.commands.some(cmd=>cmd.cmd==='card-layout'),'a finger released after a resize cannot commit the old drag');
        display.front(false);
        display.front(true);
        display.point(1,start,top); display.point(3,1600,top);
        const changes=h.commands.filter(cmd=>cmd.cmd==='card-layout');
        assert.strictEqual(changes.length,1);
        assert.strictEqual(changes[0].scalePct,150);
        h.reset();h.setState(calibrationState());
        display.tap(bar); // label opens the editor
        assert.strictEqual(stage.view.edit.name,'cameraCardScale');
        const selected=stage.selected(targets(stage.page,stage.view));
        assert.strictEqual(selected.kind,'slider');
        let before=h.commands.filter(c=>c.cmd==='card-layout').length;
        display.knob(5,0);display.knob(7,0);display.knob(8,0);display.knob(6,0);
        assert.strictEqual(stage.sliderPreview.step,selected.step+1,'relative frames accumulate before service reply');
        assert.strictEqual(h.commands.filter(c=>c.cmd==='card-layout').length,before);
        await new Promise(resolve=>setTimeout(resolve,125));
        assert.strictEqual(h.commands.filter(c=>c.cmd==='card-layout').length,before+1);
        assert.strictEqual(h.commands.filter(c=>c.cmd==='card-layout').slice(-1)[0].scalePct,105);
        assert.strictEqual(stage.selected(targets(stage.page,stage.view)).command,'atlasSlider:cameraCardScale',
            'rotating to a step which also has a shortcut keeps the focus on the slider');
        h.reset();h.setState(calibrationState());
        const section=targets(stage.page,stage.view).find(item=>item.destination==='about');
        display.tap(section);assert.strictEqual(stage.page,'about');
        await h.back();assert.strictEqual(stage.view.edit.name,'cameraCardScale');
        assert.strictEqual(stage.selected(targets(stage.page,stage.view)).kind,'slider');
        await h.back();
        for(const source of ['cameraCardX','cameraCardY','cameraCardScale','cameraCardBrightness','cameraCardTransparency']){
            const row=targets(stage.page,stage.view).find(item=>item.source===source);
            display.tap(row);
            assert.strictEqual(stage.selected(targets(stage.page,stage.view)).command,'atlasSlider:'+source);
            display.knob(0,0);display.knob(0,0,10);
            assert.strictEqual(stage.selected(targets(stage.page,stage.view)).command,'atlasNav:cameras');
            display.knob(0,0,4);
            assert.strictEqual(stage.selected(targets(stage.page,stage.view)).command,'atlasSlider:'+source);
            display.knob(1,0);
            assert(stage.sliderPreview,'change is shown before OK');
            before=h.commands.filter(c=>c.cmd==='card-layout').length;
            display.knob(1,1);
            assert.strictEqual(h.commands.filter(c=>c.cmd==='card-layout').length,before+1,'OK commits the pending value');
            h.reset();h.setState(calibrationState());
            assert.strictEqual(stage.view.edit,null);
            assert.strictEqual(stage.selected(targets(stage.page,stage.view)).command,'atlasEdit:'+source,'OK preserves '+source);
            display.tap(row);await h.back();
            assert.strictEqual(stage.selected(targets(stage.page,stage.view)).command,'atlasEdit:'+source,'BMW Back preserves '+source);
        }
        await app._openCameraPage('position');
        const compact=targets(stage.page,stage.view).find(item=>item.source==='cameraCardY');
        const cx=compact.track.x+compact.track.w*.8, upper=compact.y+10, lower=compact.track.y-10;
        display.point(1,cx,upper);
        assert.strictEqual(stage.sliderPreview,null,'compact title is clickable above track');
        display.point(3,cx,upper);
        assert.strictEqual(stage.view.edit.name,'cameraCardY');
        await h.back();
        display.point(1,cx,lower);
        assert(stage.sliderPreview&&stage.sliderPreview.source==='cameraCardY','compact track accepts touch above paint');
        display.point(3,cx,lower);
        assert.strictEqual(stage.view.edit,null);
        assert.strictEqual(h.commands.filter(c=>c.cmd==='card-layout').slice(-1)[0].y,800);
        h.reset();h.setState(calibrationState());
        await app._openCalibration('hud');
        display.front(false);
        const native=h.byName['atlasRange'+app._atlasSurface+'_cameraCardScale'];
        assert(native.visible&&native.enabled,'real ID7 slider is present without the GPU');
        native.propose(1);native.propose(3);
        await new Promise(resolve=>setTimeout(resolve,165));
        assert.strictEqual(h.commands.filter(c=>c.cmd==='card-layout').slice(-1)[0].scalePct,90);
        h.reset();h.setState(calibrationState());
        before=h.commands.filter(c=>c.cmd==='card-layout').length;
        native.propose(6); // switch immediately, before the BMW range settles
        await app._openCalibration('map');
        assert.deepStrictEqual(h.commands.filter(c=>c.cmd==='card-layout').slice(-1).map(c=>[c.target,c.scalePct]),[['hud',105]]);
        await new Promise(resolve=>setTimeout(resolve,150));
        assert.strictEqual(h.commands.filter(c=>c.cmd==='card-layout').length,before+1,'queued range must not apply to the next profile');
        h.reset();h.setState(calibrationState());
        h.byName['atlasSection'+app._atlasSurface].pick(sectionRow('about'));
        press(h,'atlasCompositionOpen:map');
        assert.strictEqual(stage.view.sheet,2);assert.strictEqual(app._cameraCardTarget,'map');
        press(h,'atlasComposition:speed');
        const changesToFields=h.commands.filter(c=>c.cmd==='card-composition');
        assert.strictEqual(changesToFields.length,1);
        assert.deepStrictEqual([changesToFields[0].target,changesToFields[0].key,changesToFields[0].value],['map','speed',false]);
    }finally{app._atlasStage.close();h.close();}
}
async function phoneMapControls() {
    const h=create(), app=h.app, stage=app._atlasStage, control=app._control;
    const Scale=require('../src/atlas-center-scale.js');
    const fs=require('fs'), path=require('path');
    const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'atlas-map-preview-'));
    const snapshot={ev:'status',cluster:0,hud:0,hud_state:'idle',hud_width_pct:50,hud_x:0,hud_y:0};
    const saved={cluster:0,hud:0},writes=[],patchWrites=[];
    app._atlasScale=new Scale(dir);
    control.patch.link=control.render.link='up';
    control.patch.send=msg=>{
        if(!['cluster','hud'].includes(msg.cmd))return true;
        patchWrites.push(msg);
        saved[msg.cmd]=msg.on;
        setImmediate(()=>control._onPatch({ev:msg.cmd+'-reply',ok:true,[msg.cmd]:msg.on}));
        return true;
    };
    control.render.send=msg=>{
        writes.push(msg);
        if(msg.on!==undefined)snapshot[msg.cmd]=Number(msg.on);
        // This socket is asynchronous on the unit, too.
        setImmediate(()=>control._onRender(Object.assign({},snapshot)));
        return true;
    };
    control._onPatch({ev:'status',state:'patched',own_settings:false,settings:Object.assign({},saved)});
    control._onRender(snapshot);
    stage.driver=Display;
    const key=cmd=>targets('main',stage.view).find(b=>b.command===cmd && b.enabled);
    const settle=async()=>{await tick();await tick();app._renderAtlas();};
    try {
        await app._setupRhmi();
        await h.enter('ST_OnlineApps_WazeCluster');
        const screen=stage.gpu;
        // Each input activates a visible switch on a single click, with no second step.
        const nativeCluster=press(h,'atlasMapOutput:cluster:1');
        await settle();
        assert.strictEqual(saved.cluster,1);
        assert.deepStrictEqual(writes,[{cmd:'cluster',on:'1'}]);
        assert.strictEqual(key('atlasMapOutput:cluster:0').selected,true);
        assert.strictEqual(nativeCluster.cells['0:Text2ndCol'],'Вкл.');
        assert.strictEqual(stage.view.maps.clusterState,'waiting-phone');

        screen.front(true);
        let hud=key('atlasMapOutput:hud:1');
        assert(!hud.holdMs);
        screen.point(1,hud.x+9,hud.y+9);
        screen.point(2,hud.x-30,hud.y+9);
        screen.point(3,hud.x+9,hud.y+9);
        assert.strictEqual(writes.length,1,'a drag outside the switch cancels the tap');
        screen.tap(hud);
        await settle();
        assert.strictEqual(saved.hud,1);
        assert.strictEqual(writes.length,2);

        stage.focus.main='atlasSwitch:cluster';
        screen.knob(0,0);screen.knob(0,1);screen.knob(0,2);screen.knob(0,1);screen.knob(0,0);
        await settle();
        assert.deepStrictEqual([saved.cluster,saved.hud],[0,1]);
        assert.strictEqual(writes.length,3,'one controller press writes once even when held');
        hud=key('atlasMapOutput:hud:0');
        screen.point(1,hud.x+9,hud.y+9);
        screen.front(false);
        screen.point(3,hud.x+9,hud.y+9);
        screen.knob(0,1);screen.knob(0,0);
        assert.strictEqual(writes.length,3,'foreground loss invalidates touch and hardware focus');
        const nativeHud=press(h,'atlasMapOutput:hud:0');
        await settle();
        assert.deepStrictEqual([saved.cluster,saved.hud],[0,0]);
        assert.deepStrictEqual(writes.map(m=>m.cmd),['cluster','hud','cluster','hud']);

        press(h,'atlasSheet:1');
        assert(!key('atlasMapBigger'));
        press(h,'atlasEdit:atlasCenterMapScale');await tick();
        app._atlasAction('atlasValue:atlasCenterMapScale:8');
        assert.strictEqual(new Scale(dir).get('atlasCenterMapScale'),105,'preview scale survives app recreation');
        assert.strictEqual(writes.length,4,'editing central preview preserves display outputs');
        app._atlasAction('atlasValue:atlasCenterMapScale:3');
        assert.strictEqual(new Scale(dir).get('atlasCenterMapScale'),80);
        press(h,'atlasEditClose');await tick();press(h,'atlasSheet:2');
        assert(!key('wocHudRight'),'disabled HUD cannot be moved');
        press(h,'atlasSheet:3');
        assert(!stage.view.buttons.some(b=>b.source==='wocHudSize'||b.command==='wocHudRight'),
            'the fixed instrument slot has no HUD placement actions');
        for(const previous of [2,1,0]){
            press(h,'atlasBack');assert.strictEqual(stage.view.sheet,previous);
        }
        press(h,'atlasMapOutput:cluster:1');
        await settle();
        control.render.link='down';
        control.renderStatus=null;
        app._renderAtlas();
        assert.strictEqual(stage.view.maps.cluster,true);
        assert.strictEqual(stage.view.maps.clusterState,'waiting-renderer');
        assert(key('atlasMapOutput:hud:1'),'settings can be saved with the rendering link down');
        const writesBeforeOff=writes.length;
        press(h,'atlasMapOutput:cluster:0');
        await settle();
        assert.strictEqual(saved.cluster,0,'clicking a pending output off saves it with the renderer down');
        assert.strictEqual(stage.view.maps.cluster,false);
        assert.strictEqual(writes.length,writesBeforeOff,'the OFF setting cannot write to a disconnected renderer');

        control.render.link='up';
        snapshot.cluster=0;
        control._onRender(snapshot);
        app._renderAtlas();
        assert(key('atlasMapOutput:hud:1'),'the old slot is valid immediately before hiding');
        const patchBeforeHide=patchWrites.length;
        await h.enter(HOME);
        delete app._lastPress[nativeHud.desc.name];
        nativeHud.emit('action');
        app._atlasAction('atlasMapOutput:hud:1');
        assert.deepStrictEqual([saved.cluster,saved.hud],[0,0],'a hidden map page cannot use a stale RHMI event');
        assert.strictEqual(patchWrites.length,patchBeforeHide);
        assert.strictEqual(writes.length,writesBeforeOff);

        const restore = [];
        app._render=Object.getPrototypeOf(app)._render.bind(app);
        control.patch.send=msg=>{restore.push(msg);return true;};
        control._onPatch({ev:'status',state:'original',aa:{state:'original'}});
        await h.enter('ST_OnlineApps_WazeCluster');
        press(h,'atlasSheet:5');
        assert.strictEqual(stage.view.group,'Подключение');
        assert.strictEqual(restore.length,0,'opening recovery changes no patch settings');
        assert(!key('wocRestart'),'reboot is offered only when requested by the tool');
        press(h,'wocEnable');
        assert.deepStrictEqual(restore,[{cmd:'apply',panel:'high',mode:'avb'}]);
        control._onPatch({ev:'status',state:'unknown',pending:'apply',carplay:'deferred',aa:{state:'original'}});
        app._render();
        assert(!key('wocEnable'),'do not apply again while restart is pending');
        press(h,'wocRestart');
        assert.deepStrictEqual(restore.map(m=>m.cmd),['apply','reboot']);
        assert(!key('wocRestart'),'reboot is sent once');

        control._onPatch({ev:'reboot-reply',ok:false}); // Release the prior restart request in this fixture.
        control._onPatch({ev:'status',state:'patched',removable:true,aa:{state:'original'}});
        app._render();
        assert(key('wocDisable'),'patch removal is offered on the recovery sheet');
        assert.strictEqual(slot(h,'wocDisable').visible,true,'patch removal is reachable with no graphical renderer');
        const beforeRevert=restore.length;
        press(h,'wocDisable');
        assert.deepStrictEqual(restore.slice(beforeRevert),[{cmd:'revert'}]);
        control._onPatch({ev:'status',state:'patched',pending:'revert',removable:false,carplay:'deferred',aa:{state:'original'}});
        app._render();
        assert(!key('wocDisable'),'do not request another removal while one is already pending');
        press(h,'wocRestart');
        assert.deepStrictEqual(restore.slice(beforeRevert).map(m=>m.cmd),['revert','reboot']);
        control._onPatch({ev:'status',state:'original',removable:false,aa:{state:'original'}});
        app._render();
        assert(!key('wocDisable'),'removal is disabled when the stock service is restored');
    } finally {
        stage.close();control._clearAskedOutput();h.close();
        const file=path.join(dir,'atlasCenterMapScale.json');
        if(fs.existsSync(file))fs.unlinkSync(file);
        fs.rmdirSync(dir);
    }
}
async function run() {
    await lateRenderer();
    await stalledRenderer();
    await startupEntry();
    await failedStartupEntry();
    await foregroundStartup();
    await cancelledStartupEntry();
    await visibilityRecovery();
    await foregroundFlapping();
    await phoneMapControls();
    await graphics();
    await continuousNavigation('hide-first');
    await continuousNavigation('show-first');
    await slidersAndSections();
    await native('hide-first');
    await native('show-first');
    const view=atlas.model({enabled:true,atlasMap:{origin:{lat:54,lon:36},camera:{lat:54.001,lon:36.001},
        roads:[{points:[[54,36],[54.001,36.001]],current:true},{points:[[54,36],['bad',36]]}]}});
    assert.strictEqual(view.roads.length,1);
    assert.strictEqual(view.side,'unknown');
    assert.strictEqual(atlas.model({enabled:true}).roads.length,0);
    assert.strictEqual(atlas.model({enabled:true,atlasMap:{origin:{lat:190,lon:36}}}).origin,null);
    console.log('PASS Atlas standard entry, native/RHMI graphics, rotary and touch isolation, caller/editor Back and 100–700 m settings');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
