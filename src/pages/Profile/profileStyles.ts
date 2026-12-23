import { themeColors } from '@/theme';

export const profileStyles = {
  field: {
    bg: themeColors.input.bg,
    borderColor: themeColors.input.border,
    borderRadius: '4px',
    fontSize: '13px',
    _focusVisible: { borderColor: themeColors.input.focusOutline },
  },
  label: {
    color: themeColors.text.secondary,
    fontSize: '12px',
    fontWeight: '600',
  },
  action: {
    variant: 'outline',
    bg: themeColors.panel.bg,
    borderColor: themeColors.input.iconBtnBorder,
    borderRadius: '4px',
    color: themeColors.text.secondary,
    _hover: { bg: themeColors.canvas.bg, borderColor: themeColors.brand.accent },
  },
  primary: {
    bg: themeColors.brand.primary,
    color: themeColors.text.inverse,
    borderRadius: '4px',
    _hover: { bg: themeColors.brand.primaryHover },
    _active: { bg: themeColors.brand.primaryActive },
  },
} as const;
