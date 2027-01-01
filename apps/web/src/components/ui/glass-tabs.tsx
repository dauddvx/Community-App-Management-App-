import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

interface GlassTabItem {
  value: string;
  label: string;
}

interface GlassTabsProps {
  id: string;
  label: string;
  items: readonly GlassTabItem[];
  value: string;
  onValueChange: (value: string) => void;
}

export function GlassTabs({ id, label, items, value, onValueChange }: GlassTabsProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const track = trackRef.current;
    const selectedTab = tabRefs.current[items.findIndex((item) => item.value === value)];
    if (!track || !selectedTab) return;

    const updateIndicator = () => {
      const viewport = track.parentElement;
      if (viewport) {
        const viewportBounds = viewport.getBoundingClientRect();
        const tabBounds = selectedTab.getBoundingClientRect();
        if (tabBounds.left < viewportBounds.left) {
          viewport.scrollLeft += tabBounds.left - viewportBounds.left;
        } else if (tabBounds.right > viewportBounds.right) {
          viewport.scrollLeft += tabBounds.right - viewportBounds.right;
        }
      }
      const trackBounds = track.getBoundingClientRect();
      const tabBounds = selectedTab.getBoundingClientRect();
      setIndicator({ left: tabBounds.left - trackBounds.left, width: tabBounds.width });
    };

    updateIndicator();
    const observer = new ResizeObserver(updateIndicator);
    observer.observe(track);
    if (track.parentElement) observer.observe(track.parentElement);
    observer.observe(selectedTab);
    window.addEventListener("resize", updateIndicator);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateIndicator);
    };
  }, [items, value]);

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex: number;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % items.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + items.length) % items.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = items.length - 1;
    else return;

    event.preventDefault();
    onValueChange(items[nextIndex].value);
    tabRefs.current[nextIndex]?.focus();
  }

  const indicatorStyle = {
    "--cmp-glass-tab-left": `${indicator.left}px`,
    "--cmp-glass-tab-width": `${indicator.width}px`
  } as CSSProperties;

  return (
    <div aria-label={label} className="cmp-glass-tabs-viewport" role="tablist">
      <div className="cmp-glass-tabs-track" ref={trackRef}>
        <span
          aria-hidden="true"
          className="cmp-glass-tabs-indicator"
          style={{ ...indicatorStyle, opacity: indicator.width ? 1 : 0 }}
        />
        {items.map((item, index) => {
          const selected = item.value === value;
          return (
            <button
              aria-controls={`${id}-panel`}
              aria-selected={selected}
              className={`cmp-glass-tab${selected ? " is-active" : ""}`}
              id={`${id}-tab-${index}`}
              key={item.value}
              onClick={() => onValueChange(item.value)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              ref={(element) => { tabRefs.current[index] = element; }}
              role="tab"
              tabIndex={selected ? 0 : -1}
              type="button"
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
