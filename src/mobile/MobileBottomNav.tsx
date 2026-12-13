import { memo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Home2Line,
  Home2Fill,
  Search3Line,
  Search3Fill,
  PlaylistLine,
  PlaylistFill,
  Settings3Line,
  Settings3Fill,
} from "@mingcute/react";
import { useModalStore } from "@/features/library";
import { useTranslation } from "@/languages";
import { cn } from "@/shared/lib";

export interface MobileBottomNavProps {
  searchOpen: boolean;
  onSearchToggle: () => void;
}

export const MobileBottomNav = memo(function MobileBottomNav({
  searchOpen,
  onSearchToggle,
}: MobileBottomNavProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const openSettings = useModalStore((state) => state.openSettings);
  const settingsOpen = useModalStore((state) => state.settingsOpen);

  const isHome = !searchOpen && !settingsOpen && pathname === "/";
  const isLibrary =
    !searchOpen &&
    !settingsOpen &&
    (pathname === "/library" || pathname.startsWith("/library/"));

  const items = [
    {
      id: "home",
      label: "Home",
      active: isHome,
      Icon: isHome ? Home2Fill : Home2Line,
      onClick: () => {
        if (searchOpen) onSearchToggle();
        navigate("/");
      },
    },
    {
      id: "search",
      label: t("common.search") || "Search",
      active: searchOpen,
      Icon: searchOpen ? Search3Fill : Search3Line,
      onClick: () => onSearchToggle(),
    },
    {
      id: "library",
      label: "Library",
      active: isLibrary,
      Icon: isLibrary ? PlaylistFill : PlaylistLine,
      onClick: () => {
        if (searchOpen) onSearchToggle();
        navigate("/library");
      },
    },
    {
      id: "settings",
      label: t("settings.title") || "Settings",
      active: settingsOpen,
      Icon: settingsOpen ? Settings3Fill : Settings3Line,
      onClick: () => {
        if (searchOpen) onSearchToggle();
        openSettings();
      },
    },
  ];

  return (
    <nav
      aria-label="Mobile Navigation"
      className="md:hidden shrink-0 px-[12px] pb-[10px] pt-[5px] z-[55]"
    >
      <div className="glass-dock grid grid-cols-4 h-[66px] w-full items-center px-[6px]">
        {items.map(({ id, label, active, Icon, onClick }) => (
          <button
            key={id}
            aria-current={active ? "page" : undefined}
            type="button"
            onClick={onClick}
            className={cn(
              "flex flex-col items-center justify-center gap-[3px] min-w-0 h-[52px] rounded-full border-0 bg-transparent cursor-pointer select-none transition-colors active:scale-95",
              active
                ? "text-accent-brand-text bg-fill-strong"
                : "text-text-tertiary",
            )}
          >
            <Icon size={22} />
            <span className="text-[11px] font-[550] leading-tight truncate max-w-full">
              {label}
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
});

export default MobileBottomNav;
