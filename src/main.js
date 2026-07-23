import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import "./style.css";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const ui = {
  video: $("#camera"), canvas: $("#stage"), intro: $("#intro"), start: $("#startButton"),
  demo: $("#demoButton"), status: $("#status"), statusText: $("#statusText"),
  handCount: $("#handCount"), fieldState: $("#fieldState"), frameCount: $("#frameCount"), fps: $("#fps"),
  guide: $("#guide"), controls: $("#controls"), intensity: $("#intensity"),
  guideIndex: $("#guideIndex"), guideText: $("#guideText"), intensityValue: $("#intensityValue"),
  lock: $("#lockButton"), undo: $("#undoButton"), clear: $("#clearButton"),
  settingsButton: $("#settingsButton"), settingsPanel: $("#settingsPanel"), closeSettings: $("#closeSettingsButton"),
  maxFrames: $("#maxFrames"), maxFramesValue: $("#maxFramesValue"), pinchSensitivity: $("#pinchSensitivity"),
  pinchValue: $("#pinchValue"), frozenBrightness: $("#frozenBrightness"), brightnessValue: $("#brightnessValue"),
  colorModeValue: $("#colorModeValue"), colorSwatches: $$("#colorSwatches [data-color-mode]"),
  rememberFrames: $("#rememberFrames"), frameTags: $("#frameTags"), lockToast: $("#lockToast"),
  fullscreen: $("#fullscreenButton"),
  errorPanel: $("#errorPanel"), errorMessage: $("#errorMessage"), retry: $("#retryButton"),
};

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const PALETTES = {
  cyan: { label: "冰川蓝", primary: [.18, .88, 1], accent: [.05, .3, 1], css: "#56e8ff" },
  emerald: { label: "生命绿", primary: [.25, 1, .66], accent: [0, .43, .26], css: "#55ffaa" },
  violet: { label: "紫电", primary: [.74, .4, 1], accent: [.32, .05, .8], css: "#bd6aff" },
  ember: { label: "熔岩红", primary: [1, .28, .18], accent: [.75, .04, .02], css: "#ff543d" },
  amber: { label: "琥珀金", primary: [1, .78, .22], accent: [.78, .28, .03], css: "#ffc738" },
};
const COLOR_SEQUENCE = Object.keys(PALETTES);
const gl = ui.canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
if (!gl) showError("当前浏览器或显卡未启用 WebGL 2。请改用最新版 Chrome / Edge，并检查硬件加速。" );

let handLandmarker = null;
let running = false;
let demoMode = false;
let lastVideoTime = -1;
let lastDetectionAt = 0;
let activation = 0;
let targetActivation = 0;
let lastHandsAt = 0;
let frameCounter = 0;
let fpsStartedAt = performance.now();
const settings = loadSettings();
let intensity = settings.intensity / 100;
let frozenFrames = settings.rememberFrames ? loadFrozenFrames() : [];
let stableHistory = [];
let pinchLatched = false;
let lastLockAt = 0;
let toastTimer = 0;

const filters = Array.from({ length: 4 }, () => new SmoothPoint());
let corners = [[.31,.67],[.69,.67],[.67,.33],[.33,.33]];
const demoCanvas = document.createElement("canvas");
demoCanvas.width = 1280;
demoCanvas.height = 720;
const demoContext = demoCanvas.getContext("2d");

const renderer = gl ? createRenderer(gl) : null;
if (renderer) requestAnimationFrame(render);

