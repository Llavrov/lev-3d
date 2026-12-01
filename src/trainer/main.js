// Тренер: 3D-человек показывает упражнение шагами, как сторис. Сначала движение целиком в обычном темпе, потом каждая
// фаза медленно: камера подъезжает к мышцам фазы, тело темнеет, мышца светится (и под одеждой); в конце — что беречь.
// Подпись внизу появляется слово за словом. Тап справа — следующий шаг, слева — предыдущий, удержание — пауза (и можно
// покрутить камеру), свайп вбок — другое упражнение. Расписание шагов и текст: show.js.
// ?ex=<id> — упражнение (src/trainer/ex), ?model=<имя> — модель из /models (по умолчанию coach-v2), ?muscles=all — карта мышц
// каждой своим цветом (?muscles=quads,glutes — только эти, off — без подсветки), ?debug — window.__trainer: set(t), step(i, u),
// view(имя), pause(bool), audit(), keys(), cam(…), pose(имя), muscles([…]).
// В приложении Lev Pro Max страница стоит в iframe: шаг и упражнение уходят родителю (postMessage, type: 'state'), а он
// присылает ход голосового вопроса (type: 'ask'): показ встаёт, вопрос и ответ идут в ту же подпись.
import { createRenderLoop } from './render-loop.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Rig } from '../swing.js';
import { useDQS } from '../dqs.js';
import { EXERCISES, exerciseById, phaseAt, cycleOf, typo, RU, MUSCLES } from './exercises.js';
import { mapMuscles, patchMaterial, setTargets, stepMuscles, setJoints, muscleFocus, JOINT_BONES, U, DEBUG_COLORS } from './muscles.js';
import { setupBody, testPose } from './poses.js';
import { buildSteps, cycleTime, wordsShown, words, thumbLoop } from './show.js';

const Q = new URLSearchParams(location.search), DEBUG = Q.has('debug');
let SHOW = Q.get('muscles') === 'all' ? MUSCLES : Q.get('muscles') === 'off' ? [''] : (Q.get('muscles') ?? '').split(',').filter((m) => MUSCLES.includes(m)); let ALL = SHOW.length > 0;
const MODEL = /^[\w-]+$/.test(Q.get('model') ?? '') ? Q.get('model') : 'coach-v2';
const THUMB = Q.has('thumb'); // превью каталога в приложении: только модель в квадрате, кадры рисует window.__film (съёмка scene-shoot)
const PLAN = Q.has('plan'); // показ тренировки по очереди: имя и стрелки рисует приложение, сюда приходит дозировка из плана
const ex = exerciseById(Q.get('ex')), steps = buildSteps(ex, Q.get('dose'), { hideDose: PLAN });
const COL = { work: '#ff4d2e', stretch: '#2aa8ff', careful: '#ffc21a' };
const VIEWS = { front: 0, side: ex.sideFrom === 'left' ? Math.PI / 2 : -Math.PI / 2, back: Math.PI, quarter: -Math.PI / 4 }; // quarter — спереди-сбоку: путь вперёд короче в кадре, человек крупнее // азимут камеры: тело смотрит в +Z, сбоку — с правой стороны (−X), если снаряд не там
const EL = 0.1; // камера чуть сверху
const azOf = (v) => (typeof v === 'number' ? v * Math.PI / 180 : VIEWS[v]); // ракурс: имя или азимут в градусах (лежащему на боку нужен свой)
const $ = (id) => document.getElementById(id);
const mobile = matchMedia('(pointer: coarse)').matches;
const clamp = THREE.MathUtils.clamp, deg = THREE.MathUtils.degToRad;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- Сцена ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
renderer.setPixelRatio(THUMB ? devicePixelRatio : Math.min(devicePixelRatio, mobile ? 1.5 : 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.1;
const BG = '#17181b';
const scene = new THREE.Scene();
scene.background = new THREE.Color(BG); scene.fog = new THREE.Fog(BG, 7, 16);
scene.add(new THREE.HemisphereLight('#e8ecf5', '#2a2622', 0.9));
const sun = new THREE.DirectionalLight('#fff3e6', 2.6);
sun.position.set(1.6, 4.2, 2.4); sun.castShadow = true;
sun.shadow.mapSize.setScalar(mobile ? 1024 : 2048); sun.shadow.radius = 6; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -2, right: 2, top: 2.6, bottom: -1.4, near: 0.5, far: 10 });
scene.add(sun);
const rim = new THREE.DirectionalLight('#cfe0ff', 1.1); rim.position.set(-2.5, 2.5, -3); scene.add(rim);
const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), new THREE.MeshStandardMaterial({ color: '#222428', roughness: 1 }));
floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);
// За бегуном (follow): разметка пола через метр, иначе на пустом полу бег выглядит бегом на месте; свет с тенью и пол
// едут за человеком (stepFollow).
const marks = new THREE.GridHelper(60, 60, '#3a3d44', '#2e3036'); marks.position.y = 0.003; marks.visible = false; scene.add(marks);
const SUN0 = sun.position.clone();
function stepFollow() {
  if (!ex?.follow || !T.rig) return;
  const h = T.rig.b.Hips.getWorldPosition(new THREE.Vector3()).setY(0);
  marks.visible = true;
  sun.position.copy(SUN0).add(h); sun.target.position.copy(h); sun.target.updateMatrixWorld();
  floor.position.set(h.x, 0, h.z);
}

