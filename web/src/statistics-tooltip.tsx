import {useId, useLayoutEffect, useRef, useState, type ReactNode} from 'react';

function mark(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLButtonElement>('button[aria-label]') : null;
}

/** The popup lives outside the horizontally scrolling calendar so its edges stay visible. */
export function StatisticsTooltip({children}: {children:ReactNode}) {
  const [anchor,setAnchor] = useState<HTMLButtonElement | null>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const popup = tooltip.current;
    if (!popup || !anchor) return;
    anchor.setAttribute('aria-describedby', id);
    function position() {
      if (!anchor || !popup) return;
      const box = anchor.getBoundingClientRect();
      const bounds = anchor.closest('.statistics-section')?.getBoundingClientRect();
      const scrollBox = anchor.closest('.calendar-scroll')?.getBoundingClientRect();
      if (!anchor.isConnected || box.bottom <= 0 || box.top >= innerHeight ||
          (scrollBox && (box.right <= scrollBox.left || box.left >= scrollBox.right))) {
        setAnchor(null);
        return;
      }
      const edge = 6;
      const min = Math.max(edge, bounds?.left ?? 0);
      const max = Math.min(innerWidth-edge, bounds?.right ?? innerWidth) - popup.offsetWidth;
      popup.style.left = Math.max(min, Math.min(max, box.left + box.width/2 - popup.offsetWidth/2)) + 'px';
      const above = box.top - popup.offsetHeight - edge;
      popup.style.top = (above >= edge ? above : Math.min(innerHeight-popup.offsetHeight-edge, box.bottom+edge)) + 'px';
    }
    function dismissOutside(event:PointerEvent) {
      if (!anchor?.contains(event.target as Node)) setAnchor(null);
    }
    function dismissOnEscape(event:KeyboardEvent) {
      if (event.key === 'Escape') setAnchor(null);
    }
    position();
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('keydown', dismissOnEscape);
    document.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    return () => {
      anchor.removeAttribute('aria-describedby');
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('keydown', dismissOnEscape);
      document.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
    };
  }, [anchor,id]);
  return <div onPointerOver={event => {if (event.pointerType !== 'touch') setAnchor(mark(event.target))}}
    onPointerOut={event => {if (event.pointerType !== 'touch') setAnchor(null)}}
    onFocus={event => setAnchor(mark(event.target))} onBlur={() => setAnchor(null)}
    onClick={event => setAnchor(mark(event.target))}>
    {children}
    {anchor && <div role="tooltip" id={id} className="statistics-tooltip" ref={tooltip}>
      {anchor.getAttribute('aria-label')}
    </div>}
  </div>;
}
