import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { getTranslationsForAllLocales } from "@/languages";
import { cn } from "@/shared/lib/utils";
import { PANEL_FILL_CLASS } from "@/shared/ui";

const rowSurface = "px-[16px]";
const SETTLE_MS = 1200;

function useChangeVersion(value: string | undefined): number {
  const mountedAt = useRef(Date.now());
  const previous = useRef(value);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    if (Date.now() - mountedAt.current > SETTLE_MS) setVersion((v) => v + 1);
  }, [value]);
  return version;
}

interface SearchableProps {
  title: string;
  description?: string;
  titleKey?: string;
  descKey?: string;
  searchQuery?: string;
}

function matchesSearch({
  title,
  description,
  titleKey,
  descKey,
  searchQuery,
}: SearchableProps) {
  const q = searchQuery?.toLowerCase().trim();
  if (!q) return true;
  const texts = [title, description ?? ""];
  if (titleKey) texts.push(...getTranslationsForAllLocales(titleKey));
  if (descKey) texts.push(...getTranslationsForAllLocales(descKey));
  return texts.some((text) => text.toLowerCase().includes(q));
}

function RowText({ title, description }: SearchableProps) {
  return (
    <div className="flex min-w-[180px] flex-1 flex-col gap-[4px]">
      <span className="break-words text-pretty text-text-primary text-label font-[500] leading-[20px] tracking-[-0.005em]">
        {title}
      </span>
      {description ? (
        <span className="block max-w-[420px] break-words text-pretty text-text-tertiary text-caption leading-[18px]">
          {description}
        </span>
      ) : null}
    </div>
  );
}

interface SettingRowProps extends SearchableProps {
  control?: ReactNode;
  icon?: ReactNode;
  explained?: boolean;
}

export function SettingRow({ control, icon, ...text }: SettingRowProps) {
  if (!matchesSearch(text)) return null;

  return (
    <div
      className={cn(
        rowSurface,
        "flex flex-wrap md:flex-nowrap min-h-[52px] items-center justify-between gap-x-[14px] gap-y-[10px] py-[12px]",
      )}
    >
      {icon ? (
        <span className="flex shrink-0 self-start pt-[2px] text-text-tertiary [&_svg]:h-[18px] [&_svg]:w-[18px]">
          {icon}
        </span>
      ) : null}
      <RowText {...text} />
      {control ? <div className="shrink-0 max-w-full ml-auto max-md:has-[[role=radiogroup]]:w-full">{control}</div> : null}
    </div>
  );
}

interface SettingBlockProps extends SearchableProps {
  children: ReactNode;
}

export function SettingBlock({ children, ...text }: SettingBlockProps) {
  if (!matchesSearch(text)) return null;

  return (
    <div className={cn(rowSurface, "flex flex-col gap-[12px] py-[10px]")}>
      <RowText {...text} />
      {children}
    </div>
  );
}

export function SettingSection({
  label,
  action,
  children,
}: {
  label?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col [&:has(>[data-settings-card]>div:empty)]:hidden">
      {label ? (
        <div className="flex items-center justify-between gap-[12px] px-[2px] pb-[8px]">
          <h4 className="m-0 text-text-primary text-label font-[600] leading-[20px] tracking-[-0.005em]">
            {label}
          </h4>
          {action ? (
            <div className="mr-[4px] flex shrink-0">{action}</div>
          ) : null}
        </div>
      ) : null}
      <div data-settings-card className={cn(PANEL_FILL_CLASS, "py-[4px]")}>
        <div className="flex flex-col">{children}</div>
      </div>
    </section>
  );
}

export { SegmentedControl } from "@/shared/ui";
