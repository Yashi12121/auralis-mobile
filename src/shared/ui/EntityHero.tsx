import { Fragment, type ReactNode } from "react";
import { cn } from "@/shared/lib";
import ScrollableText from "./ScrollableText";

export const HERO_TITLE_CLASS =
  "font-roboto-flex-heading m-0 text-[24px] md:text-[30px] leading-[1.15] text-text-primary line-clamp-2 md:line-clamp-1";

const HERO_SUBTITLE_TEXT =
  "m-0 text-[13.5px] md:text-heading font-[400] leading-[1.35] text-text-secondary";

export const HERO_SUBTITLE_CLASS = `${HERO_SUBTITLE_TEXT} line-clamp-2 md:line-clamp-1`;

export interface HeroSubtitleProps {
  text: string;
}

export function HeroSubtitle({ text }: HeroSubtitleProps) {
  return (
    <>
      <p className={`md:hidden ${HERO_SUBTITLE_CLASS}`}>{text}</p>
      <div className="hidden md:block">
        <ScrollableText text={text} className={HERO_SUBTITLE_TEXT} />
      </div>
    </>
  );
}

export const HERO_GLASS_CLASS = "bg-black/[0.05] dark:bg-white/[0.09]";

export interface HeroMetaProps {
  items: ReactNode[];
}

export function HeroMeta({ items }: HeroMetaProps) {
  const visible = items.filter(
    (item) =>
      item !== null && item !== undefined && item !== false && item !== "",
  );
  if (visible.length === 0) return null;
  return (
    <p className="m-0 flex min-w-0 flex-wrap items-center justify-center md:justify-start text-label font-[400] leading-[1.3] text-text-secondary select-none">
      {visible.map((item, index) => (
        <Fragment key={index}>
          {index > 0 && (
            <span className="px-[6px]" aria-hidden>
              ·
            </span>
          )}
          <span>{item}</span>
        </Fragment>
      ))}
    </p>
  );
}

export const HERO_BUTTON_CLASS =
  "!h-[44px] md:!h-[32px] !rounded-[16px] md:!rounded-[9px] !border-0 !text-label flex items-center justify-center gap-[7px] shrink-0";

export const HERO_GLASS_BUTTON_CLASS =
  "!border-transparent !bg-black/[0.05] dark:!bg-white/[0.1] hover:!bg-black/[0.09] dark:hover:!bg-white/[0.16]";

export interface EntityHeroProps {
  cover: ReactNode;
  coverClassName?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  trailingActions?: ReactNode;
  contentClassName?: string;
  actionsClassName?: string;
}

export function EntityHero({
  cover,
  coverClassName,
  title,
  subtitle,
  meta,
  actions,
  trailingActions,
  contentClassName,
  actionsClassName,
}: EntityHeroProps) {
  return (
    <section
      className="flex w-full min-w-0 flex-col items-center text-center gap-[14px] md:flex-row md:items-stretch md:text-left md:gap-[22px]"
      data-no-window-drag
    >
      <div
        className={cn(
          "relative flex h-[156px] w-[156px] md:h-[140px] md:w-[140px] shrink-0 items-center justify-center overflow-hidden rounded-[22px] md:rounded-[14px]",
          coverClassName || "bg-border-alpha-14",
        )}
      >
        {cover}
      </div>

      <div
        className={cn(
          "flex w-full min-w-0 flex-1 flex-col items-center md:items-stretch",
          contentClassName,
        )}
      >
        <div className="md:-mt-[7px] w-full min-w-0">{title}</div>
        {subtitle && <div className="mt-[4px] w-full min-w-0">{subtitle}</div>}
        {meta && <div className="mt-[8px] md:mt-[10px] w-full">{meta}</div>}

        {(actions || trailingActions) && (
          <div
            className={cn(
              "mt-auto pt-[14px] md:pt-[16px] flex w-full flex-col md:flex-row md:flex-wrap items-stretch md:items-center justify-center md:justify-between gap-[10px] md:gap-[12px]",
              actionsClassName,
            )}
          >
            <div className="flex flex-wrap items-center justify-center md:justify-start gap-[8px]">
              {actions}
            </div>
            {trailingActions && (
              <div className="flex flex-wrap items-center justify-center md:justify-end gap-[8px] md:gap-[12px] w-full md:w-auto">
                {trailingActions}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default EntityHero;
