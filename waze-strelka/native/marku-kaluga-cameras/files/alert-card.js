'use strict';
const zlib = require('zlib');
const composition = require('./card-composition');
const {select: selectLimit} = require('./display-limit');
const fonts = require('./camera-font.json').sizes.map(s => Object.assign({}, s, { pixels: zlib.inflateSync(Buffer.from(s.alpha,'base64')) }));
const width = 320, height = 96;
const types = ['speed', 'lane', 'redlight', 'average', 'belt', 'stopline', 'pedestrian', 'phone', 'signs_marking', 'road_position', 'camera'];
const captureSides = ['front', 'rear', 'both'];
const controlTitles = {
    speed:'Скорость', lane:'Полоса', redlight:'Светофор', average:'Ср. скорость',
    belt:'Ремень', stopline:'Стоп-линия', pedestrian:'Переход', phone:'Телефон',
    signs_marking:'Разметка', road_position:'Положение ТС', camera:'Камера'
};
function confirmedDirection(alert) {
    if (alert.captureDirectionVerified === true && captureSides.includes(alert.captureDirection)) return alert.captureDirection;
    const capture = alert.capture;
    return capture && capture.source === 'owner' && capture.verified === true && captureSides.includes(capture.side) ?
        capture.side : 'unknown';
}
function orientationOf(alert) {
    const capture = alert.capture || {}, facing = alert.cameraFacing || {}, speedcam = alert.speedcamApproach || {};
    const bearing = value => Number.isFinite(value) && value >= 0 && value < 360;
    if (capture.source === 'gibdd-text' && capture.verified === true && captureSides.includes(capture.side) &&
        alert.controlScope === 'enforcement-location') {
        return {kind: 'traffic', side: capture.side, bearingsDeg: []};
    }
    if (!alert.gpsHeld && speedcam.source === 'SpeedCamOnLine' && /^sco:[a-f0-9]{20}$/.test(speedcam.id) && bearing(speedcam.courseDeg)) {
        return {kind: 'flow', bearingsDeg: [speedcam.courseDeg]};
    }
    if (capture.source === 'osm-relation' && bearing(capture.flowDeg)) {
        return {kind: 'flow', bearingsDeg: [capture.flowDeg]};
    }
    if (capture.source === 'osm-direction' && capture.verified === true && facing.state === 'mapped' && Array.isArray(facing.bearingsDeg)) {
        const bearingsDeg = Array.from(new Set(facing.bearingsDeg.filter(bearing)));
        if (bearingsDeg.length) return {kind: 'lens', bearingsDeg};
    }
    if (!alert.gpsHeld && alert.roadConfirmed === true && bearing(alert.approachCourseDeg)) {
        return {kind: 'approach', bearingsDeg: [alert.approachCourseDeg]};
    }
    return null;
}
function nextCameraOf(alert) {
    const next = alert.nextCamera;
    if (!next || alert.roadConfirmed !== true || alert.gpsHeld || alert.test || alert.calibration ||
        !next.id || next.id === alert.id || next.id === alert.displayId ||
        !Number.isFinite(alert.distanceM) || !Number.isFinite(next.distanceM) || next.distanceM <= alert.distanceM) return null;
    return {distanceM: Math.round(next.distanceM), type: types.includes(next.type) ? next.type : 'camera'};
}
function presentation(alert) {
    alert = alert || {};
    const supported = value => types.indexOf(value) >= 0;
    const controlOrder = ['redlight', 'belt', 'stopline', 'pedestrian', 'phone', 'lane', 'average', 'speed', 'signs_marking', 'road_position', 'camera'];
    const known = Array.isArray(alert.controls) ? controlOrder.filter(type => alert.controls.includes(type)) : [];
    const controls = known.length ? known.slice(0, 3) : [supported(alert.type) ? alert.type : 'camera'];
    const validLimit = value => Number.isInteger(value) && value > 0 && value <= 300;
    const roadLimit = alert.roadConfirmed === true && validLimit(alert.limitKmh) ? Math.round(alert.limitKmh) : null;
    const selected = alert.displayLimit || selectLimit(alert);
    const limit = selected.value, limitScope = selected.scope;
    const rawSpeed = Number.isFinite(alert.speedKmh) && alert.speedKmh >= 0 && alert.speedKmh <= 400 ? alert.speedKmh : null;
    const speed = rawSpeed === null ? null : Math.round(rawSpeed), warning = alert.speedWarning || {};
    const overspeed = alert.roadConfirmed === true && alert.overspeed === true && roadLimit !== null && roadLimit === limit && rawSpeed !== null && rawSpeed > roadLimit;
    // The red threshold follows the integer actually on screen. Flash and
    // audio offsets never move it, nor can a stale/ambiguous limit trigger it.
    const speedRed = !alert.test && !alert.calibration && !alert.gpsHeld &&
        alert.filterMatched !== false && alert.roadConfirmed === true &&
        selected.state === 'known' && Number.isInteger(limit) && limit > 0 && limit <= 300 &&
        (roadLimit === limit || (roadLimit === null && ['posted','map'].includes(limitScope))) &&
        warning.speedUsable === true &&
        speed !== null && speed > limit + 20;
    const hiddenBoundary = Number.isFinite(warning.displayBoundaryKmh) && rawSpeed > warning.displayBoundaryKmh && speed <= warning.displayBoundaryKmh ? warning.displayBoundaryKmh :
        overspeed && speed <= roadLimit ? roadLimit : null;
    const direction = confirmedDirection(alert);
    const distanceStale = alert.gpsHeld === true;
    const distance = Number.isFinite(alert.displayDistanceM) && alert.displayDistanceM >= 0 ? alert.displayDistanceM : alert.distanceM;
    return { controls, extraControls: Math.max(0, known.length - controls.length), limit, limitScope, speed, speedRed,
        speedText:speed===null?'—':hiddenBoundary===null?String(speed):'>'+hiddenBoundary, direction, captureClass: direction, orientation: orientationOf(alert), nextCamera: nextCameraOf(alert),
        distance: !distanceStale && Number.isFinite(distance) && distance >= 0 ? Math.round(distance) : null, distanceStale,
        mode: alert.positionKind === 'intersection' ? 'Ориентир' : alert.roadConfirmed === true ? (alert.controlScope === 'enforcement-location' ? 'Рубеж' : 'По дороге') : 'Рядом',
        mappedApproach: alert.mappedApproach === true && alert.gpsHeld !== true,
        test: alert.test === true, calibration: alert.calibration === true, decoy: !!(alert.decoyReport && alert.decoyReport.state === 'reported'),
        overspeed, flashActive:overspeed&&warning.flashActive===true, flashPhase:overspeed&&warning.flashActive===true&&warning.flashPhase===true };
}
function distanceText(distance) {
    if (distance === null) return '—';
    return distance >= 1000 ? (distance / 1000).toFixed(1).replace('.', ',') + ' км' : distance + ' м';
}
function card(alert, _target, profile) {
    alert = alert || {};
    const model=presentation(alert), px=Buffer.alloc(width*height*4);
    const white = [244, 247, 250], amber = [255, 190, 94], muted = [184, 194, 204];
    const ink = [12, 17, 24], red = [255, 90, 88], opticsInk = [128, 220, 209], edgeInk = [60, 77, 86];
    let compactCapture = false;
    function put(x,y,color,alpha) {
        if (compactCapture) {
            x = 189 + (x - 198) * .82;
            y = 32 + (y - 4) * .59;
        }
        x=Math.round(x);y=Math.round(y);if(x<0||x>=width||y<0||y>=height||alpha<=0)return;
        const off=(y*width+x)*4,a=alpha/255,b=px[off+3]/255,out=a+b*(1-a);
        for(let c=0;c<3;c++)px[off+c]=Math.round((color[c]*a+px[off+c]*b*(1-a))/out);
        px[off+3]=Math.round(out*255);
    }
    function rect(x,y,w,h,color,alpha){for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)put(i,j,color,alpha===undefined?255:alpha);}
    function circle(x,y,r,color){for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++)if(i*i+j*j<=r*r)put(x+i,y+j,color,255);}
    const f = size => fonts.find(v=>v.size===size);
    function text(value,x,baseline,size,color,maxWidth) {
        const font=f(size), start=x;
        for(const ch of String(value)) {
            const g=font.glyphs[ch.codePointAt(0)]||font.glyphs[63];if(!g)continue;
            if(maxWidth && x-start+g[6]>maxWidth)break;
            for(let j=0;j<g[3];j++)for(let i=0;i<g[2];i++)put(x+g[4]+i,baseline+g[5]+j,color,font.pixels[(g[1]+j)*font.atlasW+g[0]+i]);
            x+=g[6];
        }
    }
    function measure(value, size) {
        const glyphs = f(size).glyphs;
        return Array.from(String(value)).reduce((total, c) => total + (glyphs[c.codePointAt(0)] || glyphs[63])[6], 0);
    }
    function centered(value, x, baseline, size, color) {
        text(value, x - measure(value, size) / 2, baseline, size, color);
    }
    function rightAligned(value, x, baseline, size, color) {
        text(value, x - measure(value, size), baseline, size, color);
    }
    function outline(x,y,w,h,color){rect(x,y,w,1,color);rect(x,y+h-1,w,1,color);rect(x,y,1,h,color);rect(x+w-1,y,1,h,color);}
    function line(x1, y1, x2, y2, color, thickness) {
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))));
        for (let i = 0; i <= steps; i++) {
            const x = Math.round(x1 + (x2 - x1) * i / steps), y = Math.round(y1 + (y2 - y1) * i / steps);
            rect(x, y, thickness, thickness, color);
        }
    }
    function cameraBody(x, y, color) {
        rect(x + 2, y, 9, 7, color);
        rect(x, y + 2, 3, 4, color);
        rect(x + 5, y + 2, 4, 2, ink);
    }
    function drawCapture(side) {
        // Top-down vehicle with its bonnet at the top and red tail lamps at the bottom.
        rect(201, 26, 18, 31, white); rect(203, 22, 14, 36, white);
        rect(206, 20, 8, 39, white); rect(203, 30, 14, 5, ink);
        rect(204, 35, 12, 2, ink); rect(205, 37, 10, 1, ink);
        rect(198, 34, 3, 2, white); rect(219, 34, 3, 2, white);
        rect(204, 48, 12, 5, ink);
        rect(202, 55, 4, 2, red); rect(214, 55, 4, 2, red);
        // The arrow head terminates at the corresponding bumper, not at the lens.
        function beam(front) {
            const cameraY = front ? 4 : 69, tipY = front ? 19 : 60, sign = front ? -1 : 1;
            const frame = Number.isFinite(alert.opticsFrame) ? Math.min(3, Math.max(0, alert.opticsFrame)) / 3 : 0;
            const style = alert.opticsStyle;
            const startY = cameraY + 3;
            if (style === 'trail') {
                // A stepped path with two travelling chevrons. Both bend toward the bumper.
                line(234, startY, 222, startY, opticsInk, 2);
                line(222, startY, 214, tipY, opticsInk, 2);
                for (let i = 0; i < 2; i++) {
                    const t = (frame + i / 2) % 1;
                    const x = 222 - 8 * t, y = startY + (tipY - startY) * t;
                    line(x + 4, y - sign, x, y, white, 2);
                    line(x, y, x + 1, y + sign * 4, white, 2);
                }
            } else if (style === 'pulse') {
                // Wavefronts widen along the optical axis; the bright one travels towards the vehicle.
                for (let i = 0; i < 3; i++) {
                    const t = (frame + i / 3) % 1;
                    const x = 229 - 13 * t, y = startY + (tipY - startY) * t;
                    const span = 2 + 3 * t, color = i === 0 ? white : opticsInk;
                    line(x - span / 2, y + sign * span, x, y, color, 2);
                    line(x, y, x + span, y - sign * span / 2, color, 2);
                }
            } else {
                line(230, startY, 214, tipY, opticsInk, 2);
                if (style === 'beam') {
                    // The outside edge stays still so the direction is legible at every phase.
                    line(230, startY - sign * 2, 219, tipY + sign * 4, opticsInk, 1);
                    circle(Math.round(228 - 12 * frame), Math.round(startY + (tipY - startY) * frame), 2, white);
                }
            }
            cameraBody(230, cameraY, opticsInk);
            line(214, tipY, 217, tipY + sign * 6, opticsInk, 2);
            line(214, tipY, 221, tipY - sign, opticsInk, 2);
        }
        if (side === 'front' || side === 'both') beam(true);
        if (side === 'rear' || side === 'both') beam(false);
        if (side === 'unknown') {
            cameraBody(228, 26, muted);
            text('?', 226, 51, 18, muted);
        }
    }
    function icon(type,x,y) {
        outline(x,y,22,22,amber);
        if(type==='redlight') {circle(x+11,y+5,2,red);circle(x+11,y+11,2,amber);circle(x+11,y+17,2,white);}
        else if(type==='speed') {circle(x+11,y+11,7,white);circle(x+11,y+11,5,ink);for(let k=0;k<5;k++)rect(x+11+k,y+12-k,2,2,amber);}
        else if(type==='signs_marking') {rect(x+4,y+16,14,2,white);rect(x+5,y+6,4,2,amber);rect(x+12,y+6,4,2,amber);}
        else if(type==='road_position') {rect(x+4,y+4,2,14,white);rect(x+16,y+4,2,14,white);outline(x+8,y+8,7,8,amber);}
        else if(type==='lane') {rect(x+5,y+4,2,14,white);rect(x+15,y+4,2,14,white);rect(x+10,y+4,2,4,amber);rect(x+10,y+12,2,5,amber);}
        else if(type==='belt') {for(let k=4;k<18;k++)rect(x+k,y+21-k,2,2,white);rect(x+9,y+8,5,5,amber);}
        else if(type==='phone') {outline(x+6,y+3,10,16,white);rect(x+8,y+5,6,9,amber);rect(x+10,y+16,2,1,white);}
        else if(type==='average') {circle(x+11,y+11,7,white);circle(x+11,y+11,5,ink);rect(x+10,y+6,2,6,amber);rect(x+11,y+10,5,2,amber);}
        else if(type==='stopline') {rect(x+4,y+15,14,3,white);rect(x+10,y+4,2,8,amber);}
        else if(type==='pedestrian') {circle(x+11,y+5,2,white);rect(x+10,y+9,2,8,white);rect(x+6,y+12,10,2,amber);}
        else {rect(x+4,y+7,14,10,white);rect(x+6,y+4,6,3,white);circle(x+12,y+12,4,ink);circle(x+12,y+12,2,amber);}
    }
    function bounded(value, maxWidth) {
        if (measure(value, 18) <= maxWidth) return value;
        while (value.length && measure(value + '...', 18) > maxWidth) value = value.slice(0, -1);
        return value + '...';
    }
    function arrow(x, y, degrees, color) {
        const angle = degrees * Math.PI / 180;
        const horizontal = Math.sin(angle), vertical = -Math.cos(angle);
        const tipX = x + horizontal * 10, tipY = y + vertical * 10;
        const baseX = tipX - horizontal * 7, baseY = tipY - vertical * 7;
        line(x - horizontal * 9, y - vertical * 9, tipX, tipY, color, 2);
        line(tipX, tipY, baseX - vertical * 4, baseY + horizontal * 4, color, 2);
        line(tipX, tipY, baseX + vertical * 4, baseY - horizontal * 4, color, 2);
    }
    function drawDirection() {
        let label = {front: 'В лоб', rear: 'В спину', both: 'Обе стороны'}[model.direction];
        const orientation = model.orientation;
        if (label) {
            compactCapture = true;
            drawCapture(model.direction);
            compactCapture = false;
        } else if (orientation && orientation.kind === 'traffic') {
            if (orientation.side !== 'front') arrow(196, 50, 0, opticsInk);
            if (orientation.side !== 'rear') arrow(213, 50, 180, opticsInk);
            label = {both: 'Оба потока', rear: 'Попутный', front: 'Встречный'}[orientation.side];
        } else if (orientation && orientation.bearingsDeg.length) {
            const bearings = orientation.bearingsDeg;
            bearings.slice(0, 2).forEach((value, i) => arrow(bearings.length === 1 ? 206 : 194 + i * 22, 52, value, opticsInk));
            const cardinal = ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'];
            const compass = bearings.length === 1 ? ' ' + cardinal[Math.round(bearings[0] / 45) % 8] :
                bearings.length > 2 ? ' +' + (bearings.length - 2) : '';
            label = {lens: 'Объектив', flow: 'Поток', approach: 'Подход'}[orientation.kind] + compass;
        } else {
            compactCapture = true;
            drawCapture('unknown');
            compactCapture = false;
            label = model.mappedApproach ? 'По дороге' : 'Сторона н/д';
        }
        rightAligned(bounded(label, 122), 305, 92, 18, model.direction !== 'unknown' || orientation ? opticsInk : muted);
    }

    function calibrationOutline() {
        // Mark only this card's boundary. It cannot obscure the whole panel.
        outline(0,0,width,height,amber);
        [[0,0],[width-9,0],[0,height-9],[width-9,height-9]].forEach(p=>{rect(p[0],p[1],9,2,white);rect(p[0],p[1],2,9,white);});
    }

    const content = composition.normalizeProfile(profile);
    if (!composition.hasContent(content) && !model.test && !model.calibration) return px;
    // The same layout goes to both targets; opacity, brightness and placement are driver profiles.
    const radius = 9;
    for (let y = 0; y < height; y++) {
        const corner = Math.max(radius - Math.min(y, height - 1 - y), 0);
        const inset = Math.round(radius - Math.sqrt(radius * radius - corner * corner));
        rect(inset, y, width - inset * 2, 1, ink, 218);
    }
    const showMode = content.status || model.test || model.calibration;
    const next = model.nextCamera;
    const status = model.calibration ? 'КАЛИБР.' : model.test ? 'ТЕСТ' :
        model.distanceStale ? 'Нет GPS' : model.decoy ? 'Муляж' :
        next ? 'Далее ' + distanceText(next.distanceM) : model.mode;
    if (content.types) {
        const titleRoom = showMode ? 255 - measure(status, 18) : 273;
        cameraBody(14, 14, amber);
        text(bounded(controlTitles[model.controls[0]], titleRoom), 32, 24, 18, amber);
    }
    if (showMode) rightAligned(status, 305, 24, 18, model.test || model.calibration || model.distanceStale || model.decoy ? amber : muted);
    if (content.types || showMode) rect(14, 30, 291, 1, edgeInk);
    if (content.limit) {
        const sources = {posted: 'Знак', map: 'Карта', speedcam: 'База', camera: 'База', conflict: 'Спор'};
        const source = sources[model.limitScope];
        if (model.limit !== null) {
            circle(42, 55, 18, model.limitScope === 'road' || model.limitScope === 'posted' ? red : amber);
            circle(42, 55, 14, white);
            centered(model.limit, 42, 62, 18, ink);
        } else centered('н/д', 42, 62, 18, muted);
        centered(source || 'Лимит', 42, 92, 18, source ? amber : muted);
    }
    if (content.distance) {
        const value = distanceText(model.distance);
        text(value, 80, 60, measure(value, 24) <= 100 ? 24 : 18, white, 100);
    }
    if (content.types) {
        model.controls.forEach((type, index) => icon(type, 80 + index * 23, 71));
        if (model.extraControls) text('+' + model.extraControls, 150, 88, 18, amber, 38);
    }
    if (content.direction) drawDirection();
    if (content.speed) {
        const speedInk = model.speedRed ? (model.flashActive && !model.flashPhase ? [255, 54, 51] : red) :
            model.overspeed && (!model.flashActive || model.flashPhase) ? amber : white;
        const size = measure(model.speedText, 32) <= 78 ? 32 : 24;
        rightAligned(model.speedText, 305, 60, size, speedInk);
        rightAligned('км/ч', 305, 76, 18, muted);
    }
    if (model.calibration) calibrationOutline();
    return px;
}
module.exports={card,width,height,presentation};
