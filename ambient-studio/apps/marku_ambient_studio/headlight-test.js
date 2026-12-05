'use strict';

const { flashLengths, intervals } = require('./headlight-preview');
const { replyTo } = require('./kit/diag');
const flm02 = require('./flm02');

// BDC lamp functions and output control from MIT-licensed Ambient Config 2.8.4.
// https://github.com/cauliflowermossgrape/idrive7-apps/blob/23e128fc4c92d7803ba6daf32ef7c543de31a1d7/apps/ambient_config/strobe.js
const BDC = 0x40;
const FN = [0xD5, 0x42];
const OUTPUTS = [
    { label: 'BDC · Раздельные выходы', status: [0x45, 0x00], control: [0x45, 0x01] },
    { label: 'BDC_G05 · Раздельные выходы', status: [0xE3, 0xB9], control: [0xE3, 0xB5] },
];
const HEADLIGHT_MODULES = [
    { label: 'FLM01', id: [0xD6, 0x67], length: 27 },
    { label: 'FLE', id: [0xD6, 0x31], length: 17 },
    { label: 'FLM02', id: flm02.did, length: flm02.length },
];
const TIMED = { timed: true, label: 'BDC · Временные вспышки' };
const DIRECT = { label: 'FLM02 · Фары', direct: true };
const HIGH = 0x05;
const FOG = 0x08;
const BEAMS = [0x07, 0x08];
const FRESH_MS = 2500;
const RUN_MS = 8000;
const REST_MS = 10000;
const SETUP_MS = 30000;
const TRANSPORT_BUSY = /transport refused:.*(?:TEMPORARILY_NOT_ACCEPTED|BUSY)/i;
const STOPPED = new Error('stopped');
const FINISHED = new Error('finished');
const park = 'Остановите BMW и переведите селектор в P';

