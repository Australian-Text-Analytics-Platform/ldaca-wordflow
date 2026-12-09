import { GoogleLogin as OAuthGoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import { AuthProviderCard } from '@/features/auth/components/AuthProviderCard';
import { buildGoogleLoginUri } from '@/features/auth/authRedirectUrls';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useActiveTheme } from '@/features/theme/themeRuntime';
import { GOOGLE_CLIENT_ID } from '@/config/env';

interface GoogleLoginProps {
  isLoading?: boolean;
  error?: string | null;
}

export default function GoogleLogin({ isLoading, error }: GoogleLoginProps) {
  const loginUri = buildGoogleLoginUri();
  const { authInfo } = useAuth();
  const colorTheme = useActiveTheme();
  // The server sends its id whenever it offers Google sign-in.
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty id falls through
  const clientId = authInfo?.google_client_id?.trim() || GOOGLE_CLIENT_ID;

  return (
    <GoogleOAuthProvider clientId={clientId}>
      <AuthProviderCard isLoading={isLoading} error={error}>
        <OAuthGoogleLogin
          onSuccess={() => {
            /* redirect mode handled server-side */
          }}
          ux_mode="redirect"
          login_uri={loginUri}
          size="large"
          text="signin_with"
          shape="rectangular"
          theme={colorTheme === 'dark-2026' ? 'filled_black' : 'outline'}
        />
      </AuthProviderCard>
    </GoogleOAuthProvider>
  );
}
