import { AppLogo, type AppLogoVariant } from "@openbot/brand";

const PRODUCT_NAME = "OpenBot";

export function AccountBrand(props: { variant: AppLogoVariant }) {
  return (
    <header class="account-login-brand-lockup">
      <AppLogo variant={props.variant} animation="blink" interactive class="account-login-logo" />
      <span class="account-login-wordmark">{PRODUCT_NAME}</span>
    </header>
  );
}
