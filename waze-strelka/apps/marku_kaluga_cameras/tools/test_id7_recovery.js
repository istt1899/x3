// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert=require('assert');
const net=require('net');
const {CameraControl}=require('../src/control');
const {create}=require('./ui_harness');
const {defaultLayouts}=require('../../../native/marku-kaluga-cameras/files/card-layout');
const composition=require('../src/atlas-card-composition');
const home=require('../src/atlas-home');
const diagnostics=require('../src/atlas-diagnostics');
const {Stage}=require('../src/atlas-stage');
const EventEmitter=require('events');

class Display extends EventEmitter {
    static available(){return true;}
    connect(){
        const mode=Display.modes.shift();
        this.screen={w:1280,h:480};
        this.info={touch:true,controller:mode!=='busy',frontGate:mode!=='missing'};
        this.touch=this.native=true;
        if(mode==='silent')return;
        this.ready=true;
        this.emit('ready');
    }
    place(r){this.rect=r;}
    claim(){}
    grab(value){this.grabbing=value;}
    show(value){this.visible=value;}
    frame(r){assert(r.words().length>0);}
    close(){this.closed=true;}
}
function expire(timer){
    assert(timer);
    const callback=timer._onTimeout;
    clearTimeout(timer);
    callback();
}
function reconnectScreen(){
    for(const mode of ['busy','silent','missing','stalled','ready']){
        Display.modes=[mode,'ready'];
        const stage=new Stage(null,()=>{},()=>{},Display);
        try{
            stage.set('trip',home.entryModel(),'boot');
            const old=stage.gpu;
            if(mode==='stalled')expire(stage.renderDeadline);
            if(mode!=='ready'){
                assert(!stage.isInteractive()&&!old.grabbing);
                expire(stage.homeRetry);
                assert(old.closed);
                old.emit('state',{front:true,onScreen:true});
                assert(!stage.isInteractive());
            }
            const live=stage.gpu;
            live.emit('state',{front:true,onScreen:true});
            assert(stage.isInteractive());
            assert(!stage.homeRetry);
            stage.set(null,null,null);
            assert(!stage.homeRetry&&!live.grabbing);
        }finally{stage.close();}
    }
    Display.modes=['busy','busy','busy'];
    const stage=new Stage(null,()=>{},()=>{},Display);
    stage.set('trip',home.entryModel(),'boot');
    expire(stage.homeRetry);expire(stage.homeRetry);
    for(let i=0;i<20;i++)stage.set('trip',home.entryModel(),String(i));
    assert(stage.homeRetry && !stage.isInteractive(),'busy longer than two retries must recover without reopening the tile');
    Display.modes=['busy','ready'];
    const retry=stage.homeRetry;
    expire(retry);
    assert(stage.homeRetry && stage.homeRetry._idleTimeout>=1000,'long waits use backoff');
    expire(stage.homeRetry);
    stage.gpu.emit('state',{front:true,onScreen:true});
    assert(stage.isInteractive()&&!stage.homeRetry);
    stage.close();
    Display.modes=['silent'];
    const hidden=new Stage(null,()=>{},()=>{},Display);
    hidden.set('trip',home.entryModel(),'boot');
    assert(hidden.homeRetry._idleTimeout>=1000);
    hidden.gpu.info.controller=false;
    hidden.gpu.ready=true;
    hidden.gpu.emit('ready');
    assert(hidden.homeRetry._idleTimeout<=200,'busy READY supersedes the pending HELLO timeout');
    hidden.set(null,null,null);
    assert(!hidden.homeRetry);
    hidden.close();
}
async function diagnosticsRecovery(){
    const h=create(), app=h.app, stage=app._atlasStage;
    stage.driver=Display;
    Display.modes=['busy','ready'];
    const homeState=h.ui.containers[113].name;
    app._registeredTile='mayak';
    h.rhmi.openEntryState=()=>h.enter(homeState);
    const tick=()=>new Promise(resolve=>setImmediate(resolve));
    try{
        await app._setupRhmi();
        await h.enter(homeState);
        const first=stage.gpu;
        assert(stage.homeRetry && !stage.isInteractive());
        await app._atlasAction('atlasNav:diagnostics');
        assert.strictEqual(stage.page,'diagnostics');
        assert(h.byName.atlasSection4.visible && stage.homeRetry);
        expire(stage.homeRetry);
        assert(first.closed && stage.gpu!==first);
        stage.gpu.emit('state',{front:true,onScreen:true});
        assert(stage.isInteractive() && !h.byName.atlasSection4.visible);
        assert.strictEqual(stage.page,'diagnostics');
        h.rhmi.emit('applicationStackChanged',{OTHER_APP:1});
        h.rhmi.emit('applicationStackChanged',{ROOT_APP:1});
        app.emit('changeVisibility',{visible:true,reason:'ENTRY_POINT'});
        await tick();
        assert.strictEqual(h.current(),homeState,'tile must override a previous diagnostics visit');
        assert.strictEqual(stage.page,'trip');
        const open=h.rhmi.opened.length;
        app.emit('entryPointExecute','mayak');
        await tick();
        assert.strictEqual(h.rhmi.opened.length,open,'duplicate entry event must not reset Home');
    }finally{stage.close();h.close();}
}
async function cameraRecovery(next) {
    const h=create({parked:true}),app=h.app,stage=app._atlasStage;
    const ok={allowed:true}, state={enabled:true,outputs:{hud:true,cluster:true},cardLayout:defaultLayouts(),
        capabilities:{layoutPreview:true,outputs:true},actions:{displayTest:ok,cardLayout:ok}};
    const mapRequests=[];
    app._control.open=edit=>mapRequests.push(edit);
    stage.driver=Display;
    Display.modes=['ready','ready','ready'];
    const front=display=>display.emit('state',{front:true,onScreen:true});
    try {
        await app._setupRhmi();
        h.setState(state);
        await h.enter(h.ui.containers[113].name);
        const first=stage.gpu;
        front(first);
        assert(stage.isInteractive());
        first.waiting=true;
        await app._atlasAction('tripCamera');
        assert.strictEqual(stage.page,'cameraDetail');
        expire(stage.renderDeadline);
        assert(first.closed && !first.grabbing && !stage.isInteractive());
        assert(h.byName.atlasSection14.visible);
        assert(stage.homeRetry,'camera card should reconnect after a stalled frame');
        const late=stage.homeRetry._onTimeout;
        if(next==='editor'){
            await app._atlasAction('atlasCameraOpen');
            assert(stage.view.cameraOutput);
            assert(!stage.homeRetry);
            late();
            assert(!stage.gpu && h.byName.atlasSection14.visible);
            return;
        }
        if(next==='back'){
            await h.back();
            assert.strictEqual(stage.page,'trip');
            const current=stage.gpu;
            late();
            assert.strictEqual(stage.gpu,current);
            return;
        }
        const retry=stage.homeRetry;
        h.setState(state);
        assert.strictEqual(retry,stage.homeRetry);
        expire(retry);
        front(first);
        assert(!stage.isInteractive() && h.byName.atlasSection14.visible);
        const second=stage.gpu;
        assert(second && second!==first);
        if(next==='timeout'){
            expire(stage.renderDeadline);
            expire(stage.homeRetry);
            expire(stage.renderDeadline);
            for(let i=0;i<10;i++)h.setState(state);
            assert(!stage.homeRetry && !stage.gpu && h.byName.atlasSection14.visible);
        }else{
            front(second);
            assert(stage.isInteractive() && !h.byName.atlasSection14.visible);
            assert.strictEqual(stage.page,'cameraDetail');
            assert(!stage.homeRetry);
        }
        assert(!mapRequests.some(Boolean));
        assert.deepStrictEqual(h.commands,[]);
    }finally{app._stopAtlasPreview(true);stage.close();h.close();}
}
async function recoverService(){
    const path=process.platform==='win32'?'\\\\.\\pipe\\mayak-watch-'+process.pid:'/tmp/mayak-watch-'+process.pid+'.sock';
    const control=new CameraControl({path,retryMs:15,statusTimeoutMs:120});
    const sockets=[],requests=[];
    let expired=false;
    const server=net.createServer(sock=>{
        const index=sockets.push(sock)-1;
        const seen=[];requests.push(seen);
        let buffered='';
        sock.on('error',()=>{});
        sock.on('data',data=>{
            buffered+=data;
            const lines=buffered.split('\n');buffered=lines.pop();
            for(const line of lines){
                const m=JSON.parse(line);
                seen.push(m.cmd);
                if(m.cmd!=='status')continue;
                if(index===0&&seen.length>1){sock.write('null\n{"ev":"status","state":[]}\n');continue;}
                const state=index?{enabled:true,alert:{id:'fresh',distanceM:170}}:{enabled:true};
                sock.write(JSON.stringify({ev:'status',state})+'\n');
            }
        });
    });
    let watchdog;
    try{
        await new Promise((resolve,reject)=>{
            watchdog=setTimeout(()=>reject(new Error('No recovery after silence')),3000);
            control.on('change',()=>{
                if(control.lastError==='ETIMEDOUT'&&!control.state)expired=true;
                if(!control.state)return;
                if(!control.state.alert)control.send({cmd:'outputs',hud:true,cluster:true});
                else if(requests[1].length>=2)resolve();
            });
            server.listen(path,()=>control.open());
        });
        assert(expired);
        assert.strictEqual(control.state.alert.id,'fresh');
        assert.deepStrictEqual(requests,[['status','outputs','status'],['status','status']]);
    }finally{
        clearTimeout(watchdog);control.removeAllListeners();control.close();
        sockets.forEach(s=>s.destroy());server.close();
    }
    assert(!control.statusTimer&&!control.timer);
}
async function nativeTrip(){
    const h=create({parked:false}),app=h.app,stage=app._atlasStage;
    stage.driver={available:()=>false};
    const ok={allowed:true},state={enabled:true,gpsFix:{lat:1,lon:1},vehicleMotion:{code:'READY',speedKmh:24},
        outputs:{hud:true,cluster:true},cardLayout:defaultLayouts(),capabilities:{layoutPreview:true,cardComposition:true},
        actions:{displayTest:{allowed:false,code:'MOVING'},cardLayout:ok},rendererDetails:{hud:{rendering:'verified'}}};
    const sent=cmd=>h.commands.filter(x=>x.cmd===cmd);
    try{
        await app._setupRhmi();
        h.setState(state);await h.enter(h.ui.containers[113].name);
        assert.strictEqual(stage.view.check,'Активных предупреждений нет');
        assert(stage.view.outputs.includes('HUD ожидание'));
        assert.deepStrictEqual([1,2].map(n=>app._atlasKeys['atlasKey13_'+n].command),['quickHud','quickMap']);
        const rowKeys=()=>Array.from({length:7},(_,i)=>(app._atlasKeys['atlasKey13_'+i]||{}).command);
        const before=rowKeys();
        const approaching=Object.assign({},state,{vehicleMotion:{code:'READY',speedKmh:96},
            alert:{id:'camera',distanceM:545,limitKmh:90,roadConfirmed:true}});
        h.setState(approaching);
        assert(stage.view.active);
        assert.deepStrictEqual(rowKeys(),before,'camera arrival must not move any fallback actions');
        assert(!h.byName.atlasKey13_1.enabled&&!h.byName.atlasKey13_2.enabled);
        h.setState(state);
        assert.deepStrictEqual(rowKeys(),before);
        await app._atlasAction('quickHud');
        assert(!sent('layout-preview-start').length&&!sent('display-test').length);
        await h.back();
        state.guidance={gpsReason:'UTC_EXPIRED'};h.setState(state);
        assert.strictEqual(stage.view.phase,'gps');
        assert(diagnostics.cards('0',state)[0][1].includes('устарели'));
        state.guidance={};state.alert={id:'road',roadConfirmed:true,distanceM:176,limitKmh:40};
        h.setState(state);
        assert.strictEqual(stage.view.distance,176);assert(stage.view.outputs.includes('HUD показ'));
        state.alert=null;state.vehicleMotion.speedKmh=0;state.actions.displayTest=ok;
        const hidden={};composition.OPTIONS.forEach(x=>{hidden[x.key]=false;});
        state.cardComposition={hud:hidden};h.setState(state);h.setParking(true);
        assert(stage.view.outputs.includes('поля скрыты'));
        await app._atlasAction('quickHud');
        assert(stage.view.previewStatus.includes('Все поля скрыты'));
        const id=sent('layout-preview-start')[0].session;
        state.cardComposition={};
        state.layoutPreview={session:id,revision:0,profiles:state.cardLayout};
        state.layoutPreviewResult={session:id,revision:0,outputs:{map:{enabled:true,frame:'unconfirmed'},
            hud:{enabled:true,frame:'unavailable',reason:'NO_HUD'}}};
        state.rendererDetails.connection='ready';h.setState(state);
        expire(app._atlasLayoutEditor.deadline);
        assert(stage.view.previewStatus.includes('NO_HUD'));
        h.setParking(false);
        assert(sent('layout-preview-cancel').some(x=>x.session===id));
        assert(!sent('outputs').length&&!sent('card-layout').length);
    }finally{app._stopAtlasPreview(true);stage.close();h.close();}
}
(async()=>{reconnectScreen();await diagnosticsRecovery();await recoverService();await nativeTrip();
    for(const mode of ['restore','timeout','editor','back'])await cameraRecovery(mode);
    console.log('PASS camera recovery, stale display, bounded retries, native editor and Back');
    console.log('PASS ID7 launch, bounded READY retries, real socket recovery without replay, native trip, parked HUD isolation and P loss');
})().catch(err=>{console.error(err);process.exitCode=1;});