// ---------- Экран ----------
const pick = $('ex');
pick.innerHTML = EXERCISES.map((e) => `<option value="${e.id}"${e === ex ? ' selected' : ''}>${typo(e.name)}</option>`).join('');
const openEx = (id) => { const q = new URLSearchParams(location.search); q.set('ex', id); location.search = q.toString(); };
pick.addEventListener('change', () => openEx(pick.value));
if (PLAN) document.body.classList.add('plan');
if (THUMB) document.body.classList.add('thumb');
// Соседнее упражнение: в показе тренировки его открывает приложение (type: 'nav'), иначе листаем весь список.
const nav = (d) => (PLAN ? parent.postMessage({ source: 'trainer', type: 'nav', d }, location.origin) : openEx(EXERCISES[(EXERCISES.indexOf(ex) + d + EXERCISES.length) % EXERCISES.length].id));
document.title = ex.name; $('name').textContent = typo(ex.name);
$('bars').innerHTML = steps.map(() => '<i><b></b></i>').join('');
const fills = [...$('bars').querySelectorAll('b')];
if (ALL) { // проверка карты мышц: каждой свой цвет и подпись
  $('legend').innerHTML = SHOW.filter(Boolean).map((m) => `<li><i style="background:${DEBUG_COLORS[MUSCLES.indexOf(m)]}"></i><span>${typo(RU[m])}</span></li>`).join('');
  $('legend').hidden = false;
}

// ---------- Показ ----------
// si — шаг, tau — секунда шага. Показ стоит, пока палец держит экран (held), идёт голосовой вопрос (ask) или отладка
// поставила паузу. dbgT — отладка задала секунду цикла напрямую: тогда шаги не идут и тело показано целиком.
let si = 0, tau = 0, t = 0, held = false, stop = false, dbgT = null, ask = null, askTau = 0;
let spans = [], shown = 0, view = (THUMB ? ex.thumbView : undefined) ?? ex.view ?? 'side'; // thumbView — ракурс превью, если ракурс показа рассчитан на высокий экран
let appPaused = PLAN;
const paused = () => appPaused || held || stop || !!ask;
const cue = $('cue');
function caption(html) { cue.innerHTML = html; spans = [...cue.querySelectorAll('span')]; shown = 0; }
const spell = (text) => words(text).map((w) => `<span>${esc(w)}</span>`).join(' ');
function stepCaption(time) { for (const n = Math.min(spans.length, wordsShown(time)); shown < n; shown++) spans[shown].classList.add('on'); }
function setStep(i, at = 0) {
  si = (i % steps.length + steps.length) % steps.length; tau = at; manual = false; dbgT = null;
  const st = steps[si];
  caption((st.kind === 'phase' ? `<b>${esc(typo(st.title))}.</b> ` : '') + spell(st.text));
  $('pace').textContent = typo(st.speed < 1 ? 'Замедленно в 2 раза' : ex.pace ?? 'В рабочем темпе'); // Лёва 23.11: «не понимаю, с какой скоростью выполнять»
  tell();
  renderLoop.invalidate();
}
// Родителю (приложение): что сейчас на экране. Он кладёт это в контекст голосового вопроса.
function tell() {
  if (parent === window) return;
  const st = steps[si];
  parent.postMessage({ source: 'trainer', type: 'state', ex: { id: ex.id, name: ex.name }, step: { i: si, n: steps.length, title: st.title, text: st.text } }, location.origin);
}
// Ход голосового вопроса от родителя: listening — пауза; thinking — вопрос и «Думаю»; answer — ответ слово за словом
// (стоит, пока не тапнешь); error — что не вышло; idle — дальше показ.
function setAsk(d) {
  if (d.state === 'idle') { if (ask) { ask = null; setStep(si, tau); } return; }
  ask = d; askTau = 0;
  const q = d.question ? `<i>${esc(typo(d.question))}</i>` : '';
  if (d.state === 'thinking') caption(q + '<span class="on wait">Думаю</span>');
  else if (d.state === 'answer') caption(q + spell(d.text ?? ''));
  else if (d.state === 'error') caption(`<span class="on">${esc(typo(d.text ?? 'Не получилось. Попробуй ещё раз.'))}</span>`);
}
addEventListener('message', (e) => {
  if (e.source !== parent || e.origin !== location.origin || e.data?.source !== 'app') return;
  if (e.data.type === 'ask') { setAsk(e.data); renderLoop.invalidate(); }
  if (e.data.type === 'playback' && typeof e.data.playing === 'boolean') {
    const next = !e.data.playing;
    if (appPaused !== next) { appPaused = next; renderLoop.invalidate(); }
  }
});

