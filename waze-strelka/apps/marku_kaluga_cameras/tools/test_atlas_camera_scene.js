// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert=require('assert');
const EventEmitter=require('events');
const harness=require('./ui_harness.js');
const zlib=require('zlib');
const cameraScene=require('../src/atlas-camera-scene.js');
const home=require('../src/atlas-home.js');
const detail=require('../src/atlas-detail.js');
const stageView=require('../src/atlas-stage.js');
const kit='../'+require('../mgu-app.json').tree+'/javascript/atlas-kit/';
const {Canvas}=require(kit+'canvas');
const layers=require('../../../native/marku-kaluga-cameras/files/camera-layers.js');
const nativeCard=require('../../../native/marku-kaluga-cameras/files/alert-card.js');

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
    assert.deepStrictEqual(raw,layers.styledPixels(alert,'hud'), 'HUD and cluster use the same alert artwork at equal settings');
}
function checkNextCamera() {
    const alert={id:'primary',displayId:'previous-primary',roadConfirmed:true,limitKmh:60,distanceM:182};
    const state={enabled:true,alert,nextAlert:{id:'secondary',distanceM:999.6}};
    const label='Следующая камера · 1000 м';
    const prefix=label.split(' · ')[0];
    const bad=[
        {nextAlert:null},
        {nextAlert:{id:alert.id,distanceM:300}},
        {nextAlert:{id:alert.displayId,distanceM:300}},
        {nextAlert:{id:' ',distanceM:300}},
        {nextAlert:{id:42,distanceM:300}},
        ...[0,-12,Infinity,NaN,'300',Number.MAX_VALUE].map(distanceM=>({nextAlert:{id:'secondary',distanceM}})),
        {alert:null},
        {enabled:false},
        {alert:Object.assign({},alert,{roadConfirmed:false})},
        {alert:Object.assign({},alert,{gpsHeld:true})},
        {alert:Object.assign({},alert,{test:true})},
        {alert:Object.assign({},alert,{calibration:true})},
        {gpsHold:{active:true}},
        {displayTest:{active:true}}
    ];
    for (const patch of bad) {
        const view=home.model(Object.assign({},state,patch));
        assert.strictEqual(view.nextCamera,null);
    }

    function render(page,view,width,height,interactive) {
        const canvas=new Canvas(width,height), lines=[];
        const drawText=canvas.text.bind(canvas);
        canvas.text=(text,x,y,size,color,options)=>{
            if (text.startsWith(prefix)) {
                const textWidth=canvas.textWidth(text,size,options);
                const left=options.align==='right'?x-textWidth:x;
                lines.push({text,left,right:left+textWidth,y,color});
            }
            drawText(text,x,y,size,color,options);
        };
        if (interactive) stageView.sceneAtSize(canvas,page,view,null,width,height);
        else stageView.scene(canvas,page,view,null,false);
        return lines;
    }
    const homeView=home.model(state);
    const detailView=detail.model('cameraDetail',{state});
    assert.strictEqual(homeView.nextCamera,label);
    assert.strictEqual(homeView.distance,182);
    for (const [width,height] of [[1280,480],[1440,540],[1440,720],[1920,720]]) {
        const homeLines=render('trip',homeView,width,height,true);
        const detailLines=render('cameraDetail',detailView,width,height,true);
        for (const lines of [homeLines,detailLines]) {
            assert.strictEqual(lines.length,1);
            assert.strictEqual(lines[0].text,label);
            if (lines===homeLines) {
                // In the ID7 menu the entire next-camera label fits between the title and Exit.
                assert.strictEqual(lines[0].color,'#d9bfb0');
                assert(lines[0].left>=533*width/1600 && lines[0].right<1412*width/1600);
                assert(lines[0].y>0 && lines[0].y<66*height/520);
            } else {
                assert.strictEqual(lines[0].color,cameraScene.alertColors.dim);
                assert(lines[0].left>=home.railWidth*width/1600 && lines[0].right<900*width/1600);
                assert(lines[0].y>0 && lines[0].y<407*height/520);
            }
        }
    }
    assert.deepStrictEqual(render('trip',homeView,1600,240,false).map(line=>line.text),[label]);
    assert.deepStrictEqual(render('trip',home.model(Object.assign({},state,{nextAlert:null})),1280,480,true),[]);
}