ui.start.addEventListener("click", startCamera);
ui.demo.addEventListener("click", startDemo);
ui.retry.addEventListener("click", startCamera);
applySettingsToUi();
ui.intensity.addEventListener("input", () => {
  intensity = Number(ui.intensity.value) / 100;
  ui.intensityValue.value = ui.intensity.value;
  settings.intensity = Number(ui.intensity.value);
  saveSettings();
});
ui.lock.addEventListener("click", () => lockCurrentFrame("button"));
ui.undo.addEventListener("click", undoFrame);
ui.clear.addEventListener("click", clearFrames);
ui.settingsButton.addEventListener("click", () => toggleSettings(ui.settingsPanel.hidden));
ui.closeSettings.addEventListener("click", () => toggleSettings(false));
ui.maxFrames.addEventListener("input", updateSettingsFromUi);
ui.pinchSensitivity.addEventListener("input", updateSettingsFromUi);
ui.frozenBrightness.addEventListener("input", updateSettingsFromUi);
ui.rememberFrames.addEventListener("change", updateSettingsFromUi);
ui.colorSwatches.forEach((button) => button.addEventListener("click", () => {
  settings.colorMode = button.dataset.colorMode;
  updateColorUi();
  updateFrameUi();
  saveSettings();
  showToast(settings.colorMode === "multi" ? "已启用多彩轮换" : `配色：${PALETTES[settings.colorMode].label}`);
}));
ui.fullscreen.addEventListener("click", async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
});
document.addEventListener("fullscreenchange", () => { ui.fullscreen.textContent = document.fullscreenElement ? "退出" : "全屏"; });
document.addEventListener("keydown", (event) => {
  if (event.code === "Space" && !event.repeat && !/INPUT|BUTTON|SELECT/.test(event.target.tagName)) {
    event.preventDefault();
    lockCurrentFrame("keyboard");
  }
});
window.addEventListener("resize", resizeCanvas);
resizeCanvas();
updateFrameUi();

async function startCamera() {
  setLoading(true, "加载手势模型");
  ui.errorPanel.hidden = true;
  demoMode = false;
  try {
    await ensureHandLandmarker();
    setStatus("loading", "等待摄像头");
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: "user" },
      audio: false,
    });
    ui.video.srcObject = stream;
    await ui.video.play();
    running = true;
    finishStart("摄像头已连接");
  } catch (error) {
    console.error(error);
    setLoading(false);
    showError(cameraErrorMessage(error));
  }
}

function startDemo() {
  demoMode = true;
  running = true;
  finishStart("演示模式");
}

async function ensureHandLandmarker() {
  if (handLandmarker) return;
  const vision = await FilesetResolver.forVisionTasks("./assets/wasm");
  const options = {
    baseOptions: { modelAssetPath: "./assets/models/hand_landmarker.task", delegate: "GPU" },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: .55,
    minHandPresenceConfidence: .5,
    minTrackingConfidence: .5,
  };
  try {
    handLandmarker = await HandLandmarker.createFromOptions(vision, options);
  } catch (gpuError) {
    console.warn("GPU delegate unavailable, falling back to CPU.", gpuError);
    options.baseOptions.delegate = "CPU";
    handLandmarker = await HandLandmarker.createFromOptions(vision, options);
  }
}

function finishStart(label) {
  ui.intro.classList.add("is-hidden");
  ui.guide.hidden = false;
  ui.controls.hidden = false;
  setLoading(false);
  setStatus("live", label);
  updateFrameUi();
}

function setLoading(isLoading, label = "") {
  ui.start.disabled = isLoading;
  ui.start.querySelector("span").textContent = isLoading ? label : "启用摄像头";
  if (isLoading) setStatus("loading", label);
}

function setStatus(state, label) {
  ui.status.dataset.state = state;
  ui.statusText.textContent = label;
}

function showError(message) {
  setStatus("error", "启动失败");
  ui.errorMessage.textContent = message;
  ui.errorPanel.hidden = false;
}

function cameraErrorMessage(error) {
  if (!navigator.mediaDevices?.getUserMedia) return "浏览器没有提供摄像头接口。请通过项目的一键启动脚本打开，不要直接双击 index.html。";
  if (error?.name === "NotAllowedError") return "摄像头权限被拒绝。请点击地址栏左侧的摄像头图标，改为“允许”，再重新尝试。";
  if (error?.name === "NotFoundError") return "没有找到可用摄像头。请连接摄像头，或先点击“先看演示”检查效果。";
  if (error?.name === "NotReadableError") return "摄像头正被其他软件占用。关闭微信、腾讯会议、OBS 等程序后重试。";
  return `启动失败：${error?.message || "未知错误"}`;
}

