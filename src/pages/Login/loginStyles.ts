import { themeColors } from '@/theme';

export const loginStyles = {
  label: {
    fontSize: '12px',
    fontWeight: '600',
    color: themeColors.text.primary,
  },
  input: {
    border: '1px solid',
    borderColor: themeColors.input.border,
    borderRadius: '4px',
    bg: themeColors.input.bg,
    fontSize: '13px',
    px: 3,
    py: 2,
    _focus: { borderColor: themeColors.input.focusOutline },
  },
  primaryButton: {
    bg: themeColors.brand.primary,
    _hover: { bg: themeColors.brand.primaryHover },
    _active: { bg: themeColors.brand.primaryActive },
    color: themeColors.text.inverse,
    borderRadius: '4px',
    fontWeight: '600',
    fontSize: '14px',
    h: '40px',
  },
  error: {
    bg: themeColors.status.error.bg,
    color: themeColors.status.error.text,
    border: '1px solid',
    borderColor: themeColors.status.error.border,
    borderRadius: '4px',
    p: 3,
    fontSize: '12px',
  },
} as const;