// ---------- Камера ----------
// Просвет кадра, свободный от текста: на телефоне между заголовком и подписью, на ПК правее панели слева.
// Общий план держит весь габарит движения за цикл (T.bounds), а не одну позу. Камера идёт к цели плавно; пальцем
// (удержание и ведение) её можно покрутить, тогда до смены шага цель не действует.
let band = { fx: 1, fy: 1 };
function layout() {
  const W = innerWidth, H = innerHeight;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  let top = $('top').getBoundingClientRect().bottom + 8;
  let bottom = $('bottom').getBoundingClientRect().top - 8, left = 12, right = W - 12;
  if (THUMB) { top = 0; bottom = H; left = 0; right = W; } // текста нет: кадр весь под человеком
  else if (W >= 760) { bottom = H - 16; left = $('bottom').getBoundingClientRect().right + 24; }
  bottom = Math.max(bottom, top + H * 0.3);
  band = { fx: (right - left) / W, fy: (bottom - top) / H };
  camera.setViewOffset(W, H, W / 2 - (left + right) / 2, H / 2 - (top + bottom) / 2, W, H);
  camera.updateProjectionMatrix();
}
const sph = (az, el) => new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
// follow — упражнение уходит по полу дальше роста (гусеница): общий план держит текущую позу, а не весь путь за цикл,
// камера плавно отъезжает вслед за руками. Иначе стоящий человек на телефоне занимает треть кадра.
function fit(az) {
  const box = (ex.follow && T.rig ? bodyBox().expandByScalar(0.12) : T.bounds) ?? new THREE.Box3(new THREE.Vector3(-0.4, 0, -0.4), new THREE.Vector3(0.4, 1.9, 0.4));
  const c = box.getCenter(new THREE.Vector3()), dir = sph(az, EL), right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az)), up = new THREE.Vector3().crossVectors(dir, right);
  const tv = Math.tan(deg(camera.fov / 2)) * band.fy * 0.94, th = Math.tan(deg(camera.fov / 2)) * camera.aspect * band.fx * 0.94;
  let d = 0;
  for (let i = 0; i < 8; i++) {
    const r = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
    d = Math.max(d, r.dot(dir) + Math.abs(r.dot(right)) / th, r.dot(dir) + Math.abs(r.dot(up)) / tv);
  }
  return { target: c, d, az };
}
const cam = { az: 0, el: EL, d: 5, c: new THREE.Vector3(0, 0.9, 0) }, goal = { az: 0, el: EL, d: 5, c: new THREE.Vector3(0, 0.9, 0) };
let manual = false, focusOn = false; // focusOn — цель камеры сейчас крупный план мышцы, а не всё тело
const camOff = new THREE.Vector3();
function wholeGoal() { focusOn = false; return wholeGoal0(); }
function wholeGoal0() {
  const f = fit(azOf(view)); goal.az = f.az; goal.el = EL; goal.d = f.d; goal.c.copy(f.target);
  if (thumbCam) { // превью: кадр по коже тела за весь цикл (thumbFrame), у бегуна он едет с тазом
    goal.d = thumbCam.d; goal.c.copy(thumbCam.c);
    if (ex.follow) { const h = T.rig.b.Hips.getWorldPosition(new THREE.Vector3()); goal.c.x += h.x; goal.c.z += h.z; }
  }
}
let thumbCam = null;
// Крупный план мышц и суставов list: центр — середина их точек на коже, камера со стороны, куда смотрит кожа, но ближе
// к обычному ракурсу (за тело без нужды не уходим) и не из-под пола. Дистанция — чтобы участок занял около трети кадра.
function focusGoal(list) {
  const f = muscleFocus(T.mesh, list.filter((m) => MUSCLES.includes(m))), pts = f?.points ?? [];
  for (const j of list) if (JOINT_BONES[j]) for (const s of ['Left', 'Right']) pts.push(T.rig.b[s + JOINT_BONES[j]].getWorldPosition(new THREE.Vector3()));
  if (!pts.length) return wholeGoal();
  focusOn = true;
  const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);
  // Куда смотрит кожа участка; у суставов без мышц — наружу от середины тела (плечи лежащего видно со стороны головы).
  const out = f?.normal ?? c.clone().sub(T.bounds.getCenter(new THREE.Vector3())).normalize();
  const base = sph(azOf(view), EL), dir = out.multiplyScalar(0.6).addScaledVector(base, 0.4).normalize();
  goal.c.copy(c); goal.az = Math.atan2(dir.x, dir.z); goal.el = clamp(Math.asin(clamp(dir.y, -1, 1)), deg(4), deg(60));
  // Дистанция по самим точкам: участок занимает до половины высоты просвета и до 0,72 его ширины, вокруг видно тело.
  const look = sph(goal.az, goal.el), right = new THREE.Vector3(Math.cos(goal.az), 0, -Math.sin(goal.az)), up = new THREE.Vector3().crossVectors(look, right);
  const tv = Math.tan(deg(camera.fov / 2)) * band.fy * 0.5, th = Math.tan(deg(camera.fov / 2)) * camera.aspect * band.fx * 0.72;
  let d = 0;
  for (const p of pts) { const r = p.clone().sub(c); d = Math.max(d, r.dot(look) + Math.abs(r.dot(right)) / th, r.dot(look) + Math.abs(r.dot(up)) / tv); }
  const far = fit(azOf(view)).d, box = T.bounds.clone().expandByScalar(0.25);
  d = clamp(d, 1.8, far * 0.9);
  while (d < far && box.containsPoint(c.clone().addScaledVector(look, d))) d += 0.2; // камера не внутри тела и снарядов
  goal.d = d;
}
function stepCam(dt) {
  if (!manual) {
    const a = dt == null ? 1 : 1 - Math.exp(-dt / 0.5);
    cam.az += Math.atan2(Math.sin(goal.az - cam.az), Math.cos(goal.az - cam.az)) * a; // по короткой дуге
    cam.el += (goal.el - cam.el) * a; cam.d += (goal.d - cam.d) * a;
    // За бегуном (follow) центр по полу идёт с тазом без отставания, плавно меняется только сдвиг центра тела от таза:
    // на бегу 5,5 м/с камера с запаздыванием 0,5 с отставала на 2,7 м, и человек выбегал из кадра.
    if (ex?.follow && T.rig && dt != null && !focusOn) {
      const h = T.rig.b.Hips.getWorldPosition(new THREE.Vector3());
      camOff.lerp(new THREE.Vector3(goal.c.x - h.x, 0, goal.c.z - h.z), a);
      cam.c.set(h.x + camOff.x, cam.c.y + (goal.c.y - cam.c.y) * a, h.z + camOff.z);
    } else { cam.c.lerp(goal.c, a); if (T.rig && ex?.follow) { const h = T.rig.b.Hips.getWorldPosition(new THREE.Vector3()); camOff.set(cam.c.x - h.x, 0, cam.c.z - h.z); } }
  }
  camera.position.copy(cam.c).addScaledVector(sph(cam.az, cam.el), cam.d);
  camera.lookAt(cam.c);
}

