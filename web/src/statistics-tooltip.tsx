import {useId, useLayoutEffect, useRef, useState, type ReactNode} from 'react';

function mark(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLButtonElement>('button[aria-label]') : null;
}

// A keyboard-focused chart and a hovered chart share one visible tooltip.
let dismissVisibleTooltip: (() => void) | undefined;

/** The popup lives outside the horizontally scrolling calendar so its edges stay visible. */
export function StatisticsTooltip({children}: {children:ReactNode}) {
  const [content,setContent] = useState<{anchor:HTMLButtonElement; touch:boolean} | null>(null);
  const anchor = content?.anchor;
  const pointerType = useRef('');
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function cancelHide() {
    clearTimeout(hideTimer.current);
  }
  function show(target:EventTarget | null, touch:boolean) {
    const button = mark(target);
    if (!button) return;
    cancelHide();
    setContent(current => current?.anchor === button && current.touch === touch ? current : {anchor:button,touch});
  }
  function hideSoon() {
    cancelHide();
    hideTimer.current = setTimeout(() => setContent(null), 180);
  }
  const tooltip = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const popup = tooltip.current;
    if (!popup || !anchor) return;
    dismissVisibleTooltip?.();
    const dismiss = () => {cancelHide(); setContent(null)};
    dismissVisibleTooltip = dismiss;
    anchor.setAttribute('aria-describedby', id);
    function position() {
      if (!anchor || !popup) return;
      const box = anchor.getBoundingClientRect();
      const bounds = anchor.closest('.statistics-section')?.getBoundingClientRect();
      const scrollBox = anchor.closest('.calendar-scroll')?.getBoundingClientRect();
      if (!anchor.isConnected || box.bottom <= 0 || box.top >= innerHeight ||
          (scrollBox && (box.right <= scrollBox.left || box.left >= scrollBox.right))) {
        dismiss();
        return;
      }
      const edge = 6;
      const min = Math.max(edge, bounds?.left ?? 0);
      const max = Math.min(innerWidth-edge, bounds?.right ?? innerWidth) - popup.offsetWidth;
      popup.style.left = Math.max(min, Math.min(max, box.left + box.width/2 - popup.offsetWidth/2)) + 'px';
      const gap = 3;
      const above = box.top - popup.offsetHeight - gap;
      popup.style.top = (above >= edge ? above : Math.min(innerHeight-popup.offsetHeight-edge, box.bottom+gap)) + 'px';
    }
    function dismissOutside(event:PointerEvent) {
      const target = event.target as Node;
      if (!anchor?.contains(target) && !popup?.contains(target)) dismiss();
    }
    function dismissOnEscape(event:KeyboardEvent) {
      if (event.key === 'Escape') dismiss();
    }
    position();
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('keydown', dismissOnEscape);
    document.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    return () => {
      cancelHide();
      if (dismissVisibleTooltip === dismiss) dismissVisibleTooltip = undefined;
      anchor.removeAttribute('aria-describedby');
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('keydown', dismissOnEscape);
      document.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
    };
  }, [anchor,id]);
  return <div onPointerDown={event => {pointerType.current = event.pointerType}}
    onPointerOver={event => {
      if (event.pointerType === 'touch') return;
      if (tooltip.current?.contains(event.target as Node)) cancelHide();
      else show(event.target, false);
    }}
    onPointerOut={event => {
      if (anchor && event.pointerType !== 'touch') hideSoon();
    }}
    onFocus={event => show(event.target, pointerType.current === 'touch')}
    onBlur={() => setContent(null)}
    onClick={event => show(event.target, event.detail > 0 && pointerType.current === 'touch')}>
    {children}
    {content && <div role="tooltip" id={id} className="statistics-tooltip" ref={tooltip}
      data-hoverable={!content.touch}>
      {content.anchor.getAttribute('aria-label')}
    </div>}
  </div>;
}