function render(now) {
  resizeCanvas();
  if (running) {
    if (demoMode) updateDemo(now);
    else updateHands(now);
  }

  if (now - lastHandsAt > 260 && !demoMode) targetActivation = 0;
  activation += (targetActivation - activation) * (targetActivation > activation ? .16 : .08);
  const renderFrames = frozenFrames.map((frame, index) => ({ corners: frame.corners, alpha: settings.frozenBrightness / 100, phase: frame.phase, ...paletteForFrame(index) }));
  if (activation > .002) renderFrames.push({ corners, alpha: activation, phase: 0, ...paletteForFrame(frozenFrames.length) });
  renderer.draw(demoMode ? demoCanvas : ui.video, renderFrames, now / 1000, intensity, reducedMotion);

  frameCounter++;
  if (now - fpsStartedAt >= 800) {
    ui.fps.textContent = String(Math.round(frameCounter * 1000 / (now - fpsStartedAt))).padStart(2, "0");
    frameCounter = 0;
    fpsStartedAt = now;
  }
  requestAnimationFrame(render);
}

function updateHands(now) {
  if (!handLandmarker || ui.video.readyState < 2 || ui.video.currentTime === lastVideoTime || now - lastDetectionAt < 30) return;
  lastVideoTime = ui.video.currentTime;
  lastDetectionAt = now;
  const result = handLandmarker.detectForVideo(ui.video, now);
  const hands = result.landmarks || [];
  ui.handCount.textContent = String(hands.length).padStart(2, "0");

  if (hands.length >= 2) {
    const displayHands = hands.slice(0, 2).map((landmarks) => ({
      wrist: toScreen(landmarks[0]),
      tips: [toScreen(landmarks[4]), toScreen(landmarks[8])],
      pinchRatio: pointDistance(landmarks[4], landmarks[8]) / Math.max(pointDistance(landmarks[0], landmarks[9]), .01),
    })).sort((a, b) => a.wrist[0] - b.wrist[0]);

    const pinching = displayHands.some((hand) => hand.pinchRatio < settings.pinchThreshold);
    if (pinching && !pinchLatched && now - lastLockAt > 650) {
      pinchLatched = true;
      lockCurrentFrame("pinch", now);
    }
    if (pinchLatched) {
      const released = displayHands.every((hand) => hand.pinchRatio > settings.pinchThreshold + .12);
      if (released) {
        pinchLatched = false;
        stableHistory = [];
        ui.guideIndex.textContent = "01";
        ui.guideText.innerHTML = "<b>继续移动双手</b><br />下一个框已开始跟随";
        setStatus("live", "已松手，创建下一个框");
      } else {
        targetActivation = 0;
        ui.fieldState.textContent = "LOCK";
        ui.guideIndex.textContent = "02";
        ui.guideText.innerHTML = "<b>框已锁定</b><br />松开手指继续创建";
        setStatus("live", "框已锁定，请松开手指");
        return;
      }
    }

    const left = displayHands[0].tips.sort((a, b) => b[1] - a[1]);
    const right = displayHands[1].tips.sort((a, b) => b[1] - a[1]);
    const next = [left[0], right[0], right[1], left[1]];
    if (quadArea(next) > .012) {
      corners = next.map((point, index) => filters[index].update(point, now));
      stableHistory.push({ time: now, corners: cloneCorners(corners) });
      stableHistory = stableHistory.filter((sample) => now - sample.time < 900);
      targetActivation = 1;
      lastHandsAt = now;
      ui.fieldState.textContent = "OPEN";
      setStatus("live", "X-Ray 视野已打开");
      return;
    }
  }

  ui.fieldState.textContent = "SEEK";
  setStatus("live", hands.length ? "还需要另一只手" : "等待双手");
}

function pointDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function cloneCorners(points) {
  return points.map((point) => [...point]);
}

function lockCurrentFrame(source, now = performance.now()) {
  if (!running || activation < .2) {
    showToast("先用双手打开一个窗口");
    return false;
  }
  const stable = [...stableHistory].reverse().find((sample) => now - sample.time >= 120);
  const snapshot = cloneCorners(stable?.corners || corners);
  if (quadArea(snapshot) < .012) {
    showToast("窗口太小，请先把双手展开");
    return false;
  }
  if (frozenFrames.length >= settings.maxFrames) frozenFrames.shift();
  frozenFrames.push({ corners: snapshot, phase: Math.random() * 10 });
  lastLockAt = now;
  saveFrozenFrames();
  updateFrameUi();
  showToast(`FRAME ${String(frozenFrames.length).padStart(2, "0")} LOCKED`);
  if (source === "pinch") navigator.vibrate?.(35);
  return true;
}

