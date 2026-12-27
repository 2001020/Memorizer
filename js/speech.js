// 逐句朗读，循环到手动停止
import { state } from './store.js';

export const canSpeak = typeof speechSynthesis !== 'undefined';
let token = 0;

export function stopSpeaking() {
  token++;
  if (canSpeak) speechSynthesis.cancel();
}

const langOf = (text) =>
  /[\u3040-\u30ff]/.test(text) ? 'ja-JP' : /[\uac00-\ud7af]/.test(text) ? 'ko-KR' : /[\u3400-\u9fff]/.test(text) ? 'zh-CN' : 'en-US';

// onunit(i) 在读到第 i 句时调用；读不出来时调用 onfail
export function speakLoop(texts, onunit, onfail) {
  stopSpeaking();
  const mine = token;
  let failures = 0;
  const say = (i) => {
    if (mine !== token) return;
    const u = new SpeechSynthesisUtterance(texts[i]);
    u.lang = langOf(texts[i]);
    u.rate = state.settings.rate;
    u.onstart = () => mine === token && onunit(i);
    u.onend = () => {
      if (mine !== token) return;
      failures = 0;
      setTimeout(() => say((i + 1) % texts.length), i + 1 === texts.length ? 900 : 120);
    };
    u.onerror = () => {
      if (mine !== token) return;
      if (++failures >= 2) onfail();
      else say(i);
    };
    speechSynthesis.speak(u);
  };
  say(0);
}
