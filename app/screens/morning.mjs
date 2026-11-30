// 출근편 타일(11-30 사용자 요청). 증미역에서 중앙보훈병원 방면 9호선을 타는 아침 길.
// - 타일은 시각과 상관없이 늘 보인다(귀가편은 평일 17:00 부터만). 타일 자체에는 실시간 값을 띄우지 않는다
// - PC 는 마우스를 올리면, 폰과 키보드는 누르면 드롭다운이 열리고, 열려 있는 동안만 15초마다 증미역 기준 노선 띠를 받는다
// 결정: personal-docs/2giwon.github.io/decisions.md 2026-11-30 출근편

import { h } from '../dom.mjs';
import { vehicleSvg } from '../icons.mjs';
import { morningVisible } from '../subway.mjs';
import { subwayStrip } from './transit-strip.mjs';

let seq = 0;

export function morningBadge() {
  const id = `mn-drop-${++seq}`;
  const tile = h(
    'button',
    { type: 'button', class: 'cm-tile subway mn-tile', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': '출근편: 누르면 증미역 9호선 열차 위치' },
    h('span', { class: 'cm-icon', html: vehicleSvg('subway') }),
    h('span', { class: 'mn-label', 'aria-hidden': 'true' }, '출근')
  );
  const strip = subwayStrip({ morning: true });
  const drop = h(
    'div',
    { class: 'cm-drop', id, role: 'region', 'aria-label': '출근편 자세히', hidden: true },
    h('p', { class: 'cm-summary subway' }, '출근편: 증미역 → 9호선'),
    strip.el
  );
  const wrap = h('div', { class: 'cm mn', hidden: !morningVisible(new Date()) }, tile, drop);
  let open = false;

  const setOpen = (v) => {
    open = v;
    drop.hidden = !v;
    tile.setAttribute('aria-expanded', String(v));
    if (v) strip.start();
    else strip.stop();
  };
  // 귀가편 타일과 같은 열고 닫기(마우스는 올리면 열리고 0.2초 뒤 닫힘, 손가락과 키보드는 누르면 열고 닫기)
  const hover = typeof matchMedia === 'function' && matchMedia('(hover: hover)').matches;
  let closeTimer = null;
  if (hover) {
    wrap.addEventListener('mouseenter', () => {
      clearTimeout(closeTimer);
      setOpen(true);
    });
    wrap.addEventListener('mouseleave', () => {
      closeTimer = setTimeout(() => setOpen(false), 200);
    });
  }
  tile.addEventListener('click', (e) => setOpen(hover && e.detail > 0 ? true : !open));
  const onDocClick = (e) => {
    if (open && !wrap.contains(e.target)) setOpen(false);
  };
  const onKey = (e) => {
    if (open && e.key === 'Escape') {
      setOpen(false);
      tile.focus();
    }
  };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKey);

  // 다른 화면으로 가서 떨어지면 띠 받기와 문서 알림을 치운다(귀가편 타일과 같은 방식)
  // 붙은 것은 바로 다음 차례에 확인한다. 30초 안에 화면을 떠나도 치우게(codex P2 11-30)
  let attached = false;
  const gone = () => {
    if (wrap.isConnected) attached = true;
    if (!attached || wrap.isConnected) return;
    clearInterval(watch);
    strip.stop();
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onKey);
  };
  const watch = setInterval(gone, 30_000);
  setTimeout(gone, 0);
  return wrap;
}