function undoFrame() {
  if (!frozenFrames.length) return showToast("没有可撤销的冻结框");
  frozenFrames.pop();
  saveFrozenFrames();
  updateFrameUi();
  showToast("已撤销最后一个框");
}

function clearFrames() {
  frozenFrames = [];
  saveFrozenFrames();
  updateFrameUi();
  showToast("已清空全部冻结框");
}

function showToast(message) {
  clearTimeout(toastTimer);
  ui.lockToast.textContent = message;
  ui.lockToast.hidden = false;
  toastTimer = setTimeout(() => { ui.lockToast.hidden = true; }, 1250);
}

function updateFrameUi() {
  ui.frameCount.textContent = `${String(frozenFrames.length).padStart(2, "0")} / ${String(settings.maxFrames).padStart(2, "0")}`;
  ui.frameTags.replaceChildren(...frozenFrames.map((frame, index) => {
    const tag = document.createElement("span");
    tag.className = "frame-tag";
    tag.textContent = `F${String(index + 1).padStart(2, "0")} · LOCKED`;
    tag.style.left = `${frame.corners[0][0] * 100}%`;
    tag.style.top = `calc(${(1 - frame.corners[0][1]) * 100}% + ${index * 12}px)`;
    tag.style.setProperty("--frame-color", paletteForFrame(index).css);
    return tag;
  }));
}

function paletteForFrame(index) {
  const key = settings.colorMode === "multi" ? COLOR_SEQUENCE[index % COLOR_SEQUENCE.length] : settings.colorMode;
  return PALETTES[key] || PALETTES.cyan;
}

function updateColorUi() {
  if (settings.colorMode !== "multi" && !PALETTES[settings.colorMode]) settings.colorMode = "cyan";
  ui.colorSwatches.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.colorMode === settings.colorMode)));
  ui.colorModeValue.value = settings.colorMode === "multi" ? "多彩轮换" : PALETTES[settings.colorMode].label;
}

function toggleSettings(open) {
  ui.settingsPanel.hidden = !open;
  ui.settingsButton.setAttribute("aria-expanded", String(open));
}

function updateSettingsFromUi() {
  settings.maxFrames = Number(ui.maxFrames.value);
  settings.pinchThreshold = Number(ui.pinchSensitivity.value) / 100;
  settings.frozenBrightness = Number(ui.frozenBrightness.value);
  settings.rememberFrames = ui.rememberFrames.checked;
  if (frozenFrames.length > settings.maxFrames) frozenFrames = frozenFrames.slice(-settings.maxFrames);
  ui.maxFramesValue.value = settings.maxFrames;
  ui.pinchValue.value = settings.pinchThreshold < .33 ? "低" : settings.pinchThreshold < .46 ? "中" : "高";
  ui.brightnessValue.value = settings.frozenBrightness;
  saveSettings();
  saveFrozenFrames();
  updateFrameUi();
}

function applySettingsToUi() {
  ui.intensity.value = settings.intensity;
  ui.intensityValue.value = settings.intensity;
  ui.maxFrames.value = settings.maxFrames;
  ui.pinchSensitivity.value = Math.round(settings.pinchThreshold * 100);
  ui.frozenBrightness.value = settings.frozenBrightness;
  ui.rememberFrames.checked = settings.rememberFrames;
  updateColorUi();
  updateSettingsFromUi();
}

function loadSettings() {
  const defaults = { intensity: 72, maxFrames: 4, pinchThreshold: .38, frozenBrightness: 82, colorMode: "cyan", rememberFrames: false };
  try { return { ...defaults, ...JSON.parse(localStorage.getItem("hand-field-settings") || "{}") }; }
  catch { return defaults; }
}

function saveSettings() {
  localStorage.setItem("hand-field-settings", JSON.stringify(settings));
}

function loadFrozenFrames() {
  try {
    const frames = JSON.parse(localStorage.getItem("hand-field-frames") || "[]");
    return Array.isArray(frames) ? frames.slice(-8) : [];
  } catch { return []; }
}

