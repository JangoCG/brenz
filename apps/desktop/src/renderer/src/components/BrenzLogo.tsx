import type { SVGProps } from "react";

/** Brenz mark: two river waves (same artwork as the landing page favicon). */
export function BrenzMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" {...props}>
      <rect width="32" height="32" rx="8" fill="#0f3d3e" />
      <path d="M6 20c3.5-4 6.5-4 10 0s6.5 4 10 0" fill="none" stroke="#7fd1b9" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M6 13c3.5-4 6.5-4 10 0s6.5 4 10 0" fill="none" stroke="#f4efe6" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function BrenzWordmark() {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold tracking-tight text-sidebar-foreground">
      <BrenzMark className="size-4.5 shrink-0" />
      Brenz
    </span>
  );
}
