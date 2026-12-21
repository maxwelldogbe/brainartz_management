import { buttonClasses } from '@mui/material/Button';
import { loadingButtonClasses } from '@mui/lab/LoadingButton';

import { TOKENS } from '../../tokens';
import { varAlpha, stylesMode } from '../../styles';

const { control, button: btn, radius, motion } = TOKENS;

const COLORS = ['primary', 'secondary', 'info', 'success', 'warning', 'error'];

function styleColors(ownerState, styles) {
  const outputStyle = COLORS.reduce((acc, color) => {
    if (!ownerState.disabled && ownerState.color === color) {
      acc = styles(color);
    }
    return acc;
  }, {});

  return outputStyle;
}

// ----------------------------------------------------------------------

const MuiButtonBase = {
  /** **************************************
   * STYLE
   *************************************** */
  styleOverrides: {
    root: ({ theme }) => ({
      fontFamily: theme.typography.fontFamily,
      '&.Mui-focusVisible': {
        outline: `2px solid ${varAlpha(theme.vars.palette.primary.mainChannel, 0.48)}`,
        outlineOffset: 2,
      },
    }),
  },
};

// Icon buttons: 30px small / 36px default, never below the 36px tap target on phones.
const MuiIconButton = {
  styleOverrides: {
    root: ({ theme }) => ({
      transition: theme.transitions.create(['background-color', 'color'], { duration: motion.fast }),
    }),
    sizeSmall: ({ theme }) => ({
      width: control.sm,
      height: control.sm,
      '& svg': { width: btn.icon + 2, height: btn.icon + 2 },
      [theme.breakpoints.down('sm')]: { width: control.minTap, height: control.minTap },
    }),
    sizeMedium: { width: control.md, height: control.md },
  },
};

// ----------------------------------------------------------------------

const softVariant = {
  colors: COLORS.map((color) => ({
    props: ({ ownerState }) =>
      !ownerState.disabled && ownerState.variant === 'soft' && ownerState.color === color,
    style: ({ theme }) => ({
      color: theme.vars.palette[color].dark,
      backgroundColor: varAlpha(theme.vars.palette[color].mainChannel, 0.16),
      '&:hover': { backgroundColor: varAlpha(theme.vars.palette[color].mainChannel, 0.32) },
      [stylesMode.dark]: { color: theme.vars.palette[color].light },
    }),
  })),
  base: [
    {
      props: ({ ownerState }) => ownerState.variant === 'soft',
      style: ({ theme }) => ({
        backgroundColor: varAlpha(theme.vars.palette.grey['500Channel'], 0.08),
        '&:hover': { backgroundColor: varAlpha(theme.vars.palette.grey['500Channel'], 0.24) },
        [`&.${buttonClasses.disabled}`]: {
          backgroundColor: theme.vars.palette.action.disabledBackground,
        },
        [`& .${loadingButtonClasses.loadingIndicatorStart}`]: { left: 14 },
        [`& .${loadingButtonClasses.loadingIndicatorEnd}`]: { right: 14 },
        [`&.${buttonClasses.sizeSmall}`]: {
          [`& .${loadingButtonClasses.loadingIndicatorStart}`]: { left: 10 },
          [`& .${loadingButtonClasses.loadingIndicatorEnd}`]: { right: 10 },
        },
      }),
    },
  ],
};