// ---------- Управление ----------
// Тап (короткое нажатие без движения): справа — следующий шаг, в левой трети — предыдущий; при открытом ответе на вопрос
// тап закрывает его. Удержание от 0,22 с — пауза, ведение пальца при удержании крутит камеру. Быстрое движение вбок с
// самого начала — другое упражнение.
let press = null;
canvas.addEventListener('pointerdown', (e) => {
  try { canvas.setPointerCapture(e.pointerId); } catch {} // палец ушёл за край холста — отпускание всё равно придёт сюда
  press = { x: e.clientX, y: e.clientY, hold: false, moved: false, az: cam.az, el: cam.el };
  press.timer = setTimeout(() => { if (press && !press.moved) { press.hold = true; held = true; renderLoop.invalidate(); } }, 220);
});
canvas.addEventListener('pointermove', (e) => {
  if (!press) return;
  const dx = e.clientX - press.x, dy = e.clientY - press.y;
  if (!press.hold) { if (Math.hypot(dx, dy) > 10) press.moved = true; return; }
  manual = true; cam.az = press.az - dx * 0.008; cam.el = clamp(press.el + dy * 0.006, 0.03, 1.2); renderLoop.invalidate();
});
function release(e, cancel) {
  if (!press) return;
  clearTimeout(press.timer);
  const p = press, dx = e.clientX - p.x, dy = e.clientY - p.y; press = null;
  if (p.hold) { held = false; renderLoop.invalidate(); return; }
  if (cancel) return;
  if (ask) { if (ask.state === 'answer' || ask.state === 'error') { setAsk({ state: 'idle' }); renderLoop.invalidate(); } return; }
  if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) return nav(dx < 0 ? 1 : -1);
  if (p.moved) return;
  const d = e.clientX < innerWidth * 0.33 ? -1 : 1;
  if (PLAN && (si + d < 0 || si + d >= steps.length)) return nav(d); // за последним шагом — следующее упражнение тренировки
  setStep(si + d);
}
canvas.addEventListener('pointerup', (e) => release(e, false));
canvas.addEventListener('pointercancel', (e) => release(e, true));
addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLSelectElement) return;
  if (e.key === 'ArrowRight') setStep(si + 1); else if (e.key === 'ArrowLeft') setStep(si - 1); else if (e.key === ' ') { stop = !stop; renderLoop.invalidate(); e.preventDefault(); }
});

// ---------- Модель ----------
const T = { scene, ex, legR: null, gear: new THREE.Group() };
T.add = (...o) => T.gear.add(...o);
scene.add(T.gear);
function poseAt(s) { const ph = phaseAt(ex, s); ph.t = s; ex.pose(T, ph); return ph; }
let focusK = 0; // 0 — обычная подсветка, 1 — просвет
function show(dt) {
  const st = steps[si], whole = dbgT != null || st.kind === 'whole' || ALL;
  t = dbgT ?? cycleTime(st, tau);
  const ph = poseAt(t);
  T.wrap.updateMatrixWorld(true);
  const pulse = DEBUG || THUMB ? 0.85 : 0.62 + 0.3 * Math.sin(performance.now() / 1000 * Math.PI * 2 / 1.8), map = {};
  if (ALL) for (const m of SHOW) map[m] = [DEBUG_COLORS[MUSCLES.indexOf(m)], 0.95];
  else if (whole) {
    for (const m of ex.muscles.work) map[m] = [COL.work, 0.9];
    if (ph.phase.stretch) for (const m of ex.muscles.stretch) map[m] = [COL.stretch, 0.9]; // на растяжении тянущиеся синие поверх работающих
    for (const m of ex.muscles.careful) map[m] = [COL.careful, pulse];
  } else for (const m of st.focus.list) map[m] = [COL[st.focus.role], st.focus.role === 'careful' ? pulse : 0.95];
  setTargets(map);
  setJoints(T.rig, ALL ? [] : whole ? ex.muscles.careful : st.focus.role === 'careful' ? st.focus.list : [], pulse);
  stepMuscles(dt);
  focusK += ((whole || ex.wide ? 0 : 1) - focusK) * (dt == null ? 1 : 1 - Math.exp(-dt / 0.35));
  U.uFocus.value = focusK;
  if (whole || ex.wide) wholeGoal(); else focusGoal(st.focus.list); // wide — упражнение идёт по полу: на фазах важны стопы и всё тело, крупный план мышцы там не читается
}
// Габарит движения за цикл: кости и снаряды в 24 точках (у поочерёдных упражнений — за оба цикла), плюс толщина тела.
// Снаряд с userData.loose (мяч в полёте) входит в габарит, только пока он у тела: полёт до стены кадр не растягивает.
function bodyBox(box = new THREE.Box3()) {
  T.wrap.updateMatrixWorld(true);
  const bones = new THREE.Box3();
  for (const { bone } of T.rig.all) bones.expandByPoint(bone.getWorldPosition(new THREE.Vector3()));
  box.union(bones);
  T.gear.updateMatrixWorld(true);
  if (!T.gear.children.some((o) => o.visible)) return box;
  if (!T.gear.children.some((o) => o.userData.loose)) return box.union(new THREE.Box3().setFromObject(T.gear, true));
  const near = bones.expandByScalar(0.15);
  for (const o of T.gear.children) {
    const b = new THREE.Box3().setFromObject(o, true);
    if (!o.userData.loose || b.intersectsBox(near)) box.union(b);
  }
  return box;
}
function measure() {
  const box = new THREE.Box3(), span = cycleOf(ex) * (ex.span ?? 1);
  for (let i = 0; i < 24; i++) { poseAt(span * i / 24); bodyBox(box); }
  box.expandByScalar(0.12); box.min.y = Math.max(box.min.y, -0.02);
  T.bounds = box;
}

