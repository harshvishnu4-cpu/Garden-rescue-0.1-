/*
 * The Garden Rescue Mission — Level 1 (HTML/CSS/JS)
 * Faithful implementation of the Figma design (section "LBD1"), using the
 * exported artwork. One shared engine drives Level 1 (the designed tutorial)
 * plus Levels 2 & 3 from the Unity build. Runs by opening index.html.
 *
 * The stage is a fixed 1920x1080 canvas scaled to fit the window, so all
 * layout lives in style.css at exact design pixels.
 */
(() => {
    'use strict';

    /* ---------------- Config ---------------- */
    // Level 1 matches the Figma storyboard: 1 + 1 = 2, four pots, tap-to-plant.
    const LEVELS = [
        { name: 'Level 1', red: 1, orange: 1, pots: 4, useCheck: false },
        { name: 'Level 2', red: 4, orange: 3, pots: 10, useCheck: true },
        { name: 'Level 3', red: 7, orange: 7, pots: 20, useCheck: true },
    ];
    const HINT_DELAY = 6000;
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
        'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen'];

    /* ---------------- DOM ---------------- */
    const $ = (id) => document.getElementById(id);
    const stage = $('game');
    const introScreen = $('introScreen');
    const finalScreen = $('finalScreen');
    const levelBadge = $('levelBadge');
    const instructionText = $('instructionText');
    const trays = $('trays');
    const redTray = $('redTray');
    const orangeTray = $('orangeTray');
    const totalTray = $('totalTray');
    const op1 = $('op1');
    const op2 = $('op2');
    const potsWrap = $('pots');
    const checkBtn = $('checkBtn');
    const tryAgainBtn = $('tryAgainBtn');
    const nextBtn = $('nextBtn');
    const hintHand = $('hintHand');
    const confetti = $('confetti');
    const muteBtn = $('muteBtn');

    /* ---------------- Fixed-canvas scaling ---------------- */
    function fit() {
        const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
        stage.style.transform = `translate(-50%, -50%) scale(${s})`;
    }
    window.addEventListener('resize', fit);
    fit();

    // Convert a client point to stage-local (1920x1080) coordinates.
    function toLocal(clientX, clientY) {
        const r = stage.getBoundingClientRect();
        const s = r.width / 1920;
        return { x: (clientX - r.left) / s, y: (clientY - r.top) / s };
    }
    function centerLocal(el) {
        const r = el.getBoundingClientRect();
        return toLocal(r.left + r.width / 2, r.top + r.height / 2);
    }

    /* ---------------- Tiny sound engine (Web Audio, no files) ---------------- */
    const Sound = (() => {
        let ctx = null, muted = false;
        const ac = () => (ctx || (ctx = new (window.AudioContext || window.webkitAudioContext)()));
        function tone(freq, dur, { type = 'sine', vol = 0.2, at = 0 } = {}) {
            if (muted) return;
            const c = ac();
            const t = c.currentTime + at;
            const osc = c.createOscillator();
            const gain = c.createGain();
            osc.type = type;
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(0.0001, t);
            gain.gain.exponentialRampToValueAtTime(vol, t + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
            osc.connect(gain).connect(c.destination);
            osc.start(t);
            osc.stop(t + dur + 0.02);
        }
        return {
            resume() { try { ac().resume(); } catch (e) { /* ignore */ } },
            click() { tone(520, 0.12, { type: 'triangle', vol: 0.15 }); },
            pop() { tone(660, 0.1, { type: 'sine', vol: 0.12 }); },
            correct() {[523, 659, 784, 1047].forEach((f, i) => tone(f, 0.28, { type: 'triangle', vol: 0.16, at: i * 0.11 })); },
            wrong() { tone(220, 0.25, { type: 'sawtooth', vol: 0.12 }); tone(170, 0.3, { type: 'sawtooth', vol: 0.12, at: 0.14 }); },
            toggle() {
                muted = !muted;
                muteBtn.textContent = muted ? '🔈' : '🔊';
                muteBtn.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
                return muted;
            },
        };
    })();

    /* ---------------- Helpers ---------------- */
    const wait = (ms) => new Promise((r) => setTimeout(r, reduceMotion ? Math.min(ms, 120) : ms));
    const seedImg = (kind) => `<img src="assets/seed-${kind}.webp" alt="">`;
    const plural = (n) => (n === 1 ? 'seed' : 'seeds');
    // number as a word for Level 1 (the designed tutorial), digits elsewhere
    const num = (n, cap) => {
        const w = level === 0 && n < WORDS.length ? WORDS[n] : String(n);
        return cap ? w.charAt(0).toUpperCase() + w.slice(1) : w;
    };

    /* ---------------- Game state ---------------- */
    let level = 0;
    let cfg, total;
    let selected = 0;
    let hovered = 0;
    let attempts = 0;           // wrong tries this level
    let waiting = false;        // waiting for the player to pick pots
    let busy = false;           // an animation/eval is running
    let hintTimer = null;
    let typeTimer = null;

    const pots = () => Array.from(potsWrap.children);

    /* ---------------- Typewriter ---------------- */
    function type(text, speed = 42) {
        return new Promise((resolve) => {
            clearTimeout(typeTimer);
            instructionText.textContent = '';
            if (reduceMotion) { instructionText.textContent = text; return resolve(); }
            const node = document.createTextNode('');
            const caret = document.createElement('span');
            caret.className = 'caret';
            caret.textContent = '|';
            instructionText.append(node, caret);
            let i = 0;
            const tick = () => {
                if (i < text.length) {
                    node.data += text[i++];
                    typeTimer = setTimeout(tick, speed);
                } else { caret.remove(); resolve(); }
            };
            tick();
        });
    }

    /* ---------------- Hints ---------------- */
    function clearHint() {
        clearTimeout(hintTimer);
        hintHand.classList.remove('show');
    }
    function pointAt(el, delay = HINT_DELAY) {
        clearTimeout(hintTimer);
        if (!el) return;
        hintTimer = setTimeout(() => {
            if (!el || busy) return;
            const c = centerLocal(el);
            hintHand.style.left = (c.x - 100) + 'px';
            hintHand.style.top = (c.y - 30) + 'px';
            hintHand.classList.add('show');
        }, reduceMotion ? 99999 : delay);
    }

    /* ---------------- Build trays & pots ---------------- */
    function fillTray(tray, count, kind) {
        const box = tray.querySelector('.tray-seeds');
        box.innerHTML = '';
        for (let i = 0; i < count; i++) {
            const s = document.createElement('span');
            s.className = 'seed ' + kind;
            s.innerHTML = seedImg(kind);
            s.style.animationDelay = (i * 0.03) + 's';
            box.appendChild(s);
        }
        tray.querySelector('[data-count]').textContent = count;
    }

    // total tray: first `red` seeds red, the rest orange, with a single dashed
    // divider marking where the red group ends and the orange group begins.
    function mixTotalTray() {
        const box = totalTray.querySelector('.tray-seeds');
        box.innerHTML = '';
        for (let i = 0; i < total; i++) {
            const kind = i < cfg.red ? 'red' : 'orange';
            if (i === cfg.red && cfg.red > 0 && cfg.orange > 0) {
                box.appendChild(Object.assign(document.createElement('span'), { className: 'tray-divider' }));
            }
            const s = document.createElement('span');
            s.className = 'seed ' + kind;
            s.dataset.kind = kind;
            s.innerHTML = seedImg(kind);
            s.style.animationDelay = (i * 0.03) + 's';
            box.appendChild(s);
        }
        totalTray.querySelector('[data-count]').textContent = total;
    }

    function buildPots() {
        potsWrap.innerHTML = '';
        potsWrap.classList.remove('locked');
        const frag = document.createDocumentFragment();
        for (let i = 1; i <= cfg.pots; i++) {
            const pot = document.createElement('button');
            pot.type = 'button';
            pot.className = 'pot';
            pot.dataset.n = i;
            pot.setAttribute('aria-label', 'Pot ' + i);
            pot.style.animationDelay = (i * 0.02) + 's';
            pot.innerHTML =
                '<img class="pot-base" src="assets/pot.webp" alt="">' +
                '<img class="pot-flower" alt="">' +
                '<span class="pot-num">' + i + '</span>';
            frag.appendChild(pot);
        }
        potsWrap.appendChild(frag);
    }

    /* ---------------- Pot visuals ---------------- */
    // glow + number on pots 1..count (hover / selection preview)
    function paintPots(count) {
        pots().forEach((pot, idx) => {
            if (!pot.classList.contains('sprouted') && !pot.classList.contains('wrong'))
                pot.classList.toggle('glow', idx < count);
        });
    }

    function sproutPot(pot, kind) {
        pot.classList.remove('glow');
        pot.querySelector('.pot-flower').src = 'assets/flower-' + kind + '.webp';
        pot.classList.add('sprouted');
    }

    /* ---------------- Level flow ---------------- */
    async function startLevel(idx) {
        level = idx;
        cfg = LEVELS[idx];
        stage.classList.add('playing');
        total = cfg.red + cfg.orange;
        selected = 0; hovered = 0; attempts = 0; waiting = false; busy = true;

        levelBadge.textContent = cfg.name;
        checkBtn.hidden = tryAgainBtn.hidden = nextBtn.hidden = true;
        confetti.classList.remove('go');
        clearHint();

        // reset equation row
        trays.classList.remove('planting');
        [redTray, orangeTray, totalTray, op1, op2].forEach((e) => (e.style.display = ''));
        op1.textContent = 'and';
        op2.textContent = 'make';
        fillTray(redTray, cfg.red, 'red');
        fillTray(orangeTray, cfg.orange, 'orange');
        mixTotalTray();
        // hide everything except the red tray at first
        [orangeTray, totalTray, op1, op2].forEach((e) => (e.style.visibility = 'hidden'));
        redTray.style.visibility = 'hidden';

        buildPots();
        potsWrap.style.visibility = 'hidden';

        const A = num(cfg.red, true), B = num(cfg.orange), T = num(total);
        const redPhrase = `${A} red ${plural(cfg.red)}`;
        const orangePhrase = `${B} orange ${plural(cfg.orange)}`;

        // ---- tutorial build-up (mirrors the storyboard slides) ----
        await wait(300);
        redTray.style.visibility = 'visible';
        await type(redPhrase);                                    // "One red seed"
        await wait(450);
        op1.style.visibility = 'visible';
        orangeTray.style.visibility = 'visible';
        Sound.pop();
        await type(`${redPhrase} and ${orangePhrase}`);           // + "and one orange seed"
        await wait(450);
        op2.style.visibility = 'visible';
        totalTray.style.visibility = 'visible';
        Sound.pop();
        await type(`${redPhrase} and ${orangePhrase} make ${T} seeds!`);
        await wait(700);

        // ---- collapse the words into the equation "+ / =" ----
        op1.textContent = '+';
        op2.textContent = '=';
        await type(`${cfg.red} red ${plural(cfg.red)} + ${cfg.orange} orange ${plural(cfg.orange)} = ${total} seeds!`);
        await wait(700);

        // ---- transition to planting ----
        trays.classList.add('planting');
        potsWrap.style.visibility = 'visible';
        await type('Tap the pots to plant the seeds.');
        busy = false;
        waiting = true;
        pointAt(pots()[hintPotIndex()]);
    }

    // Level 1 tutorial deliberately hints pot 3 first (→ "too many"), then pot 2.
    function hintPotIndex() {
        if (level === 0) return (attempts === 0 ? 3 : 2) - 1;
        return total - 1;
    }

    /* ---------------- Interaction ---------------- */
    potsWrap.addEventListener('pointerover', (e) => {
        if (!waiting || busy) return;
        const pot = e.target.closest('.pot');
        if (!pot) return;
        hovered = +pot.dataset.n;
        paintPots(Math.max(selected, hovered));
    });
    potsWrap.addEventListener('pointerout', (e) => {
        if (!waiting || busy) return;
        if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.pot')) return;
        hovered = 0;
        paintPots(selected);
    });
    potsWrap.addEventListener('click', (e) => {
        if (!waiting || busy) return;
        const pot = e.target.closest('.pot');
        if (!pot) return;
        selected = +pot.dataset.n;
        hovered = 0;
        paintPots(selected);
        Sound.click();
        clearHint();
        if (cfg.useCheck) {
            checkBtn.hidden = false;
            pointAt(checkBtn);
        } else {
            commit();          // Level 1: tap plants immediately
        }
    });

    checkBtn.addEventListener('click', () => { if (!busy && selected) commit(); });
    tryAgainBtn.addEventListener('click', onTryAgain);
    nextBtn.addEventListener('click', onNext);

    async function commit() {
        busy = true; waiting = false;
        Sound.click();
        clearHint();
        checkBtn.hidden = true;
        potsWrap.classList.add('locked');

        const toPlant = Math.min(selected, total);
        await flySeeds(toPlant);

        if (selected === total) return onCorrect();
        if (selected < total) return onTooFew();
        return onTooMany();
    }

    /* ---------------- Seed flight (transform-only Bézier arc) ---------------- */
    function flySeeds(count) {
        const srcSeeds = Array.from(totalTray.querySelectorAll('.seed'));
        const tasks = [];
        for (let i = 0; i < count; i++) {
            const src = srcSeeds[i];
            const potEl = pots()[i];
            const kind = (src && src.dataset.kind) || (i < cfg.red ? 'red' : 'orange');
            tasks.push(flyOne(src, potEl, kind, i * 45));
            if (src) src.style.visibility = 'hidden';
        }
        return Promise.all(tasks);
    }

    function flyOne(srcEl, potEl, kind, delay) {
        return new Promise((resolve) => {
            const land = () => { sproutPot(potEl, kind); Sound.pop(); resolve(); };
            if (reduceMotion || !srcEl) { land(); return; }

            const a = centerLocal(srcEl);
            const b = centerLocal(potEl);
            const start = { x: a.x, y: a.y };
            const end = { x: b.x, y: b.y - 10 };
            const ctrl = { x: (start.x + end.x) / 2, y: Math.min(start.y, end.y) - 120 };

            const flyer = document.createElement('div');
            flyer.className = 'flying-seed';
            flyer.innerHTML = seedImg(kind);
            stage.appendChild(flyer);
            const fw = 23, fh = 32;

            const dur = 550;
            let t0 = 0;
            const step = (now) => {
                if (!t0) t0 = now;
                const t = Math.min((now - t0) / dur, 1);
                const u = 1 - t;
                const x = u * u * start.x + 2 * u * t * ctrl.x + t * t * end.x;
                const y = u * u * start.y + 2 * u * t * ctrl.y + t * t * end.y;
                flyer.style.transform = `translate(${x - fw}px, ${y - fh}px) scale(${1 - 0.2 * t})`;
                if (t < 1) requestAnimationFrame(step);
                else { flyer.remove(); land(); }
            };
            setTimeout(() => requestAnimationFrame(step), delay);
        });
    }

    /* ---------------- Results ---------------- */
    async function onCorrect() {
        await type(`Well done! ${total} seeds need ${total} pots!`);
        Sound.correct();
        burstConfetti();
        await wait(1300);
        if (level + 1 < LEVELS.length) {
            nextBtn.hidden = false;
            pointAt(nextBtn);
        } else {
            showFinal();
        }
        busy = false;
    }

    async function onTooFew() {
        await type('Oh no! Too few pots! Try again!');
        Sound.wrong();
        // shake the unplanted seeds still in the tray
        Array.from(totalTray.querySelectorAll('.seed')).slice(selected).forEach((s) => {
            s.style.visibility = 'visible';
            s.classList.add('shake');
        });
        showTryAgain();
    }

    async function onTooMany() {
        await type('Oh no! Too many pots! Try again!');
        Sound.wrong();
        for (let i = total; i < selected; i++) {
            const pot = pots()[i];
            if (pot) { pot.classList.remove('glow'); pot.classList.add('wrong', 'shake'); }
        }
        showTryAgain();
    }

    function showTryAgain() {
        tryAgainBtn.hidden = false;
        pointAt(tryAgainBtn);
        busy = false;
    }

    async function onTryAgain() {
        if (busy) return;
        busy = true;
        attempts++;
        Sound.click();
        clearHint();
        tryAgainBtn.hidden = true;

        pots().forEach((p) => {
            p.className = 'pot';
            p.querySelector('.pot-flower').removeAttribute('src');
        });
        potsWrap.classList.remove('locked');
        mixTotalTray();
        totalTray.style.visibility = 'visible';
        selected = 0; hovered = 0;

        await type('Tap the pots to plant the seeds.');
        busy = false; waiting = true;
        pointAt(pots()[hintPotIndex()]);
    }

    function onNext() {
        Sound.click();
        clearHint();
        if (level + 1 < LEVELS.length) startLevel(level + 1);
        else showFinal();
    }

    /* ---------------- Confetti ---------------- */
    function burstConfetti() {
        if (reduceMotion) return;
        confetti.classList.remove('go');
        void confetti.offsetWidth;      // restart the animation
        confetti.classList.add('go');
    }

    /* ---------------- Screen switches ---------------- */
    function showFinal() {
        finalScreen.hidden = false;
        Sound.correct();
        setTimeout(burstConfetti, 150);
    }

    $('goBtn').addEventListener('click', () => {
        Sound.resume(); Sound.click();
        introScreen.hidden = true;
        startLevel(0);
    });
    $('playAgainBtn').addEventListener('click', () => {
        finalScreen.hidden = true;
        confetti.classList.remove('go');
        startLevel(0);
    });
    muteBtn.addEventListener('click', () => { Sound.resume(); Sound.toggle(); });
})();
