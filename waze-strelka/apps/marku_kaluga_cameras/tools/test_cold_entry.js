// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Fresh process per case. Simulate an early tap before the SDK has set
// appDescription, plus a failed optional import or delayed RHMI state.
if(!process.argv[2]){
 for(const name of ['canvas','record','renderd','atlas-geo-data','atlas-mayak-art','qrcodegen','profile','late']){
  require('child_process').execFileSync(process.execPath,[__filename,name],{stdio:'inherit',timeout:8000});
 }
} else {
const Module=require('module'),path=require('path'),assert=require('assert');
const original=Module._load, name=process.argv[2];
const hit=[];
Module._load=function(id){
 if(/(atlas-geo-data|atlas-mayak-art|qrcodegen|canvas|record|renderd)\.js$/.test(id)) hit.push(path.basename(id));
 if(id.endsWith('/'+name+'.js'))throw Error('unavailable '+name);
 return original.apply(this,arguments);
};
const dir=path.resolve(__dirname,'..');
const h=require(dir+'/tools/ui_harness').create(),app=h.app;
assert.deepStrictEqual(hit, [], 'optional resources accessed before start');
const desc=require(dir+'/'+h.manifest.tree+'/rhmiData/application.json'),tile=desc.application.entryPoints[0];
app.getAppId=()=>h.manifest.id;
app.startReason='BACKGROUND';
app.emit('changeVisibility',{visible:true,reason:'ENTRY_POINT'});
app.appDescription=desc;app.getEntryPoints=()=>[{getDescription:()=>tile,init:()=>Promise.resolve(),setAvailability:()=>{}}];
app._profiles.start=app._gpsBridge.start=app._navigationBridge.start=app._holdBridge.start=app._speedBridge.start=app._gongPlayer.probe=()=>{};
app.initialized=()=>{}; h.rhmi.mapEntryState=()=>{}; h.rhmi.openEntryState=()=>h.enter('ST_OnlineApps_StrelkaTrip');
if(name==='profile')app._profiles.start=()=>{throw Error('profile offline');};
if(name==='late'){
 const get=h.rhmi.getByName;
 let left=2;
 h.rhmi.getByName=key=>left-->0?null:get(key);
}
app._appInitialized().then(async()=>{
 assert(h.current() && h.byName.atlasStatus13.visible);
 await new Promise(resolve=>setTimeout(resolve,480));
 assert(h.byName.atlasSection13.visible);
 await app._atlasAction('tripCamera'); assert.equal(app._shownPage,'cameraDetail');
 await h.back();assert.equal(app._shownPage,'trip');
 console.log('PASS',name,'home, camera, back');
 app._atlasStage.close();h.close();
}).catch(e=>{console.error(e);process.exit(1)});
}