const MuiButton = {
  /** **************************************
   * DEFAULT PROPS
   *************************************** */
  defaultProps: { color: 'inherit', disableElevation: true },

  /** **************************************
   * VARIANTS
   *************************************** */
  variants: [
    /**
     * @variant soft
     */
    ...[...softVariant.base, ...softVariant.colors],
  ],

  /** **************************************
   * STYLE
   *************************************** */
  styleOverrides: {
    root: ({ theme }) => ({
      borderRadius: radius,
      whiteSpace: 'nowrap',
      transition: theme.transitions.create(['background-color', 'box-shadow', 'border-color', 'color'], {
        duration: motion.fast,
      }),
    }),
    startIcon: {
      marginLeft: -2,
      marginRight: btn.iconGap,
      '& > *:nth-of-type(1)': { fontSize: btn.icon },
      '& svg': { width: btn.icon, height: btn.icon },
    },
    endIcon: {
      marginRight: -2,
      marginLeft: btn.iconGap,
      '& > *:nth-of-type(1)': { fontSize: btn.icon },
      '& svg': { width: btn.icon, height: btn.icon },
    },
    /**
     * @variant contained
     */
    contained: ({ theme, ownerState }) => {
      // Destructive actions are never a solid red block: render as a quiet red outline.
      if (ownerState.color === 'error' && !ownerState.disabled) {
        return {
          boxShadow: 'none',
          color: theme.vars.palette.error.main,
          backgroundColor: 'transparent',
          border: `1px solid ${varAlpha(theme.vars.palette.error.mainChannel, 0.48)}`,
          '&:hover': {
            boxShadow: 'none',
            backgroundColor: varAlpha(theme.vars.palette.error.mainChannel, 0.08),
          },
        };
      }
      const styled = {
        colors: styleColors(ownerState, (color) => ({
          '&:hover': { boxShadow: theme.customShadows[color] },
        })),
        inheritColor: {
          ...(ownerState.color === 'inherit' &&
            !ownerState.disabled && {
              color: theme.vars.palette.common.white,
              backgroundColor: theme.vars.palette.grey[800],
              '&:hover': {
                boxShadow: theme.customShadows.z8,
                backgroundColor: theme.vars.palette.grey[700],
              },
              [stylesMode.dark]: {
                color: theme.vars.palette.grey[800],
                backgroundColor: theme.vars.palette.common.white,
                '&:hover': { backgroundColor: theme.vars.palette.grey[400] },
              },
            }),
        },
      };
      return { ...styled.inheritColor, ...styled.colors };
    },
    /**
     * @variant outlined
     */
    outlined: ({ theme, ownerState }) => {
      const styled = {
        colors: styleColors(ownerState, (color) => ({
          borderColor: varAlpha(theme.vars.palette[color].mainChannel, 0.48),
        })),
        inheritColor: {
          ...(ownerState.color === 'inherit' &&
            !ownerState.disabled && {
              borderColor: varAlpha(theme.vars.palette.grey['500Channel'], 0.32),
              '&:hover': { backgroundColor: theme.vars.palette.action.hover },
            }),
        },
        base: {
          '&:hover': { borderColor: 'currentColor', boxShadow: '0 0 0 0.75px currentColor' },
        },
      };
      return { ...styled.base, ...styled.inheritColor, ...styled.colors };
    },
    /**
     * @variant text
     */
    text: ({ ownerState, theme }) => {
      const styled = {
        inheritColor: {
          ...(ownerState.color === 'inherit' &&
            !ownerState.disabled && {
              '&:hover': { backgroundColor: theme.vars.palette.action.hover },
            }),
        },
      };
      return { ...styled.inheritColor };
    },
    /**
     * @size
     */
    // Small: table rows and card actions. Grows to the tap target on phones (padding, not font).
    sizeSmall: ({ ownerState, theme }) => ({
      height: control.sm,
      fontSize: theme.typography.pxToRem(btn.font.sm),
      ...(ownerState.variant === 'text'
        ? { paddingLeft: '6px', paddingRight: '6px' }
        : { paddingLeft: btn.px.sm, paddingRight: btn.px.sm }),
      [theme.breakpoints.down('sm')]: { height: control.minTap },
    }),
    // Default
    sizeMedium: ({ ownerState, theme }) => ({
      height: control.md,
      fontSize: theme.typography.pxToRem(btn.font.md),
      ...(ownerState.variant === 'text'
        ? { paddingLeft: '8px', paddingRight: '8px' }
        : { paddingLeft: btn.px.md, paddingRight: btn.px.md }),
    }),
    // Large: only the single main action on a form, or on mobile.
    sizeLarge: ({ ownerState, theme }) => ({
      height: control.lg,
      fontSize: theme.typography.pxToRem(btn.font.lg),
      ...(ownerState.variant === 'text'
        ? { paddingLeft: '10px', paddingRight: '10px' }
        : { paddingLeft: btn.px.lg, paddingRight: btn.px.lg }),
    }),
  },
};

// ----------------------------------------------------------------------

export const button = { MuiButtonBase, MuiButton, MuiIconButton };
