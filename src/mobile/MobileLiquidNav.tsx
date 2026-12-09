import React from 'react';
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