function checkSharedPresentation() {
    const nextAlert={id:'next',distanceM:350,type:'stopline'};
    const alert={id:'primary',distanceM:127,roadConfirmed:true,nextCamera:nextAlert,
        controls:['belt','speed','speed','redlight','lane'],captureDirectionVerified:true,captureDirection:'rear',
        capture:{source:'osm-direction',verified:true},
        cameraFacing:{state:'mapped',interpretation:'camera-facing',bearingsDeg:[90,270]},
        displayLimit:{scope:'map',state:'known',value:60,source:'OpenStreetMap',values:[60]}};
    const presentation=nativeCard.presentation(alert);
    const state={enabled:true,alert:Object.assign({},alert,{presentation}),nextAlert};
    const view=home.model(state);
    const detailView=detail.model('cameraDetail',{state});
    assert.strictEqual(view.side,'rear');
    assert.strictEqual(view.limitNote,'OpenStreetMap');
    assert.strictEqual(view.typeLabel,'Светофор · Ремень · Полоса  +1');
    assert.strictEqual(cameraScene.directionLabel(view),'В спину · Объектив 90° / 270°');
    const next='Следующая камера · 350 м · Стоп-линия';
    assert.strictEqual(view.nextCamera,next);
    assert.deepStrictEqual(detailView.ride.orientation,view.orientation);

    function drawn(page,view,interactive) {
        const [width,height]=interactive?[1280,480]:[1600,240];
        const canvas=new Canvas(width,height), drawn=[];
        const draw=canvas.text.bind(canvas);
        canvas.text=(label,...args)=>{drawn.push(label);draw(label,...args);};
        if(interactive)stageView.sceneAtSize(canvas,page,view,null,width,height);
        else stageView.scene(canvas,page,view,null,false);
        return drawn;
    }
    for(const [page,m] of [['trip',view],['cameraDetail',detailView]]) {
        for(const interactive of [true,false]){
            const labels=drawn(page,m,interactive);
            for(const word of [view.typeLabel,'В спину','Объектив 90° / 270°','OpenStreetMap',next])assert(labels.includes(word),page+': '+word);
            assert(!labels.includes('В лоб'));
        }
    }

    const noEvidence=Object.assign({},alert,{displayLimit:{scope:'unknown',state:'unknown',value:null,values:[]}});
    const withPresentation=(data,changes)=>home.model({alert:Object.assign({},data,
        {presentation:Object.assign({},presentation,changes)}),nextAlert});
    const unknown=withPresentation(noEvidence,{direction:'unknown',orientation:null,nextCamera:null});
    assert.strictEqual(cameraScene.directionLabel(unknown),'Сторона не подтверждена');
    assert.strictEqual(unknown.nextCamera,null);
    assert(drawn('trip',unknown,true).includes('Нет данных'));

    for(const [orientation,label] of [
        [{kind:'traffic',side:'front'},'Встречный'],
        [{kind:'traffic',side:'rear'},'Попутный'],
        [{kind:'traffic',side:'both'},'Оба потока'],
        [{kind:'flow',bearingsDeg:[315]},'Поток 315°'],
        [{kind:'approach',bearingsDeg:[45]},'Подход 45°'],
        [{kind:'lens',bearingsDeg:[90,90,-7,360]},'Объектив 90°'],
        [{kind:'lens',bearingsDeg:['090',360]},'Сторона не подтверждена']
    ]){
        const ride=withPresentation(alert,{direction:'unknown',orientation});
        assert.strictEqual(cameraScene.directionLabel(ride),label);
        assert.strictEqual(ride.side,'unknown');
    }
    for(const nextCamera of [{distanceM:350,type:'stopline'},{distanceM:'350',type:'stopline'}]){
        const bad=home.model({alert:Object.assign({},alert,{presentation:Object.assign({},presentation,{nextCamera})}),
            nextAlert:Object.assign({},nextAlert,{id:alert.displayId || alert.id})});
        assert.strictEqual(bad.nextCamera,null);
    }
    const held=withPresentation(Object.assign({},alert,{gpsHeld:true}),{direction:'unknown',orientation:{kind:'approach',bearingsDeg:[45]}});
    assert.strictEqual(held.distance,null);
    assert.strictEqual(held.nextCamera,null);
    assert.strictEqual(held.orientation,null);
    const old=home.model({alert:Object.assign({},alert,{captureDirectionVerified:false}),nextAlert});
    assert.strictEqual(cameraScene.directionLabel(old),'Объектив 90° / 270°');
    const lines=[];
    cameraScene.drawDirection({scaleX:1,textWidth:()=>10,text:()=>{},line:(...args)=>lines.push(args)},
        withPresentation(alert,{direction:'unknown',orientation:{kind:'flow',bearingsDeg:[90]}}),10,20,500,24);
    assert(lines[0][2]>lines[0][0]&&Math.abs(lines[0][3]-lines[0][1])<1e-8,'90° flow arrow points right');
}

