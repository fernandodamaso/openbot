import { type LicenseState, parseLicenseState } from "@openbot/contracts/license";
import { type MobileSession, requestMobileAccount } from "@/features/auth/api/mobile-auth";
import { currentText } from "@/shared/lib/text";

export async function readLicenseState(session: MobileSession): Promise<LicenseState> {
  return requestMobileAccount(
    session,
    "/v1/me/license/",
    {},
    parseLicenseState,
    currentText().t("mobile.settings.billing.loadFailed"),
  );
}
