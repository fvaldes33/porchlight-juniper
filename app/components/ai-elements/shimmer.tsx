/**
 * AI Elements `Shimmer` (from the ai-elements registry), with the motion
 * dependency swapped for a CSS keyframe (`shimmer-sweep` in app.css): same
 * look, no animation library in the bundle.
 */
import type { CSSProperties, ElementType } from "react";
import { memo } from "react";

import { cn } from "~/lib/utils";

export interface TextShimmerProps {
  children: string;
  as?: ElementType;
  className?: string;
  duration?: number;
  spread?: number;
}

const ShimmerComponent = ({ children, as: Component = "p", className, duration = 2, spread = 2 }: TextShimmerProps) => (
  <Component
    className={cn(
      "relative inline-block animate-[shimmer-sweep_var(--duration)_linear_infinite] bg-[length:250%_100%,auto] bg-clip-text text-transparent motion-reduce:animate-none",
      "[background-repeat:no-repeat,padding-box] [--bg:linear-gradient(90deg,#0000_calc(50%-var(--spread)),var(--color-background),#0000_calc(50%+var(--spread)))]",
      className,
    )}
    style={
      {
        "--spread": `${children.length * spread}px`,
        "--duration": `${duration}s`,
        backgroundImage: "var(--bg), linear-gradient(var(--color-muted-foreground), var(--color-muted-foreground))",
      } as CSSProperties
    }
  >
    {children}
  </Component>
);

export const Shimmer = memo(ShimmerComponent);
