import type { StudioExploreApp, StudioExploreCategory } from "@openbot/contracts/studio-explore";
import { createSignal, Show } from "solid-js";
import { useText } from "../../text";
import { firstLetter } from "./StudioAppIcon";

export const STUDIO_EXPLORE_CATEGORY_LABEL = {
  games: "app.gameStudio.exploreCategoryGames",
  tools: "app.gameStudio.exploreCategoryTools",
  quizzes: "app.gameStudio.exploreCategoryQuizzes",
  creative: "app.gameStudio.exploreCategoryCreative",
} as const satisfies Record<StudioExploreCategory, string>;

const FALLBACK_TONE_COUNT = 6;

function coverTone(id: string, category: StudioExploreCategory): string {
  let hash = 0;
  const seed = `${category}:${id}`;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return String(hash % FALLBACK_TONE_COUNT);
}

export interface StudioExploreCoverProps {
  app: Pick<StudioExploreApp, "id" | "title" | "category" | "coverUrl">;
  compact?: boolean | undefined;
}

export function StudioExploreCover(props: StudioExploreCoverProps) {
  const { t } = useText();
  const [failedUrl, setFailedUrl] = createSignal<string | null>(null);
  const showImage = () => Boolean(props.app.coverUrl && failedUrl() !== props.app.coverUrl);
  const tone = () => coverTone(props.app.id, props.app.category);
  const monogram = () => firstLetter(props.app.title) || "?";
  const categoryLabel = () => t(STUDIO_EXPLORE_CATEGORY_LABEL[props.app.category]);

  return (
    <Show
      when={showImage()}
      fallback={
        <div class="studio-explore-cover-fallback" data-tone={tone()} data-compact={props.compact ? "" : undefined}>
          <span class="studio-explore-cover-monogram" aria-hidden="true">
            {monogram()}
          </span>
          <Show when={!props.compact}>
            <span class="studio-explore-cover-badge">{categoryLabel()}</span>
            <span class="studio-explore-cover-title" dir="auto">
              {props.app.title}
            </span>
          </Show>
        </div>
      }
    >
      <img
        class="studio-explore-cover-img"
        src={props.app.coverUrl ?? undefined}
        alt={props.app.title}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => {
          setFailedUrl(props.app.coverUrl);
        }}
      />
    </Show>
  );
}
