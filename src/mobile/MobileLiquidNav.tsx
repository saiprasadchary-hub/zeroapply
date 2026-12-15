import React, { useEffect, useRef, useState } from 'react';
import { Home, Globe, FileText, Bell, Settings } from 'lucide-react';
import type { NavTab } from '../components/MobileBottomNav';

interface MobileLiquidNavProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  attentionCount?: number;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}> = [
  { id: 'dashboard', label: 'Home', icon: Home },
  { id: 'browser', label: 'Browser', icon: Globe },
  { id: 'resume', label: 'Resume', icon: FileText },
  { id: 'qa', label: 'Alerts', icon: Bell },
  { id: 'profile', label: 'Settings', icon: Settings },
];

/**
 * Floating Liquid Glass 5-tab mobile bottom navigation bar.
 */
export const MobileLiquidNav: React.FC<MobileLiquidNavProps> = ({
  activeTab,
  setActiveTab,
  attentionCount = 0,
}) => {
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const maxViewportHeightRef = useRef<number>(
    typeof window !== 'undefined' ? (window.visualViewport?.height || window.innerHeight) : 0
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let blurTimer: number | null = null;

    const isTextField = (el: Element | null): boolean => {
      if (!el) return false;
      const tag = el.tagName;
      if (tag === 'TEXTAREA') return true;
      if (tag === 'INPUT') {
        const type = (el as HTMLInputElement).type?.toLowerCase() || 'text';
        return !['checkbox', 'radio', 'range', 'file', 'button', 'submit', 'reset'].includes(type);
      }
      return (el as HTMLElement).isContentEditable === true;
    };

    const updateFromViewport = () => {
      const h = window.visualViewport?.height || window.innerHeight;
      if (h > maxViewportHeightRef.current) maxViewportHeightRef.current = h;
      const shrunk = maxViewportHeightRef.current - h > 140;
      setKeyboardOpen(shrunk || isTextField(document.activeElement));
    };

    const onFocusIn = (ev: FocusEvent) => {
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer);
        blurTimer = null;
      }
      if (isTextField(ev.target as Element | null)) {
        setKeyboardOpen(true);
      }
    };

    const onFocusOut = () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        const h = window.visualViewport?.height || window.innerHeight;
        const shrunk = maxViewportHeightRef.current - h > 140;
        setKeyboardOpen(shrunk || isTextField(document.activeElement));
      }, 120);
    };

    window.visualViewport?.addEventListener('resize', updateFromViewport);
    window.addEventListener('resize', updateFromViewport);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);

    return () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      window.visualViewport?.removeEventListener('resize', updateFromViewport);
      window.removeEventListener('resize', updateFromViewport);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('za-kbd-open', keyboardOpen);
    return () => {
      document.body.classList.remove('za-kbd-open');
    };
  }, [keyboardOpen]);

  if (keyboardOpen) return null;

  const activeIndex = Math.max(
    0,
    NAV_ITEMS.findIndex((item) => item.id === activeTab)
  );

  return (
    <nav
      aria-label="Mobile Navigation"
      className="md:hidden fixed bottom-3 left-1/2 -translate-x-1/2 w-[min(378px,calc(100vw-20px))] z-50 pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="liquid-crystal-card bg-white/80 backdrop-blur-xl relative grid grid-cols-5 items-center p-1.5 rounded-full">
        {/* Sliding active pill indicator */}
        <div
          aria-hidden="true"
          className="absolute top-1.5 bottom-1.5 left-1.5 w-[calc((100%-12px)/5)] rounded-full bg-[#0F172A] shadow-sm pointer-events-none transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ transform: `translateX(${activeIndex * 100}%)` }}
        />
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative z-10 flex flex-col items-center justify-center py-2 px-1 rounded-full transition-all duration-200 cursor-pointer active:scale-90 ${
                isActive
                  ? 'text-white scale-[1.04]'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <div className={`relative flex items-center justify-center transition-transform duration-200 ${isActive ? 'scale-110' : ''}`}>
                <Icon size={17} />
                {item.id === 'qa' && attentionCount > 0 && (
                  <span className="absolute -top-1.5 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center">
                    {attentionCount > 9 ? '9+' : attentionCount}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-semibold tracking-tight mt-0.5 leading-none">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
