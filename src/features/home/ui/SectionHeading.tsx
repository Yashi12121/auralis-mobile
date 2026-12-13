import type { ReactNode } from "react";

export interface SectionHeadingProps {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  marginTop?: string;
}

export function SectionHeading({
  title,
  subtitle,
  badge,
  marginTop = "mt-[22px]",
}: SectionHeadingProps) {
  return (
    <div className={`${marginTop} px-[24px] flex items-center justify-between`}>
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center gap-2.5">
          <h2 className="m-0 text-[23px] md:text-[28px] font-[680] tracking-[-0.035em] leading-tight text-text-primary">{title}</h2>
          {badge}
        </div>
        {subtitle && (
          <p className="text-body text-text-tertiary m-0 mt-0.5 font-normal">
            {subtitle}
          </p>
        )}
      </div>
    </div>
  );
}

export default SectionHeading;
