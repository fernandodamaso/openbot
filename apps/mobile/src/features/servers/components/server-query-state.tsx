import { ServerLoadFailedView } from "@/features/servers/components/server-load-failed-view";
import { SettingsNote } from "@/features/settings/components/settings-content";

export function ServerQueryState({
  title,
  loading,
  query,
}: {
  title: string;
  loading: string;
  query: { isError: boolean; error: unknown; isFetching: boolean; refetch: () => unknown };
}) {
  if (!query.isError) return <SettingsNote>{loading}</SettingsNote>;
  return (
    <ServerLoadFailedView
      title={title}
      error={query.error}
      retrying={query.isFetching}
      onRetry={() => void query.refetch()}
    />
  );
}
