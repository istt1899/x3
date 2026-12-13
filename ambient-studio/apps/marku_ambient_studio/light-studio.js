'use strict';

const { drawCabin } = require('./cabin');
const { sample } = require('./lin');
const scenes = require('./scenes');
const { drawHeadlights } = require('./headlight-art');
const { cycleMs, modes, flashLengths, intervals, orderNames, lampLabel, strobeFrames, frameAt } = require('./headlight-preview');

const { strobePrefs, strobeProgram, defaults: strobeDefaults, setting: strobeSetting, key: leverSetting } = require('./strobe-lever');

const sequences = [
    { name: 'Вместе', frames: [0, 3, 0, 3] },
    { name: 'По очереди', frames: [1, 0, 2, 0] },
    { name: 'Осмотр', frames: [1, 2, 3, 0] },
];
const presets = [
    { name: 'Янтарь', upper: [255, 156, 50], lower: [192, 77, 32], bright: 65 },
    { name: 'Ледник', upper: [80, 186, 242], lower: [54, 100, 220], bright: 55 },
    { name: 'Сумерки', upper: [162, 109, 244], lower: [57, 69, 156], bright: 35 },
];
const holds = [500, 1000, 1500, 2000];
const defaultTimes = [1000, 1000, 1000, 1000];
const sections = [[0, 'Фары и эффекты', 246], [1, 'Салон', 153], [2, 'Проверка', 188]];
const zoneNames = { upper: 'Верхняя зона', lower: 'Нижняя зона' };
const model = sample();
const C = {
    bg: '#10171d', panel: '#18222a', stage: '#121b23', border: '#40515b', soft: '#263741',
    text: '#eff4f2', dim: '#b5c5c8', accent: '#aad8e3', active: '#254c58',
    warm: '#f4c58c', ok: '#a8dfbd', fault: '#ffb4aa',
};
const seconds = (ms) => String(ms / 1000).replace('.', ',') + ' с';
const validFrames = (xs) => Array.isArray(xs) && xs.length === 4 && xs.every((v) => Number.isInteger(v) && v >= 0 && v <= 3);
const validTimes = (xs) => Array.isArray(xs) && xs.length === 4 && xs.every((v) => holds.includes(v));
const lookFor = (p) => ({ kind: 'solid', upper: { rgb: p.upper.slice(), bright: p.bright }, lower: { rgb: p.lower.slice(), bright: p.bright }, speed: 2 });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const total = (times) => times.reduce((sum, ms) => sum + ms, 0);