function headlightTest({ diag, hold, available, log, now = Date.now, beamSignal = () => null,
    loadFlm = () => null, saveFlm = () => {},
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    let speed, speedAt, operation = null, nextStart = 0;
    let note = '', detail = '', profile = '', modules = '', recovery = null, returned = false, fault = false;
    let canLearnFlm = false;
    const gears = new Map();

    function blocked() {
        const gate = available();
        if (gate) return gate;
        const stages = Array.from(gears.values());
        const freshSpeed = now() >= speedAt && now() - speedAt <= FRESH_MS;
        if ((freshSpeed && speed > 0) || stages.some((stage) => stage !== 'P')) return park;
        return freshSpeed && speed === 0 && stages.includes('P') ? '' : 'Ожидаю скорость и положение селектора';
    }

    function stop(reason) {
        if (operation && !operation.restoring && !operation.reason) operation.reason = reason || 'По команде водителя';
    }

    function stopIfBlocked() {
        const reason = blocked();
        if (reason) stop(reason);
    }

    function updateSpeed(raw, sampledAt = now()) {
        speed = Number.isInteger(raw) && raw >= 0 && raw < 65535 ? raw : null;
        speedAt = sampledAt;
        // A missing speed sample already blocks output. A selector notifier
        // may never repeat its P while the car remains parked.
        if (speed > 0) gears.clear();
        stopIfBlocked();
    }

    function updateGear(source, stage) {
        if (['P', 'R', 'N', 'D'].includes(stage) && !(stage === 'P' && speed > 0)) gears.set(source, stage);
        else gears.delete(source);
        stopIfBlocked();
    }

    const clearGear = () => { gears.clear(); stopIfBlocked(); };

    function check(run) {
        stopIfBlocked();
        if (run.reason) throw STOPPED;
        if (now() >= run.until) throw FINISHED;
    }

    async function request(sid, data, run, { target = BDC, sent } = {}) {
        const accept = replyTo(sid, data);
        const activeOutput = run && run.flashing && (sid === 0x22 || sid === 0x2F || sid === 0x31);
        let replyMs = 1500;
        if (sid === 0x22) replyMs = target === BDC ? 3500 : 2000;
        if (activeOutput) replyMs = 650;
        // Retry only an explicit transport rejection. A missing ECU reply can
        // mean that a command already took effect, so it is never replayed here.
        for (let attempt = 0; ; attempt++) {
            if (run) check(run);
            try {
                const reply = await diag.physical(target, sid, data, replyMs, accept, {
                    hardTimeoutMs: replyMs + 500, pendingTimeoutMs: replyMs,
                    callTimeoutMs: activeOutput ? 850 : 2000, maxRetries: 0,
                    beforeSend: () => {
                        if (run) check(run);
                        if (sent) sent();
                    },
                });
                return reply && accept(reply) ? reply : null;
            } catch (error) {
                if (!TRANSPORT_BUSY.test(error.message) || attempt === 2) throw error;
                await wait(80 * (attempt + 1));
            }
        }
    }

    const accepted = (reply, sid) => reply && reply[0] === sid + 0x40;
    const reasonOf = (error) => /^NRC [0-9A-F]{2}$/.test(error.message) ? error.message :
        TRANSPORT_BUSY.test(error.message) ? 'шина занята' : 'нет ответа';

    async function command(sid, data, run, sent, target = BDC) {
        const reply = await request(sid, data, run, { sent, target });
        if (!accepted(reply, sid)) {
            const code = reply && Number.isInteger(reply[2]) ? reply[2].toString(16).toUpperCase().padStart(2, '0') : '';
            throw new Error(code ? 'NRC ' + code : 'нет ответа');
        }
        return reply;
    }

    async function hasTimedFunction(run) {
        for (let attempt = 0; attempt < 2; attempt++) {
            let reply;
            try { reply = await request(0x22, FN, run); }
            catch (error) { if (!TRANSPORT_BUSY.test(error.message)) throw error; }
            if (accepted(reply, 0x22)) return true;
            if (reply && [0x11, 0x12, 0x31].includes(reply[2])) return false;
            if (attempt === 0) await wait(500);
        }
        return null; // silence or a busy link does not identify a controller
    }

    async function probe(run, program) {
        if (program.mode !== 1) {
            const timedAvailable = await hasTimedFunction(run);
            if (timedAvailable) return { path: TIMED };
            if (program.fog || timedAvailable === null) return { unknown: timedAvailable === null };
        }
        let unknown = false;
        for (const output of OUTPUTS) {
            const reply = await request(0x22, output.status, run);
            if (accepted(reply, 0x22) && reply.length > 3 + BEAMS[1]) return { path: output };
            if (!reply || ![0x11, 0x12, 0x31].includes(reply[2])) unknown = true;
        }
        return { unknown };
    }

    async function identifyHeadlights(run) {
        const found = [];
        for (const target of flm02.targets) {
            for (const type of HEADLIGHT_MODULES) {
                const reply = await request(0x22, type.id, run, { target });
                if (accepted(reply, 0x22) && reply.length >= type.length) {
                    found.push(type.label);
                    break;
                }
            }
        }
        canLearnFlm = found.length === flm02.targets.length && found.every((type) => type === 'FLM02');
        return Array.from(new Set(found)).join(' / ');
    }

    // Current default-session feedback is checked per lamp before using a saved
    // profile. Never infer channels by the ECU name or copy one lamp to the other.
    async function readFlm(run) {
        const values = [];
        for (const target of flm02.targets) {
            const reply = await request(0x22, flm02.did, run, { target });
            const side = flm02.channels(reply);
            if (!side) throw new Error('Обе фары FLM02 должны ответить');
            values.push(side);
        }
        return values;
    }

    async function waitBeam(run, active) {
        while (beamSignal() !== active) await waitActive(run, now() + 100);
    }

    async function learnFlm() {
        if (operation || recovery || blocked() || !canLearnFlm) return;
        const run = begin('Выключите дальний свет · измеряю исходное состояние');
        run.learning = true;
        profile = DIRECT.label;
        try {
            await hold(true);
            await waitBeam(run, false);
            const dark = await readFlm(run);
            if (beamSignal() !== false) throw new Error('Дождитесь подсказки перед включением дальнего');
            note = 'Включите штатный дальний и держите до подсказки';
            await waitBeam(run, true);
            await waitActive(run, now() + 300);
            const first = await readFlm(run);
            await waitActive(run, now() + 250);
            const second = await readFlm(run);
            if (beamSignal() !== true) throw new Error('Держите дальний включённым до подсказки');
            note = 'Теперь выключите штатный дальний свет';
            await waitBeam(run, false);
            await waitActive(run, now() + 300);
            const released = await readFlm(run);
            check(run);
            const learned = dark.map((side, i) => flm02.learnedChannels(side, first[i], second[i], released[i]));
            if (beamSignal() !== false || !flm02.valid(learned)) throw new Error('Дальний свет обеих фар не распознан');
            saveFlm(learned);
            note = 'Дальний свет FLM02 запомнен';
        } catch (error) {
            reportError(error, run, ['STB-LEARN', 'Не удалось запомнить дальний FLM02']);
        } finally {
            await releaseHold();
            operation = null;
        }
    }

    const timed = (lamp, ticks, run, sent) => command(0x2E, FN.concat([0, lamp, 0, ticks]), run, sent);
    const setBeam = (path, beam, on, run, sent) => command(0x2F, path.control.concat([3, beam, Number(on)]), run, sent);
    const releaseBeam = (path, beam) => command(0x2F, path.control.concat([0, beam, 0]));

    async function waitActive(run, until) {
        while (now() < until) {
            check(run);
            await wait(Math.min(50, until - now()));
        }
        check(run);
    }

    async function flash(run, path, program) {
        if (!path.timed) {
            check(run);
            const status = await command(0x22, path.status);
            if (!BEAMS.every((lamp) => status[3 + lamp] === 0)) {
                throw new Error('Выключите штатный дальний свет');
            }
        }
        const started = now();
        run.until = started + RUN_MS;
        run.flashing = true;
        for (let step = 0; ; step++) {
            const at = now();
            check(run);
            const active = path.timed ? [HIGH] : program.mode === 1 ? [BEAMS[step % 2]] : BEAMS;
            if (path.timed && program.fog) active[0] = step % 2 ? FOG : HIGH;
            for (const lamp of active) {
                check(run);
                const markUsed = () => run.used.add(lamp);
                if (path.timed) await timed(lamp, program.flashMs / 10, run, markUsed);
                else await setBeam(path, lamp, true, run, markUsed);
                run.flashed = true;
            }
            if (!path.timed && step === 0) {
                check(run);
                const status = await command(0x22, path.status);
                if (!BEAMS.every((lamp) => status[3 + lamp] === Number(active.includes(lamp)))) {
                    throw new Error('Фары не подтвердили выбранный режим');
                }
            }
            note = 'Блок BMW принимает команды · ' + Math.max(1, Math.ceil((RUN_MS - (now() - started)) / 1000)) + ' с';
            if (!path.timed) {
                await waitActive(run, at + program.flashMs);
                for (const lamp of active) await setBeam(path, lamp, false);
            }
            const pause = program.mode === 2 && (step + 1) % program.burst === 0 ? 650 : 0;
            await waitActive(run, Math.min(at + program.every + pause, started + RUN_MS));
        }
    }

    const setFlm = (target, channel, pwm, run, sent) =>
        command(0x31, [1, 0xA5, 0x4B, channel, pwm, 2], run, sent, target);

    async function flashFlm(run, program, outputs) {
        const started = now();
        run.until = started + RUN_MS;
        run.flashing = true;
        for (let step = 0; ; step++) {
            check(run);
            const at = now();
            const active = program.mode === 1 ? [outputs[step % outputs.length]] : outputs;
            // Readback in the guide learned the stock PWM per side. Each
            // adjustment also expires in the module after two seconds.
            for (const lamps of active) {
                for (const lamp of lamps) {
                    await setFlm(lamp.target, lamp.channel, lamp.pwm, run);
                }
            }
            run.flashed = true;
            note = 'Команды FLM02 подтверждены · ' + Math.max(1, Math.ceil((run.until - now()) / 1000)) + ' с';
            await waitActive(run, at + program.flashMs);
            for (const lamps of active) {
                for (const { target, channel } of lamps) await setFlm(target, channel, 0, run);
            }
            const pause = program.mode === 2 && (step + 1) % program.burst === 0 ? 650 : 0;
            await waitActive(run, Math.max(at + program.every, now() + program.every - program.flashMs) + pause);
        }
    }

    function begin(message) {
        const run = { reason: '', until: now() + SETUP_MS, used: new Set() };
        operation = run;
        note = message;
        detail = '';
        profile = '';
        returned = false;
        fault = false;
        return run;
    }

    function reportError(error, run, stage) {
        if (error === STOPPED) {
            note = 'Фары остановлены · ' + run.reason;
            return;
        }
        fault = true;
        const [code, message] = stage;
        const reason = error === FINISHED ? 'истекло время' : /^[А-ЯЁ]/.test(error.message) ? error.message : reasonOf(error);
        note = reason === 'Выключите штатный дальний свет' ? reason : message;
        detail = code + ' · ' + reason;
        log.warn('strobe: ' + detail);
    }

    async function releaseHold() {
        try { await hold(false); }
        catch (error) { log.warn('strobe hold: ' + error.message); }
    }

    async function checkBMW() {
        if (operation || blocked() || recovery) return;
        const run = begin('Проверяю блоки BMW…');
        run.checking = true;
        canLearnFlm = false;
        modules = '';
        try {
            await hold(true);
            const { path, unknown } = await probe(run, { mode: 0, fog: false });
            check(run);
            profile = path ? path.label : '';
            modules = await identifyHeadlights(run);
            check(run);
            if (canLearnFlm) {
                note = flm02.valid(loadFlm()) ? 'Дальний FLM02 запомнен · выберите «Дальний свет»' :
                    'Обе фары FLM02 ответили · запомните дальний';
                return;
            }
            if (path) {
                note = 'BDC ответил на чтение · запуск проверяется отдельно';
                return;
            }
            fault = true;
            note = modules ? 'Ответили блоки фар · доступность вспышек не подтверждена' :
                unknown ? 'Блок вспышек BMW не ответил' : 'Поддерживаемый блок вспышек не найден';
            detail = modules ? 'STB-MODULE' : 'STB-PROBE';
        } catch (error) {
            reportError(error, run, ['STB-PROBE', 'Проверка блока BMW прервана']);
        } finally {
            await releaseHold();
            operation = null;
        }
    }

    async function cleanup(pending) {
        const unconfirmed = [];
        pending.issue = '';
        for (const task of pending.tasks) {
            const [step, action, mustConfirm] = task;
            try { await action(); }
            catch (error) {
                const issue = 'STB-RETURN · ' + step + ' · ' + reasonOf(error);
                if (mustConfirm) {
                    if (!pending.issue) pending.issue = issue;
                    unconfirmed.push(task);
                }
                log.warn('strobe cleanup: ' + issue);
            }
        }
        // Always attempt default session, even when a lamp command failed.
        const open = [];
        for (const target of pending.sessions) {
            try { await command(0x10, [1], undefined, undefined, target); }
            catch (error) {
                const name = target === BDC ? 'Сеанс BMW' : target === flm02.targets[0] ? 'Левая FLM02' : 'Правая FLM02';
                const issue = 'STB-RETURN · ' + name + ' · ' + reasonOf(error);
                if (!pending.issue) pending.issue = issue;
                open.push(target);
                log.warn('strobe cleanup: ' + issue);
            }
        }
        pending.sessions = unconfirmed.length ? Array.from(new Set(open.concat(BDC))) : open;
        if (pending.issue) {
            pending.tasks = unconfirmed;
            return;
        }
        recovery = null;
        returned = true;
        nextStart = now() + REST_MS;
    }

    function scheduleCleanup(path, used, sessions) {
        const tasks = [];
        for (const lamp of used) {
            if (path.timed) tasks.push(['Импульс', () => timed(lamp, 0), false]);
            else {
                // An OFF adjustment can itself take over the output. Never replay
                // it after attempting to give ownership back to the controller.
                tasks.push(['Выключение', () => setBeam(path, lamp, false), false]);
                tasks.push(['Возврат выхода', () => releaseBeam(path, lamp), true]);
            }
        }
        return { tasks, issue: '', sessions: Array.from(sessions) };
    }

    async function recover() {
        if (operation || !recovery || blocked()) return;
        operation = { reason: '', restoring: true };
        try { await cleanup(recovery); }
        finally {
            if (!recovery) await releaseHold();
            operation = null;
        }
    }

    async function start(options = {}) {
        if (operation || recovery || blocked() || now() < nextStart || options.mode === 3) return;
        const program = {
            mode: [0, 1, 2].includes(options.mode) ? options.mode : 0,
            flashMs: flashLengths.includes(options.flashMs) ? options.flashMs : 80,
            every: intervals.includes(options.every) ? options.every : 500,
            burst: [1, 2, 3].includes(options.burst) ? options.burst : 2,
            fog: options.fog === true && options.mode === 0,
        };
        const run = begin('Определяю блок фар BMW…');
        run.source = options.source;
        let path, outputs;
        const sessions = new Set();
        let stage = ['STB-PROBE', 'Проверка блока BMW прервана'];
        try {
            await hold(true);
            const learned = loadFlm();
            if (!program.fog && (canLearnFlm || flm02.valid(learned))) {
                path = DIRECT;
                profile = path.label;
                if (!flm02.valid(learned)) {
                    note = 'Откройте «Как включить» и нажмите «Запомнить дальний»';
                    detail = 'STB-LEARN';
                    return;
                }
                const current = await readFlm(run);
                outputs = learned.map((side, i) => side.map((lamp) => ({ ...lamp, target: flm02.targets[i] })));
                if (!outputs.every((side, i) => side.every(({ channel }) => {
                    const value = current[i][channel - 1];
                    return value && !value.current && !value.pwm;
                }))) throw new Error('Выключите штатный дальний свет');
                check(run);
            }
            const result = path ? { path } : await probe(run, program);
            path = result.path;
            check(run);
            if (!path) {
                note = program.fog ? 'Выберите «Дальний свет» и повторите' : program.mode === 1 ?
                    'Раздельное управление недоступно · попробуйте «Вместе»' :
                    result.unknown ? 'Блок вспышек BMW не ответил' : 'Поддерживаемый блок вспышек не найден';
                detail = 'STB-PROBE';
                fault = true;
                return;
            }
            profile = path.label;
            stage = ['STB-SESSION', 'BMW не открыла сеанс управления фарами'];
            note = 'Подключаюсь к блоку фар BMW…';
            for (const target of path.direct ? flm02.targets : [BDC]) {
                await command(0x10, [3], run, () => sessions.add(target), target);
            }
            stage = ['STB-FLASH', 'BMW не подтвердила цикл фар'];
            if (path.direct) await flashFlm(run, program, outputs);
            else await flash(run, path, program);
        } catch (error) {
            if (error === FINISHED && run.flashed) note = 'Цикл фар завершён';
            else reportError(error, run, stage);
        } finally {
            if (sessions.size) {
                run.restoring = true;
                recovery = scheduleCleanup(path, run.used, sessions);
                await cleanup(recovery);
            }
            if (!recovery) await releaseHold();
            operation = null;
        }
    }

    return {
        updateSpeed, updateGear, clearGear, start, stop, checkBMW, recover, learnFlm,
        stopManual: () => { if (operation && operation.source !== 'lever') stop(); },
        screenMode: () => { note = 'Выберите режим фар вместо светового шоу'; detail = 'STB-PRESET'; },
        status: () => ({
            busy: !!operation, flashing: !!(operation && operation.flashing), stopping: !!(operation && operation.reason),
            restoring: !!(operation && operation.restoring), checking: !!(operation && operation.checking),
            learning: !!(operation && operation.learning), canLearnFlm, learned: flm02.valid(loadFlm()),
            note, detail, profile: [profile, modules].filter(Boolean).join(' / '), fault, returned, recovery: recovery && (recovery.issue || 'STB-RETURN'),
            blocked: blocked() || (!recovery && now() < nextStart ? 'Повтор через ' + Math.ceil((nextStart - now()) / 1000) + ' с' : ''),
        }),
    };
}

module.exports = { headlightTest };
