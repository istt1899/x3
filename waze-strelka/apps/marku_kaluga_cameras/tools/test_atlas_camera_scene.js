// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert=require('assert');
const harness=require('./ui_harness.js');
const zlib=require('zlib');
const cameraScene=require('../src/atlas-camera-scene.js');
const layers=require('../../../native/marku-kaluga-cameras/files/camera-layers.js');

function checkClusterSample() {
    const alert=layers.layoutSample, target='map';
    const raw=layers.styledPixels(alert,target);
    const card=zlib.deflateSync(raw).toString('base64');
    const size={x:19,y:31,w:621,h:150}, aspect=.84;
    for(const canvas of [{width:1088,height:480},{width:354,height:160}]) {
        for(const profile of [{x:500,y:880,scalePct:100,brightnessPct:100,opacityPct:100},
            {x:910,y:75,scalePct:150,brightnessPct:40,opacityPct:65}]) {
            const physical=layers.layoutFor(target,canvas,'test',profile).card;
            const calls=[];
            const sketch={scaleX:aspect,roundRect:(...args)=>calls.push(args),raster:(...args)=>calls.push(args)};
            assert.strictEqual(cameraScene.sampleFrame(sketch,{target,card,canvas,profile,neutral:true},
                size.x,size.y,size.w,size.h),'');
            const [preview,ink]=calls;
            const sy=preview[3]/canvas.height, sx=preview[2]/canvas.width;
            assert.deepStrictEqual(ink.slice(0,4),[target,card,320,96]);
            assert.deepStrictEqual([(ink[4]-preview[0])/sx,(ink[5]-preview[1])/sy,ink[6]/sx,ink[7]/sy].map(Math.round),
                [physical.x,physical.y,physical.width,physical.height]);
            assert.deepStrictEqual(ink[8],profile);
            assert.deepStrictEqual(zlib.inflateSync(Buffer.from(ink[1],'base64')),raw);
        }
    }
    assert.strictEqual(raw[(50*320+10)*4],25);
    assert.strictEqual(raw[(34*320+160)*4],88);
}
async function main(){
    checkClusterSample();
    const h=harness.create(), app=h.app, stage=app._atlasStage;
    const action=name=>app._atlasAction(name);
    const hud={scalePct:80,brightnessPct:80,opacityPct:100,x:500,y:700};
    const state={enabled:true,outputs:{hud:true,cluster:true},cardLayout:{hud,map:Object.assign({},hud,{scalePct:105})},
        capabilities:{layoutPreview:true},actions:{cardLayout:{allowed:true},displayTest:{allowed:true}},gpsFix:{headingDeg:0},
        alert:{id:'test',type:'speed',roadConfirmed:true,limitKmh:40,distanceM:120,captureDirectionVerified:true,captureDirection:'front'}};
    try{
        await app._setupRhmi();
        h.setState(state);
        await h.enter(h.ui.containers[113].name);
        const cameraKey=Object.keys(app._atlasKeys).find(name=>name.startsWith('atlasKey13_')&&app._atlasKeys[name]&&app._atlasKeys[name].command==='atlasCameraOpen');
        assert(cameraKey&&h.byName[cameraKey].visible&&h.byName[cameraKey].enabled);
        await action('atlasCameraOpen');
        assert.strictEqual(stage.view.cameraOutput,'all');
        assert.strictEqual(stage.view.buttons[0].enabled,false);
        assert(stage.view.sample);
        await action('atlasPreviewStart');
        const start=h.commands.find(c=>c.cmd==='layout-preview-start');
        assert(start&&start.session);
        state.layoutPreview={session:start.session,revision:0,scalePct:null,alert:state.alert,
            cards:{hud:'abc',map:'def'},profiles:state.cardLayout};
        h.setState(state);
        assert.deepStrictEqual(stage.view.previewCards,state.layoutPreview.cards);
        assert.strictEqual(stage.view.buttons[0].enabled,true);
        await action('atlasValue:cameraCardScale:10');
        assert.strictEqual(stage.view.sample.centralScale,125);
        assert.strictEqual(stage.view.previewOverride,125);
        await action('atlasPreviewSave');
        const edit=h.commands.find(c=>c.cmd==='layout-preview');
        const save=h.commands.find(c=>c.cmd==='layout-preview-save');
        assert.deepStrictEqual([edit.session,edit.revision,edit.scalePct],[start.session,1,125]);
        assert.deepStrictEqual([save.session,save.revision],[start.session,1]);
        delete state.layoutPreview;
        state.commandResult={requestId:save.requestId,phase:'finished'};
        state.centerCameraScalePct=125;
        h.setState(state);
        assert.strictEqual(stage.view.feedback,'Размер уведомлений сохранён');
        await action('atlasCameraClose');
        assert.strictEqual(stage.page,'trip');
        assert.strictEqual(stage.view.centralScale,125);
        await action('tripCamera');
        await action('atlasCameraOpen');
        state.atlasSamples={alert:state.alert,cards:{hud:'abc',map:'def'}};
        h.setState(state);
        await action('atlasPreviewStart');
        const a=h.commands.filter(c=>c.cmd==='layout-preview-start').pop();
        state.layoutPreview={session:a.session,revision:0,scalePct:null};
        state.layoutPreviewResult={session:a.session,requestId:a.requestId,phase:'active'};
        h.setState(state);
        await h.back();
        assert.strictEqual(stage.page,'cameraDetail');
        assert(!stage.view.cameraOutput);
        assert(h.commands.some(c=>c.cmd==='layout-preview-cancel'&&c.session===a.session));
        await action('atlasCameraOpen');
        const before=h.commands.filter(c=>c.cmd==='layout-preview-start').length;
        await action('atlasPreviewStart');
        await action('atlasPreviewStart');
        const starts=h.commands.filter(c=>c.cmd==='layout-preview-start'), b=starts[starts.length-1];
        assert.strictEqual(starts.length,before+1);
        assert.notStrictEqual(a.session,b.session);
        state.layoutPreview=null;
        state.layoutPreviewResult={session:a.session,requestId:a.requestId,phase:'stopped',message:'Редактор закрыт'};
        h.setState(state);
        assert.strictEqual(app._atlasLayoutEditor.id,b.session);
        state.layoutPreview={session:b.session,revision:0,scalePct:null};
        state.layoutPreviewResult={session:b.session,requestId:b.requestId,phase:'active'};
        h.setState(state);
        assert.strictEqual(stage.view.previewActive,true);
        state.layoutPreview=null;
        state.layoutPreviewResult={session:a.session,requestId:a.requestId,phase:'stopped'};
        h.setState(state);
        assert.strictEqual(stage.view.previewActive,true);
        state.layoutPreviewResult={session:b.session,requestId:b.requestId,phase:'stopped',message:'Время сеанса истекло'};
        h.setState(state);
        assert.strictEqual(stage.view.previewActive,false);
        assert.strictEqual(stage.view.feedback,'Время сеанса истекло');
        assert.deepStrictEqual(stage.view.previewCards,state.atlasSamples.cards);
        state.actions.cardLayout={allowed:false,reason:'На стоянке'};
        state.actions.displayTest=state.actions.cardLayout;
        h.setState(state);
        const count=h.commands.length;
        await action('atlasPreviewStart');
        assert.strictEqual(h.commands.length,count);
        await action('atlasCameraClose');
        assert.strictEqual(stage.page,'cameraDetail');
        assert(!stage.view.cameraOutput);
        console.log('PASS Atlas editor RHMI entry, shared draft, ordered save, back and stationary gate');
    }finally{
        app._stopAtlasPreview(true);
        h.close();
    }
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
