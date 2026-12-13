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
    (pathname === "/collection" ||
      pathname.startsWith("/playlist") ||
      pathname.startsWith("/liked"));

  const items = [
    {
      id: "home",
      label: t("nav.home") || "Home",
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
      label: t("nav.library") || "Library",
      active: isLibrary,
      Icon: isLibrary ? PlaylistFill : PlaylistLine,
      onClick: () => {
        if (searchOpen) onSearchToggle();
        navigate("/collection");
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
      className="md:hidden shrink-0 px-[8px] pb-[6px] pt-[2px] z-[55]"
    >
      <div className="grid grid-cols-4 h-[56px] w-full items-center rounded-[16px] bg-bg-panel/95 backdrop-blur-2xl border border-black/[0.06] dark:border-white/[0.08] px-[4px]">
        {items.map(({ id, label, active, Icon, onClick }) => (
          <button
            key={id}
            type="button"
            onClick={onClick}
            className={cn(
              "flex flex-col items-center justify-center gap-[3px] h-[46px] rounded-[12px] border-0 bg-transparent cursor-pointer select-none transition-colors active:scale-95",
              active
                ? "text-text-primary bg-black/[0.06] dark:bg-white/[0.09]"
                : "text-text-tertiary",
            )}
          >
            <Icon size={20} />
            <span className="text-[10.5px] font-[500] leading-none truncate max-w-[72px]">
              {label}
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
});

export default MobileBottomNav;
