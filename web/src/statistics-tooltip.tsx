import {useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode} from 'react';

function mark(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLButtonElement>('button[aria-label]') : null;
}

type Source = 'hover' | 'tap' | 'focus';
let dismissVisibleTooltip: (() => void) | undefined;

function mouseMark(event:ReactPointerEvent) {
  const button = mark(event.target);
  if (button?.dataset.barHeight === undefined) return button;
  // A finger can tap the enlarged baseline target. A mouse must be over the drawn bar.
  const height = Number(button.dataset.barHeight);
  return height > 0 && event.clientY >= button.getBoundingClientRect().bottom-height ? button : null;
}

/** The popup lives outside the horizontally scrolling calendar so its edges stay visible. */
export function StatisticsTooltip({children}: {children:ReactNode}) {
  const [content,setContent] = useState<{anchor:HTMLButtonElement; source:Source} | null>(null);
  const anchor = content?.anchor;
  const press = useRef<{id:number; button:HTMLButtonElement; x:number; y:number} | null>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const id = useId();

  function show(button:HTMLButtonElement, source:Source) {
    setContent(current => current?.anchor === button && (current.source === source || source === 'focus')
      ? current : {anchor:button,source});
  }

  function hover(event:ReactPointerEvent) {
    if (event.pointerType !== 'mouse') return;
    const button = mouseMark(event);
    if (button) show(button,'hover');
    else setContent(current => current?.source === 'hover' ? null : current);
  }

  useLayoutEffect(() => {
    const popup = tooltip.current;
    if (!popup || !anchor) return;
    dismissVisibleTooltip?.();
    const dismiss = () => setContent(null);
    dismissVisibleTooltip = dismiss;
    anchor.setAttribute('aria-describedby', id);
    function position() {
      if (!anchor || !popup) return;
      const box = anchor.getBoundingClientRect();
      const bounds = anchor.closest('.statistics-section')?.getBoundingClientRect();
      const scrollBox = anchor.closest('.calendar-scroll')?.getBoundingClientRect();
      popup.hidden = !anchor.isConnected || box.bottom <= 0 || box.top >= innerHeight ||
        !!(scrollBox && (box.right <= scrollBox.left || box.left >= scrollBox.right));
      if (popup.hidden) return;
      const edge = 6;
      const min = Math.max(edge, bounds?.left ?? 0);
      const max = Math.min(innerWidth-edge, bounds?.right ?? innerWidth) - popup.offsetWidth;
      popup.style.left = Math.max(min, Math.min(max, box.left + box.width/2 - popup.offsetWidth/2)) + 'px';
      const gap = 3;
      const above = box.top - popup.offsetHeight - gap;
      popup.style.top = (above >= edge ? above : Math.min(innerHeight-popup.offsetHeight-edge, box.bottom+gap)) + 'px';
    }
    function dismissOutside(event:PointerEvent) {
      if (event.isPrimary && event.button === 0 && !anchor?.contains(event.target as Node)) dismiss();
    }
    function dismissOnEscape(event:KeyboardEvent) {
      if (event.key === 'Escape') dismiss();
    }
    position();
    document.addEventListener('pointerup', dismissOutside, true);
    document.addEventListener('keydown', dismissOnEscape);
    document.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    return () => {
      if (dismissVisibleTooltip === dismiss) dismissVisibleTooltip = undefined;
      anchor.removeAttribute('aria-describedby');
      document.removeEventListener('pointerup', dismissOutside, true);
      document.removeEventListener('keydown', dismissOnEscape);
      document.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
    };
  }, [anchor,id]);

  return <div onPointerOver={event => {if (content?.source !== 'tap') hover(event)}}
    onPointerMove={hover}
    onPointerOut={event => {
      if (event.pointerType !== 'mouse') return;
      const leaving = mark(event.target);
      if (leaving && leaving !== mark(event.relatedTarget)) {
        setContent(current => current?.source === 'hover' && current.anchor === leaving ? null : current);
      }
    }}
    onPointerDown={event => {
      const button = mark(event.target);
      if (!button || !event.isPrimary || event.button !== 0) return;
      if (event.pointerType === 'mouse') {
        if (mouseMark(event)) show(button,'hover');
        else event.preventDefault();
      }
      else press.current = {id:event.pointerId,button,x:event.clientX,y:event.clientY};
    }}
    onPointerCancel={() => {press.current = null}}
    onPointerUp={event => {
      const start = press.current;
      if (!start || start.id !== event.pointerId) return;
      press.current = null;
      if (start.button === mark(event.target) && Math.hypot(event.clientX-start.x,event.clientY-start.y) <= 10) {
        show(start.button,'tap');
      }
    }}
    onFocus={event => {
      const button = mark(event.target);
      if (button) show(button,'focus');
    }}
    onBlur={event => {
      const button = mark(event.target);
      setContent(current => current?.source === 'focus' && current.anchor === button ? null : current);
    }}
    onClick={event => {
      const button = mark(event.target);
      if (event.detail === 0 && button) show(button,'focus');
    }}>
    {children}
    {content && <div role="tooltip" id={id} className="statistics-tooltip" ref={tooltip}>
      {content.anchor.getAttribute('aria-label')}
    </div>}
  </div>;
}
