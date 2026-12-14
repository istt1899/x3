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
    assert(!stage.homeRetry && !stage.isInteractive());
    stage.close();
    Display.modes=['silent'];
    const hidden=new Stage(null,()=>{},()=>{},Display);
    hidden.set('trip',home.entryModel(),'boot');
    assert(hidden.homeRetry);
    hidden.set(null,null,null);
    assert(!hidden.homeRetry);
    hidden.close();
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
(async()=>{reconnectScreen();await recoverService();await nativeTrip();
    console.log('PASS ID7 launch, bounded READY retries, real socket recovery without replay, native trip, parked HUD isolation and P loss');
})().catch(err=>{console.error(err);process.exitCode=1;});
