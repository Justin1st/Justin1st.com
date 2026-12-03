/*
 * Tab "liquid drop" animation.
 *
 * Clicking a tab:
 *   1. drains the tab's colour while a drip swells underneath it,
 *   2. the drip stretches a neck and snaps off (SVG "goo" filter),
 *   3. the drop falls with gravity, stretching into a glossy teardrop,
 *   4. it splashes into its pane, and
 *   5. the pane fills from the bottom with a wavy liquid surface that settles.
 *
 * Everything is sized from live measurements (getBoundingClientRect), so it
 * adapts to every screen size / media query. Drawn in page coordinates on
 * #fx-layer, so scrolling mid-animation doesn't detach the drop.
 */
(function () {
    'use strict';

    var SVGNS = 'http://www.w3.org/2000/svg';

    // Tunable timings (ms)
    var TIMING = {
        swell: 600,      // tab drains, drip bulges out under it
        neck: 300,       // drip stretches and pinches off
        recoil: 450,     // leftover blob wobbles back into the tab
        squash: 140,     // drop flattens on impact
        splash: 650,     // splash droplets fly and fade
        ripple: 550,     // impact ring expands and fades
        fill: 1400,      // liquid rises to fill the pane
        revealDelay: 560 // pane text appears this long after impact (liquid ~80% up, so white text is readable)
    };

    var TABS = {
        referralsTab: { drainer: 'referalDrainer',  panel: 'referrals', filler: 'referalFiller',  colorClass: 'red',    hex: '#DD4124', group: 'left'  },
        servicesTab:  { drainer: 'servicesDrainer', panel: 'services',  filler: 'servicesFiller', colorClass: 'orange', hex: '#D2691E', group: 'left'  },
        aboutTab:     { drainer: 'aboutDrainer',    panel: 'about',     filler: 'aboutFiller',    colorClass: 'yellow', hex: '#EFC050', group: 'left'  },
        projectsTab:  { drainer: 'projectsDrainer', panel: 'projects',  filler: 'projectsFiller', colorClass: 'green',  hex: '#009B77', group: 'right' },
        skillsTab:    { drainer: 'skillsDrainer',   panel: 'skills',    filler: 'skillsFiller',   colorClass: 'blue',   hex: '#98B4D4', group: 'right' },
        contactTab:   { drainer: 'contactDrainer',  panel: 'contact',   filler: 'contactFiller',  colorClass: 'purple', hex: '#B76BA3', group: 'right' }
    };

    var layer = null;
    var defs = null;
    var uid = 0;
    var active = {}; // one running animation per pane group ('left' / 'right')
    var reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

    /* ---------- helpers ---------- */

    function $id(id) { return document.getElementById(id); }

    function svg(name, attrs, parent) {
        var node = document.createElementNS(SVGNS, name);
        setAttrs(node, attrs);
        if (parent) parent.appendChild(node);
        return node;
    }

    function setAttrs(node, attrs) {
        for (var k in attrs) {
            if (Object.prototype.hasOwnProperty.call(attrs, k)) node.setAttribute(k, attrs[k]);
        }
    }

    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function easeOutCubic(p) { return 1 - Math.pow(1 - p, 3); }
    function easeInQuad(p) { return p * p; }
    function easeInOutSine(p) { return -(Math.cos(Math.PI * p) - 1) / 2; }

    // Blend a #rrggbb colour toward another (#fff / #000) by amt (0..1)
    function mix(hex, target, amt) {
        var a = parseInt(hex.slice(1), 16), b = parseInt(target.slice(1), 16);
        var ch = function (shift) {
            var x = (a >> shift) & 255, y = (b >> shift) & 255;
            return Math.round(x + (y - x) * amt);
        };
        return 'rgb(' + ch(16) + ',' + ch(8) + ',' + ch(0) + ')';
    }

    function pageRect(el) {
        var r = el.getBoundingClientRect();
        var sx = window.pageXOffset, sy = window.pageYOffset;
        return { left: r.left + sx, top: r.top + sy, right: r.right + sx, bottom: r.bottom + sy, width: r.width, height: r.height };
    }

    // Teardrop centred on the round body (radius r), point trailing upward to -tip
    function teardropPath(r, tip) {
        var f = function (n) { return n.toFixed(2); };
        return 'M0,' + f(-tip) +
            ' C' + f(r * 0.6) + ',' + f(-tip * 0.6) + ' ' + f(r) + ',' + f(-r * 0.45) + ' ' + f(r) + ',0' +
            ' A' + f(r) + ',' + f(r) + ' 0 0 1 ' + f(-r) + ',0' +
            ' C' + f(-r) + ',' + f(-r * 0.45) + ' ' + f(-r * 0.6) + ',' + f(-tip * 0.6) + ' 0,' + f(-tip) + 'Z';
    }

    /* ---------- shared SVG defs ---------- */

    function ensureLayer() {
        if (!layer) {
            layer = $id('fx-layer');
            defs = layer.querySelector('defs');
        }
        layer.style.height = document.documentElement.scrollHeight + 'px';
    }

    function ensureDefs(cfg) {
        // Soft shadow under the falling drop (relative units so it suits any drop size)
        if (!$id('drop-shadow')) {
            var f = svg('filter', { id: 'drop-shadow', x: '-50%', y: '-50%', width: '200%', height: '200%', primitiveUnits: 'objectBoundingBox' }, defs);
            svg('feDropShadow', { dx: 0, dy: 0.08, stdDeviation: 0.06, 'flood-color': '#000', 'flood-opacity': 0.3 }, f);
        }
        // 3D shading: light centre-left, darker rim
        var gid = 'drop-grad-' + cfg.colorClass;
        if (!$id(gid)) {
            var g = svg('radialGradient', { id: gid, cx: '0.4', cy: '0.55', r: '0.75', fx: '0.32', fy: '0.45' }, defs);
            svg('stop', { offset: '0',    'stop-color': mix(cfg.hex, '#ffffff', 0.4) }, g);
            svg('stop', { offset: '0.5',  'stop-color': cfg.hex }, g);
            svg('stop', { offset: '1',    'stop-color': mix(cfg.hex, '#000000', 0.25) }, g);
        }
        return 'url(#' + gid + ')';
    }

    /* ---------- panel state ---------- */

    function showPanel(cfg) {
        Object.keys(TABS).forEach(function (id) {
            var other = TABS[id];
            if (other.group === cfg.group && other !== cfg) $id(other.panel).style.display = 'none';
        });
        var panel = $id(cfg.panel);
        panel.style.display = 'block';
        panel.classList.remove('show-visible');
        $id(cfg.filler).classList.remove(cfg.colorClass);
    }

    function finishPanel(cfg) {
        $id(cfg.filler).classList.add(cfg.colorClass);
        $id(cfg.panel).classList.add('show-visible');
    }

    function cancel(group) {
        var a = active[group];
        if (!a) return;
        a.cancelled = true;
        cancelAnimationFrame(a.raf);
        a.cleanup();
        delete active[group];
    }

    function releaseLayer() {
        if (layer && !Object.keys(active).length) layer.style.height = '0';
    }

    /* ---------- the animation ---------- */

    function playTab(tabId) {
        var cfg = TABS[tabId];
        cancel(cfg.group);

        var tab = $id(tabId), drainer = $id(cfg.drainer), filler = $id(cfg.filler), panel = $id(cfg.panel);
        showPanel(cfg);

        if (reduceMotion && reduceMotion.matches) {
            finishPanel(cfg);
            return;
        }

        ensureLayer();
        var shaded = ensureDefs(cfg);
        var id = ++uid;

        /* --- measure once (no layout reads inside the frame loop) --- */
        var tr = pageRect(tab), fr = pageRect(filler);
        var r = clamp(tr.width * 0.18, 6, 22);                 // drop radius scales with tab size
        var originX = tr.left + tr.width / 2, originY = tr.bottom;
        var viewBottom = window.pageYOffset + window.innerHeight - 8;
        var landY = Math.max(Math.min(fr.bottom, viewBottom), originY + r * 8);
        var landX = clamp(originX, fr.left + r * 2, fr.right - r * 2);
        var fw = Math.max(1, fr.width), fh = Math.max(1, fr.height);
        var small = window.innerWidth < 600;

        /* --- fall physics: gravity scaled so the fall takes ~0.5-0.85s on any screen --- */
        var neckStart = r * 0.6, neckEnd = r * 3.4;
        var y0 = originY + neckEnd;
        var v0 = 2 * (neckEnd - neckStart) / (TIMING.neck / 1000);   // exit speed of the easeInQuad neck
        var dist = Math.max(1, landY - r - y0);
        var fallTime = clamp(0.5 + dist / 3000, 0.5, 0.85);
        var g = Math.max(r * 20, 2 * (dist - v0 * fallTime) / (fallTime * fallTime));
        var tImpact = (-v0 + Math.sqrt(v0 * v0 + 2 * g * dist)) / g;  // seconds
        var vImpact = v0 + g * tImpact;
        var tSnap = TIMING.swell + TIMING.neck;
        var tLand = tSnap + tImpact * 1000;
        var tEnd = tLand + Math.max(TIMING.fill, TIMING.splash, TIMING.ripple, TIMING.squash);

        /* --- build the drip (goo-filtered, clipped to below the tab) --- */
        var nodes = [];
        var root = svg('g', {}, layer);
        nodes.push(root);

        var region = { x: originX - r * 4, y: originY - r * 2, w: r * 8, h: r * 8 };
        var goo = svg('filter', { id: 'goo-' + id, filterUnits: 'userSpaceOnUse', x: region.x, y: region.y, width: region.w, height: region.h, 'color-interpolation-filters': 'sRGB' }, defs);
        svg('feGaussianBlur', { 'in': 'SourceGraphic', stdDeviation: (r * 0.4).toFixed(2), result: 'blur' }, goo);
        svg('feColorMatrix', { 'in': 'blur', mode: 'matrix', values: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9', result: 'goo' }, goo);
        svg('feComposite', { 'in': 'SourceGraphic', in2: 'goo', operator: 'atop' }, goo);
        var clip = svg('clipPath', { id: 'goo-clip-' + id, clipPathUnits: 'userSpaceOnUse' }, defs);
        svg('rect', { x: region.x, y: originY, width: region.w, height: region.h }, clip);
        nodes.push(goo, clip);

        var dripGroup = svg('g', { 'clip-path': 'url(#goo-clip-' + id + ')' }, root);
        var gooGroup = svg('g', { filter: 'url(#goo-' + id + ')' }, dripGroup);
        var blob = svg('ellipse', { cx: originX, cy: originY, rx: 0, ry: 0, fill: cfg.hex }, gooGroup);
        var bead = svg('circle', { cx: originX, cy: originY, r: 0, fill: shaded }, gooGroup);

        /* --- the crisp falling drop: shaded body + shadow + gloss --- */
        var drop = svg('g', { visibility: 'hidden' }, root);
        var body = svg('path', { d: teardropPath(r, r), fill: shaded, filter: 'url(#drop-shadow)' }, drop);
        svg('ellipse', { cx: -r * 0.38, cy: -r * 0.12, rx: r * 0.18, ry: r * 0.34, fill: '#fff', opacity: 0.6, transform: 'rotate(25 ' + (-r * 0.38) + ' ' + (-r * 0.12) + ')' }, drop);
        svg('circle', { cx: r * 0.35, cy: r * 0.5, r: r * 0.09, fill: '#fff', opacity: 0.35 }, drop);

        /* --- splash / ripple / fill (created on impact) --- */
        var parts = [], ripple = null, fillSvg = null, wave = null, surf = null;
        var waveAmp = clamp(Math.min(fw, fh) * 0.035, 3, 14);
        var impactLocalX = landX - fr.left;
        // Liquid starts at the impact line: if the box runs below the screen the drop lands at the
        // screen edge, and rising from the hidden box bottom would look like a delay before filling.
        var fillStart = clamp(landY - fr.top, 0, fh);
        var sigma = Math.max(fw * 0.07, r * 2);
        var step = Math.max(4, fw / 60);
        var k1 = 2 * Math.PI / (fw * 0.55), k2 = 2 * Math.PI / (fw * 0.3);
        var splashG = r * 45;

        function startImpact() {
            var n = small ? 5 : 9;
            for (var i = 0; i < n; i++) {
                var ang = -Math.PI * (0.15 + 0.7 * Math.random());
                var spd = r * (7 + Math.random() * 7);
                parts.push({
                    el: svg('circle', { cx: landX, cy: landY, r: (r * (0.14 + Math.random() * 0.18)).toFixed(2), fill: cfg.hex }, root),
                    vx: Math.cos(ang) * spd,
                    vy: Math.sin(ang) * spd
                });
            }
            ripple = svg('ellipse', { cx: landX, cy: landY - 1, rx: 0, ry: 0, fill: 'none', stroke: cfg.hex }, root);

            fillSvg = svg('svg', { viewBox: '0 0 ' + fw + ' ' + fh, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
            wave = svg('path', { fill: cfg.hex }, fillSvg);
            surf = svg('path', { fill: 'none', stroke: mix(cfg.hex, '#ffffff', 0.35), 'stroke-width': 2, opacity: 0.7, 'vector-effect': 'non-scaling-stroke' }, fillSvg);
            filler.appendChild(fillSvg);
        }

        function drawFill(t) {
            var p = clamp(t / TIMING.fill, 0, 1);
            var s = t / 1000;
            var level = fillStart * (1 - easeOutCubic(p));
            var amp = waveAmp * Math.pow(1 - p, 1.5);
            var bumpAmp = waveAmp * 1.8 * Math.cos(s * 9) * Math.exp(-s * 3) * (1 - p);
            var pts = [];
            for (var x = 0; x <= fw + step; x += step) {
                var xx = Math.min(x, fw);
                var dx = xx - impactLocalX;
                var y = level +
                    amp * (0.6 * Math.sin(xx * k1 + s * 5) + 0.4 * Math.sin(xx * k2 - s * 7)) -
                    bumpAmp * Math.exp(-(dx * dx) / (2 * sigma * sigma));
                pts.push(xx.toFixed(1) + ',' + y.toFixed(1));
                if (xx === fw) break;
            }
            var line = pts.join(' L');
            wave.setAttribute('d', 'M0,' + fh + ' L' + line + ' L' + fw + ',' + fh + 'Z');
            surf.setAttribute('d', 'M' + line);
        }

        /* --- bookkeeping --- */
        var drained = false, snapped = false, blobGone = false, impacted = false, revealed = false;
        var state = {
            raf: 0,
            cancelled: false,
            cleanup: function () {
                nodes.forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
                if (fillSvg && fillSvg.parentNode) fillSvg.parentNode.removeChild(fillSvg);
                drainer.classList.remove('drainerDrain', cfg.colorClass);
            }
        };
        active[cfg.group] = state;

        drainer.classList.add('drainerDrain', cfg.colorClass);
        var start = performance.now();

        function frame(now) {
            if (state.cancelled) return;
            var t = now - start;

            if (t < TIMING.swell) {
                // 1. swell: drip bulges out under the draining tab
                var ps = easeOutCubic(t / TIMING.swell);
                setAttrs(blob, { rx: r * 1.15 * ps, ry: r * 0.95 * ps });
                setAttrs(bead, { r: r * ps, cy: originY + neckStart * ps });
            } else if (t < tSnap) {
                // 2. neck: bead pulls away, goo filter stretches a neck between it and the blob
                if (!drained) { drained = true; drainer.classList.remove('drainerDrain', cfg.colorClass); }
                var e = easeInQuad((t - TIMING.swell) / TIMING.neck);
                setAttrs(bead, { r: r, cy: originY + neckStart + (neckEnd - neckStart) * e });
                setAttrs(blob, { rx: r * (1.15 - 0.55 * e), ry: r * (0.95 - 0.5 * e) });
            } else {
                if (!drained) { drained = true; drainer.classList.remove('drainerDrain', cfg.colorClass); }
                if (!snapped) {
                    // 3. snap: swap the goo bead for the crisp shaded drop
                    snapped = true;
                    bead.parentNode.removeChild(bead);
                    drop.setAttribute('visibility', 'visible');
                }

                // leftover blob wobbles and retracts into the tab
                if (!blobGone) {
                    var pr = (t - tSnap) / TIMING.recoil;
                    if (pr < 1) {
                        var damp = 1 - pr;
                        setAttrs(blob, { rx: r * 0.6 * damp, ry: Math.max(0, r * 0.45 * damp * (1 + 0.5 * Math.sin(pr * Math.PI * 4))) });
                    } else {
                        blobGone = true;
                        dripGroup.parentNode.removeChild(dripGroup);
                    }
                }

                if (t < tLand) {
                    // 4. fall: gravity, slight drift toward the pane, speed-based teardrop stretch
                    var s = (t - tSnap) / 1000;
                    var y = y0 + v0 * s + 0.5 * g * s * s;
                    var v = v0 + g * s;
                    var fp = clamp((y - y0) / dist, 0, 1);
                    var x = originX + (landX - originX) * easeInOutSine(fp);
                    var k = clamp(v / vImpact, 0, 1);
                    var sy = 1 + 0.18 * k, sx = 1 / Math.sqrt(sy);
                    body.setAttribute('d', teardropPath(r, r * (1.15 + 0.8 * k)));
                    drop.setAttribute('transform', 'translate(' + x.toFixed(2) + ',' + y.toFixed(2) + ') scale(' + sx.toFixed(3) + ',' + sy.toFixed(3) + ')');
                } else {
                    // 5. impact: squash, splash, ripple, fill
                    if (!impacted) { impacted = true; startImpact(); }
                    var ti = t - tLand;

                    var pq = ti / TIMING.squash;
                    if (pq < 1) {
                        var qy = 1 - 0.7 * pq, qx = 1 + 0.9 * pq;
                        body.setAttribute('d', teardropPath(r, r));
                        drop.setAttribute('transform', 'translate(' + landX.toFixed(2) + ',' + (landY - r * qy).toFixed(2) + ') scale(' + qx.toFixed(3) + ',' + qy.toFixed(3) + ')');
                        drop.setAttribute('opacity', (1 - pq).toFixed(3));
                    } else {
                        drop.setAttribute('visibility', 'hidden');
                    }

                    var st = ti / 1000;
                    var fade = 1 - clamp((ti / TIMING.splash - 0.5) / 0.5, 0, 1);
                    for (var i = 0; i < parts.length; i++) {
                        var pt = parts[i];
                        var py = landY + pt.vy * st + 0.5 * splashG * st * st;
                        setAttrs(pt.el, {
                            cx: (landX + pt.vx * st).toFixed(2),
                            cy: py.toFixed(2),
                            opacity: (py > landY + r ? 0 : fade).toFixed(3)
                        });
                    }

                    var prp = clamp(ti / TIMING.ripple, 0, 1);
                    var rx = r * 4 * easeOutCubic(prp);
                    setAttrs(ripple, { rx: rx, ry: rx * 0.28, 'stroke-width': (r * 0.25 * (1 - prp)).toFixed(2), opacity: (0.8 * (1 - prp)).toFixed(3) });

                    if (!revealed && ti >= TIMING.revealDelay) {
                        revealed = true;
                        panel.classList.add('show-visible');
                    }

                    drawFill(ti);
                }
            }

            if (t < tEnd) {
                state.raf = requestAnimationFrame(frame);
            } else {
                finishPanel(cfg);   // solid colour first, so removing the wave doesn't flash
                state.cleanup();
                delete active[cfg.group];
                releaseLayer();
            }
        }

        state.raf = requestAnimationFrame(frame);
    }

    Object.keys(TABS).forEach(function (id) {
        var tab = $id(id);
        if (tab) tab.addEventListener('click', function () { playTab(id); });
    });
})();


$(document).ready(function (e) {
    //Left and right project arrows
    $("#rightArrow").click(function () {

        var projectList = document.getElementById("projects").children;

        for (i = 0; i < projectList.length; i++) {
            //If its the one currently displayed, hide it
            if (projectList.item(i).style.display == "block") {
                projectList.item(i).style.display = "none"
            }
            else {
                if (i + 1 != projectList.length) {

                }
            }
        }
    })
});
