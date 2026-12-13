// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert=require('assert');
const {defaultLayouts}=require('../../../native/marku-kaluga-cameras/files/card-layout');
const {create}=require('./ui_harness');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function test(){
    const h=create(), app=h.app, stage=app._atlasStage;
    const allowed={allowed:true}, state={enabled:true,outputs:{hud:true,cluster:true},cardLayout:defaultLayouts(),
        capabilities:{layoutPreview:true,outputs:true},actions:{displayTest:allowed,cardLayout:allowed},
        storage:{persistent:true},rendererDetails:{connection:'disconnected'}};
    const run=name=>app._atlasAction(name);
    const sent=name=>h.commands.filter(m=>m.cmd===name);
    const starts=()=>sent('layout-preview-start');
    function live(session){
        state.layoutPreview={session,revision:0,scalePct:null,profiles:state.cardLayout};
        h.setState(state);
    }
    try{
        await app._setupRhmi();
        h.setState(state);
        const home=h.ui.containers[113].name;
        await h.enter(home);
        h.byName[home].emit('visible',{visible:false});
        h.rhmi.emit('applicationStackChanged',{OTHER_APP:1});
        await delay(880);
        h.rhmi.emit('applicationStackChanged',{ROOT_APP:1});
        assert.strictEqual(stage.page,'trip');
        await run('atlasCameraOpen');
        const first=starts()[0].session;
        live(first);
        const x=h.byName.atlasRange14_cameraCardX, y=h.byName.atlasRange14_cameraCardY;
        assert(x.visible&&x.enabled&&y.visible&&y.enabled);
        const a=stage.view.positionTarget;
        x.emit('focus',{focus:true});
        assert(stage.nativeEditing);
        let probes=0;
        stage.driver={available(){probes++;return false;}};
        stage.findRenderer();
        assert.strictEqual(probes,0,'late graphics cannot take a native slider');
        x.emit('changed',36);
        await run('atlasAxisTarget');
        const b=stage.view.positionTarget;
        assert.notStrictEqual(a,b);
        y.emit('changed',128);
        await delay(150);
        assert.strictEqual(stage.page,'cameraDetail');
        assert.deepStrictEqual(sent('card-layout').map(m=>[m.target,m.x,m.y]),[[a,180,undefined],[b,undefined,640]]);
        state.actions.displayTest={allowed:false,code:'STATIONARY_UNKNOWN',reason:'Нет свежих данных о скорости'};
        state.layoutPreview=null;
        state.layoutPreviewResult={session:first,phase:'stopped',code:'STATIONARY_UNKNOWN'};
        h.setState(state);
        assert(!y.enabled);
        state.actions.displayTest=allowed;
        h.setState(state);h.setState(state);
        assert.strictEqual(starts().length,2);
        const second=starts()[1].session;
        live(second);
        assert.strictEqual(stage.view.positionTarget,b);
        assert(stage.view.previewActive);
        app._atlasLayoutEditor.deadline._onTimeout();
        assert(stage.view.feedback.includes('5 с'));
        assert(sent('layout-preview-cancel').some(m=>m.session===second));
        await run('atlasTogglePreview');
        assert.strictEqual(starts().length,3);
        live(starts()[2].session);
        await run('atlasTogglePreview');
        h.setState(state);
        assert.strictEqual(starts().length,3,'hide stays hidden');
        await run('atlasTogglePreview');
        live(starts()[3].session);
        x.emit('changed',77);
        h.setParking(false);
        await delay(150);
        assert.strictEqual(sent('card-layout').length,2);
        assert(!app._atlasLayoutEditor);
        assert(!x.enabled&&!y.enabled);
        await h.back();
        assert(!stage.nativeEditing);
        assert.strictEqual(stage.page,'trip');
    }finally{app._stopAtlasPreview(true);stage.close();h.close();}
}
test().then(()=>console.log('PASS slow BMW overlay, native coordinates, independent targets, stationary recovery, stale session, timeout, retry and P loss'))
    .catch(e=>{console.error(e);process.exitCode=1;});
