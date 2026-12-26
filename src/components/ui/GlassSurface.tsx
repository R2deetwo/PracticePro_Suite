import React from 'react';

/**
 * GlassSurface — the shared glass-material container primitive.
 *
 * The React face of the GLASS MATERIAL SYSTEM (src/index.css "GLASS
 * MATERIAL SYSTEM" block; spec: docs/design/TOKENS.md §8, usage rules:
 * STYLE_GUIDE.md §7). It renders ONE element carrying the semantic
 * material class for the requested strength — the tint, backdrop blur +
 * saturation, edge definition, inner highlight and elevation all come
 * from the shared CSS variables, so the surface automatically follows the
 * user's theme (light / dark / OLED and every custom skin) and carries no
 * hard-coded brand colour.
 *
 * Strengths:
 *   subtle   — restrained tint, secondary floating surfaces
 *              (floating toolbars, status chips over content)
 *   standard — THE default for navigation + floating app chrome
 *              (icon rail, mobile bottom app bar, sticky headers)
 *   elevated — drawers, popovers, dropdown panels, the app launcher
 *   modal    — modal shells; near-solid so focused work never fights
 *              the background
 *
 * Fallbacks are owned by the CSS layer: without backdrop-filter support
 * (or under prefers-reduced-transparency) every material renders as a
 * solid tinted surface, and coarse-pointer devices get reduced blur +
 * saturation. Nothing for the component to do.
 *
 * Do NOT put dense data (tables, financial records, forms, the DraftPro
 * document canvas) on a glass surface — those stay solid (STYLE_GUIDE §7).
 *
 * Usage:
 *   <GlassSurface strength="elevated" className="rounded-lg p-4" ...>
 *     ...
 *   </GlassSurface>
 */
export type GlassStrength = 'subtle' | 'standard' | 'elevated' | 'modal';
export type GlassTag = 'div' | 'aside' | 'nav' | 'header' | 'section';

export interface GlassSurfaceProps extends React.HTMLAttributes<HTMLElement> {
  /** Material strength. Default 'standard' (navigation chrome). */
  strength?: GlassStrength;
  /** Semantic element to render (panels are divs; nav chrome may be an
   *  aside/nav/header). Default 'div'. */
  as?: GlassTag;
}

export const GlassSurface = React.forwardRef<HTMLElement, GlassSurfaceProps>(
  function GlassSurface(
    { strength = 'standard', as = 'div', className = '', children, ...rest },
    ref,
  ) {
    const Tag = as as React.ElementType;
    return (
      <Tag
        ref={ref}
        className={`surface-glass-${strength}${className ? ` ${className}` : ''}`}
        {...rest}
      >
        {children}
      </Tag>
    );
  },
);

GlassSurface.displayName = 'GlassSurface';

export default GlassSurface;
