import React from 'react';

interface PageTitleProps {
  icon: React.ElementType;
  title: string;
  subtitle?: React.ReactNode;
}

/** Blue title box used at the top of each page, inside the sticky `.page-header`. */
export const PageTitle: React.FC<PageTitleProps> = ({ icon: Icon, title, subtitle }) => (
  <div className="w-fit max-w-full min-w-0 inline-flex items-center gap-2.5 rounded-xl border border-blue-200/90 bg-blue-50/90 px-3 py-1.5 shadow-2xs transition-[background-color,border-color,box-shadow] duration-200 ease-out hover:bg-blue-100/75 hover:border-blue-300 hover:shadow-[0_2px_12px_-4px_rgba(37,99,235,0.3)]">
    <span className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
      <Icon className="w-4 h-4" aria-hidden />
    </span>
    <div className="min-w-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
      <h1 className="text-lg sm:text-[19px] font-bold font-['Outfit'] text-slate-900 tracking-tight leading-tight shrink-0">{title}</h1>
      {subtitle && (
        <p className="text-xs sm:text-[13px] font-medium text-blue-700 truncate sm:border-l sm:border-blue-200 sm:pl-2.5">
          {subtitle}
        </p>
      )}
    </div>
  </div>
);
