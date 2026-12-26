import { load } from './engine.js';
import { start } from './ui.js';

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

load().then(start).catch((e) => {
  console.error(e);
  document.getElementById('app').textContent = '저장 공간을 열 수 없어요. 사파리의 개인정보 보호 모드라면 끄고 다시 열어 주세요.';
});
