// Точка входа: связывает стартовый экран, состояние, 3D-сцену, drift-интро, запуск двигателя и burnout.
import { DEFAULT_STATE } from './config.js';
import { createStore } from './state.js';
import { createScene } from './scene.js';
import { initPanel, initSummary } from './ui.js';
import { initChat } from './ai.js';
import { saveDesign, loadDesign } from './storage.js';
import { initLanding } from './landing.js';

async function init() {
  const shell = document.querySelector('.app-shell');
  const store = createStore(DEFAULT_STATE);

  const engineBtn = document.querySelector('#btn-engine-start');
  const gasWrap = document.querySelector('#gas-pedal-wrap');
  const gasPedal = document.querySelector('#btn-gas-pedal');

  let sceneApi = null;
  let pendingIntro = false;
  let engineStarted = false;

  const resetCockpitUI = () => {
    engineStarted = false;
    sceneApi?.resetEngine();
    engineBtn.hidden = false;
    engineBtn.classList.remove('is-vanishing');
    gasWrap.hidden = true;
    gasWrap.classList.remove('is-visible');
    gasPedal.classList.remove('pressed');
  };

  const startIntro = () => {
    resetCockpitUI();
    if (!sceneApi) {
      pendingIntro = true;
      return;
    }
    shell.classList.add('intro-playing');
    document.querySelectorAll('.cam-btn').forEach((b) => {
      b.classList.toggle('on', b.dataset.cam === 'hero');
    });
    sceneApi.playDriftIntro(() => {
      shell.classList.remove('intro-playing');
    });
  };

  initLanding(startIntro);

  initPanel(document.querySelector('#panel'), store, {
    onSave: () => (saveDesign(store.get()) ? 'Дизайн сохранён в браузере.' : 'Не удалось сохранить: доступ запрещён.'),
    onReset() {
      store.update(DEFAULT_STATE);
      return 'Настройки сброшены.';
    },
    onLoad() {
      const design = loadDesign();
      if (!design) return 'Сохранённого дизайна нет.';
      store.update(design);
      return 'Дизайн загружен.';
    },
  });

  initSummary(document.querySelector('#summary'), store);
  initChat(store);

  const autoBtn = document.querySelector('#btn-autorotate');
  const lightsBtn = document.querySelector('#btn-lights');
  const replayBtn = document.querySelector('#btn-replay-intro');
  const camButtons = [...document.querySelectorAll('.cam-btn')];

  const syncToggle = (btn, active) => {
    btn.setAttribute('aria-pressed', String(active));
    btn.querySelector('.dot-ind')?.classList.toggle('on', active);
  };

  const setGas = (pressed) => {
    if (!engineStarted) return;
    gasPedal.classList.toggle('pressed', pressed);
    sceneApi?.setGasPressed(pressed);
  };

  engineBtn.addEventListener('click', () => {
    if (engineStarted) return;
    engineStarted = true;
    sceneApi?.startEngine();
    engineBtn.classList.add('is-vanishing');

    setTimeout(() => {
      engineBtn.hidden = true;
      gasWrap.hidden = false;
      requestAnimationFrame(() => gasWrap.classList.add('is-visible'));
    }, 360);
  });

  // Мышь и тач для педали газа
  gasPedal.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    gasPedal.setPointerCapture(e.pointerId);
    setGas(true);
  });
  ['pointerup', 'pointercancel'].forEach((type) => {
    gasPedal.addEventListener(type, () => setGas(false));
  });
  gasPedal.addEventListener('pointerleave', (e) => {
    if (!gasPedal.hasPointerCapture(e.pointerId)) setGas(false);
  });

  // Клавиатура: стрелка вверх или W (если не печатаем в чате)
  window.addEventListener('keydown', (e) => {
    if (!engineStarted || e.repeat) return;
    if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return;
    if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      setGas(true);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (!engineStarted) return;
    if (e.code === 'ArrowUp' || e.code === 'KeyW') setGas(false);
  });

  try {
    let autoRotate = true;
    let lightsOn = true;

    sceneApi = await createScene(
      document.querySelector('#cv'),
      document.querySelector('#stage'),
      (isAuto) => {
        autoRotate = isAuto;
        syncToggle(autoBtn, autoRotate);
      },
    );

    store.subscribe(sceneApi.applyState);
    sceneApi.applyState(store.get());
    document.querySelector('#loader').hidden = true;

    if (pendingIntro) {
      pendingIntro = false;
      startIntro();
    }

    autoBtn.onclick = () => {
      autoRotate = !autoRotate;
      sceneApi.setAutoRotate(autoRotate);
      syncToggle(autoBtn, autoRotate);
    };

    lightsBtn.onclick = () => {
      lightsOn = !lightsOn;
      sceneApi.setLights(lightsOn);
      syncToggle(lightsBtn, lightsOn);
    };

    replayBtn?.addEventListener('click', startIntro);

    camButtons.forEach((btn) => {
      btn.onclick = () => {
        camButtons.forEach((b) => b.classList.toggle('on', b === btn));
        sceneApi.setCameraPreset(btn.dataset.cam);
      };
    });
  } catch (error) {
    const loader = document.querySelector('#loader');
    loader.classList.add('error');
    loader.textContent = `Не удалось загрузить 3D-модель: ${error.message}`;
  }
}

init();
