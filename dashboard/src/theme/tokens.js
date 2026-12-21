// ----------------------------------------------------------------------
// Design tokens: the one place sizes are defined.
// Theme overrides (theme/core/*) and shared components read from here, so
// screens never hardcode control heights, radii, chip sizes or durations.
// ----------------------------------------------------------------------

export const TOKENS = {
  // Typography (px)
  font: {
    body: 14, // body text, tables, inputs, menus
    secondary: 13, // helper text, captions, metadata
    pageTitle: { xs: 20, md: 24 }, // h4 (page headers)
    sectionTitle: { xs: 16, md: 18 }, // h6 (card / section headers)
    statNumber: { xs: 24, md: 28 }, // overview stat values
  },

  // One radius for buttons, inputs and cards (px)
  radius: 8,

  // Control heights (px). Inputs use `md` so a default button lines up beside them.
  control: {
    sm: 30, // small buttons in table rows / card actions
    md: 36, // default buttons, inputs, selects, date pickers
    lg: 44, // the single main action on a form, or on mobile
    minTap: 36, // minimum touch target on phones, even for small buttons
  },

  // Button horizontal padding and font (px)
  button: {
    px: { sm: 10, md: 14, lg: 18 },
    font: { sm: 13, md: 14, lg: 15 },
    weight: 500,
    icon: 16,
    iconGap: 6,
  },

  // Input horizontal padding (px)
  input: { px: 14, lineHeight: 20 }, // 8px + 20px + 8px = control.md

  // Status chips (px)
  chip: { height: 24, font: 12, px: 8 },

  // Card padding (px)
  card: { padMobile: 16, padDesktop: 24 },

  // Layout chrome (px)
  nav: { itemHeight: 40, subItemHeight: 34, icon: 20 },
  header: { mobile: 56, desktop: 64 },

  // Motion (ms): subtle, never slows data entry
  motion: { fast: 150, base: 180 },
};

/** Spacing helper on the 4px scale: space(1)=4, space(2)=8, space(3)=12, space(4)=16, space(6)=24, space(8)=32. */
export const space = (n) => n * 4;
