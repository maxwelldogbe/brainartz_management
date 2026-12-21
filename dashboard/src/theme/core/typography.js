import { TOKENS } from '../tokens';
import { setFont, pxToRem, responsiveFontSizes } from '../styles/utils';

const { font, button } = TOKENS;

// ----------------------------------------------------------------------

export const defaultFont = 'Public Sans Variable';

export const primaryFont = setFont(defaultFont);

export const secondaryFont = setFont('Barlow');

// ----------------------------------------------------------------------

export const typography = {
  fontFamily: primaryFont,
  fontSecondaryFamily: secondaryFont,
  fontWeightLight: '300',
  fontWeightRegular: '400',
  fontWeightMedium: '500',
  fontWeightSemiBold: '600',
  fontWeightBold: '700',
  h1: {
    fontWeight: 800,
    lineHeight: 80 / 64,
    fontSize: pxToRem(40),
    fontFamily: secondaryFont,
    ...responsiveFontSizes({ sm: 52, md: 58, lg: 64 }),
  },
  h2: {
    fontWeight: 800,
    lineHeight: 64 / 48,
    fontSize: pxToRem(32),
    fontFamily: secondaryFont,
    ...responsiveFontSizes({ sm: 40, md: 44, lg: 48 }),
  },
  h3: {
    fontWeight: 700,
    lineHeight: 1.5,
    fontSize: pxToRem(24),
    fontFamily: secondaryFont,
    ...responsiveFontSizes({ sm: 26, md: 30, lg: 32 }),
  },
  h4: {
    fontWeight: 700,
    lineHeight: 1.5,
    // Page titles
    fontSize: pxToRem(font.pageTitle.xs),
    ...responsiveFontSizes({ sm: font.pageTitle.xs, md: font.pageTitle.md, lg: font.pageTitle.md }),
  },
  h5: {
    fontWeight: 700,
    lineHeight: 1.5,
    fontSize: pxToRem(18),
    ...responsiveFontSizes({ sm: 19, md: 20, lg: 20 }),
  },
  h6: {
    fontWeight: 600,
    lineHeight: 28 / 18,
    // Section / card titles
    fontSize: pxToRem(font.sectionTitle.xs),
    ...responsiveFontSizes({ sm: font.sectionTitle.xs, md: font.sectionTitle.md, lg: font.sectionTitle.md }),
  },
  subtitle1: {
    fontWeight: 600,
    lineHeight: 1.5,
    fontSize: pxToRem(16),
  },
  subtitle2: {
    fontWeight: 600,
    lineHeight: 22 / 14,
    fontSize: pxToRem(font.body),
  },
  body1: {
    lineHeight: 1.5,
    fontSize: pxToRem(font.body),
  },
  body2: {
    lineHeight: 22 / 14,
    fontSize: pxToRem(font.body),
  },
  // Secondary and helper text
  caption: {
    lineHeight: 1.5,
    fontSize: pxToRem(font.secondary),
  },
  overline: {
    fontWeight: 700,
    lineHeight: 1.5,
    fontSize: pxToRem(12),
    textTransform: 'uppercase',
  },
  button: {
    fontWeight: button.weight,
    lineHeight: 20 / 14,
    fontSize: pxToRem(button.font.md),
    textTransform: 'unset',
  },
};
