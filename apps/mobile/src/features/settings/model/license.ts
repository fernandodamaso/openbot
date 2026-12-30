import { skipToken, useQuery } from "@tanstack/react-query";
import { MobileSessionExpiredError } from "@/features/auth/api/mobile-auth";
import { useMobileSession, useQueryScope } from "@/features/auth/context/mobile-session-context";
import { readLicenseState } from "@/features/settings/api/license";
import { queryKeys } from "@/features/workspace/model/query-keys";

export function useLicensedAccount(): boolean {
  const { session, handleSessionError } = useMobileSession();
  const queryScope = useQueryScope();
  const license = useQuery({
    queryKey: queryKeys.license(queryScope),
    queryFn: session
      ? async () => {
          try {
            return await readLicenseState(session);
          } catch (error) {
            handleSessionError(error, session);
            throw error;
          }
        }
      : skipToken,
    retry: (count, error) => !(error instanceof MobileSessionExpiredError) && count < 2,
  });
  return license.data?.licensed === true;
}
