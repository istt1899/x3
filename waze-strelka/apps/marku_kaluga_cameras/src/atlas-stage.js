// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const fs=require('fs');
const path=require('path');
const zlib=require('zlib');
const home=require('./atlas-home.js');
const detail=require('./atlas-detail.js');
// Resolve graphics only when a frame is requested. In a linked app the
// kit is a sibling of app.js. A missing kit must not kill the OAP entry.
function kitFile(name) {
    let dir=path.join(__dirname,'atlas-kit');
    if(!fs.existsSync(dir)) {
        const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'..','mgu-app.json'),'utf8'));
        dir=path.join(__dirname,'..',manifest.tree,'javascript','atlas-kit');
    }
    return require(path.join(dir,name));
}
let setImage;
const width=1600,height=520;
const summaryHeight=240;
const RENDER_DEADLINE_MS=1500;
const HOME_RETRIES_MS=[160,480,1500,3000,5000];
const CAMERA_RETRIES_MS=[2500,6000];
const FOREGROUND_SETTLE_MS=250;
function drawPng(draw,frameHeight) {
    const {Canvas}=kitFile('canvas.js');
    const canvas=new Canvas(width,frameHeight||height);
    draw(canvas);
    return canvas.png(1);
}
const contentLeft=home.railWidth, contentScale=(width-contentLeft)/width;
const localX=x=>(x-contentLeft)/contentScale;
function rectInContent(r){return Object.assign({},r,{x:contentLeft+r.x*contentScale,w:r.w*contentScale});}
function targets(page,view) {
    if(page==='trip')return home.menuTargets(view);
    const local=(view.buttons||[]).map(button=>{
        const target=rectInContent(button);
        if(button.track)target.track=rectInContent(button.track);
        return target;
    });
    return local.concat(home.railTargets(page));
}
function actionTarget(page,view,command){
    const all=targets(page,view);
    const exact=all.find(b=>b.command===command&&b.enabled!==false);
    if(exact)return exact;
    const value=/^atlasValue:([a-zA-Z0-9_]+):(0|[1-9][0-9]*)$/.exec(command);
    if(!value)return null;
    return all.find(b=>b.enabled!==false && b.kind==='slider' && b.source===value[1] &&
        Number.isInteger(b.step) && Number(value[2])<=b.max)||null;
}
// Layout coordinates stretch to the viewport. Glyphs, circular signs and QR
// modules keep square pixels, including inside the narrower detail pane.
const rasterCache={};
const sampleBackground=[25,22,19];
const artId=813;
let artPixels=null, heroRegistered=false;
function paintHero(canvas,x,y,w,h){
    let art;
    try { art=require('./atlas-mayak-art.js'); } catch (_) { return; }
    if(!artPixels){
        artPixels=zlib.inflateSync(Buffer.from(art.encoded,'base64'));
    }
    if(typeof canvas.picture==='function'){
        if(setImage&&!heroRegistered){
            setImage(artId,art.width,art.height,artPixels);
            heroRegistered=true;
        }
        canvas.picture(artId,x,y,w,h,0);
    }
    else canvas.drawImage(artPixels,art.width,art.height,x,y,w,h);
}
function paintRaster(canvas,target,encoded,sw,sh,x,y,w,h,style){
    const brightness=style?style.brightnessPct/100:1,opacity=style?style.opacityPct/100:1;
    let picture=rasterCache[target];
    if(!picture||picture.encoded!==encoded||picture.brightness!==brightness||picture.opacity!==opacity){
        let pixels;
        try{
            const raw=picture&&picture.encoded===encoded?picture.raw:typeof encoded==='string'&&encoded.length<=16384?
                zlib.inflateSync(Buffer.from(encoded,'base64')):encoded;
            if(!raw||raw.length!==sw*sh*4)return;
            pixels=Buffer.alloc(raw.length);
            for(let i=0;i<raw.length;i+=4){
                const alpha=Math.round(raw[i+3]*opacity)/255;
                for(let c=0;c<3;c++)pixels[i+c]=Math.round(Math.round(raw[i+c]*brightness)*alpha+sampleBackground[c]*(1-alpha));
                pixels[i+3]=255;
            }
            picture={encoded,raw,pixels,brightness,opacity,id:target==='map'?811:812};
        }catch(error){return;}
        rasterCache[target]=picture;
    }
    if(setImage&&!picture.registered){
        setImage(picture.id,sw,sh,picture.pixels);
        picture.registered=true;
    }
    if(typeof canvas.picture==='function')canvas.picture(picture.id,x,y,w,h,0);
    else canvas.drawImage(picture.pixels,sw,sh,x,y,w,h);
}
function paneCanvas(canvas,left,sx,sy,offsetY) {
    const x=value=>left+value*sx, y=value=>(offsetY||0)+value*sy;
    const unit=Math.min(sx,sy);
    return {
        scaleX:sx/sy,
        subscene:(a,b,scale,draw)=>draw(paneCanvas(canvas,x(a),sx*scale,sy*scale,y(b))),
        raster:(target,encoded,sw,sh,a,b,w,h,style)=>paintRaster(canvas,target,encoded,sw,sh,x(a),y(b),w*sx,h*sy,style),
        hero:(a,b,w,h)=>paintHero(canvas,x(a),y(b),w*sx,h*sy),
        square:(a,b,size)=>({canvas,x:Math.round(x(a)),y:Math.round(y(b)),size:Math.floor(size*unit)}),
        fillRect:(a,b,w,h,color)=>{
            const leftEdge=Math.round(x(a)),topEdge=Math.round(y(b));
            canvas.fillRect(leftEdge,topEdge,Math.round(x(a+w))-leftEdge,Math.round(y(b+h))-topEdge,color);
        },
        roundRect:(a,b,w,h,r,color)=>canvas.roundRect(x(a),y(b),w*sx,h*sy,r*unit,color),
        strokeRoundRect:(a,b,w,h,r,n,color)=>canvas.strokeRoundRect(x(a),y(b),w*sx,h*sy,r*unit,n*unit,color),
        circle:(a,b,r,color)=>canvas.circle(x(a),y(b),r*unit,color),
        arc:(a,b,r,R,start,end,color)=>canvas.arc(x(a),y(b),r*unit,R*unit,start,end,color),
        line:(a,b,c,d,n,color)=>canvas.line(x(a),y(b),x(c),y(d),n*unit,color),
        polyline:(points,n,color)=>canvas.polyline(points.map(v=>[x(v[0]),y(v[1])]),n*unit,color),
        text:(str,a,b,size,color,opts)=>canvas.text(str,x(a),y(b),size*unit,color,opts),
        textWidth:(str,size,opts)=>canvas.textWidth(str,size*unit,opts)/sx
    };
}
const p=home.colors;
const detailColors={
    '#0b1818':p.bg,'#142a28':p.panel,'#203c37':p.tile,'#8bdfc4':p.ink,'#0c211c':p.bg,
    '#f4f8ed':p.text,'#b8cec6':p.dim,'#3a5850':p.line,'#91a69e':p.dim,'#203630':p.panel,
    '#102622':p.bg,'#19332e':p.panel,'#132e2b':p.panel,'#36534c':p.line,'#506c63':p.line,
    '#f0f5ee':p.text,'#86dfc0':p.ink,'#b8ccc4':p.dim,'#769085':p.dim
};
function detailPalette(surface){
    const themed=Object.assign({},surface);
    for(const method of ['fillRect','roundRect','strokeRoundRect','circle','arc','line','polyline']){
        themed[method]=(...args)=>{
            const last=args.length-1;
            args[last]=detailColors[args[last]]||args[last];
            return surface[method](...args);
        };
    }
    themed.text=(value,x,y,size,color,options)=>surface.text(
        String(value==null?'':value).replace(/^Атлас(?=[ •·]|$)/,'Маяк'),
        x,y,size,detailColors[color]||color,options);
    themed.subscene=(x,y,scale,draw)=>surface.subscene(x,y,scale,nested=>draw(detailPalette(nested)));
    return themed;
}
function sceneAtSize(canvas,page,view,focus,screenWidth,screenHeight) {
    const sx=screenWidth/width, sy=screenHeight/height;
    const surface=paneCanvas(canvas,0,sx,sy);
    if(page==='trip'){home.drawHome(surface,view,focus);return;}
    const pane=paneCanvas(canvas,contentLeft*sx,contentScale*sx,sy);
    if(page==='geo')view.draw(pane,focus);
    else detail.drawDetail(detailPalette(pane),page,view,focus);
    home.drawRail(surface,page,focus);
    if(page==='geo')return;
    const target=targets(page,view).find(item=>item.kind!=='section' && item.enabled!==false&&(item.focusKey||item.command)===focus);
    if(target)surface.strokeRoundRect(target.x+2,target.y+2,target.w-4,target.h-4,8,3,p.ink);
}
function scene(canvas,page,view,focus,interactive) {
    if(interactive)sceneAtSize(canvas,page,view,focus,width,height);
    else if(page==='trip')home.drawSummary(canvas,view);
    else if(page==='geo')view.drawSummary(paneCanvas(canvas,0,1,1),focus);
    else detail.drawSummary(detailPalette(paneCanvas(canvas,0,1,1)),page,view);
}
function sameSize(placement,screen) {
    return !!(placement && screen && placement.w===screen.w && placement.h===screen.h);
}
// The SDK reports a short and a held deflection for each direction.
function tiltAxis(value,positive,negative){
    if(value===positive||value===positive+1)return 1;
    if(value===negative||value===negative+1)return -1;
    return 0;
}
class Stage {
    constructor(log,invoke,invalidate,driver,onFocus,onPropose) {
        this.log=log;this.invoke=invoke;this.invalidate=invalidate;this.driver=driver||null;
        this.onFocus=onFocus||(()=>{});this.onPropose=onPropose||(()=>{});
        this.socketProbe=null;
        this.renderDeadline=null;
        this.homeRetry=null;this.homeRetries=0;
        this.rendererStalled=false;
        this.recoveringForeground=false;
        this.foregroundTimer=null;
        this.gpu=null;this.page=null;this.view=null;this.focus={};this.contentFocus={};this.key=null;this.pressed=null;
        this.hold=null;
        this.sliderPreview=null;this.drag=null;this.nudge=null;this.nudgeTimer=null;this.lastCcu=null;this.placement=null;this.blocked=false;this.dirty=false;
        this.front=false;this.confirmedFront=false;this.viewport=null;this.awaitHidden=false;
        this.suspended=false;this.inputPaused=false;this.inputFrame=false;
    }
    set(page,view,signature) {
        const changed=this.page!==page;
        if(changed||page==='cameraDetail'&&!view.cameraOutput)this.nativeEditing=false;
        const resumed=this.suspended;
        if(changed){
            this.cancelHomeRetry();
            this.homeRetries=0;
            if(page && this.page) this.suspendInput();
            else if(!page) this.release();
            this.page=page;this.blocked=false;
        }
        this.suspended=false;
        this.view=view;
        if(!page)return;
        const existing=this.gpu, previousKey=this.key;
        this.key=signature;
        this.findRenderer();
        // A synchronous READY has already drawn the first frame.
        if(existing && existing===this.gpu && (changed||resumed||signature!==previousKey||!sameSize(this.placement,existing.screen)))this.present();
        this.watchStartup();
    }
    suspendInput(handBack) {
        // The last complete frame stays up across RHMI states. Discard
        // gestures until the compositor has drawn the destination page.
        this.cancelHomeRetry();
        this.suspended=true;this.inputPaused=true;this.inputFrame=false;
        // A BMW window can take over before the RHMI stack notification.
        // Keep the frame through the transition, never its input ownership.
        if(handBack && this.gpu && this.gpu.ready){
            this.gpu.grab(false);
            this.gpu.claim([]);
        }
        this.finishNudge(false);this.cancelTouch(false);this.lastCcu=null;
    }
    keepNativeEditor() {
        // A late SHOW must not remove the slider that iDrive is editing.
        if(this.nativeEditing||this.isInteractive())return;
        this.nativeEditing=true;
        this.forgetForeground();
        try{this.release();}finally{this.disconnectRenderer();}
    }
    beginVisit() {
        this.nativeEditing=false;
        this.retryOnReturn();
    }
    retryOnReturn() {
        this.cancelHomeRetry();
        this.homeRetries=0;
        this.rendererStalled=false;
    }
    cancelHomeRetry() {
        clearTimeout(this.homeRetry);
        this.homeRetry=null;
    }
    needsHandshake() {
        // The read-only camera summary can recover in place. Its position editor
        // shares this page ID and must keep the native BMW slider until Back.
        const summary=this.page==='cameraDetail' && this.view && !this.view.cameraOutput;
        return (this.page==='trip' || summary) && !this.suspended && !this.nativeEditing && !this.blocked &&
            !this.recoveringForeground && !this.placement && !this.owns() && (!!this.gpu || this.rendererStalled);
    }
    watchStartup() {
        // READY is a snapshot. A busy controller at launch can leave a
        // perfectly live socket without input capabilities for the whole visit.
        if(!this.needsHandshake()){this.cancelHomeRetry();return;}
        const homePage=this.page==='trip';
        if(this.homeRetry || (!homePage && this.homeRetries>=CAMERA_RETRIES_MS.length))return;
        const gpu=this.gpu;
        // A busy controller is a snapshot. Refresh quickly, then probe slowly
        // while Home is visible. Give an unanswered HELLO time to complete.
        const delays=homePage?HOME_RETRIES_MS:CAMERA_RETRIES_MS;
        const delay=Math.max(delays[Math.min(this.homeRetries,delays.length-1)],gpu&&!gpu.ready?1100:this.rendererStalled?500:0);
        const retry=this.homeRetry=setTimeout(()=>{
            if(this.homeRetry!==retry)return;
            this.homeRetry=null;
            if(gpu!==this.gpu || !this.needsHandshake())return;
            // renderd already rotates stale socket paths on its transport retry.
            this.homeRetries++;
            if(gpu && gpu.retry){this.watchStartup();return;}
            this.disconnectRenderer();
            this.rendererStalled=false;
            this.findRenderer();
            this.watchStartup();
        },delay);
        if(this.homeRetry.unref)this.homeRetry.unref();
    }
    prepareHome() {
        // Overlap only the socket handshake with tile registration. No PLACE,
        // frame, SHOW or input ownership before the native page is opened.
        if(!this.page && !this.gpu)this.findRenderer(true);
    }
    findRenderer(preparing) {
        if(this.nativeEditing || this.rendererStalled || this.gpu || this.socketProbe || (!this.page&&!preparing))return;
        try {
            if(!this.driver)this.driver=kitFile('renderd.js').RenderClient;
            if(this.driver.available()){
                const record=kitFile('record.js');
                this.Recorder=record.Recorder;
                setImage=record.setImage;
                this.connect();
                this.watchStartup();
                return;
            }
        } catch(error) {
            this.rendererStalled=true;
            this.disconnectRenderer();
            if(this.log)this.log.warn('Strelka native menu (graphics unavailable): '+error.message);
            return;
        }
        if(!this.page)return;
        this.socketProbe=setTimeout(()=>{
            this.socketProbe=null;
            this.findRenderer();
        },this.page==='trip'?150:250);
        if(this.socketProbe.unref)this.socketProbe.unref();
    }
    connect() {
        const gpu=new this.driver('marku_kaluga_cameras',this.log,{native:true});
        this.gpu=gpu;
        gpu.on('ready',()=>{
            if(gpu!==this.gpu)return;
            this.lastCcu=null;
            if(!this.page)return;
            // An asynchronous READY replaces the HELLO deadline. In particular
            // a busy reply must use the short retry even on a real socket.
            this.cancelHomeRetry();
            this.present();
            this.watchStartup();
            if(this.page)this.invalidate();
        });
        gpu.on('tick',()=>{
            if(gpu!==this.gpu)return;
            if(this.front)this.clearRenderDeadline();
            if(this.inputFrame){this.inputFrame=false;this.inputPaused=false;}
            const resized=this.page && !sameSize(this.placement,gpu.screen);
            if(this.dirty || resized)this.present();
            if(resized && this.placement)this.invalidate();
        });
        gpu.on('state',s=>{
            if(gpu!==this.gpu)return;
            const previous=this.isInteractive();
            if(!s.onScreen)this.awaitHidden=false;
            // When the compositor yields to e.g. the reversing camera, the
            // app can still be in front. Keep its layer, release input and
            // wait for the renderer to uncover it, without a new connection.
            if(previous && s.front && !s.onScreen){
                this.covered=true;
                this.clearRenderDeadline();
                gpu.claim([]);
            }
            if((previous || this.covered) && !s.front){
                this.covered=false;
                this.recoveringForeground=true;
                this.awaitHidden=!!s.onScreen;
                this.clearRenderDeadline();
                gpu.claim([]);
                gpu.show(false);
            }
            if(this.recoveringForeground)this.waitForForeground(gpu,s.front);
            this.confirmedFront=!!(this.page&&gpu.visible&&s.front&&s.onScreen&&!this.awaitHidden);
            this.front=!!(this.confirmedFront&&sameSize(this.placement,gpu.screen));
            if(this.front && this.covered){
                this.covered=false;
                if(!this.suspended)gpu.claim([{x:0,y:0,w:gpu.screen.w,h:gpu.screen.h}]);
            }
            if(!this.front){
                this.finishNudge(false);this.cancelTouch(false);this.lastCcu=null;gpu.grab(false);
                if(previous)this.onFocus(null);
            }else if(!this.suspended && this.owns()){
                gpu.grab(true);
                const selected=this.selected(targets(this.page,this.view));
                this.onFocus(selected&&selected.command);
            }
            if(this.front && !gpu.waiting)this.clearRenderDeadline();
            else this.watchRenderer(gpu);
            if(previous!==this.isInteractive())this.invalidate();
        });
        gpu.on('touch',(phase,x,y)=>{
            if(gpu!==this.gpu || !this.isInteractive())return;
            const area=this.placement;
            this.touch(phase,x*width/area.w,y*height/area.h);
        });
        gpu.on('ccu',v=>{if(gpu===this.gpu && this.isInteractive())this.controller(v);});
        gpu.on('closed',()=>{
            if(gpu!==this.gpu)return;
            this.forgetForeground();this.release();this.blocked=true;this.invalidate();
        });
        gpu.on('close',()=>{
            if(gpu!==this.gpu)return;
            this.forgetForeground();this.release();this.invalidate();
        });
        gpu.connect();
    }
    owns() {
        const g=this.gpu;
        return !!(this.page && !this.blocked && g && g.ready && g.native &&
            g.touch && g.info && g.info.layer!==false && g.info.touch && g.info.controller && g.info.frontGate && g.screen &&
            Number.isInteger(g.screen.w) && g.screen.w>0 && g.screen.w<=4096 &&
            Number.isInteger(g.screen.h) && g.screen.h>0 && g.screen.h<=4096);
    }
    isInteractive() {
        const gpu=this.gpu;
        return this.owns() && this.front && gpu.visible && !!gpu.grabbing && sameSize(this.placement,gpu.screen);
    }
    selected(items) {
        return items.find(t=>(t.focusKey||t.command)===this.focus[this.page]&&t.enabled!==false)||items.find(t=>t.enabled!==false);
    }
    clearRenderDeadline() {
        clearTimeout(this.renderDeadline);
        this.renderDeadline=null;
    }
    watchRenderer(gpu) {
        if(this.covered || this.renderDeadline || !gpu.visible || (this.front && !gpu.waiting))return;
        this.renderDeadline=setTimeout(()=>{
            this.renderDeadline=null;
            if(gpu!==this.gpu || !this.page || !gpu.visible || (this.front && !gpu.waiting))return;
            // PLACE and SHOW may also produce TICK. Only X_STATE says that
            // the compositor has shown us and we can take over from RHMI.
            this.rendererStalled=true;
            if(this.log)this.log.warn('Mayak: renderer stalled, keeping iDrive controls');
            this.forgetForeground();
            this.release();
            this.disconnectRenderer();
            this.watchStartup();
            this.invalidate();
        },RENDER_DEADLINE_MS);
        if(this.renderDeadline.unref)this.renderDeadline.unref();
    }
    waitForForeground(gpu,front) {
        if(!front){
            clearTimeout(this.foregroundTimer);
            this.foregroundTimer=null;
            return;
        }
        if(this.foregroundTimer)return;
        // The native renderer reports foreground even while our layer is hidden.
        // Leave the BMW controls usable until foreground has settled.
        this.foregroundTimer=setTimeout(()=>{
            this.foregroundTimer=null;
            this.recoveringForeground=false;
            if(gpu!==this.gpu || !this.owns())return;
            // SHOW on the old connection can expose its previous frame and
            // report it on screen before the latest page has been drawn.
            const suspended=this.suspended;
            this.release();
            this.disconnectRenderer();
            this.suspended=suspended;
            if(!suspended)this.findRenderer();
        },FOREGROUND_SETTLE_MS);
        if(this.foregroundTimer.unref)this.foregroundTimer.unref();
    }
    present() {
        try{this.presentFrame();}
        catch(error){
            if(this.log)this.log.warn('Mayak: native controls after frame failure: '+error.message);
            this.rendererStalled=true;
            this.forgetForeground();
            try{this.release();}catch(ignore){}
            try{this.disconnectRenderer();}catch(ignore){}
            this.invalidate();
        }
    }
    presentFrame() {
        if(this.suspended || this.recoveringForeground)return;
        const gpu=this.gpu;
        if(!this.owns()){
            if(this.placement){this.forgetForeground();this.release();this.invalidate();}
            return;
        }
        const screen=gpu.screen;
        if(!sameSize(this.placement,screen)){
            if(this.viewport && !sameSize(this.viewport,screen)){
                this.forgetForeground();
                gpu.grab(false);
                gpu.claim([]);
                gpu.show(false);
            }
            this.finishNudge(false);
            this.cancelTouch(false);
            this.placement={x:0,y:0,w:screen.w,h:screen.h,scale:1,ox:0,oy:0};
            this.viewport=this.placement;
            gpu.place(this.placement);
            this.front=this.confirmedFront;
        }
        if(gpu.waiting){this.dirty=true;this.watchRenderer(gpu);return;}
        this.dirty=false;
        const items=targets(this.page,this.view), selected=this.selected(items);
        const frame=new this.Recorder(screen.w,screen.h);
        const shown=this.sliderPreview || this.hold ? Object.assign({},this.view,{
            sliderPreview:this.sliderPreview, holding:this.hold && this.hold.command
        }) : this.view;
        sceneAtSize(frame,this.page,shown,selected&&(selected.focusKey||selected.command),screen.w,screen.h);
        gpu.frame(frame);
        if(this.inputPaused){
            this.inputFrame=!!gpu.waiting;
            this.inputPaused=this.inputFrame;
        }
        if(!this.covered)gpu.claim([{x:0,y:0,w:screen.w,h:screen.h}]);
        gpu.show(true);
        this.watchRenderer(gpu);
        if(this.front){
            gpu.grab(true);
            if(selected&&selected.kind!=='section')this.contentFocus[this.page]=selected.focusKey||selected.command;
            this.onFocus(selected&&selected.command);
        }
    }
    touch(phase,x,y) {
        if(this.inputPaused||!this.owns()||!this.gpu.visible||!this.front)return;
        const all=targets(this.page,this.view);
        const target=all.find(t=>t.enabled!==false && x>=t.x && x<t.x+t.w && y>=t.y && y<t.y+t.h);
        if(phase===1){
            this.finishNudge(true);
            this.cancelTouch(false);
            if(target&&target.kind==='slider'&&target.track){
                const t=target.track;
                // Wide rows place the label beside the track. On compact
                // cards the label above the track remains a separate OK target.
                const top=t.wide?target.y:Math.max(target.y+target.h/2,t.y-18);
                const withinTrack=x>=t.x-8 && x<=t.x+t.w+8 && y>=top;
                if(withinTrack) this.drag={page:this.page,source:target.source};
            }
            this.pressed=target&&target.command;
            if(target&&target.holdMs)this.startHold(target,'touch');
        }
        if(this.drag){
            const origin=this.drag, local=(this.view.buttons||[]).find(b=>b.kind==='slider'&&b.source===origin.source&&b.enabled!==false);
            if(!local||origin.page!==this.page){this.cancelTouch();return;}
            if(phase!==1&&phase!==2&&phase!==3){this.cancelTouch();return;}
            const command=detail.sliderCommand(local,localX(x));
            if(!command){this.cancelTouch();return;}
            const step=Number(command.split(':')[2]);
            this.focus[this.page]=local.focusKey||local.command;
            this.sliderPreview={source:local.source,step};
            this.onPropose(local.source,step);
            if(phase===3){
                this.cancelTouch(false);
                if(step!==local.step)this.invoke(command);
            }
            this.present();
            return;
        }
        if(phase===2 && (!target||this.pressed!==target.command)){
            this.pressed=null;
            this.cancelHold();
        }
        if(phase===3 || (phase!==1 && phase!==2))this.cancelHold();
        if(phase!==3)return;
        const same=target&&target.command===this.pressed;this.pressed=null;
        if(same && !target.holdMs)this.activate(target);
    }
    startHold(target,source){
        this.cancelHold(false);
        this.focus[this.page]=target.focusKey||target.command;
        const hold={command:target.command,source,page:this.page};
        this.hold=hold;
        hold.timer=setTimeout(()=>{
            if(this.hold!==hold)return;
            this.hold=null;
            const current=this.page===hold.page && this.view && actionTarget(this.page,this.view,hold.command);
            if(current && this.owns() && this.front && this.gpu.visible &&
                this.focus[this.page]===(current.focusKey||current.command))this.activate(current);
            this.present();
        },target.holdMs);
        this.present();
    }
    cancelHold(redraw){
        if(!this.hold)return;
        clearTimeout(this.hold.timer);
        this.hold=null;
        if(redraw!==false)this.present();
    }
    cancelTouch(redraw){
        this.cancelHold(false);
        const previous=this.sliderPreview;
        this.drag=null;this.pressed=null;this.sliderPreview=null;
        if(previous&&redraw!==false)this.present();
    }
    nudgeSlider(item,delta){
        const last=this.nudge;
        const step=last&&last.page===this.page&&last.source===item.source?last.step:item.step;
        const command=detail.sliderNudge(Object.assign({},item,{step}),delta);
        if(!command)return;
        const proposed=Number(command.split(':')[2]);
        this.nudge={page:this.page,source:item.source,step:proposed,command};
        this.sliderPreview={source:item.source,step:proposed};
        this.onPropose(item.source,proposed);
        clearTimeout(this.nudgeTimer);
        this.nudgeTimer=setTimeout(()=>this.finishNudge(true),90);
        this.present();
    }
    finishNudge(commit){
        const pending=this.nudge;
        if(!pending)return;
        clearTimeout(this.nudgeTimer);
        this.nudge=null;this.nudgeTimer=null;this.sliderPreview=null;
        if(!commit)return;
        const item=this.page===pending.page && this.view && (this.view.buttons||[])
            .find(t=>t.kind==='slider'&&t.source===pending.source&&t.enabled!==false);
        if(item&&item.step!==pending.step)this.invoke(pending.command);
        this.present();
    }
    activate(target) {
        this.finishNudge(true);
        this.focus[this.page]=target.focusKey||target.command;
        this.onFocus(target.command);
        this.invoke(target.command);
    }
    controller(v) {
        if(this.inputPaused||!this.owns()||!this.front||!this.gpu.grabbing)return;
        const k=Number(v.frontRotaryEncoderOperation), b=Number(v.frontRotaryEncoderPushButton), d=Number(v.frontRotaryEncoderDeflection);
        if(!Number.isInteger(k)||k<0||k>65535||b===15&&d===15){this.cancelHold();this.lastCcu=null;return;}
        const last=this.lastCcu;this.lastCcu={k,b,d};if(!last)return;
        const items=targets(this.page,this.view).filter(t=>t.enabled!==false);if(!items.length)return;
        const cur=this.selected(items),i=items.indexOf(cur);
        let delta=((k-last.k+32768)&65535)-32768;
        if(Math.abs(delta)>64)delta=0;
        const horizontal=tiltAxis(d,4,10), vertical=tiltAxis(d,7,1);
        const pressedHorizontal=horizontal&&horizontal!==tiltAxis(last.d,4,10);
        if(this.hold && this.hold.source==='controller' &&
            ((b!==1&&b!==2)||delta||d!==last.d||this.hold.command!==cur.command)) this.cancelHold();
        if(cur.kind==='slider' && ((pressedHorizontal&&!this.view.edit)||(delta&&this.view.edit))){
            this.nudgeSlider(cur,delta||horizontal);
            if((b===1||b===2)&&last.b!==1&&last.b!==2)this.activate(cur);
            return;
        }
        if(pressedHorizontal){
            this.finishNudge(true);
            const content=items.filter(t=>t.kind!=='section');
            const dest=horizontal<0?items.find(t=>t.kind==='section'&&t.selected):
                content.find(t=>(t.focusKey||t.command)===this.contentFocus[this.page])||content[0];
            if(dest){this.focus[this.page]=dest.focusKey||dest.command;this.present();}
            return;
        }
        if(!delta && vertical!==tiltAxis(last.d,7,1))delta=vertical;
        if(delta){this.finishNudge(true);const item=items[Math.max(0,Math.min(items.length-1,i+delta))];this.focus[this.page]=item.focusKey||item.command;this.present();}
        if((b===1||b===2)&&last.b!==1&&last.b!==2){
            const target=this.selected(items);
            if(target.holdMs)this.startHold(target,'controller');
            else this.activate(target);
        }
    }
    nativeFocus(command) {
        if(!this.page)return;
        this.focus[this.page]=command;
        if(command.indexOf('atlasNav:')!==0)this.contentFocus[this.page]=command;
        if(this.owns())this.present();
    }
    forgetForeground() {
        const gpu=this.gpu;
        // X_STATE has no frame or viewport id. On the same socket, wait for
        // SHOW(false) before accepting a new on-screen event after a reset.
        if(!gpu || !gpu.ready)this.awaitHidden=false;
        else if(this.confirmedFront)this.awaitHidden=true;
        const previous=this.front;
        this.cancelHold(false);
        this.covered=false;
        this.confirmedFront=false;
        this.front=false;
        if(previous)this.onFocus(null);
    }
    release() {
        this.covered=false;
        this.cancelHomeRetry();
        clearTimeout(this.socketProbe);
        this.socketProbe=null;
        this.clearRenderDeadline();
        clearTimeout(this.foregroundTimer);
        this.foregroundTimer=null;
        this.recoveringForeground=false;
        const gpu=this.gpu;
        if(gpu){
            if(gpu.ready)gpu.claim([]);
            gpu.grab(false);
            gpu.show(false);
            // A hidden surface can stop producing TICK. Discard a pending
            // frame instead of keeping its backpressure across a SHOW.
            if(gpu.waiting)this.disconnectRenderer();
        }
        this.lastCcu=null;this.finishNudge(false);this.cancelTouch(false);this.placement=null;this.dirty=false;this.front=false;
        this.suspended=false;this.inputPaused=false;this.inputFrame=false;
    }
    disconnectRenderer() {
        const gpu=this.gpu;
        if(!gpu)return;
        this.gpu=null;
        this.confirmedFront=false;
        this.awaitHidden=false;
        this.viewport=null;
        gpu.close();
    }
    close() {
        this.release();this.page=null;this.disconnectRenderer();
    }
}
module.exports={Stage,drawPng,scene,sceneAtSize,targets,actionTarget,width,height,contentLeft,summaryHeight};