// Снаряд крупнее полуметра (стена, стойка), вставший между камерой и телом, становится полупрозрачным: человек виден
// в любом ракурсе, в том числе на крупных планах мышц со стороны стены. Проверка лучами в голову, грудь, таз и колени.
const occ = [], ray = new THREE.Raycaster(), TO = ['Head', 'Spine2', 'Hips', 'LeftLeg', 'RightLeg'];
// Только неподвижное: штанга идёт с телом и сбоку законно перед шеей, её не гасим.
function findOccluders() {
  const span = cycleOf(ex) * (ex.span ?? 1), boxes = [];
  for (let i = 0; i < 6; i++) { poseAt(span * i / 6); T.gear.updateMatrixWorld(true); boxes.push(T.gear.children.map((o) => new THREE.Box3().setFromObject(o))); }
  const still = (o) => { const k = T.gear.children.indexOf(o); return k < 0 || boxes.every((b) => b[k].min.distanceTo(boxes[0][k].min) < 0.01 && b[k].max.distanceTo(boxes[0][k].max) < 0.01); };
  for (const o of [...scene.children, ...T.gear.children]) {
    if (o === T.wrap || o === T.gear || o === floor || o.isLight || !still(o)) continue;
    const size = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
    if (Math.max(size.x, size.y, size.z) < 0.5) continue;
    const mats = [];
    o.traverse((m) => { if (m.isMesh) { m.material = m.material.clone(); m.material.transparent = true; mats.push(m.material); } });
    occ.push({ o, mats, k: 1 });
  }
}
function fadeOccluders(dt) {
  for (const c of occ) {
    let n = 0; // заслон хотя бы двух точек: опора под предплечьем, закрывшая один таз сидящего, остаётся как есть
    for (const b of TO) {
      const p = T.rig.b[b].getWorldPosition(new THREE.Vector3()), d = p.distanceTo(camera.position);
      ray.set(camera.position, p.sub(camera.position).normalize()); ray.far = d - 0.25; // заслон заметно ближе точки тела
      if (ray.intersectObject(c.o, true).length) n++;
    }
    const hit = n >= 2;
    c.k += ((hit ? 0.2 : 1) - c.k) * (dt == null ? 1 : 1 - Math.exp(-dt / 0.2));
    for (const m of c.mats) { m.opacity = c.k; m.depthWrite = c.k > 0.98; }
  }
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
loader.load(`${import.meta.env.BASE_URL}models/${MODEL}.glb`, (gltf) => {
  const model = gltf.scene;
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true; o.frustumCulled = false;
    if (o.isSkinnedMesh) { T.mesh = o; T.legR = mapMuscles(o); patchMaterial(o.material); }
  });
  if (!Q.has('lbs')) useDQS(model);
  const box = new THREE.Box3().setFromObject(model);
  model.scale.multiplyScalar(1.82 / (box.max.y - box.min.y));
  const wrap = new THREE.Group(); wrap.add(model); scene.add(wrap); wrap.updateMatrixWorld(true);
  T.wrap = wrap; T.rig = new Rig(model, new THREE.Object3D()); // ракетки нет: пустышка, чтобы Rig.audit не падал
  setupBody(T);
  ex.setup?.(T);
  // Эталон стоп для проверки «не сдвинулась»: поза в момент ex.refT (по умолчанию начало цикла).
  poseAt(ex.refT ?? 0);
  T.ref = Object.fromEntries(['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'].filter((n) => T.rig.b[n]).map((n) => [n, T.rig.b[n].getWorldPosition(new THREE.Vector3())]));
  measure();
  findOccluders();
  layout();
  setStep(0); show(null); stepCam(null); fadeOccluders(null);
  document.body.classList.add('ready'); window.__ready = true; renderLoop.invalidate();
  if (THUMB) startThumb();
  if (DEBUG) window.__trainer = {
    ready: true,
    performance: () => ({ frames: renderFrames, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
      programs: renderer.info.programs.length, buffer: [canvas.width, canvas.height], paused: paused(), fpsLimit: mobile ? 30 : 60 }),
    set(s) { stop = true; dbgT = s; manual = false; show(null); stepCam(null); return phaseAt(ex, s); }, // секунда цикла напрямую, тело целиком
    step(i, u = 0) { stop = true; setStep(i, u * steps[(i % steps.length + steps.length) % steps.length].dur); stepCaption(tau); show(null); show(null); stepCam(null); return steps[si]; }, // шаг показа в доле u его длины
    steps,
    view(name) { view = name; manual = false; show(null); stepCam(null); },
    pause(p = true) { stop = !!p; },
    cam(x, y, z, tx, ty, tz) { manual = true; cam.c.set(tx, ty, tz); const o = new THREE.Vector3(x - tx, y - ty, z - tz); cam.d = o.length(); cam.az = Math.atan2(o.x, o.z); cam.el = Math.asin(o.y / cam.d); stepCam(null); }, // крупный план для проверки
    pose(name) { stop = true; testPose(T, name); },
    muscles(list) { SHOW = list; ALL = list.length > 0; show(null); }, // карта по одной мышце без перезагрузки
    audit() { const r = ex.audit(T); return { violations: [...new Set(r.bad)], ...r.m }; },
    // Позы для виджета Telegram (voice-bot/workout_tech.py): суставы и снаряды в плоскости ракурса, метры, y от пола.
    // По две точки на фазу (начало и середина), у поочерёдных упражнений только первый цикл. Сборка: tools/trainer-keys.mjs.
    keys(name = ex.flat ?? ex.view ?? 'side') {
      const az = VIEWS[name], R = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
      const P = (p) => [+p.dot(R).toFixed(3), +p.y.toFixed(3)], B = (n) => T.rig.b[n].getWorldPosition(new THREE.Vector3());
      const rect = (o) => { // габарит объекта в плоскости ракурса: [минимум, максимум]
        const b = new THREE.Box3().setFromObject(o, true), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
        for (let i = 0; i < 8; i++) { const q = P(new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z)); for (const k of [0, 1]) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); } }
        return [lo, hi];
      };
      const thin = (o) => o.isMesh && o.geometry.parameters?.radiusTop < 0.01; // трос и резинка (band.js, 8 мм): рисуем линией, а не габаритом
      const gear = T.gear.children.filter((o) => o.visible), seen = gear.map(() => new Set()), frames = [];
      let s0 = 0;
      for (const ph of ex.phases) {
        for (const u of [0, 0.5]) {
          poseAt(s0 + ph.tempo_s * u); T.wrap.updateMatrixWorld(true); T.gear.updateMatrixWorld(true);
          const head = T.rig.b.HeadTop_End ? B('Head').lerp(B('HeadTop_End'), 0.5) : B('Head').multiplyScalar(2).sub(B('Neck'));
          const pts = [head, B('Spine1')];
          for (const s of ['Left', 'Right']) pts.push(B(s + 'Arm'), B(s + 'ForeArm'), B(s + 'Hand'));
          for (const s of ['Left', 'Right']) pts.push(B(s + 'UpLeg'), B(s + 'Leg'), B(s + 'Foot'), B(s + 'ToeBase'));
          const row = pts.map(P);
          gear.forEach((o, i) => {
            const pair = thin(o) ? [P(o.localToWorld(new THREE.Vector3(0, -0.5, 0))), P(o.localToWorld(new THREE.Vector3(0, 0.5, 0)))] : rect(o);
            seen[i].add(JSON.stringify(pair)); row.push(...pair);
          });
          frames.push(row);
        }
        s0 += ph.tempo_s;
      }
      // Неподвижные снаряды (скамья, стойка блока) отдаём один раз и по частям, подвижные остаются точками в кадрах.
      const fixed = [], moving = [], drop = new Set();
      gear.forEach((o, i) => {
        if (seen[i].size > 1) return moving.push({ line: thin(o), at: 16 + 2 * i });
        drop.add(16 + 2 * i).add(17 + 2 * i);
        o.traverse((m) => { if (m.isMesh) fixed.push(rect(m).flat()); });
      });
      const keep = frames[0].map((_, i) => i).filter((i) => !drop.has(i));
      for (const g of moving) g.at = keep.indexOf(g.at);
      show(null);
      return { id: ex.id, name: ex.name, view: name, near: name === 'side' ? (ex.sideFrom === 'left' ? 'L' : 'R') : '', muscles: ex.muscles,
        ru: Object.fromEntries(Object.values(ex.muscles).flat().map((m) => [m, RU[m] ?? m])),
        phases: ex.phases.map((p) => ({ name: p.name, cue: p.cue, tempo_s: p.tempo_s, stretch: !!p.stretch })),
        frames: frames.map((f) => keep.map((i) => f[i])), moving, fixed };
    },
    ask: setAsk, // проверка подписи вопроса и ответа без приложения
    state: () => ({ step: si, tau: +tau.toFixed(2), held, stop, ask: ask?.state ?? null, shown, words: spans.length, focus: +focusK.toFixed(2) }),
    bounds: () => T.bounds,
    // Доля высоты окна, которую занимает человек (кости от стоп до макушки): мера «человек крупный на телефоне».
    occluded: () => occ.filter((c) => c.k < 0.9).length, // сколько заслонов сейчас прозрачны
    tall() { const ys = T.rig.all.map(({ bone }) => bone.getWorldPosition(new THREE.Vector3()).project(camera).y); return +((Math.max(...ys) - Math.min(...ys)) / 2).toFixed(3); },
    // Бег за цикл (24.11.2026, Лёва: «там не бег, там какая-то ходьба»): сколько секунд таз идёт быстрее 2,5 м/с, доля
    // полёта (обе стопы над полом), касаний в секунду. Упражнение обещает бег полем runs: { s, flight } — секунд на беговой
    // скорости и доля полёта в них, или { cadence, flight } для бега на месте; violations — чего не хватает.
    run(N = 480) {
      const C = cycleOf(ex) * (ex.span ?? 1), b = T.rig.b, P = (n) => b[n].getWorldPosition(new THREE.Vector3()), rows = [];
      for (let i = 0; i <= N; i++) { poseAt(C * i / N); T.wrap.updateMatrixWorld(true); rows.push({ h: P('Hips'), f: ['Left', 'Right'].map((s) => [P(s + 'Foot').y, P(s + 'ToeBase').y]) }); }
      const a0 = Math.min(...rows.flatMap((r) => r.f.map((f) => f[0]))), t0 = Math.min(...rows.flatMap((r) => r.f.map((f) => f[1]))), dt = C / N;
      const up = (f) => f[0] > a0 + 0.02 && f[1] > t0 + 0.015;
      let fast = 0, fly = 0, flyFast = 0, lands = 0, was = [false, false];
      for (let i = 1; i <= N; i++) {
        const r = rows[i], v = Math.hypot(r.h.x - rows[i - 1].h.x, r.h.z - rows[i - 1].h.z) / dt, u = r.f.map(up), both = u[0] && u[1];
        if (both) fly++; if (v > 2.5) { fast++; if (both) flyFast++; }
        u.forEach((x, k) => { if (was[k] && !x) lands++; }); was = u;
      }
      const m = { cycle: +C.toFixed(2), fastS: +(fast * dt).toFixed(2), flightFast: fast ? +(flyFast / fast).toFixed(2) : 0, flight: +(fly / N).toFixed(2), cadence: +(lands / C).toFixed(1) }, bad = [], w = ex.runs;
      if (w?.s && m.fastS < w.s) bad.push(`бега мало: ${m.fastS} с быстрее 2,5 м/с (нужно от ${w.s})`);
      if (w?.s && m.flightFast < (w.flight ?? 0.2)) bad.push(`бег без полёта: ${m.flightFast} времени на скорости (нужно от ${w.flight ?? 0.2})`);
      if (w?.cadence && m.cadence < w.cadence) bad.push(`шаги редкие: ${m.cadence} в секунду (нужно от ${w.cadence})`);
      if (w?.cadence && m.flight < (w.flight ?? 0.1)) bad.push(`нет полёта: ${m.flight} цикла (нужно от ${w.flight ?? 0.1})`);
      show(null);
      return { ...m, violations: bad };
    },
    cycle: cycleOf(ex) * (ex.span ?? 1),
    legR: T.legR,
    T,
  };
  if (DEBUG) for (const key of ['set', 'step', 'view', 'pause', 'cam', 'pose', 'muscles', 'ask']) {
    const fn = window.__trainer[key];
    window.__trainer[key] = (...args) => { const result = fn(...args); renderLoop.invalidate(); return result; };
  }
}, undefined, (e) => { console.error('модель не загрузилась', e); cue.textContent = 'Модель не загрузилась. Обнови страницу.'; if (THUMB) document.title = 'ошибка: модель не загрузилась'; });