function lightStudio(ctx, control, lights, redraw, go, vehicle = {}) {
    const { settings } = ctx;
    let section = 0, frame = 0, report = null, saved = false, zone = null;
    let lastEdit = null, lastCabin = null, elapsed = 0, started = null;
    let lastPreviewFrame = -1, previewScale = 1, screenOrder = 0;
    let showStrobe = false, showGuide = false, confirmation = 0, testPreview = null, previewFinished = false;
    const { headlights } = vehicle;
    let strobe = strobePrefs(settings), saveError = '';
    function saveStrobe(key, value) {
        const disarm = key === leverSetting && !value;
        const saved = settings.set(key, value, { requireSave: !disarm });
        saveError = saved ? '' : disarm ? 'Рычаг выключен до перезапуска · ошибка сохранения' : 'Настройка стробоскопа не сохранилась';
        strobe = strobePrefs(settings);
        return saved;
    }
    const leverEnabled = () => settings.get(leverSetting) === true;
    function toggleLever() {
        resetPreview();
        saveStrobe(leverSetting, !leverEnabled());
    }
    const hardwareStatus = () => headlights ? headlights.status() :
        { busy: false, note: '', blocked: 'На этом стенде доступен экранный тест' };

    function resetPreview() {
        testPreview = null;
        previewFinished = false;
        confirmation = 0;
    }
    function openStrobe(value) {
        resetPreview();
        timing(true);
        if (!value && headlights && headlights.stopManual) headlights.stopManual();
        showStrobe = value;
        showGuide = false;
    }
    function toggleGuide() {
        resetPreview();
        showGuide = !showGuide;
    }
    function configure(key, value) {
        const previous = testPreview;
        resetPreview();
        if (key === 'scale') previewScale = value;
        else if (key === 'order') screenOrder = value;
        else if (!saveStrobe(strobeSetting, { ...strobe, [key]: value })) return;
        if (key === 'mode') screenOrder = 0;
        if (!previous) return;
        if (previous.started !== null) playStrobe();
        else if (key !== 'mode') {
            const steps = previewSteps();
            testPreview = { steps, started: null, index: Math.min(previous.index, steps.length - 1) };
        }
    }
    function previewSteps() {
        return strobeFrames(strobe.mode, strobe.burst, screenOrder, flashLengths[strobe.flash],
            intervals[strobe.rate], strobe.mode === 0 && strobe.fog);
    }
    function playStrobe() {
        const wasPlaying = testPreview && testPreview.started !== null;
        resetPreview();
        if (!wasPlaying) testPreview = { steps: previewSteps(), started: Date.now(), index: 0 };
    }
    function previewIndex() {
        if (!testPreview) return -1;
        if (testPreview.started === null) return testPreview.index;
        const elapsedMs = (Date.now() - testPreview.started) / previewScale;
        const span = testPreview.steps.reduce((sum, step) => sum + step.ms, 0);
        const limit = strobe.mode === 3 ? span : cycleMs;
        const index = elapsedMs >= 0 && elapsedMs < limit ? frameAt(testPreview.steps, elapsedMs % span) : -1;
        if (index >= 0) return index;
        resetPreview();
        previewFinished = true;
        return -1;
    }
    function stepPreview(direction) {
        const index = previewIndex();
        const steps = testPreview ? testPreview.steps : previewSteps();
        resetPreview();
        testPreview = { steps, started: null, index: Math.max(0, Math.min(steps.length - 1, index + direction)) };
    }
    function runBMW() {
        const status = hardwareStatus();
        if (status.busy) { headlights.stop(); return; }
        if (!headlights || status.blocked || status.recovery || strobe.mode === 3) { confirmation = 0; return; }
        if (confirmation > Date.now()) {
            confirmation = 0;
            void headlights.start(strobeProgram(settings));
        } else {
            resetPreview();
            confirmation = Date.now() + 10000;
        }
    }
    const validSequence = (value) => Number.isInteger(value) && value >= 0 && value <= sequences.length;
    const chosen = () => {
        const value = settings.get('studioSequence');
        return validSequence(value) ? value : 2;
    };
    const custom = () => {
        const stored = settings.get('studioFrames');
        return validFrames(stored) ? stored.slice() : [0, 0, 0, 0];
    };
    const customTimes = () => {
        const stored = settings.get('studioTimes');
        return validTimes(stored) ? stored.slice() : defaultTimes.slice();
    };
    const frames = () => chosen() === 3 ? custom() : sequences[chosen()].frames;
    const durations = () => chosen() === 3 ? customTimes() : defaultTimes;
    const liveLights = () => Array.isArray(lights.lights) ? lights.lights : [];
    const zones = () => ctx.preview ? model : liveLights().filter((lamp) => !lamp.blind && !lamp.fault);
    const hasZone = (name) => zones().some((lamp) => lamp.part === name);
    const hasConflict = () => typeof vehicle.conflict === 'function' && !!vehicle.conflict();
    const canApply = () => ctx.preview || (liveLights().some((lamp) => !lamp.fault) &&
        !hasConflict() && lights.state !== 'finding' && !lights.error && !lights.readFail);
    function timing(reset) {
        if (reset) { elapsed = 0; started = null; return 0; }
        if (started !== null && Math.max(0, Date.now() - started) + elapsed >= total(durations())) {
            elapsed = total(durations());
            started = null;
        }
        return started === null ? elapsed : elapsed + Math.max(0, Date.now() - started);
    }
    function toggleTiming() {
        const point = timing();
        if (started !== null) { elapsed = point; started = null; return; }
        if (point >= total(durations())) elapsed = 0;
        started = Date.now();
    }
    function setSection(value) {
        if (section !== value) {
            openStrobe(false);
            zone = null;
            saved = false;
        }
        section = value;
    }
    function storeUndo() {
        lastEdit = { seq: chosen(), frame, frames: custom(), times: customTimes() };
        timing(true);
    }
    function selectSequence(i) {
        if (chosen() !== i) {
            storeUndo();
            settings.set('studioSequence', i);
        }
        frame = 0;
    }
    function edit(bit) {
        storeUndo();
        const xs = frames().slice(), times = durations().slice();
        if (bit) xs[frame] ^= bit;
        else times[frame] = holds[(holds.indexOf(times[frame]) + 1) % holds.length];
        settings.set('studioFrames', xs);
        settings.set('studioTimes', times);
        settings.set('studioSequence', 3);
    }
    function undo() {
        if (!lastEdit) return;
        timing(true);
        settings.set('studioFrames', lastEdit.frames);
        settings.set('studioTimes', lastEdit.times);
        settings.set('studioSequence', lastEdit.seq);
        frame = lastEdit.frame;
        lastEdit = null;
    }
    function changeCabin(look) {
        if (look ? !canApply() : !control.on()) return;
        if (look && control.on() && same(control.look(), look)) { zone = null; return; }
        lastCabin = { look: control.look(), on: control.on() };
        if (look) {
            control.setLook(look);
            if (vehicle.activate) vehicle.activate();
        } else control.carColour();
        lastCabin.expected = { look: control.look(), on: control.on() };
        zone = null;
        saved = false;
    }
    function canUndoCabin() {
        return lastCabin && (!lastCabin.on || canApply()) &&
            same(lastCabin.expected, { look: control.look(), on: control.on() });
    }
    function undoCabin() {
        if (!canUndoCabin()) return;
        if (lastCabin.on) {
            control.setLook(lastCabin.look);
            if (vehicle.activate) vehicle.activate();
        } else control.carColour();
        lastCabin = null;
        zone = null;
        saved = false;
    }
    function check() {
        const colour = scenes.lightAt(lookFor(presets[0]), { part: 'upper', y: 0 }, 0);
        const storage = [['studioSequence', validSequence], ['studioFrames', validFrames], ['studioTimes', validTimes]];
        const validStorage = storage.every(([key, valid]) => {
            const value = settings.get(key);
            return value === undefined || valid(value);
        });
        report = [
            ['Модель салона', model.some((l) => l.part === 'upper') && model.some((l) => l.part === 'lower')],
            ['Цвет и яркость', scenes.hex(colour.rgb) === '#ff9c32' && colour.bright === 65],
            ['Кадры фар', validStorage && sequences.every((s) => validFrames(s.frames))],
        ];
    }

    function draw(cv, t) {
        const label = (value, x, y, size, color = C.text, align = 'left', bold = false) => cv.text(
            value, x, y, size, color, { align, font: bold ? 'bold' : 'label', literal: true }
        );
        const title = (value, x, y) => label(value, x, y, 34, C.text, 'left', true);
        const rule = (a, b, y) => cv.line(a, y, b, y, 1, C.border);
        const target = (x, y, w, h, key, fn, enabled = true) => {
            if (enabled && cv.own && cv.target) cv.target(x, y, w, h, () => { fn(); return redraw(); }, 'studio-' + key);
        };
        function button(x, y, w, h, name, key, fn, { selected = false, primary = false, enabled = true } = {}) {
            cv.roundRect(x, y, w, h, 9, primary && enabled ? C.accent : selected ? C.active : C.soft);
            cv.strokeRoundRect(x, y, w, h, 9, selected ? 2 : 1, selected ? C.accent : C.border);
            const fg = !enabled ? C.dim : primary ? C.bg : C.text;
            const options = { font: 'bold', literal: true };
            let size = 24;
            if (cv.textWidth) while (size > 19 && cv.textWidth(name, size, options) > w - 22) size--;
            label(name, x + w / 2, y + h / 2 + size * 0.31, size, fg, 'center', true);
            target(x, y, w, h, key, fn, enabled);
        }

        cv.roundRect(16, 42, 1568, 470, 14, C.bg);
        let tabX = 26;
        sections.forEach(([value, name, width]) => {
            const selected = section === value;
            button(tabX, 49, width, 52, name, 'section' + value, () => setSection(value), { selected });
            tabX += width + 12;
        });
        label(ctx.preview ? 'Эмулятор iDrive' : 'Студия света', 1552, 82, 23, C.dim, 'right');
        cv.roundRect(26, 115, 575, 380, 14, C.panel);
        cv.roundRect(617, 115, 957, 380, 14, C.panel);

        if (section === 0) {
            const xs = frames(), times = durations(), length = total(times), point = timing();
            const frameIndex = point > 0 || started !== null
                ? frameAt(times.map((ms) => ({ ms })), point) : frame;
            const hardware = showStrobe ? hardwareStatus() : null;
            if (hardware && hardware.busy && testPreview) resetPreview();
            const previewFrame = showStrobe ? previewIndex() : -1;
            lastPreviewFrame = previewFrame;
            const step = testPreview && previewFrame >= 0 ? testPreview.steps[previewFrame] : null;
            const playing = testPreview && testPreview.started !== null;
            const mask = showStrobe ? (step ? step.mask : 0) : (xs[frameIndex] || 0);
            title('Фары BMW', 48, 158);
            if (showStrobe && !showGuide) {
                button(296, 125, 283, 44, previewScale === 1 ? 'Предпросмотр · 1×' : 'Замедленно · ¼×',
                    'strobe-scale', () => configure('scale', previewScale === 1 ? 4 : 1), { enabled: !hardware.busy });
            } else label('Экранный предпросмотр', 575, 158, 22, C.accent, 'right');
            cv.roundRect(48, 177, 531, 220, 10, C.stage);
            drawHeadlights(cv, mask);
            if (mask & 48) label('Вид сзади', 565, 382, 21, C.dim, 'right');
            label(lampLabel(mask), 48, 424, 24, C.text, 'left', true);
            if (!showStrobe) {
                label(frameIndex < 0 ? 'Тест завершён' : 'Кадр ' + (frameIndex + 1) + ' из 4',
                    575, 424, 21, C.dim, 'right');
            } else if (step) {
                label('Кадр ' + (previewFrame + 1) + ' из ' + testPreview.steps.length + ' · ' + step.ms + ' мс',
                    575, 424, 21, C.dim, 'right');
            }
            if (showStrobe && !showGuide) {
                button(48, 435, 177, 43, 'К редактору', 'strobe-toggle', () => openStrobe(false));
                button(235, 435, 167, 43, 'Пред. кадр', 'strobe-prev-frame', () => stepPreview(-1),
                    { enabled: !hardware.busy && previewFrame > 0 });
                button(412, 435, 167, 43, 'След. кадр', 'strobe-next-frame', () => stepPreview(1),
                    { enabled: !hardware.busy && (!step || previewFrame < testPreview.steps.length - 1) });
            } else {
                button(48, 435, 531, 43, showStrobe ? 'К редактору кадров' : 'Стробоскоп',
                    'strobe-toggle', () => openStrobe(!showStrobe), { primary: !showStrobe });
            }

            if (showStrobe) {
                const rateNames = ['до 1 Гц', 'до 2 Гц', 'до 3 Гц', 'до 4 Гц'];
                const screenOnly = strobe.mode === 3;
                const lever = headlights && headlights.leverStatus;
                const leverOn = leverEnabled();
                if (hardware.blocked || hardware.recovery) confirmation = 0;
                const confirming = confirmation > Date.now() && !screenOnly;
                title(showGuide ? 'Как включить фары' : 'Стробоскоп', 641, 158);
                const state = hardware.restoring ? 'Возвращаю управление…' : hardware.stopping ? 'Остановка…' :
                    hardware.learning ? 'Запоминаю дальний…' : hardware.checking ? 'Проверка блоков…' : hardware.busy ? 'Цикл BMW' : hardware.recovery ? 'Нужен возврат BMW' :
                        hardware.blocked ? 'Ожидание' : screenOnly && !showGuide ? 'Экранный режим' :
                            hardware.fault ? 'Проверьте причину' : leverOn && lever ?
                                (lever.signal() === null ? 'Жду сигнал рычага' : 'Запуск рычагом включён') : 'Условия стоянки подтверждены';
                label(state, 1542, 158, 22, hardware.busy || confirming ? C.warm : C.dim, 'right');
                const recoveryAction = () => { void headlights.recover(); };
                const canRecover = !!(headlights && hardware.recovery && !hardware.busy && !hardware.blocked);
                if (showGuide) {
                    label('1. Закрытая площадка, селектор в P, зажигание включено.', 641, 192, 24);
                    label('2. Выключите дальний и нажмите «Проверить блоки».', 641, 224, 24);
                    label(hardware.canLearnFlm ? '3. Нажмите «Запомнить дальний» и следуйте подсказкам.' :
                        '3. Выберите «Вместе» и «Дальний свет».', 641, 256, 24);
                    label('4. Включите «Рычаг». Коротко потяните и отпустите его 3 раза.', 641, 288, 23);
                    if (hardware.profile) label('Ответил · ' + hardware.profile, 641, 324, 23, C.accent);
                    const reason = saveError || hardware.note || hardware.blocked || 'Проверка блоков читает ответы BMW без вспышек.';
                    label(reason, 641, 358, 22, saveError || hardware.fault ? C.fault : C.dim);
                    if (hardware.recovery && !hardware.restoring) label(hardware.recovery, 1542, 324, 22, C.fault, 'right');
                    if (hardware.detail) label(hardware.detail, 641, 392, 22, C.dim);
                    const nextStep = hardware.note && hardware.blocked || (hardware.returned ? 'Управление возвращено BMW' : '');
                    if (nextStep) label(nextStep, 1542, 392, 20, C.dim, 'right');
                    else if (!hardware.detail && !hardware.busy) {
                        label('Положение «Рычаг» сохраняется после перезапуска iDrive.', 641, 392, 21, C.dim);
                    }
                    button(641, 424, 303, 53, hardware.recovery ? 'Вернуть управление BMW' : 'Проверить блоки', 'strobe-check',
                        hardware.recovery ? recoveryAction : () => { void headlights.checkBMW(); }, {
                            primary: true, enabled: hardware.recovery ? canRecover :
                                !!(headlights && headlights.checkBMW && !hardware.busy && !hardware.blocked),
                        });
                    if (hardware.canLearnFlm) {
                        button(956, 424, 284, 53, hardware.learned ? 'Обновить дальний' : 'Запомнить дальний', 'strobe-learn',
                            () => { void headlights.learnFlm(); }, { enabled: !hardware.busy && !hardware.recovery && !hardware.blocked });
                    } else {
                        button(956, 424, 284, 53, 'Выбрать Вместе', 'strobe-default', () => {
                            if (saveStrobe(strobeSetting, {
                                ...strobe, mode: strobeDefaults.mode, flash: strobeDefaults.flash, rate: strobeDefaults.rate, fog: false,
                            })) toggleGuide();
                        }, { enabled: !hardware.busy && !hardware.recovery });
                    }
                    button(1252, 424, 290, 53, hardware.busy ? 'Остановить' : 'К стробоскопу', 'strobe-guide',
                        hardware.busy ? () => headlights.stop() : toggleGuide, { enabled: !hardware.restoring && !hardware.stopping });
                    return;
                }
                modes.forEach(({ name }, i) => {
                    button(641 + i * 229, 176, 216, 49, name, 'strobe-mode' + i,
                        () => configure('mode', i), { selected: strobe.mode === i, enabled: !hardware.busy });
                });
                button(641, 241, 290, 50, 'Импульс · ' + flashLengths[strobe.flash] + ' мс', 'strobe-flash',
                    () => configure('flash', (strobe.flash + 1) % flashLengths.length), { enabled: !hardware.busy });
                button(946, 241, 290, 50, 'Частота · ' + rateNames[strobe.rate], 'strobe-rate',
                    () => configure('rate', (strobe.rate + 1) % intervals.length), { enabled: !hardware.busy });
                const lampChoice = screenOnly ? 'Все огни' : strobe.mode === 0 && strobe.fog ? 'Дальний / ПТФ' : 'Дальний свет';
                button(1251, 241, 291, 50, lampChoice, 'strobe-lamps', () => configure('fog', !strobe.fog),
                    { enabled: strobe.mode === 0 && !hardware.busy, selected: screenOnly || strobe.mode === 0 && strobe.fog });
                if (strobe.mode === 2) {
                    button(641, 302, 290, 45, 'Вспышек в серии · ' + strobe.burst, 'strobe-burst',
                        () => configure('burst', strobe.burst % 3 + 1), { enabled: !hardware.busy });
                    button(946, 302, 290, 45, screenOrder ? 'На экране · ' + orderNames[screenOrder] : 'Как на BMW · Обе', 'strobe-order',
                        () => configure('order', (screenOrder + 1) % orderNames.length), { enabled: !hardware.busy });
                }
                button(1251, 302, 291, 45, leverOn ? 'Рычаг · Вкл' : 'Рычаг · Выкл', 'strobe-lever',
                    toggleLever, { selected: leverOn, enabled: !!lever || ctx.preview });
                const duty = Math.round(100 * flashLengths[strobe.flash] / intervals[strobe.rate]);
                const previewNote = playing ? (strobe.mode === 2 && screenOrder ? 'Только экран' :
                    previewScale === 1 ? 'В реальном темпе' : 'В 4 раза медленнее') +
                    ' · свет ' + duty + '% периода · пауза ' + (intervals[strobe.rate] - flashLengths[strobe.flash]) + ' мс' : step
                    ? 'Покадровый просмотр' : previewFinished
                    ? 'Экранный тест завершён' : strobe.mode === 2 ? 'Обе фары вспыхивают сериями с паузами' :
                        strobe.mode === 1 ? 'На BMW нужны раздельные выходы фар' :
                            'Для первого запуска выберите «Вместе» и «Дальний свет»';
                const statusNote = saveError || (hardware.restoring ? 'Завершаю сеанс фар BMW…' :
                    hardware.recovery ? 'Возврат BMW не подтверждён · выполните возврат' :
                        confirming ? 'Убедитесь, что площадка закрыта, селектор в P и скорость 0' :
                        hardware.flashing ? 'Удерживайте рычаг дальнего для остановки' :
                            hardware.busy ? hardware.note :
                                screenOnly ? 'Световое шоу доступно на экране' :
                                    (hardware.note || hardware.blocked) || (leverOn ? 'Потяните и отпустите рычаг дальнего 3 раза' :
                                         'Включите «Рычаг» для запуска тройным морганием'));
                label(hardware.recovery && hardware.note && !step ? hardware.note : previewNote, 641, 372, 22, C.dim);
                label(statusNote, 641, 408, 22, saveError || hardware.fault || hardware.recovery ? C.fault : confirming ? C.warm : C.dim);
                if (hardware.note && hardware.blocked && hardware.blocked.startsWith('Повтор') && !screenOnly && !hardware.busy) {
                    label(hardware.blocked, 1542, 372, 20, C.dim, 'right');
                }
                const carAction = hardware.restoring ? 'Возврат управления…' : hardware.stopping ? 'Останавливаю…' :
                    hardware.busy ? 'Остановить фары' : confirming ? 'Подтвердить запуск' : 'Запустить фары';
                if (hardware.recovery && !hardware.busy) {
                    button(641, 424, 373, 53, 'Вернуть управление BMW', 'strobe-recover', recoveryAction, {
                        primary: true, enabled: canRecover,
                    });
                } else {
                    button(641, 424, 373, 53, carAction, 'strobe-bmw', runBMW, {
                        primary: true, enabled: !hardware.restoring && !hardware.stopping &&
                            (hardware.busy || (!screenOnly && !hardware.blocked)), selected: confirming,
                    });
                }
                button(1026, 424, 270, 53, playing ? 'Стоп на экране' : 'Предпросмотр',
                    'strobe-play', playStrobe, { enabled: !hardware.busy });
                button(1308, 424, 234, 53, 'Как включить', 'strobe-guide', toggleGuide, { enabled: !hardware.busy });
                return;
            }

            title('Редактор кадров', 641, 158);
            label('Длина сцены · ' + seconds(length), 1548, 158, 22, C.dim, 'right');
            sequences.map((s) => s.name).concat('Свой').forEach((name, i) => {
                button(641 + i * 229, 176, 216, 49, name, 'seq' + i, () => selectSequence(i), { selected: chosen() === i });
            });

            const stripX = 641, stripW = 901;
            let start = 0;
            xs.forEach((mask, i) => {
                const x = stripX + i * 229, selected = i === frameIndex;
                cv.roundRect(x, 239, 216, 88, 9, selected ? C.active : C.stage);
                cv.strokeRoundRect(x, 239, 216, 88, 9, selected ? 2 : 1, selected ? C.accent : C.border);
                label('Кадр ' + (i + 1), x + 14, 269, 22, C.text, 'left', true);
                label(seconds(times[i]), x + 202, 269, 22, C.dim, 'right');
                [1, 2].forEach((bit, j) => {
                    const ix = x + 14 + 99 * j, on = (mask & bit) !== 0;
                    cv.roundRect(ix, 281, 89, 30, 5, on ? C.accent : C.soft);
                    label(j ? 'Правая' : 'Левая', ix + 44.5, 302, 18, on ? C.bg : C.dim, 'center', true);
                });
                target(x, 239, 216, 88, 'frame' + i, () => { timing(true); frame = i; });
                const width = stripW * times[i] / length;
                cv.roundRect(stripX + start + 1, 337, width - 3, 6, 2, selected ? C.accent : C.border);
                start += width;
            });
            if (point > 0 || started !== null) {
                const marker = stripX + 4 + (stripW - 8) * point / length;
                cv.roundRect(marker - 3, 331, 6, 18, 3, C.warm);
            }
            button(641, 360, 276, 53, 'Левая фара', 'left', () => edit(1), { selected: !!(xs[frame] & 1) });
            button(929, 360, 276, 53, 'Правая фара', 'right', () => edit(2), { selected: !!(xs[frame] & 2) });
            button(1217, 360, 325, 53, 'Время кадра · ' + seconds(times[frame]), 'hold', () => edit(0));
            const playback = started !== null ? 'Пауза' : point > 0 && point < length ? 'Продолжить тест' : 'Тест кадров';
            button(641, 424, 358, 53, playback, 'play', toggleTiming, { primary: true });
            button(1011, 424, 160, 53, 'Сброс времени', 'play-reset', () => timing(true), { enabled: started !== null || point > 0 });
            button(1183, 424, 175, 53, 'Отменить', 'undo', undo, { enabled: !!lastEdit });
            button(1370, 424, 172, 53, 'К салону', 'back', () => setSection(1));
        } else if (section === 1) {
            title('Подсветка салона', 48, 158);
            const has = liveLights().length > 0, pending = lights.state === 'finding';
            const conflict = hasConflict();
            const stockAvailable = typeof vehicle.stock === 'function' && !!vehicle.stock();
            const followsMode = typeof control.target === 'function' && control.target().why === 'mode';
            const canChange = canApply();
            const partial = has && (!hasZone('upper') || !hasZone('lower'));
            const noReply = lights.error || lights.readFail;
            const summary = ctx.preview ? 'Модель салона' : conflict ? 'Подсветкой управляет другое приложение' :
                pending ? 'Поиск зон салона' : noReply ? 'Нет свежего ответа подсветки' :
                    !has ? 'Зоны салона не найдены' : partial ? 'Известна часть зон салона' : 'Известные зоны салона';
            label(summary, 48, 192, 22, conflict || noReply ? C.warm : C.dim);
            cv.roundRect(48, 208, 239, 267, 10, C.stage);
            const look = control.look();
            const lit = zone ? lookFor(presets[0]) : lights.scene;
            const shown = has && !ctx.preview ? liveLights() : model;
            drawCabin(cv, t, { x: 49, y: 221, w: 236, h: 240 }, shown,
                (lamp) => {
                    if (zone) return lamp.part === zone && !lamp.fault && !lamp.blind ? scenes.lightAt(lit, lamp, 0) : null;
                    return lit ? lights.at(lamp) : null;
                }, { rhd: settings.get('drive') === 'rhd' });
            const reason = zone ? 'Проверка на схеме' : ctx.preview ? (control.on() ? 'Сцена в эмуляторе' : 'Штатная сцена в модели') :
                followsMode ? 'Сцена режима движения' :
                    control.on() ? 'Выбрана своя сцена' : 'Штатный свет';
            label(reason, 308, 244, 23, C.text, 'left', true);
            Object.entries(zoneNames).forEach(([name, title], i) => {
                const y = 265 + 71 * i;
                cv.roundRect(308, y, 29, 29, 6, zone === name || (control.on() && hasZone(name)) ? (zone ? lit[name].rgb : look[name].rgb) : C.border);
                label(title, 352, y + 22, 23);
                label(hasZone(name) ? (ctx.preview ? 'В модели' : 'В конфигурации') : 'Нет данных', 352, y + 46, 19, C.dim);
            });
            if (zone) label('Тест на экране', 308, 448, 21, C.accent);
            else if (ctx.preview) label('Экранный режим', 308, 448, 21, C.dim);
            else if (partial) label('Часть зон недоступна', 308, 448, 21, C.dim);

            title('Быстрые сцены', 641, 158);
            label('Постоянный свет', 1548, 158, 22, C.dim, 'right');
            presets.forEach((p, i) => {
                const x = 641 + i * 304, selected = control.on() && same(control.look(), lookFor(p));
                button(x, 176, 292, 54, p.name, 'preset' + i, () => changeCabin(lookFor(p)), { selected, primary: i === 0, enabled: canChange });
                cv.roundRect(x + 2, 237, 138, 5, 2, p.upper);
                cv.roundRect(x + 152, 237, 138, 5, 2, p.lower);
            });
            const manual = has || stockAvailable || ctx.preview;
            const message = conflict ? 'Сцены доступны после отключения второго контроллера' : !canChange ?
                (stockAvailable ? 'Доступны штатные цвета во вкладке «Цвет»' : 'Ожидаются данные о зонах салона') :
                followsMode ? 'Режим движения имеет приоритет над быстрыми сценами' :
                    partial ? 'Сцена меняет цвет в доступных зонах' : 'Сцена меняет цвет верхней и нижней зон';
            label(message, 641, 273, 21, C.dim);
            rule(641, 1542, 288);
            button(641, 302, 292, 54, 'Цвет и яркость', 'colour', () => go(0), { enabled: manual && !conflict });
            button(945, 302, 292, 54, 'Штатный свет', 'stock', () => changeCabin(null), { selected: !control.on() && !followsMode, enabled: control.on() || canChange });
            button(1249, 302, 293, 54, 'Отменить смену', 'cabin-undo', undoCabin, { enabled: !!canUndoCabin() });
            label('Проверка зон на схеме', 641, 389, 22, C.dim);
            button(641, 403, 212, 53, 'Верхняя зона', 'zone-upper', () => { zone = 'upper'; }, { selected: zone === 'upper', enabled: hasZone('upper') });
            button(865, 403, 212, 53, 'Нижняя зона', 'zone-lower', () => { zone = 'lower'; }, { selected: zone === 'lower', enabled: hasZone('lower') });
            button(1089, 403, 159, 53, 'Завершить', 'zone-reset', () => { zone = null; }, { enabled: zone !== null });
            button(1260, 403, 282, 53, saved ? 'Сцена сохранена' : 'В избранное', 'save', () => {
                if (!control.favs().some((value) => same(value, look))) control.saveFav();
                saved = true;
            }, { selected: saved, enabled: control.on() });
            if (!ctx.preview) label('Если цвет не изменился, выберите штатный свет в прежнем Ambient Config.', 641, 481, 20, C.dim);
        } else {
            title('Данные автомобиля', 48, 158);
            const checks = [
                ['Верхняя зона', hasZone('upper')],
                ['Нижняя зона', hasZone('lower')],
            ];
            const noReply = !ctx.preview && (lights.error || lights.readFail);
            label(ctx.preview ? 'Источник — модель салона' : noReply ? 'Нет свежего ответа подсветки' : 'Источник — данные приложения',
                48, 194, 22, noReply ? C.warm : C.dim);
            checks.forEach(([name, found], i) => {
                const y = 234 + 64 * i;
                rule(48, 575, y - 10);
                label(name, 48, y + 27, 25);
                label(found ? (ctx.preview ? 'В модели' : 'В конфигурации') : 'Нет данных', 575, y + 27, 22, found ? C.ok : C.dim, 'right');
            });
            label('Внешние фары', 48, 395, 24, C.text, 'left', true);
            const car = hardwareStatus();
            label(car.recovery ? 'Нужен возврат управления BMW' : car.blocked || (car.fault ? 'Откройте проверку блоков фар' : 'Условия стоянки подтверждены'),
                48, 434, 22, car.recovery || car.fault ? C.fault : C.dim);

            title('Самопроверка', 641, 158);
            label('Проверка формата кадров и расчёта цвета', 641, 193, 22, C.dim);
            (report || [['Модель салона', null], ['Цвет и яркость', null], ['Кадры фар', null]]).forEach(([name, ok], i) => {
                const y = 220 + i * 62;
                rule(641, 1542, y);
                label(name, 641, y + 40, 25);
                label(ok === null ? 'Ожидает проверки' : ok ? 'Пройдено' : 'Ошибка', 1542, y + 40, 23,
                    ok === null ? C.dim : ok ? C.ok : C.fault, 'right');
            });
            if (report && !report[2][1]) {
                label('Измените кадр в разделе «Фары и эффекты», затем повторите проверку.', 641, 408, 20, C.warm);
            }
            button(641, 424, 326, 53, report ? 'Проверить снова' : 'Запустить проверку', 'check', check, { primary: true });
            button(979, 424, 180, 53, 'К салону', 'back', () => setSection(1));
            button(1171, 424, 371, 53, 'Проверка блоков фар', 'check-headlights', () => {
                setSection(0);
                openStrobe(true);
                toggleGuide();
            });
        }
    }

    draw.previewChanged = () => showStrobe && testPreview && testPreview.started !== null &&
        previewIndex() !== lastPreviewFrame;
    draw.moving = () => section === 0 && (started !== null || showStrobe);
    draw.leave = () => { screenOrder = 0; openStrobe(false); zone = null; saved = false; };
    return draw;
}

module.exports = { lightStudio, validFrames };