class CameraDisplay extends EventEmitter {
    static available(){return true;}
    constructor(){
        super();
        this.screen={w:1920,h:720};
        this.info={touch:true,controller:true,frontGate:true};
        this.native=this.touch=true;
    }
    connect(){this.ready=true;this.emit('ready');}
    close(){this.ready=false;}
    place(){}
    claim(){}
    grab(value){this.grabbing=value;}
    show(value){this.visible=value;}
    frame(recorder){assert(recorder.words().length>0);}
    tap(item){
        const x=(item.x+item.w/2)*this.screen.w/1600, y=(item.y+item.h/2)*this.screen.h/520;
        this.emit('touch',1,x,y);
        this.emit('touch',3,x,y);
    }
    knob(rotation,button){
        this.emit('ccu',{frontRotaryEncoderOperation:rotation,frontRotaryEncoderPushButton:button,frontRotaryEncoderDeflection:0});
    }
}
async function checkOutputInput(){
    const h=harness.create(),app=h.app,stage=app._atlasStage;
    stage.driver=CameraDisplay;
    const state={enabled:true,capabilities:{outputs:true},outputs:{hud:false,cluster:false}};
    const button=command=>stageView.actionTarget(stage.page,stage.view,command);
    const outputs=()=>h.commands.filter(c=>c.cmd==='outputs');
    const tick=()=>new Promise(resolve=>setImmediate(resolve));
    function confirm(count,hud,cluster,focus){
        assert.strictEqual(outputs().length,count);
        const last=outputs()[count-1];
        assert(last.requestId);
        assert.deepStrictEqual([last.hud,last.cluster],[hud,cluster]);
        assert.strictEqual(stage.page,'cameraDetail');
        state.outputs={hud,cluster};
        state.commandResult={requestId:last.requestId,phase:'finished'};
        h.setState(state);
        assert.strictEqual(stage.focus.cameraDetail,focus);
        for(const [target,selected] of [['hud',hud],['map',cluster]]){
            assert.strictEqual(button('atlasCameraOutput:'+target+':'+(selected?0:1)).selected,selected);
        }
    }
    try{
        await app._setupRhmi();
        h.setState(state);
        await app._onEntryPointExecute('mayak');
        const display=stage.gpu;
        display.emit('state',{front:true,onScreen:true});
        assert(stage.isInteractive());
        display.tap(button('tripCamera'));
        await tick();
        assert.strictEqual(stage.page,'cameraDetail');

        display.tap(button('atlasCameraOutput:hud:1'));
        confirm(1,true,false,'atlasCameraOutput:hud');
        display.knob(10,0);
        display.knob(11,0);
        assert.strictEqual(stage.focus.cameraDetail,'atlasCameraOutput:map');
        display.knob(11,1);
        confirm(2,true,true,'atlasCameraOutput:map');
        display.knob(11,0);
        display.knob(10,0);
        display.knob(10,1);
        confirm(3,false,true,'atlasCameraOutput:hud');
        display.tap(button('atlasCameraOutput:map:0'));
        confirm(4,false,false,'atlasCameraOutput:map');

        display.tap(button('atlasBack'));
        await tick();
        assert.strictEqual(stage.page,'trip');
        assert(stage.isInteractive(),'fullscreen input restored on return');
        // A second deliberate camera-button press must be outside BMW's 400 ms dedupe interval.
        await new Promise(resolve=>setTimeout(resolve,425));
        display.tap(button('tripCamera'));
        await tick();
        assert.strictEqual(stage.page,'cameraDetail');
        assert(button('atlasCameraOutput:hud:1') && button('atlasCameraOutput:map:1'));
        assert.strictEqual(outputs().length,4);

        display.tap(button('atlasCameraOutput:hud:1'));
        display.tap(button('atlasCameraOutput:map:1'));
        assert.strictEqual(outputs().length,5,'a second tap cannot overwrite an unconfirmed output');
        const pending=outputs()[4];
        assert.deepStrictEqual([pending.hud,pending.cluster],[true,false]);
        state.commandResult={requestId:pending.requestId,phase:'finished'};
        state.outputs={hud:false};
        h.setState(state);
        const switches=stageView.targets(stage.page,stage.view).filter(item=>item.kind==='toggle');
        assert.deepStrictEqual(switches.map(item=>[item.selected,item.enabled]),[[false,false],[null,false]]);
        switches.forEach(item=>display.tap(item));
        assert.strictEqual(outputs().length,5);
    }finally{
        stage.close();
        h.close();
    }
}