function saveFrozenFrames() {
  if (settings.rememberFrames) localStorage.setItem("hand-field-frames", JSON.stringify(frozenFrames));
  else localStorage.removeItem("hand-field-frames");
}

function toScreen(point) {
  let x = 1 - point.x;
  let y = 1 - point.y;
  const viewportAspect = ui.canvas.width / ui.canvas.height;
  const videoAspect = (ui.video.videoWidth || 1280) / (ui.video.videoHeight || 720);
  if (viewportAspect > videoAspect) y = (y - .5) / (videoAspect / viewportAspect) + .5;
  else x = (x - .5) / (viewportAspect / videoAspect) + .5;
  return [x, y];
}

function quadArea(points) {
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = points[i], b = points[(i + 1) % 4];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

function updateDemo(now) {
  const t = reducedMotion ? 0 : now / 1000;
  const w = demoCanvas.width, h = demoCanvas.height;
  const gradient = demoContext.createRadialGradient(w * .52, h * .45, 20, w * .52, h * .45, w * .65);
  gradient.addColorStop(0, "#6a7c7e");
  gradient.addColorStop(.45, "#263a3e");
  gradient.addColorStop(1, "#071014");
  demoContext.fillStyle = gradient;
  demoContext.fillRect(0, 0, w, h);
  demoContext.strokeStyle = "rgba(220,245,245,.18)";
  demoContext.lineWidth = 7;
  for (let i = -2; i < 8; i++) {
    demoContext.beginPath();
    demoContext.arc(w * .5 + Math.sin(t * .4 + i) * 90, h * .58, 90 + i * 42, Math.PI * 1.03, Math.PI * 1.97);
    demoContext.stroke();
  }
  demoContext.fillStyle = "rgba(220,245,245,.12)";
  demoContext.font = "160px Bahnschrift";
  demoContext.textAlign = "center";
  demoContext.fillText("XR", w * .5, h * .55);
  const dx = Math.sin(t * .75) * .045, dy = Math.cos(t * .55) * .025;
  const target = [[.29+dx,.71+dy],[.71+dx,.68-dy],[.68-dx,.29-dy],[.32-dx,.32+dy]];
  corners = target.map((point, index) => filters[index].update(point, now));
  targetActivation = 1;
  lastHandsAt = now;
  ui.handCount.textContent = "02";
  ui.fieldState.textContent = "DEMO";
}

function resizeCanvas() {
  const dpr = Math.min(devicePixelRatio || 1, 1.75);
  const width = Math.round(innerWidth * dpr), height = Math.round(innerHeight * dpr);
  if (ui.canvas.width !== width || ui.canvas.height !== height) {
    ui.canvas.width = width;
    ui.canvas.height = height;
    gl?.viewport(0, 0, width, height);
  }
}

function SmoothPoint() {
  this.value = null;
  this.time = 0;
}
SmoothPoint.prototype.update = function update(point, now) {
  if (!this.value || now - this.time > 400) this.value = [...point];
  const dt = Math.max(1, now - this.time) / 1000;
  const speed = Math.hypot(point[0] - this.value[0], point[1] - this.value[1]) / dt;
  const alpha = Math.min(.68, .16 + speed * .12);
  this.value[0] += (point[0] - this.value[0]) * alpha;
  this.value[1] += (point[1] - this.value[1]) * alpha;
  this.time = now;
  return [...this.value];
};

function createRenderer(context) {
  const vertexSource = `#version 300 es
    precision highp float;
    const vec2 P[3] = vec2[3](vec2(-1.,-1.), vec2(3.,-1.), vec2(-1.,3.));
    out vec2 vUv;
    void main(){ gl_Position=vec4(P[gl_VertexID],0.,1.); vUv=P[gl_VertexID]*.5+.5; }
  `;
  const fragmentSource = `#version 300 es
    precision highp float;
    uniform sampler2D uVideo;
    uniform vec2 uResolution;
    uniform vec2 uVideoSize;
    uniform vec2 uCorners[32];
    uniform float uFrameAlpha[8];
    uniform float uFramePhase[8];
    uniform vec3 uFrameColor[8];
    uniform vec3 uFrameAccent[8];
    uniform int uFrameCount;
    uniform float uTime;
    uniform float uIntensity;
    uniform float uHasVideo;
    uniform float uMotion;
    in vec2 vUv;
    out vec4 outColor;
    const vec3 NAVY=vec3(.012,.04,.075);
    float lum(vec3 c){return dot(c,vec3(.299,.587,.114));}
    float cross2(vec2 a,vec2 b){return a.x*b.y-a.y*b.x;}
    float hash21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
    vec2 sourceUv(vec2 uv){
      float va=uResolution.x/uResolution.y, ia=uVideoSize.x/uVideoSize.y;
      vec2 s=uv;
      if(va>ia) s.y=(uv.y-.5)*(ia/va)+.5; else s.x=(uv.x-.5)*(va/ia)+.5;
      s.x=1.-s.x;
      return s;
    }
    vec2 invBilinear(vec2 p,vec2 a,vec2 b,vec2 c,vec2 d){
      vec2 e=b-a,f=d-a,g=a-b+c-d,h=p-a;
      float k2=cross2(g,f),k1=cross2(e,f)+cross2(h,g),k0=cross2(h,e);
      if(abs(k2)<1e-5){float v=-k0/(abs(k1)<1e-5?1e-5:k1);float den=e.x+g.x*v;float u=(h.x-f.x*v)/(abs(den)<1e-5?1e-5:den);return vec2(u,v);}
      float w=k1*k1-4.*k0*k2;if(w<0.)return vec2(-1.);w=sqrt(w);
      float v1=(-k1-w)/(2.*k2),v2=(-k1+w)/(2.*k2);
      float d1=e.x+g.x*v1,d2=e.x+g.x*v2;
      float u1=(h.x-f.x*v1)/(abs(d1)<1e-5?1e-5:d1),u2=(h.x-f.x*v2)/(abs(d2)<1e-5?1e-5:d2);
      bool ok1=v1>=0.&&v1<=1.&&u1>=0.&&u1<=1.;bool ok2=v2>=0.&&v2<=1.&&u2>=0.&&u2<=1.;
      return ok1&&!ok2?vec2(u1,v1):(!ok1&&ok2?vec2(u2,v2):vec2(-1.));
    }
    float camL(vec2 uv){return lum(texture(uVideo,sourceUv(uv)).rgb);}
    void main(){
      vec3 camera=uHasVideo>.5?texture(uVideo,sourceUv(vUv)).rgb:vec3(.012,.026,.032);
      vec3 base=camera*.42;
      base=mix(base,vec3(lum(base))*.88,.28);
      vec2 tx=1.45/uResolution;
      float l=camL(vUv),gx=camL(vUv+vec2(tx.x,0))-camL(vUv-vec2(tx.x,0)),gy=camL(vUv+vec2(0,tx.y))-camL(vUv-vec2(0,tx.y));
      float edge=pow(clamp(length(vec2(gx,gy))*7.,0.,1.),.72);
      vec3 result=base;
      for(int i=0;i<8;i++){
        if(i>=uFrameCount) break;
        int k=i*4;
        vec2 q=invBilinear(vUv,uCorners[k+3],uCorners[k+2],uCorners[k+1],uCorners[k]);
        bool inside=q.x>=0.&&q.x<=1.&&q.y>=0.&&q.y<=1.;
        if(!inside||uFrameAlpha[i]<.002) continue;
        vec3 primary=uFrameColor[i],accent=uFrameAccent[i],ice=mix(primary,vec3(1.),.7);
        vec3 col=NAVY*(.45+1.1*l)+edge*mix(primary,ice,edge)*(1.4+1.8*uIntensity);
        col+=smoothstep(.48,.96,l)*primary*.5+(1.-l)*accent*.14;
        float time=(uTime+uFramePhase[i])*uMotion;
        float pr=hash21(floor(q*vec2(72.,43.))+float(i)*19.7);
        float spark=smoothstep(.965,1.,pr)*(.5+.5*sin((pr*13.+time*(.25+.45*pr))*6.283));
        col+=spark*ice*1.45*uIntensity;
        float sweep=1.-smoothstep(0.,.025,abs(fract(q.y-time*.13)-.5));
        col+=sweep*primary*.48*uIntensity;
        col*=.94+.06*sin(q.y*uResolution.y*.48);
        float vig=smoothstep(0.,.24,q.x)*smoothstep(1.,.76,q.x)*smoothstep(0.,.24,q.y)*smoothstep(1.,.76,q.y);
        col*=.5+.5*vig;
        float edgeDist=min(min(q.x,1.-q.x),min(q.y,1.-q.y));
        float bw=.018+.007*(1.-uIntensity);
        float frame=smoothstep(bw,0.,edgeDist);
        col+=frame*accent*2.5+smoothstep(bw*2.7,0.,edgeDist)*primary*.65;
        float cu=min(q.x,1.-q.x),cv=min(q.y,1.-q.y);
        float bracket=max(step(cu,bw)*step(cv,.13),step(cv,bw)*step(cu,.13));
        col+=bracket*ice*3.2;
        float feather=smoothstep(0.,.008,edgeDist)*uFrameAlpha[i];
        result=mix(result,col,feather);
      }
      outColor=vec4(result,1.);
    }
  `;
  const program = context.createProgram();
  const compile = (type, source) => {
    const shader = context.createShader(type);
    context.shaderSource(shader, source);
    context.compileShader(shader);
    if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) throw new Error(context.getShaderInfoLog(shader));
    context.attachShader(program, shader);
  };
  compile(context.VERTEX_SHADER, vertexSource);
  compile(context.FRAGMENT_SHADER, fragmentSource);
  context.linkProgram(program);
  if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error(context.getProgramInfoLog(program));
  const texture = context.createTexture();
  context.bindTexture(context.TEXTURE_2D, texture);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
  context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, true);
  const loc = (name) => context.getUniformLocation(program, name);
  const uniforms = {
    resolution:loc("uResolution"), videoSize:loc("uVideoSize"), corners:loc("uCorners[0]"),
    frameAlpha:loc("uFrameAlpha[0]"), framePhase:loc("uFramePhase[0]"),
    frameColor:loc("uFrameColor[0]"), frameAccent:loc("uFrameAccent[0]"), frameCount:loc("uFrameCount"),
    time:loc("uTime"), intensity:loc("uIntensity"), hasVideo:loc("uHasVideo"), motion:loc("uMotion"),
  };
  return {
    draw(source, frames, time, level, noMotion) {
      context.useProgram(program);
      const ready = source && (source instanceof HTMLCanvasElement || source.readyState >= 2);
      if (ready) {
        context.bindTexture(context.TEXTURE_2D, texture);
        context.texImage2D(context.TEXTURE_2D, 0, context.RGBA, context.RGBA, context.UNSIGNED_BYTE, source);
      }
      const sw = source?.videoWidth || source?.width || 1280, sh = source?.videoHeight || source?.height || 720;
      const cornersData = new Float32Array(64);
      const alphaData = new Float32Array(8);
      const phaseData = new Float32Array(8);
      const colorData = new Float32Array(24);
      const accentData = new Float32Array(24);
      frames.slice(0, 8).forEach((frame, index) => {
        cornersData.set(frame.corners.flat(), index * 8);
        alphaData[index] = frame.alpha;
        phaseData[index] = frame.phase;
        colorData.set(frame.primary, index * 3);
        accentData.set(frame.accent, index * 3);
      });
      context.uniform2f(uniforms.resolution, ui.canvas.width, ui.canvas.height);
      context.uniform2f(uniforms.videoSize, sw, sh);
      context.uniform2fv(uniforms.corners, cornersData);
      context.uniform1fv(uniforms.frameAlpha, alphaData);
      context.uniform1fv(uniforms.framePhase, phaseData);
      context.uniform3fv(uniforms.frameColor, colorData);
      context.uniform3fv(uniforms.frameAccent, accentData);
      context.uniform1i(uniforms.frameCount, Math.min(frames.length, 8));
      context.uniform1f(uniforms.time, time);
      context.uniform1f(uniforms.intensity, level);
      context.uniform1f(uniforms.hasVideo, ready ? 1 : 0);
      context.uniform1f(uniforms.motion, noMotion ? 0 : 1);
      context.drawArrays(context.TRIANGLES, 0, 3);
    },
  };
}

const startupParams = new URLSearchParams(location.search);
if (startupParams.has("demo")) startDemo();
else if (startupParams.has("autostart")) startCamera();