// Превью каталога: страница-ролик для scene-shoot (адаптер film). render(t) ставит момент петли без настоящих часов,
// цикл длиннее 6 с ускорен (thumbLoop). Показ стоит (stop), подписи и шаги не идут, подсветка как на шаге «Целиком».
function startThumb() {
  stop = true;
  const C = cycleOf(ex) * (ex.span ?? 1), loop = thumbLoop(C, +Q.get('sec') || 6), dt = 1 / 12;
  // Кадр по коже, а не по снарядам: стойка, стена и гриф могут уйти за край, голова, кисти и стопы нет (приёмка 01.12).
  const pts = [];
  for (let i = 0; i < 64; i++) pts.push(...skinPoints(C * i / 64, ex.follow));
  thumbCam = thumbFrame(pts);
  // Подсветка плавно меняется между фазами (stepMuscles с dt): перед кадром прогоняем 0,7 с до него, так цвет зависит
  // только от момента петли и на стыке не мигает.
  const render = (s) => {
    for (let k = 8; k >= 0; k--) { dbgT = loop.at(s - k * dt); show(dt); }
    manual = false; stepCam(null); stepFollow(); fadeOccluders(null); renderer.render(scene, camera);
  };
  render(0);
  // Замер приёмки: в N кадрах петли рамка кожи в кадре — запас до края (доля кадра, худший кадр) и доля кадра под телом.
  const check = (N = 48) => {
    let margin = 1, at = 0, x0 = 1, x1 = -1, y0 = 1, y1 = -1;
    for (let f = 0; f < N; f++) {
      render(loop.sec * f / N);
      const r = projBox(skinPoints(null, false, 2, 1)); // другие вершины, чем при кадрировании: проверка честная
      const m = Math.min(r.x0 + 1, 1 - r.x1, r.y0 + 1, 1 - r.y1) / 2;
      if (m < margin) { margin = m; at = f; }
      x0 = Math.min(x0, r.x0); x1 = Math.max(x1, r.x1); y0 = Math.min(y0, r.y0); y1 = Math.max(y1, r.y1);
    }
    render(0);
    return { id: ex.id, margin: +margin.toFixed(3), at, h: +((y1 - y0) / 2).toFixed(2), w: +((x1 - x0) / 2).toFixed(2) };
  };
  window.__film = { ready: true, sec: +loop.sec.toFixed(3), rate: loop.rate, render, check };
}
// Точки кожи (каждая step-я вершина, тот же скиннинг, что у камеры крупного плана) в мире; t — поставить позу момента цикла,
// rel — сдвинуть на таз по полу (бегун: кадр едет за ним).
function skinPoints(t, rel, step = 6, from = 0) {
  if (t != null) poseAt(t);
  T.wrap.updateMatrixWorld(true); T.mesh.skeleton.update();
  const n = T.mesh.geometry.attributes.position.count, out = [], h = rel ? T.rig.b.Hips.getWorldPosition(new THREE.Vector3()) : null;
  for (let i = from; i < n; i += step) {
    const p = T.mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(T.mesh.matrixWorld);
    if (h) { p.x -= h.x; p.z -= h.z; }
    out.push(p);
  }
  return out;
}
function projBox(pts) {
  camera.updateMatrixWorld(); const r = { x0: 1, x1: -1, y0: 1, y1: -1 }, v = new THREE.Vector3();
  for (const p of pts) { v.copy(p).project(camera); r.x0 = Math.min(r.x0, v.x); r.x1 = Math.max(r.x1, v.x); r.y0 = Math.min(r.y0, v.y); r.y1 = Math.max(r.y1, v.y); }
  return r;
}
// Камера, в которую влезают все точки с запасом 6 % от края: дальность по худшей точке, центр сдвигается к середине
// проекции (три прохода хватает, дальность пересчитана под итоговый центр).
function thumbFrame(pts) {
  const az = azOf(view), dir = sph(az, EL), right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az)), up = new THREE.Vector3().crossVectors(dir, right);
  const k = Math.tan(deg(camera.fov / 2)) * 0.88, th = k * camera.aspect, tv = k;
  const c = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3()), r = new THREE.Vector3();
  let d = 0;
  for (let it = 0; it < 3; it++) {
    d = 0;
    for (const p of pts) { r.subVectors(p, c); d = Math.max(d, r.dot(dir) + Math.abs(r.dot(right)) / th, r.dot(dir) + Math.abs(r.dot(up)) / tv); }
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of pts) { r.subVectors(p, c); const z = d - r.dot(dir); const u = r.dot(right) / z, v = r.dot(up) / z; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    c.addScaledVector(right, (u0 + u1) / 2 * d).addScaledVector(up, (v0 + v1) / 2 * d);
  }
  d = 0; let near = 0; // дальность под окончательный центр
  for (const p of pts) { r.subVectors(p, c); near = Math.max(near, r.dot(dir)); d = Math.max(d, r.dot(dir) + Math.abs(r.dot(right)) / th, r.dot(dir) + Math.abs(r.dot(up)) / tv); }
  // Лежащий вдоль взгляда (растяжка «спящего», наружная ротация лёжа) иначе снят в упор: голова на полкадра, ноги точкой.
  // Ближняя точка тела не ближе 0,6 дальности: перспектива как у обычного кадра.
  return { c, d: Math.max(d, near * 2.5) };
}

