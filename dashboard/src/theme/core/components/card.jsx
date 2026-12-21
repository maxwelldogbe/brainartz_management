import { TOKENS } from '../../tokens';

const { card: cardToken, radius } = TOKENS;
// ----------------------------------------------------------------------

const MuiCard = {
  /** **************************************
   * STYLE
   *************************************** */
  styleOverrides: {
    root: ({ theme }) => ({
      position: 'relative',
      // Flat cards: a hairline border instead of a drop shadow.
      boxShadow: 'none',
      border: `1px solid ${theme.vars.palette.divider}`,
      borderRadius: radius,
      zIndex: 0, // Fix Safari overflow: hidden with border radius
    }),
  },
};

// ----------------------------------------------------------------------

const MuiCardHeader = {
  /** **************************************
   * DEFAULT PROPS
   *************************************** */
  defaultProps: {
    titleTypographyProps: { variant: 'h6' },
    subheaderTypographyProps: { variant: 'body2', marginTop: '4px' },
  },

  /** **************************************
   * STYLE
   *************************************** */
  styleOverrides: {
    root: ({ theme }) => ({
      padding: `${cardToken.padMobile}px ${cardToken.padMobile}px 0`,
      [theme.breakpoints.up('md')]: { padding: `${cardToken.padDesktop}px ${cardToken.padDesktop}px 0` },
    }),
  },
};

// ----------------------------------------------------------------------

const MuiCardContent = {
  /** **************************************
   * STYLE
   *************************************** */
  styleOverrides: {
    root: ({ theme }) => ({
      padding: cardToken.padMobile,
      '&:last-child': { paddingBottom: cardToken.padMobile },
      [theme.breakpoints.up('md')]: {
        padding: cardToken.padDesktop,
        '&:last-child': { paddingBottom: cardToken.padDesktop },
      },
    }),
  },
};

// ----------------------------------------------------------------------

export const card = { MuiCard, MuiCardHeader, MuiCardContent };
