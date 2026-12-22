import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Box,
  Button,
  Flex,
  Heading,
  Input,
  Text,
  VStack,
  HStack,
  Spinner,
  Image,
} from '@chakra-ui/react';
import { useAuthStore } from '@/stores/authStore';
import { themeColors } from '@/theme';
import logoDark from '@/assets/logo-dark.png';
import { RequiredPasswordChangeForm } from './RequiredPasswordChangeForm';
import { loginStyles } from './loginStyles';

export const LoginPage: React.FC = () => {
  const {
    isAuthenticated, login, submitMfa, isLoading, error, mfaChallenge, clearError,
    loginRequirement, clearLoginRequirement, clearMfaChallenge,
  } = useAuthStore();
  const navigate = useNavigate();
  const location = useLocation();

  const [userId, setUserId] = useState('');
  const passwordForChange = useRef('');
  const [rememberMe, setRememberMe] = useState(true);
  const [mfaCode, setMfaCode] = useState('');
  const requiresPasswordChange = loginRequirement === 'password-change';
  const notice = loginRequirement === 'email-verification'
    ? 'Verify your email before signing in. Check your inbox or ask your administrator to resend the verification email.'
    : error;

  // If already authenticated, redirect immediately to dashboard
  useEffect(() => {
    if (isAuthenticated) {
      const state = location.state as { from?: { pathname?: string } } | null;
      const returnUrl = state?.from?.pathname || '/dashboard';
      navigate(returnUrl, { replace: true });
    }
  }, [isAuthenticated, navigate, location]);

  const clearFlowCredentials = () => {
    passwordForChange.current = '';
    setMfaCode('');
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isLoading) return;
    clearError();

    if (mfaChallenge) {
      await submitMfa(mfaCode, rememberMe).catch(() => false);
      const next = useAuthStore.getState();
      if (next.loginRequirement === 'password-change') {
        setMfaCode('');
      } else if (!next.mfaChallenge) {
        clearFlowCredentials();
      }
      return;
    }

    const password = new FormData(e.currentTarget).get('password')?.toString() ?? '';
    // Keep the credential available only if OWSEC still needs a password change.
    passwordForChange.current = password;
    await login({ userId, password }, rememberMe).catch(() => false);
    const next = useAuthStore.getState();
    if (!next.mfaChallenge && next.loginRequirement !== 'password-change') {
      clearFlowCredentials();
    }
  };

  const handlePasswordChange = async (newPassword: string) => {
    setMfaCode('');
    await login({ userId, password: passwordForChange.current, newPassword }, rememberMe).catch(() => false);
    const { mfaChallenge: nextMfaChallenge, loginRequirement: nextRequirement } = useAuthStore.getState();
    if (nextMfaChallenge) {
      passwordForChange.current = newPassword;
    } else if (nextRequirement !== 'password-change') {
      clearFlowCredentials();
    }
  };

  const cancelPasswordChange = () => {
    clearFlowCredentials();
    clearLoginRequirement();
  };

  const cancelMfaChallenge = () => {
    clearFlowCredentials();
    clearMfaChallenge();
  };

  return (
    <Flex
      minH="100vh"
      w="100%"
      align="center"
      justify="center"
      bg={themeColors.canvas.bg}
      px={4}
      py={12}
    >
      <VStack gap={6} w="100%" maxW="420px" align="center">
        {/* Mango Cloud Logo above the Form */}
        <Image
          src={logoDark}
          alt="Mango Cloud"
          maxH="100px"
          maxW="300px"
          w="auto"
          h="auto"
          objectFit="contain"
        />

        <Box
          w="100%"
          bg={themeColors.panel.bg}
          border="1px solid"
          borderColor={themeColors.panel.border}
          borderRadius="8px"
          p={8}
          boxShadow="0px 10px 25px rgba(0, 0, 0, 0.04)"
        >
          {/* Header inside Card */}
          <VStack gap={1} mb={6} align="start">
            <Heading as="h1" size="lg" color={themeColors.text.title} fontWeight="700">
              {requiresPasswordChange ? 'Change your password' : 'Welcome Back!'}
            </Heading>
            <Text fontSize="13px" color={themeColors.text.secondary}>
              {requiresPasswordChange
                ? 'Choose a new password to finish signing in.'
                : 'Enter your email and password to sign in'}
            </Text>
          </VStack>

        {/* Error Notification */}
        {notice && (
          <Box role="alert" {...loginStyles.error} mb={5}>
            {notice}
          </Box>
        )}

        {/* Login Form */}
        {requiresPasswordChange ? (
          <RequiredPasswordChangeForm
            isSubmitting={isLoading}
            onSubmit={handlePasswordChange}
            onCancel={cancelPasswordChange}
          />
        ) : <form onSubmit={handleSubmit}>
          <VStack gap={4} align="stretch">
            {!mfaChallenge ? (
              <>
                <Box>
                  <Text {...loginStyles.label} mb={1}>
                    Username or Email
                  </Text>
                  <Input
                    type="text"
                    required
                    disabled={isLoading}
                    value={userId}
                    onChange={(e) => setUserId(e.target.value)}
                    placeholder="admin@ipnx.example"
                    {...loginStyles.input}
                  />
                </Box>

                <SignInPasswordField disabled={isLoading} />

                <HStack justify="space-between" fontSize="12px" color={themeColors.text.secondary} mt={1}>
                  <HStack as="label" cursor="pointer" gap={2}>
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                    />
                    <span>Remember me</span>
                  </HStack>
                </HStack>
              </>
            ) : (
              /* MFA Challenge Screen */
              <Box>
                <Text fontSize="14px" fontWeight="600" color={themeColors.text.primary} mb={1}>
                  Two-Factor Authentication
                </Text>
                <Text fontSize="12px" color={themeColors.text.secondary} mb={3}>
                  Enter the verification code from your {mfaChallenge.method || 'authenticator'} app:
                </Text>
                <Input
                  type="text"
                  required
                  autoFocus
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="123456"
                  border="1px solid"
                  borderColor={themeColors.input.border}
                  borderRadius="4px"
                  bg={themeColors.input.bg}
                  fontSize="15px"
                  textAlign="center"
                  letterSpacing="4px"
                  px={3}
                  py={2}
                />
              </Box>
            )}

            {/* Submit CTA */}
            <Button
              type="submit"
              disabled={isLoading}
              {...loginStyles.primaryButton}
              mt={3}
              cursor={isLoading ? 'not-allowed' : 'pointer'}
            >
              {isLoading ? (
                <HStack gap={2}>
                  <Spinner size="xs" color="#ffffff" />
                  <span>Signing in...</span>
                </HStack>
              ) : mfaChallenge ? (
                'Verify & Continue'
              ) : (
                'Sign In'
              )}
            </Button>
            {mfaChallenge && (
              <Button
                type="button"
                variant="outline"
                borderColor={themeColors.input.cancelBorder}
                bg={themeColors.input.cancelBg}
                _hover={{ bg: themeColors.canvas.bg }}
                color={themeColors.text.secondary}
                borderRadius="4px"
                fontSize="14px"
                disabled={isLoading}
                onClick={cancelMfaChallenge}
              >
                Back to sign in
              </Button>
            )}
          </VStack>
        </form>}
      </Box>
    </VStack>
  </Flex>
);
};

// This field unmounts during password change and MFA, discarding its value and visibility.
function SignInPasswordField({ disabled }: { disabled: boolean }) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <Box>
      <Text {...loginStyles.label} mb={1}>
        Password
      </Text>
      <Flex>
        <Input
          name="password"
          type={showPassword ? 'text' : 'password'}
          required
          disabled={disabled}
          placeholder="••••••••••••"
          {...loginStyles.input}
          borderRight="0"
          borderTopLeftRadius="4px"
          borderBottomLeftRadius="4px"
          borderTopRightRadius="0"
          borderBottomRightRadius="0"
        />
        <Button
          type="button"
          onClick={() => setShowPassword(!showPassword)}
          border="1px solid"
          borderColor={themeColors.input.border}
          borderLeft="0"
          borderTopRightRadius="4px"
          borderBottomRightRadius="4px"
          borderTopLeftRadius="0"
          borderBottomLeftRadius="0"
          bg={themeColors.input.bg}
          fontSize="11px"
          color={themeColors.text.secondary}
          px={3}
        >
          {showPassword ? 'Hide' : 'Show'}
        </Button>
      </Flex>
    </Box>
  );
}

export default LoginPage;
