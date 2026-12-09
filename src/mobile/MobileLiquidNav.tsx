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
  return (
    <nav
      aria-label="Mobile Navigation"
      className="md:hidden fixed bottom-3 left-1/2 -translate-x-1/2 w-[min(378px,calc(100vw-20px))] z-50 pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="liquid-crystal-card bg-white/80 backdrop-blur-xl grid grid-cols-5 items-center gap-1 p-1.5 rounded-full">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center py-2 px-1 rounded-full transition-all duration-150 cursor-pointer active:scale-95 ${
                isActive
                  ? 'bg-[#0F172A] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <div className="relative flex items-center justify-center">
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