function checkOutputCardGeometry() {
    const page='cameraDetail';
    const state={outputs:{hud:false,cluster:true},capabilities:{outputs:true}};
    const view=detail.model(page,{state});
    for(const [index,target] of ['hud','map'].entries()) {
        const focusKey='atlasCameraOutput:'+target;
        const command=focusKey+':'+(target==='hud'?1:0);
        const card=stageView.actionTarget(page,view,command);
        assert(card && card.enabled && card.label===cameraScene.screens[target]);
        const local=view.buttons.find(b=>b.command===command);
        assert.deepStrictEqual([local.x,local.y,local.w,local.h],[24+782*index,332,759,94]);
        for(const [width,height] of [[1280,480],[1440,720],[1920,720]]) {
            const canvas=new Canvas(width,height), fills=[], outlines=[];
            for(const [method,log] of [['roundRect',fills],['strokeRoundRect',outlines]]) {
                const draw=canvas[method].bind(canvas);
                canvas[method]=(...args)=>{log.push(args.slice(0,4).map(Math.round));draw(...args);};
            }
            stageView.sceneAtSize(canvas,page,view,focusKey,width,height);
            const rect=inset=>[(card.x+inset)*width/1600,(card.y+inset)*height/520,
                (card.w-2*inset)*width/1600,(card.h-2*inset)*height/520].map(Math.round);
            const expected=rect(0);
            assert(fills.some(box=>box.every((v,i)=>v===expected[i])),'output switch covers its full hit area');
            assert.deepStrictEqual(outlines.pop(),rect(2),'controller focus follows the selected output switch');
        }
    }
}