// Paused scenes retain the last canvas image, without a continuously running RAF/GPU loop.
let resized = true, renderFrames = 0;
const renderLoop = createRenderLoop({
  fps: mobile ? 30 : 60,
  active: () => !!T.rig && ((!paused() && dbgT == null) || (ask?.state === 'answer' && shown < spans.length)),
  frame(dt) {
    if (resized) { resized = false; layout(); }
    if (T.rig) {
      if (ask?.state === 'answer') { askTau += dt; stepCaption(askTau); }
      else if (!ask) {
        if (!paused() && dbgT == null) { tau += dt; if (tau >= steps[si].dur) setStep(si + 1); }
        stepCaption(paused() ? Infinity : tau);
      }
      fills.forEach((b, k) => { b.style.transform = `scaleX(${k < si ? 1 : k > si ? 0 : Math.min(1, tau / steps[si].dur)})`; });
      if (!(DEBUG && stop)) show(paused() ? null : dt);
      stepCam(paused() ? null : dt);
      stepFollow(); fadeOccluders(paused() ? null : dt);
    }
    renderer.render(scene, camera); renderFrames++;
  },
});
addEventListener('resize', () => { resized = true; renderLoop.invalidate(); });
document.addEventListener('visibilitychange', () => renderLoop.visibility());
addEventListener('pagehide', () => renderLoop.dispose());
addEventListener('pageshow', () => renderLoop.visibility());
renderLoop.invalidate();