async function main(){
    checkClusterSample();
    checkNextCamera();
    checkSharedPresentation();
    checkOutputCardGeometry();
    await checkOutputInput();
    const h=harness.create(), app=h.app, stage=app._atlasStage;
    const action=name=>app._atlasAction(name);
    const hud={scalePct:80,brightnessPct:80,opacityPct:100,x:500,y:700};
    const state={enabled:true,outputs:{hud:true,cluster:true},cardLayout:{hud,map:Object.assign({},hud,{scalePct:105})},
        capabilities:{layoutPreview:true,outputs:true},actions:{cardLayout:{allowed:true},displayTest:{allowed:true}},gpsFix:{headingDeg:0},
        alert:{id:'test',type:'speed',roadConfirmed:true,limitKmh:40,distanceM:120,captureDirectionVerified:true,captureDirection:'front'},
        nextAlert:{id:'next',distanceM:350}};
    try{
        await app._setupRhmi();
        h.setState(state);
        await h.enter(h.ui.containers[113].name);
        const cameraKey=Object.keys(app._atlasKeys).find(name=>name.startsWith('atlasKey13_')&&app._atlasKeys[name]&&app._atlasKeys[name].command==='atlasCameraOpen');
        assert(cameraKey&&h.byName[cameraKey].visible&&h.byName[cameraKey].enabled);
        const sample=state.alert;
        state.alert=null;
        h.setState(state);
        await action('atlasCameraOpen');
        assert.strictEqual(stage.view.cameraOutput,'all');
        assert.strictEqual(stage.view.buttons[0].enabled,false);
        assert(stage.view.sample);
        const summary=new Canvas(1600,240), summaryLines=[];
        const drawText=summary.text.bind(summary);
        summary.text=(line,...args)=>{summaryLines.push(line);drawText(line,...args);};
        stageView.scene(summary,'cameraDetail',stage.view,null,false);
        assert(summaryLines.includes(stage.view.ride.outputs),'native editor summary covers all outputs');
        assert.strictEqual(stage.view.sample.nextCamera,null);
        const start=h.commands.find(c=>c.cmd==='layout-preview-start');
        assert(start&&start.session);
        state.layoutPreview={session:start.session,revision:0,scalePct:null,alert:sample,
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
        for(const [target,output] of [['hud','hud'],['map','cluster']]){
            const focusKey='atlasCameraOutput:'+target, command=focusKey+':0';
            const key=Object.keys(app._atlasKeys).find(name=>name.startsWith('atlasKey'+app._atlasSurface+'_')&&
                app._atlasKeys[name]&&app._atlasKeys[name].command===command);
            assert(key && h.byName[key].enabled && h.byName[key].visible);
            h.byName[key].emit('focus',{focus:true});
            assert.strictEqual(stage.focus.cameraDetail,focusKey);
            h.byName[key].press();
            const sent=h.commands.filter(c=>c.cmd==='outputs').pop();
            assert(sent && sent[output]===false);
            state.outputs={hud:sent.hud,cluster:sent.cluster};
            state.commandResult={requestId:sent.requestId,phase:'finished'};
            h.setState(state);
            assert.strictEqual(stage.page,'cameraDetail');
            assert.strictEqual(stage.focus.cameraDetail,focusKey);
        }
        await action('atlasCameraOpen');
        state.atlasSamples={alert:sample,cards:{hud:'abc',map:'def'}};
        h.setState(state);
        const a=h.commands.filter(c=>c.cmd==='layout-preview-start').pop();
        state.layoutPreview={session:a.session,revision:0,scalePct:null};
        state.layoutPreviewResult={session:a.session,requestId:a.requestId,phase:'active'};
        h.setState(state);
        await h.back();
        assert.strictEqual(stage.page,'cameraDetail');
        assert(!stage.view.cameraOutput);
        assert(h.commands.some(c=>c.cmd==='layout-preview-cancel'&&c.session===a.session));
        const before=h.commands.filter(c=>c.cmd==='layout-preview-start').length;
        await action('atlasCameraOpen');
        h.setState(state);
        h.setState(state);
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
        console.log('PASS Atlas camera output switches via touch, iDrive and RHMI, next camera, editor, ordered save, back and stationary gate');
    }finally{
        app._stopAtlasPreview(true);
        h.close();
    }
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
